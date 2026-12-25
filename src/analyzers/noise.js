import {
  ADAPTIVE_DENOISE_SPECTRAL_CALIBRATION,
  adaptiveDenoiseDefaultConfig,
  analyzeAdaptiveDenoiseImpulse,
  analyzeAdaptiveDenoiseMicroBurst,
  analyzeAdaptiveDenoiseSpectral,
  denoiseMicroBurstProposal,
} from "../../vendor/ems-repair.js";
import { checkpoint, timeRange } from "../core/audio.js";

export const noiseDefaults = () => adaptiveDenoiseDefaultConfig();
export const progressFor = (options, stage) => value => checkpoint(options, stage, value);

const minimumResidualPowerDbfs = -68;
const minimumResidualFlatness = .12;
const minimumResidualBandScore = .2;

export function screenSpectralProfile(profile, rate, fftSize) {
  if (profile.recommendedBypass) return profile;
  // EMS stores a per-bin floor on its unnormalized square-root Hann FFT.
  // Require measurable broadband residual power before trusting a large ratio.
  const segments = profile.segments.map(segment => ({
    ...segment,
    bands: segment.bands.map(band => {
      const bins = Math.max(1, Math.round((band.highHz - band.lowHz) * fftSize / rate));
      const normalizedPower = 4 * band.noiseFloor * bins / fftSize ** 2;
      return normalizedPower >= 10 ** (minimumResidualPowerDbfs / 10) &&
        band.flatness >= minimumResidualFlatness ? band :
        { ...band, score: 0, noiseFloor: 0 };
    }),
  }));
  const activeSegments = segments.filter(segment =>
    segment.bands.some(band => band.score >= minimumResidualBandScore)).length;
  const minimumSegments = Math.max(2, Math.ceil(segments.length / 5));
  const bypass = activeSegments < minimumSegments;
  return { ...profile, segments, recommendedBypass: bypass,
    bypassReason: bypass ? "inadequate-broadband-residual-power" : profile.bypassReason,
    residualScreen: { activeSegments, totalSegments: segments.length, minimumSegments,
      minimumPowerDbfs: minimumResidualPowerDbfs, minimumFlatness: minimumResidualFlatness,
      minimumBandScore: minimumResidualBandScore },
  };
}

const BURST_REDUCTION_DB = { weak: 2.25, medium: 3.375, strong: 4.5 };
const MINIMUM_BURST_SCORE = .70;
const HIGH_BURST_SCORE = .95;
const POWER_FLOOR = 1e-10;

export function burstRepairSettings(strength) {
  const reductionDb = BURST_REDUCTION_DB[strength];
  return { ...noiseDefaults().microBurstRepair, maxReductionDb: reductionDb,
    tailReductionDb: reductionDb, localizedSpectralMaxReductionDb: Math.min(reductionDb, 3) };
}

function localPower(samples, start, end) {
  let difference = 0, signal = 0;
  for (let i = start; i < end; i++) {
    difference += (samples[i] - samples[i - 1]) ** 2;
    signal += samples[i] ** 2;
  }
  const length = end - start;
  return { difference: difference / length, signal: signal / length };
}

function localBurstEvidence(samples, region, sampleRate) {
  const span = Math.round(sampleRate * .012);
  const guard = Math.round(sampleRate * .002);
  const leftEnd = region.start - guard, rightStart = region.end + guard;
  if (leftEnd - span < 1 || rightStart + span > samples.length) return null;

  const core = localPower(samples, region.start, region.end);
  const left = localPower(samples, leftEnd - span, leftEnd);
  const right = localPower(samples, rightStart, rightStart + span);
  const differenceShare = power => power.difference / Math.max(POWER_FLOOR, power.signal);
  return {
    localDifferenceRiseDb: 10 * Math.log10(Math.max(POWER_FLOOR, core.difference) /
      Math.max(POWER_FLOOR, left.difference, right.difference)),
    localDifferenceShareRiseDb: 10 * Math.log10(Math.max(POWER_FLOOR, differenceShare(core)) /
      Math.max(POWER_FLOOR, differenceShare(left), differenceShare(right))),
  };
}

