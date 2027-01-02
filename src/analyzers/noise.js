import {
  adaptiveDenoiseDefaultConfig,
  analyzeAdaptiveDenoiseImpulse,
  analyzeAdaptiveDenoiseMicroBurst,
  analyzeAdaptiveDenoiseSpectral,
  denoiseMicroBurstProposal,
} from "../../vendor/ems-repair.js";
import { SuiteTemFft } from "../../vendor/ems-fft.js";
import { checkpoint, timeRange } from "../core/audio.js";

export const noiseDefaults = () => adaptiveDenoiseDefaultConfig();
export const progressFor = (options, stage) => value => checkpoint(options, stage, value);

const persistenceLimits = Object.freeze({
  minimumSegments: 6, minimumConfidence: .70,
  minimumFloorDbfs: -64, minimumFlatness: .55, maximumSpreadDb: 4,
});

// Calibration uses lower order statistics, not linear interpolation.
const lowerQuantile = (sorted, q) => sorted[Math.floor((sorted.length - 1) * q)];
function floorDbfs(band, rate, fftSize) {
  const bins = Math.max(1, Math.round((band.highHz - band.lowHz) * fftSize / rate));
  return 10 * Math.log10(Math.max(1e-16, 4 * (band.noiseFloor || 0) * bins / fftSize ** 2));
}

export function spectralPersistence(profile, rate, fftSize) {
  const { segments = [], estimationConfidence } = profile;
  const limits = persistenceLimits;
  const sufficient = segments.length >= limits.minimumSegments &&
    estimationConfidence >= limits.minimumConfidence;
  const bands = (segments[0]?.bands ?? []).map(({ lowHz, highHz }, index) => {
    const samples = segments.map(s => s.bands[index]);
    const floors = samples.map(b => floorDbfs(b, rate, fftSize)).sort((a, b) => a - b);
    const flatness = samples.map(b => b.flatness).sort((a, b) => a - b);
    const floorP10Dbfs = lowerQuantile(floors, .10);
    const flatnessP25 = lowerQuantile(flatness, .25);
    const spreadDb = lowerQuantile(floors, .50) - floorP10Dbfs;
    const candidate = sufficient && floorP10Dbfs >= limits.minimumFloorDbfs &&
      flatnessP25 >= limits.minimumFlatness && spreadDb <= limits.maximumSpreadDb;
    return { lowHz, highHz, floorP10Dbfs, flatnessP25, spreadDb, candidate };
  });
  return { limits, totalSegments: segments.length, sufficient, bands,
    candidate: bands.some(b => b.candidate) };
}

// Keep the original rendering safeguards independent of the listening screen.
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
const MINIMUM_REGION_SCORE = .70;
const MINIMUM_BURST_SCORE = .90;
const MINIMUM_BURST_MS = 12;
const BURST_HIGH_HZ = 3500;
const MINIMUM_BURST_HIGH_DBFS = -30;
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

