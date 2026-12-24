import { analyzeEnvelope, computeShapedGainForBatch } from "../../vendor/ems-leveler.js";
import { checkpoint } from "../core/audio.js";
import { clamp, mean, quantile } from "../core/math.js";

const WINDOW = { windowSec: .05, hopSec: .025 };
const SHAPE = {
  preMaxCutDb: 8, preMaxBoostDb: 6, spikeSec: .15, spikeToleranceDb: 1.5,
  medianSec: .20, smoothSec: .65, slewDbSec: 1.5, shapeMaxCutDb: 2.5,
  shapeMaxBoostDb: 1.5, postCeilingOn: true, postCeilingMarginDb: 1,
  postCompressPct: 25, postMaxCutDb: .8, postSmoothSec: .16,
};
export const LEVELER_STRENGTH = Object.freeze({ weak: .35, medium: .60, strong: 1 });

function summarizeCurve(audio, times, curve, envelope, hop) {
  const result = [];
  const width = Math.ceil(.25 / hop), merge = Math.ceil(.15 / hop);
  for (let i = 0; i < curve.length;) {
    if (Math.abs(curve[i]) < .5 || envelope[i] < -48) { i++; continue; }
    const start = i, sign = Math.sign(curve[i]);
    let last = i++;
    while (i <= last + merge + 1 && i < curve.length) {
      if (Math.sign(curve[i]) !== sign || envelope[i] < -48) break;
      if (Math.abs(curve[i]) >= .5) last = i;
      i++;
    }
    if (last - start + 1 < width) continue;
    const part = curve.slice(start, last + 1);
    const startSec = times[start], endSec = Math.min(audio.duration, times[last] + hop);
    result.push({ id: "leveler-" + (result.length + 1), range: { startSec, endSec },
      durationSec: endSec - startSec, averageGainDb: mean(part), maxBoostDb: part.reduce((a, b) => Math.max(a, b), 0),
      maxCutDb: part.reduce((a, b) => Math.min(a, b), 0), fractionOfTrack: (endSec - startSec) / audio.duration,
      requiresListening: true });
  }
  return result;
}

export function levelerCandidateEvidence(leveler, segment, discontinuities) {
  const { startSec, endSec } = segment.range;
  const contextSec = .75, gapSec = .125, spectralGuardSec = .25;
  const overlapsSpectralChange = discontinuities.some(event => {
    if (event.anomalyLevel !== "high") return false;
    const affected = event.affectedRange ?? event.rangeSuggestion?.range;
    const changeStart = Math.min(event.timeSec - spectralGuardSec, affected?.startSec ?? event.timeSec);
    const changeEnd = Math.max(event.timeSec + spectralGuardSec, affected?.endSec ?? event.timeSec);
    return startSec < changeEnd && endSec > changeStart;
  });
  if (overlapsSpectralChange) return null;

  const { envelopeDb, hopSec } = leveler;
  const firstFrame = seconds => Math.ceil(seconds / hopSec - 1e-9);
  const from = firstFrame(startSec - gapSec - contextSec);
  const to = firstFrame(endSec + gapSec + contextSec);
  if (from < 0 || to > envelopeDb.length) return null;

  const left = envelopeDb.slice(from, firstFrame(startSec - gapSec));
  const right = envelopeDb.slice(firstFrame(endSec + gapSec), to);
  const beforeDb = quantile(left, .5), afterDb = quantile(right, .5);
  const insideDb = quantile(envelopeDb.slice(firstFrame(startSec), firstFrame(endSec)), .5);
  const spread = values => quantile(values, .75) - quantile(values, .25);
  if (beforeDb === null || afterDb === null || insideDb === null ||
      Math.min(beforeDb, afterDb) < -48 || Math.abs(beforeDb - afterDb) > 2 ||
      Math.max(spread(left), spread(right)) > 2.5) return null;

  const correctionDirection = Math.sign(segment.averageGainDb);
  const contrastDb = Math.min(
    correctionDirection * (beforeDb - insideDb),
    correctionDirection * (afterDb - insideDb),
  );
  return contrastDb >= 3 ? { beforeDb, insideDb, afterDb, contrastDb } : null;
}

export async function analyzeLeveler(audio, options = {}) {
  const frames = await analyzeEnvelope(audio, WINDOW, value => checkpoint(options, "envelope", value));
  const active = frames.envDb.filter(x => x > -48);
  const targetDb = quantile(active, .5);
  const base = { ...WINDOW, targetDb };
  const rawGainDb = frames.envDb.map(db => targetDb === null ? 0 : clamp(targetDb - db, -60, 60));
  const shapedGainDb = targetDb === null ? rawGainDb :
    computeShapedGainForBatch(frames, rawGainDb, base, { ...SHAPE, shapeAmountPct: 100 });
  const curves = {}, segments = {};
  for (const [key, amount] of Object.entries(LEVELER_STRENGTH)) {
    curves[key] = shapedGainDb.map(value => value * amount);
    segments[key] = summarizeCurve(audio, frames.times, curves[key], frames.envDb, WINDOW.hopSec);
  }
  return { ...base, hopSec: Math.round(WINDOW.hopSec * audio.sampleRate) / audio.sampleRate, shape: SHAPE,
    times: frames.times, envelopeDb: frames.envDb,
    rawGainDb, curves, segments, summaryThresholdDb: .5, risk: "INTENTIONAL_MUSICAL_DYNAMICS" };
}
