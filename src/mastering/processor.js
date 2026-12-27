import { analyzeDynamicEq, renderDynamicEq } from "../analyzers/deq.js";
import { assertFinite, checkpoint, cooperate, withChannels } from "../core/audio.js";
import { clamp, gain } from "../core/math.js";
import { loudness, truePeak } from "../core/meters.js";
import { assertPlan } from "./plan.js";
import {
  applyBurst, applyClick, applyCompressor, applyCurve, applyFilters, applySpectral, applyStereo,
  uniformGain,
} from "./dsp.js";

async function normalize(audio, channels, op, options, limiter) {
  const input = withChannels(audio, channels);
  const p = op.parameters;
  const current = (await loudness(input, options)).integratedLufs;
  const peak = await truePeak(input, options);
  if (peak === null) return { applied: false, reason: "SILENT_AUDIO" };
  const desired = current !== null && p.targetLufs !== null ? p.targetLufs - current : Math.min(0, p.ceilingDbtp - peak);
  const overload = limiter && desired > p.ceilingDbtp - peak ? limiter.parameters.maxReductionDb : 0;
  const amount = Math.min(clamp(desired, -12, 12), p.ceilingDbtp - peak + overload);
  const applied = await uniformGain(audio, channels, amount, options);
  return { applied, actualRange: applied ? op.range : null, gainDb: amount, requestedGainDb: desired,
    inputLufs: current, inputTruePeakDbtp: peak, peakLimited: amount < desired - .1,
    reason: applied ? null : "ALREADY_AT_TARGET" };
}

async function limiter(audio, channels, op, options) {
  const input = withChannels(audio, channels), peak = await truePeak(input, options);
  const { ceilingDbtp, maxReductionDb } = op.parameters;
  if (peak === null || peak <= ceilingDbtp) return { applied: false, reason: "PEAK_ALREADY_WITHIN_CEILING" };
  const threshold = gain(ceilingDbtp), minimum = gain(-maxReductionDb), scale = channels.length;
  let maxReduction = 0;
  for (let i = 0; i < audio.length; i++) {
    const samplePeak = Math.max(Math.abs(channels[0][i]), scale === 2 ? Math.abs(channels[1][i]) : 0);
    if (samplePeak > threshold) {
      const g = Math.max(minimum, threshold / samplePeak);
      for (const channel of channels) channel[i] *= g;
      maxReduction = Math.max(maxReduction, -20 * Math.log10(g));
    }
    if (i && i % 524288 === 0) await cooperate(options, "limiter", i / audio.length);
  }
  const limitedPeak = await truePeak(input, options);
  const safetyGainDb = clamp(ceilingDbtp - (limitedPeak ?? ceilingDbtp), -Math.max(0, maxReductionDb - maxReduction), 0);
  const trimmed = await uniformGain(audio, channels, safetyGainDb, options);
  return { applied: maxReduction > 0 || trimmed, actualRange: op.range, maxReductionDb: maxReduction,
    safetyGainDb, postLimitTruePeakDbtp: limitedPeak === null ? null : limitedPeak + safetyGainDb,
    makeupGainDb: 0, method: "sample-peak clamp and bounded true-peak safety attenuation" };
}

export async function applyMastering(audio, plan, options = {}) {
  assertPlan(audio, plan);
  checkpoint(options, "processing", 0);
  if (!plan.operations.length) return { audio, appliedOperations: [] };
  // The EQ renderer already creates its own output buffers.
  let channels = plan.operations[0].type === "dynamic_eq"
    ? audio.channels : audio.channels.map(channel => channel.slice());
  const operations = [];
  const limit = plan.operations.find(x => x.type === "limiter");
  for (const [i, op] of plan.operations.entries()) {
    checkpoint(options, "processing", i / plan.operations.length);
    let result;
    switch (op.type) {
      case "declick": result = applyClick(audio, channels, op); break;
      case "microburst": result = applyBurst(audio, channels, op); break;
      case "dynamic_eq": {
        const input = operations.some(x => x.applied) ? withChannels(audio, channels) : audio;
        const { method } = op.parameters;
        const stats = (await analyzeDynamicEq(input, options)).methods[method];
        if (!stats.range) {
          if (channels === audio.channels) channels = audio.channels.map(channel => channel.slice());
          result = { applied: false };
          break;
        }
        channels = [...(await renderDynamicEq(input, op.range, options, method)).channels];
        result = { applied: true, actualRange: op.range, method, averageReductionDb: stats.averageReductionDb,
          maximumReductionDb: stats.maximumReductionDb, activePercent: stats.activePercent };
        break;
      }
      case "spectral_denoise": result = await applySpectral(audio, channels, op, options); break;
      case "equalizer": case "residual_eq": case "subsonic": case "local_spectral_correction":
        result = await applyFilters(audio, channels, op, options); break;
      case "leveler": {
        const curve = plan.levelerCurve.curves[op.strength], hopSec = plan.levelerCurve.hopSec;
        result = await applyCurve(audio, channels, op.range, curve, hopSec, .12, options);
        result = { ...result, gainCurveKey: op.strength, gainCurveHopSec: hopSec };
        break;
      }
      case "compressor": result = await applyCompressor(audio, channels, op, options); break;
      case "bass_mono": case "stereo_width": result = await applyStereo(audio, channels, op, options); break;
      case "normalize": result = await normalize(audio, channels, op, options, limit); break;
      case "limiter": result = await limiter(audio, channels, op, options); break;
      default: throw new RangeError("Unimplemented operation: " + op.type);
    }
    const { applied, actualRange, reason, ...actualSettings } = result;
    operations.push({ id: op.id, type: op.type, findingIds: op.findingIds, requestedRange: op.range,
      actualRange: applied ? actualRange : null, strength: op.strength, requestedSettings: op.parameters,
      actualSettings, applied, reason: reason ?? (applied ? null : "NO_CHANGE") });
  }
  checkpoint(options, "processing", 1);
  if (!operations.some(item => item.applied)) return { audio, appliedOperations: operations };
  const result = withChannels(audio, channels);
  assertFinite(result);
  return { audio: result, appliedOperations: operations };
}