function reviewBursts(audio, candidates) {
  const settings = burstRepairSettings("weak");
  return candidates.flatMap(event => {
    const regions = event.regions.flatMap(region => {
      if (region.score < MINIMUM_BURST_SCORE) return [];
      const samples = audio.channels[region.channel];
      const evidence = localBurstEvidence(samples, region, audio.sampleRate);
      if (!evidence) return [];
      const { localDifferenceRiseDb: rise, localDifferenceShareRiseDb: share } = evidence;
      const sufficient = region.score >= HIGH_BURST_SCORE && rise >= 6 && share >= 4;
      const pronounced = rise >= 12 && share >= 6;
      if (!sufficient && !pronounced) return [];
      const preview = denoiseMicroBurstProposal(samples, region, audio.sampleRate, settings);
      return preview.accepted ? [{ ...region, evidence }] : [];
    });
    if (!regions.length) return [];
    const strongest = regions.reduce((best, region) => region.score > best.score ? region : best);
    return [{
      id: "burst-" + (event.id + 1), timeSec: strongest.timeSec,
      range: timeRange(audio, Math.min(...regions.map(region => region.start)),
        Math.max(...regions.map(region => region.end))),
      confidence: strongest.score, channels: [...new Set(regions.map(region => region.channel))],
      regions, risk: "DRUM_CYMBAL_CONSONANT_OR_DISTORTION",
    }];
  });
}

// Use the same absolute floor even after a 16-bit source is exported at higher precision.
const clickDeviationFloor = 1 / 32768;
export function screenClicks(audio, clicks) {
  return clicks.filter(({ channel, startSample: start, endSample: end }) => {
    const samples = audio.channels[channel];
    const left = samples[start - 1], right = samples[end];
    if (left == null || right == null) return true;
    // Compare with the local baseline, not the absolute signal level.
    for (let i = start; i < end; i++) {
      const baseline = left + (right - left) * (i - start + 1) / (end - start + 1);
      if (Math.abs(samples[i] - baseline) > clickDeviationFloor) return true;
    }
    return false;
  });
}

export async function analyzeNoise(audio, options = {}) {
  const defaults = noiseDefaults();
  const impulse = await analyzeAdaptiveDenoiseImpulse(
    audio, { ...defaults.impulseRepair, reviewThreshold: .8 }, progressFor(options, "clicks"),
  );
  const microBurst = await analyzeAdaptiveDenoiseMicroBurst(
    audio, defaults.microBurstRepair, progressFor(options, "microbursts"),
  );
  const spectralSettings = { ...defaults.spectralDenoise, enabled: true };
  const spectral = screenSpectralProfile(await analyzeAdaptiveDenoiseSpectral(
    audio, spectralSettings, progressFor(options, "spectralNoise"),
  ), audio.sampleRate, spectralSettings.fftSize);
  const clicks = impulse.displayEvents.map((event, i) => ({
    id: "click-" + (i + 1), timeSec: event.timeSec,
    range: timeRange(audio, event.repairStartSample, event.repairEndSample + 1),
    channel: event.channel, confidence: event.confidence, reasons: event.reasons,
    startSample: event.repairStartSample, endSample: event.repairEndSample + 1,
    safeAuto: event.eligibleForAutoRepair && !impulse.candidateLimitReached,
    risk: "MUSICAL_TRANSIENT",
  }));
  const bursts = reviewBursts(audio, microBurst.repairCandidates);
  return {
    clicks: screenClicks(audio, clicks), bursts,
    burstReview: {
      minimumScore: MINIMUM_BURST_SCORE,
      detectedCount: microBurst.repairCandidates.length,
      reviewCount: bursts.length,
    },
    clicksLimited: impulse.candidateLimitReached, burstsLimited: microBurst.limitReached,
    spectral: { status: spectral.mode === "bypass" && !spectral.segmentCount ? "unavailable" : "measured",
      mode: spectral.mode, recommendedBypass: spectral.recommendedBypass, bypassReason: spectral.bypassReason,
      globalScore: spectral.globalScore, maxSegmentScore: spectral.maxSegmentScore,
      eligibleFramePercent: spectral.eligibleFramePercent, primaryBands: spectral.primaryBands,
      estimationConfidence: spectral.estimationConfidence, riskCurve: spectral.riskCurve,
      thresholds: {
        globalScore: spectralSettings.globalBypassThreshold,
        segmentScore: spectralSettings.segmentBypassThreshold,
        estimationConfidence: ADAPTIVE_DENOISE_SPECTRAL_CALIBRATION.minimumEligibleRatio,
      },
      residualScreen: spectral.residualScreen ?? null,
      segments: spectral.segments?.map(({ startSec, endSec, score, recommendedBypass, primaryBands }) =>
        ({ startSec, endSec, score, recommendedBypass, primaryBands })) ?? [],
      risk: "MUSICAL_HIGH_FREQUENCY_TEXTURE" },
  };
}