// Fraction of first-difference energy explained by a two-tap linear predictor.
const BURST_PREDICTION_LIMIT = .65;
function burstPredictability(samples, start, end) {
  let energy = 0, lag1 = 0, lag2 = 0, last = 0, previous = 0;
  for (let i = start; i < end; i++) {
    const value = samples[i] - samples[i - 1];
    energy += value * value;
    lag1 += value * last;
    lag2 += value * previous;
    previous = last;
    last = value;
  }
  if (!energy) return 1;
  const r1 = lag1 / energy, r2 = lag2 / energy;
  return Math.min(1, r1 ** 2 + (r2 - r1 ** 2) ** 2 / Math.max(POWER_FLOOR, 1 - r1 ** 2));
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

// Use the calibrated 2048-point window, growing it for high sample rates.
function burstHighDbfs(samples, start, end, rate, fft) {
  const n = fft.n, re = new Float64Array(n), im = new Float64Array(n);
  for (let i = start; i < end; i++) {
    re[i - start] = samples[i] * Math.min(1, (i - start) / 12, (end - i - 1) / 12);
  }
  fft.transform(re, im);
  let energy = 0;
  for (let i = Math.ceil(BURST_HIGH_HZ * n / rate); i <= n / 2; i++) {
    energy += re[i] ** 2 + im[i] ** 2;
  }
  return 10 * Math.log10(Math.max(1e-18, 2 * energy / n / (end - start)));
}

export function meetsBurstReviewLimits(score, durationMs, highDbfs) {
  return score >= MINIMUM_BURST_SCORE && durationMs >= MINIMUM_BURST_MS &&
    highDbfs >= MINIMUM_BURST_HIGH_DBFS;
}

// One budget per file, never per minute of playback.
export const burstReviewLimit = durationSec => Math.max(1, Math.ceil(durationSec * 400 / 60));

export async function analyzeBursts(audio, options = {}) {
  const limit = burstReviewLimit(audio.duration);
  const bursts = [];
  let fft;
  const settings = burstRepairSettings("weak");
  function accept(event) {
    const regions = event.regions.flatMap(region => {
      if (region.score < MINIMUM_REGION_SCORE) return [];
      const samples = audio.channels[region.channel];
      const evidence = localBurstEvidence(samples, region, audio.sampleRate);
      if (!evidence) return [];
      const { localDifferenceRiseDb: rise, localDifferenceShareRiseDb: share } = evidence;
      const sufficient = region.score >= HIGH_BURST_SCORE && rise >= 6 && share >= 4;
      const pronounced = rise >= 12 && share >= 6;
      if (!sufficient && !pronounced) return [];
      evidence.predictability = burstPredictability(samples, region.start, region.end);
      if (evidence.predictability >= BURST_PREDICTION_LIMIT) return [];
      const preview = denoiseMicroBurstProposal(samples, region, audio.sampleRate, settings);
      return preview.accepted ? [{ ...region, evidence }] : [];
    });
    if (!regions.length) return false;
    const strongest = regions.reduce((best, region) => region.score > best.score ? region : best);
    // Screen the event on one channel. Retain the original vetted repair regions.
    const { start, end, channel, score, evidence } = strongest;
    const durationMs = (end - start) * 1000 / audio.sampleRate;
    const size = Math.max(2048, 2 ** Math.ceil(Math.log2(end - start)));
    if (fft?.n !== size) fft = new SuiteTemFft(size);
    const highDbfs = burstHighDbfs(audio.channels[channel], start, end, audio.sampleRate, fft);
    if (!meetsBurstReviewLimits(score, durationMs, highDbfs)) return false;
    if (bursts.length >= limit) return true;
    Object.assign(evidence, { durationMs, highDbfs });
    bursts.push({
      id: "burst-" + (event.id + 1), timeSec: strongest.timeSec,
      range: timeRange(audio, Math.min(...regions.map(region => region.start)),
        Math.max(...regions.map(region => region.end))),
      confidence: strongest.score, channels: [...new Set(regions.map(region => region.channel))],
      regions, risk: "DRUM_CYMBAL_CONSONANT_OR_DISTORTION",
    });
    return true;
  }
  const result = await analyzeAdaptiveDenoiseMicroBurst(
    audio, { ...noiseDefaults().microBurstRepair, maxEventsPerFile: limit },
    progressFor(options, "microbursts"), accept,
  );
  return { bursts, limit, detectedCount: result.detectedCount, limitReached: result.limitReached };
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
  const microBurst = await analyzeBursts(audio, options);
  const spectralSettings = { ...defaults.spectralDenoise, enabled: true };
  const spectral = options.spectral === false ? null : await analyzeAdaptiveDenoiseSpectral(
    audio, spectralSettings, progressFor(options, "spectralNoise"),
  );
  const clicks = impulse.displayEvents.map((event, i) => ({
    id: "click-" + (i + 1), timeSec: event.timeSec,
    range: timeRange(audio, event.repairStartSample, event.repairEndSample + 1),
    channel: event.channel, confidence: event.confidence, reasons: event.reasons,
    startSample: event.repairStartSample, endSample: event.repairEndSample + 1,
    safeAuto: event.eligibleForAutoRepair && !impulse.candidateLimitReached,
    risk: "MUSICAL_TRANSIENT",
  }));
  const { bursts } = microBurst;
  return {
    clicks: screenClicks(audio, clicks), bursts,
    burstReview: {
      minimumScore: MINIMUM_BURST_SCORE, minimumDurationMs: MINIMUM_BURST_MS,
      highBandStartHz: BURST_HIGH_HZ, minimumHighDbfs: MINIMUM_BURST_HIGH_DBFS,
      maximumPredictabilityExclusive: BURST_PREDICTION_LIMIT,
      detectedCount: microBurst.detectedCount,
      maxEventsPerFile: microBurst.limit,
      reviewCount: bursts.length,
    },
    clicksLimited: impulse.candidateLimitReached, burstsLimited: microBurst.limitReached,
    spectral: !spectral ? { status: "unavailable", reason: "disabled" } : {
      status: spectral.mode === "bypass" && !spectral.segmentCount ? "unavailable" : "measured",
      mode: spectral.mode, bypassReason: spectral.mode === "bypass" ? spectral.bypassReason : null,
      globalScore: spectral.globalScore, maxSegmentScore: spectral.maxSegmentScore,
      eligibleFramePercent: spectral.eligibleFramePercent, primaryBands: spectral.primaryBands,
      estimationConfidence: spectral.estimationConfidence, riskCurve: spectral.riskCurve,
      persistence: spectralPersistence(spectral, audio.sampleRate, spectralSettings.fftSize),
      segments: spectral.segments?.map(({ startSec, endSec, score, recommendedBypass, primaryBands }) =>
        ({ startSec, endSec, score, recommendedBypass, primaryBands })) ?? [],
      risk: "MUSICAL_HIGH_FREQUENCY_TEXTURE" },
  };
}
