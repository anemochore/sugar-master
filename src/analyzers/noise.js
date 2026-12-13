import {
  adaptiveDenoiseDefaultConfig,
  analyzeAdaptiveDenoiseImpulse,
  analyzeAdaptiveDenoiseMicroBurst,
  analyzeAdaptiveDenoiseSpectral,
} from "../../vendor/ems-repair.js";
import { checkpoint, timeRange } from "../core/audio.js";

export const noiseDefaults = () => adaptiveDenoiseDefaultConfig();
export const progressFor = (options, stage) => value => checkpoint(options, stage, value);

export function screenSpectralProfile(profile, rate, fftSize) {
  if (profile.recommendedBypass) return profile;
  // EMS stores a per-bin floor on its unnormalized square-root Hann FFT.
  // Require measurable broadband residual power before trusting a large ratio.
  const segments = profile.segments.map(segment => ({
    ...segment,
    bands: segment.bands.map(band => {
      const bins = Math.max(1, Math.round((band.highHz - band.lowHz) * fftSize / rate));
      const normalizedPower = 4 * band.noiseFloor * bins / fftSize ** 2;
      return normalizedPower >= 10 ** (-68 / 10) && band.flatness >= .12 ? band :
        { ...band, score: 0, noiseFloor: 0 };
    }),
  }));
  const active = segments.filter(segment => segment.bands.some(band => band.score >= .2)).length;
  const bypass = active < Math.max(2, Math.ceil(segments.length / 5));
  return { ...profile, segments, recommendedBypass: bypass,
    bypassReason: bypass ? "inadequate-broadband-residual-power" : profile.bypassReason };
}

export async function analyzeNoise(audio, options = {}) {
  const defaults = noiseDefaults();
  const impulse = await analyzeAdaptiveDenoiseImpulse(audio, defaults.impulseRepair, progressFor(options, "clicks"));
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
  const minimumBurstScore = 0.95;
  const reviewable = microBurst.repairCandidates.filter(event => event.score >= minimumBurstScore);
  const bursts = reviewable.map((event, i) => ({
    id: "burst-" + (i + 1), timeSec: event.timeSec,
    range: timeRange(audio, event.start, event.end),
    confidence: event.score, channels: event.channels, regions: event.regions,
    risk: "DRUM_CYMBAL_CONSONANT_OR_DISTORTION",
  }));
  return {
    clicks, bursts,
    burstReview: {
      minimumScore: minimumBurstScore,
      detectedCount: microBurst.repairCandidates.length,
      reviewCount: bursts.length,
    },
    clicksLimited: impulse.candidateLimitReached, burstsLimited: microBurst.limitReached,
    spectral: { status: spectral.mode === "bypass" && !spectral.segmentCount ? "unavailable" : "measured",
      mode: spectral.mode, recommendedBypass: spectral.recommendedBypass, bypassReason: spectral.bypassReason,
      globalScore: spectral.globalScore, maxSegmentScore: spectral.maxSegmentScore,
      eligibleFramePercent: spectral.eligibleFramePercent, primaryBands: spectral.primaryBands,
      estimationConfidence: spectral.estimationConfidence, riskCurve: spectral.riskCurve,
      segments: spectral.segments?.map(({ startSec, endSec, score, recommendedBypass, primaryBands }) =>
        ({ startSec, endSec, score, recommendedBypass, primaryBands })) ?? [],
      risk: "MUSICAL_HIGH_FREQUENCY_TEXTURE" },
  };
}
