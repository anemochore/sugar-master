import { cooperate, sampleRange, timeRange, withChannels } from "../core/audio.js";
import { clamp, floorDb, gain, mean, quantile } from "../core/math.js";
import { biquad } from "../core/meters.js";
import {
  compressorFindAutoThreshold, compressorMovingAverage, makeBiquadHighPass, suiteTemPeakingCoeffs,
} from "../../vendor/ems-compressor.js";
import {
  analyzeAdaptiveDenoiseSpectral, denoiseHermiteProposal, denoiseMicroBurstProposal,
  renderAdaptiveDenoiseSpectral,
} from "../../vendor/ems-repair.js";
import { noiseDefaults, progressFor, screenSpectralProfile } from "../analyzers/noise.js";

export const STRENGTH = { weak: .5, medium: .75, strong: 1 };
const EPSILON = 1e-12;

export function ramp(i, n, length) {
  if (length <= 0) return 1;
  return .5 - .5 * Math.cos(Math.PI * clamp(Math.min(i, n - 1 - i) / length, 0, 1));
}

export function interpolateDb(curve, sample, hop) {
  const x = sample / hop, lo = Math.min(curve.length - 1, Math.floor(x)), hi = Math.min(curve.length - 1, lo + 1);
  return curve[lo] + (curve[hi] - curve[lo]) * (x - Math.floor(x));
}

export async function uniformGain(audio, channels, amount, options) {
  if (Math.abs(amount) < EPSILON) return false;
  const factor = gain(amount);
  for (const channel of channels) for (let i = 0; i < audio.length; i++) {
    channel[i] *= factor;
    if (i && i % 524288 === 0) await cooperate(options, "gain", i / audio.length);
  }
  return true;
}

export async function applyCurve(audio, channels, range, curve, hopSec, fadeSec, options) {
  const { start, end } = sampleRange(audio, range);
  const fade = Math.min(Math.floor((end - start) / 3), Math.round(audio.sampleRate * fadeSec));
  const hop = Math.max(1, Math.round(hopSec * audio.sampleRate));
  let maxBoostDb = 0, maxCutDb = 0, changed = false;
  for (let i = start; i < end; i++) {
    const amount = interpolateDb(curve, i, hop) * ramp(i - start, end - start, fade);
    if (Math.abs(amount) > EPSILON) {
      const g = gain(amount);
      for (const channel of channels) channel[i] *= g;
      maxBoostDb = Math.max(maxBoostDb, amount); maxCutDb = Math.min(maxCutDb, amount);
      changed = true;
    }
    if (i > start && (i - start) % 262144 === 0) await cooperate(options, "gainCurve", (i - start) / (end - start));
  }
  return { applied: changed, actualRange: timeRange(audio, start, end), rampSamples: fade,
    maximumBoostDb: maxBoostDb, maximumCutDb: maxCutDb };
}

function bell(rate, frequency, q, gainDb) {
  return suiteTemPeakingCoeffs(rate, frequency, q, gainDb);
}

function localFilters(audio, op) {
  const p = op.parameters, amount = STRENGTH[op.strength];
  if (op.type === "subsonic") {
    const cutoffHz = 20 + 10 * clamp((p.subToBassDb + 18) / 14, 0, 1) * amount;
    return [{ cutoffHz, coefficients: makeBiquadHighPass(audio.sampleRate, cutoffHz, Math.SQRT1_2) }];
  }
  if (op.type === "residual_eq") return p.bands.map(b => ({ frequencyHz: b.freq, q: b.q, gainDb: b.gain * amount,
    coefficients: bell(audio.sampleRate, b.freq, b.q, b.gain * amount) }));
  if (op.type === "equalizer") {
    const frequencyHz = Math.sqrt(p.lowHz * p.highHz), q = clamp(frequencyHz / (p.highHz - p.lowHz), .25, 3);
    return [{ frequencyHz, q, gainDb: p.gainDb, coefficients: bell(audio.sampleRate, frequencyHz, q, p.gainDb) }];
  }
  const estimates = p.bands.filter(b => b.afterDbfs > -62 && b.highHz < audio.sampleRate / 2);
  if (!estimates.length) return [];
  const lo = Math.min(...estimates.map(x => x.lowHz)), hi = Math.max(...estimates.map(x => x.highHz));
  const frequencyHz = Math.sqrt(lo * hi), q = clamp(frequencyHz / (hi - lo), .25, 4);
  const contrast = quantile(estimates.map(b => b.changeDb - p.levelChangeDb), .5);
  const gainDb = clamp(-contrast * .25, -2 * amount, 2 * amount);
  return Math.abs(gainDb) < .2 ? [] : [{ frequencyHz, q, gainDb,
    coefficients: bell(audio.sampleRate, frequencyHz, q, gainDb) }];
}

export async function applyFilters(audio, channels, op, options) {
  const filters = localFilters(audio, op);
  if (!filters.length) return { applied: false, reason: "NO_SAFE_EQ_RESPONSE" };
  const { start, end } = sampleRange(audio, op.range);
  const local = op.scope === "local";
  const lead = local ? Math.max(0, start - Math.round(audio.sampleRate * .25)) : start;
  const fade = local ? Math.min(Math.round(audio.sampleRate * .05), Math.floor((end - start) / 3)) : 0;
  for (const channel of channels) {
    const history = filters.map(filter => biquad(filter.coefficients));
    for (let i = lead; i < end; i++) {
      const dry = channel[i];
      let wet = dry;
      for (const process of history) wet = process(wet);
      if (i >= start) channel[i] = dry + (wet - dry) * ramp(i - start, end - start, fade);
      if (i > lead && (i - lead) % 262144 === 0) await cooperate(options, "filters", (i - lead) / (end - lead));
    }
  }
  return { applied: true, actualRange: timeRange(audio, start, end), rampSamples: fade, filters };
}

export function applyClick(audio, channels, op) {
  const { start, end } = sampleRange(audio, op.range), channel = channels[op.parameters.channel];
  if (!channel) return { applied: false, reason: "CHANNEL_UNAVAILABLE" };
  const proposal = denoiseHermiteProposal(channel, start, end - 1, audio.sampleRate);
  if (!proposal.accepted) return { applied: false, reason: proposal.reason };
  const blend = { weak: .85, medium: .95, strong: 1 }[op.strength];
  for (let i = start; i < end; i++) channel[i] += blend * (proposal.values[i - start] - channel[i]);
  return { applied: true, actualRange: timeRange(audio, start, end),
    blend, differenceRms: proposal.diffRms * blend, beforeBoundary: proposal.beforeBoundary,
    afterBoundary: proposal.afterBoundary, channel: op.parameters.channel };
}

export function applyBurst(audio, channels, op) {
  const { start, end } = sampleRange(audio, op.range);
  const defaults = noiseDefaults().microBurstRepair;
  const reductionDb = 4.5 * STRENGTH[op.strength];
  const settings = { ...defaults, maxReductionDb: reductionDb, tailReductionDb: reductionDb,
    localizedSpectralMaxReductionDb: Math.min(reductionDb, 3) };
  const details = [], rejected = [];
  for (const region of op.parameters.regions) {
    const channel = channels[region.channel];
    if (!channel) continue;
    const result = denoiseMicroBurstProposal(channel, region, audio.sampleRate, settings);
    if (!result.accepted) { rejected.push(result.reason); continue; }
    const from = Math.max(start, result.start), to = Math.min(end, result.end + 1);
    if (from >= to) continue;
    const fade = Math.min(Math.round(audio.sampleRate * .002), Math.floor((to - from) / 3));
    for (let i = from; i < to; i++) {
      channel[i] += (result.values[i - result.start] - channel[i]) * ramp(i - from, to - from, fade);
    }
    details.push({ channel: region.channel, ...timeRange(audio, from, to), startSample: from, endSample: to,
      rampSamples: fade, renderedMaxReductionDb: result.maxReductionDb });
  }
  return details.length ? { applied: true, rejected, regions: details, requestedMaxReductionDb: reductionDb,
    actualRange: timeRange(audio, Math.min(...details.map(d => d.startSample)), Math.max(...details.map(d => d.endSample))) } :
    { applied: false, reason: rejected[0] ?? "NO_SAFE_BURST_REPAIR" };
}

export async function applySpectral(audio, channels, op, options) {
  const work = withChannels(audio, channels);
  const settings = { ...noiseDefaults().spectralDenoise, enabled: true, maxReductionDb: 3 * STRENGTH[op.strength] };
  const profile = screenSpectralProfile(await analyzeAdaptiveDenoiseSpectral(
    work, settings, progressFor(options, "denoiseAnalysis"),
  ), audio.sampleRate, settings.fftSize);
  if (profile.recommendedBypass) return { applied: false, reason: profile.bypassReason || "MUSICAL_PROTECTION" };
  const result = await renderAdaptiveDenoiseSpectral(work, profile, settings, progressFor(options, "denoiseRender"));
  if (result.maxReductionDb < 1e-3) return { applied: false, reason: "NO_AUDIBLE_REDUCTION" };
  channels.splice(0, channels.length, ...result.audio.channels);
  return { applied: true, actualRange: op.range, maximumReductionDb: result.maxReductionDb,
    averageReductionDb: result.averageReductionDb, activeFramePercent: result.activeFramePercent,
    reductionTimeline: result.displayReductionEnvelope };
}

export async function applyCompressor(audio, channels, op, options) {
  const rate = audio.sampleRate, hopSec = .01, hop = Math.round(hopSec * rate);
  const count = Math.ceil(audio.length / hop);
  const power = new Array(count).fill(0), peaks = new Array(count).fill(0);
  const amount = STRENGTH[op.strength];
  const cfg = { hopSec, detectorSec: .03, sidechainHpfHz: 85, ratio: 1.5, gateDb: -54,
    attackMs: 30, releaseMs: 200, kneeDb: 6, targetAverageGrDb: amount, maxReductionDb: amount * 2.5 };
  for (const channel of channels) {
    const hp = biquad(makeBiquadHighPass(rate, cfg.sidechainHpfHz, .7071));
    for (let block = 0; block < count; block++) {
      const start = block * hop, end = Math.min(start + hop, audio.length);
      let energy = 0;
      for (let i = start; i < end; i++) {
        const x = hp(channel[i]);
        energy += x * x; peaks[block] = Math.max(peaks[block], Math.abs(x));
      }
      power[block] += energy / ((end - start) * channels.length);
      if (block && block % 512 === 0) await cooperate(options, "compressor", block / count);
    }
  }
  const radius = Math.max(1, Math.round(cfg.detectorSec / cfg.hopSec / 2));
  const detector = compressorMovingAverage(power, radius).map((p, i) => Math.max(floorDb(p), floorDb(peaks[i] ** 2) - 6));
  const { thresholdDb, reductionDb } = compressorFindAutoThreshold(detector, cfg);
  const curve = reductionDb.map(x => -x);
  const result = await applyCurve(audio, channels, op.range, curve, hopSec, 0, options);
  return { ...result, thresholdDb, averageReductionDb: mean(reductionDb), gainCurveDb: curve, settings: cfg, makeupGainDb: 0 };
}

export async function applyStereo(audio, channels, op, options) {
  if (channels.length !== 2) return { applied: false, reason: "STEREO_REQUIRED" };
  const amount = STRENGTH[op.strength];
  const [left, right] = channels, cutoffHz = op.parameters.cutoffHz;
  const hp = cutoffHz ? biquad(makeBiquadHighPass(audio.sampleRate, cutoffHz, Math.SQRT1_2)) : null;
  const scale = op.parameters.scale ?? 1;
  for (let i = 0; i < audio.length; i++) {
    const mid = (left[i] + right[i]) / 2, side = (left[i] - right[i]) / 2;
    const target = hp ? hp(side) : side * scale;
    const adjusted = side + (target - side) * (hp ? amount : 1);
    left[i] = mid + adjusted; right[i] = mid - adjusted;
    if (i && i % 262144 === 0) await cooperate(options, "stereoProcessing", i / audio.length);
  }
  return { applied: true, actualRange: op.range, cutoffHz: cutoffHz ?? null, scale, effectAmount: hp ? amount : 1 };
}
