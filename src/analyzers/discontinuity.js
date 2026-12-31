// Port of the local audio_discontinuity.py spectral-step implementation.
import { cooperate } from "../core/audio.js";
import { clamp, floorDb, quantile, robustLimit, runs, sortedQuantile } from "../core/math.js";

const sum = values => values.reduce((a, b) => a + b, 0);
export const TONE_REVIEW_SCORE = 5;
export const LOCAL_EQ_MIN_DBFS = -62;
export const LOCAL_EQ_MAX_GAIN_DB = 2;
export const STEP_MIN_CHANGE_DB = 6;

export function localEqTargets(event, sampleRate) {
  const step = event.spectralStep;
  if (!step) return [];
  return event.detailBands.filter(band => band.lowHz < step.highHz && band.highHz > step.lowHz &&
    band.highHz < sampleRate / 2 && band.afterDbfs > LOCAL_EQ_MIN_DBFS &&
    Math.sign(band.changeDb) === Math.sign(step.medianChangeDb));
}

export const hasToneChange = event => event.rawScore > 0;
const TIMESCALES = [.4, .8];
const SPATIAL = ["width", "balanceDb", "correlation"];

function summaries(values, span) {
  const windows = [];
  for (let i = 0; i <= values.length - span; i++) {
    const sorted = values.slice(i, i + span);
    if (!sorted.every(Number.isFinite)) { windows.push(null); continue; }
    sorted.sort((a, b) => a - b);
    windows.push([sortedQuantile(sorted, .5), sortedQuantile(sorted, .9) - sortedQuantile(sorted, .1)]);
  }
  return Array.from({ length: values.length - 2 * span + 1 }, (_, i) => {
    const b = windows[i], a = windows[i + span];
    return b && a ? { a: a[0], b: b[0], d: a[0] - b[0], spread: Math.max(a[1], b[1]) } : null;
  });
}

function outlier(series, times, active, minimum, sensitivity, cap = Infinity) {
  const magnitude = series.map((s, i) => s && active(i) ? Math.abs(s.d) : NaN);
  const global = robustLimit(magnitude);
  const scores = new Float64Array(series.length);
  let left = 0, right = 0;
  for (let start = 0; start < times.length;) {
    let end = start + 1;
    while (end < times.length && Math.floor(times[end] / 4) === Math.floor(times[start] / 4)) end++;
    while (times[left] < times[start] - 12) left++;
    while (right < times.length && times[right] < times[end - 1] + 12) right++;
    const neighbors = magnitude.slice(left, start).concat(magnitude.slice(end, right));
    const baseline = Math.max(minimum, global, robustLimit(neighbors)) / sensitivity;
    for (let i = start; i < end; i++) {
      if (Number.isFinite(magnitude[i])) scores[i] = Math.min(magnitude[i], cap) / Math.max(baseline, 1.45 * series[i].spread);
    }
    start = end;
  }
  return scores;
}

function scanScale(shared, window, sensitivity) {
  const { frames, hopSec, octave } = shared;
  const span = Math.max(2, Math.round(window / hopSec));
  if (frames.length < 2 * span) return [];
  const levels = frames.map(frame => floorDb(frame.level));
  const floor = Math.max(-65, quantile(levels, .9) - 42);
  const level = summaries(levels, span);
  const times = level.map((_, i) => frames[i + span - 1].time + hopSec / 2);
  const audible = i => Math.min(level[i].a, level[i].b) >= floor;
  const levelScore = outlier(level, times, audible, 4, sensitivity);
  const spatial = SPATIAL.map((_, k) => summaries(frames.map(f => f.spatial[k]), span));
  const spatialScore = [.13, 2.5, .26].map((min, k) => outlier(spatial[k], times, audible, min, sensitivity));
  const display = frames[0].display.map((_, k) => summaries(frames.map(f => floorDb(f.display[k])), span));
  const band = octave.map((_, k) => {
    const db = frames.map(f => floorDb(f.bands[k]));
    const raw = summaries(db, span);
    const shape = summaries(db.map((value, i) => value - levels[i]), span);
    const active = i => audible(i) && Math.max(raw[i].a, raw[i].b) >= floor - 15 &&
      Math.max(shape[i].a, shape[i].b) >= -36;
    const score = outlier(shape, times, active, 5, sensitivity, 20);
    return { raw, shape, active, score };
  });
  const hits = [];
  for (let i = 0; i < times.length; i++) {
    const changes = [];
    let activeCount = 0, broadCount = 0, broadSum = 0, peak = 0, adjacent = 0;
    let previousBand = -2, previousDirection = 0;
    for (const [k, item] of band.entries()) {
      if (!item.active(i)) continue;
      activeCount++;
      const score = item.score[i], { d, a, b } = item.raw[i];
      if (score >= .8) broadCount++;
      broadSum += Math.min(score, 5);
      if (d * item.shape[i].d <= 0 || Math.abs(d) < 3) continue;
      peak = Math.max(peak, score);
      if (score < 1) continue;
      const direction = Math.sign(d);
      if (previousBand === k - 1 && previousDirection === direction) adjacent++;
      previousBand = k; previousDirection = direction;
      changes.push({ lowHz: octave[k][1], highHz: octave[k][2], changeDb: d,
        beforeDbfs: b, afterDbfs: a, relativeScore: score });
    }
    const shape = activeCount >= 5 && broadCount >= 4 ? broadSum / activeCount : 0;
    const spatialPeak = Math.max(...spatialScore.map(x => x[i]));
    const families = [Math.max(shape, peak * (1 + .08 * Math.min(adjacent, 5))), levelScore[i], spatialPeak];
    const score = Math.max(...families) + .65 * Math.max(0, families.filter(x => x >= 1).length - 1);
    const types = [];
    if (changes.some(x => x.changeDb < 0)) types.push("spectral_drop");
    if (changes.some(x => x.changeDb > 0)) types.push("spectral_rise");
    if (shape >= 1) types.push("spectral_shape");
    if (levelScore[i] >= 1) types.push("level");
    SPATIAL.forEach((key, k) => { if (spatialScore[k][i] >= 1) types.push(key); });
    if (types.length && score >= 1) hits.push({
      timeSec: times[i], window, score, types, changes, levelChangeDb: level[i].d,
      displayChangesDb: display.map(column => column[i].d),
      stereoChange: Object.fromEntries(SPATIAL.map((key, k) => [key, spatial[k][i]?.d ?? null])),
    });
  }
  return hits;
}

function estimateListeningRange(near, before, after, active, delta, octave, step, time, duration) {
  const reference = [], changed = [];
  for (const [i, [, lowHz, highHz]] of octave.entries()) {
    if (!active[i]) continue;
    if (lowHz >= step.lowHz && highHz <= step.highHz) changed.push(i);
    else if (Math.abs(delta[i]) <= 4) reference.push(i);
  }
  if (reference.length < 2 || changed.length < 3) return null;
  const direction = Math.sign(step.medianChangeDb);
  const threshold = Math.max(3, Math.abs(step.medianChangeDb) * .5);
  const windowSec = .5, maxWindows = 24;
  const baselinePower = sum(after.map(db => 10 ** (db / 10)));
  let matchedWindows = 0, endSec = time, stopReason = "scan_limit";
  for (let n = 0; n < maxWindows; n++) {
    const from = .15 + n * windowSec, to = from + windowSec;
    if (time + to > duration) {
      stopReason = "track_end";
      break;
    }
    const next = n === 0 ? after : near(from, to);
    const audible = next && sum(next.map(db => 10 ** (db / 10))) >= baselinePower * .01;
    if (!audible) {
      stopReason = "insufficient_signal";
      break;
    }
    const drift = quantile(reference.map(i => next[i] - before[i]), .5);
    const agreement = changed.filter(i => direction * (next[i] - before[i] - drift) >= threshold).length;
    if (agreement < Math.ceil(changed.length * .6)) {
      stopReason = "contrast_not_confirmed";
      break;
    }
    matchedWindows++;
    endSec = time + to;
  }
  if (matchedWindows < 2) return null;
  return { range: { startSec: time, endSec }, windowSec, matchedWindows, stopReason };
}

function spectralStep(shared, time, duration) {
  const { frames, hopSec, octave } = shared;
  const near = (from, to) => {
    const i = Math.max(0, Math.ceil((time + from - frames[0].time) / hopSec - 1e-9));
    const end = Math.min(frames.length, Math.ceil((time + to - frames[0].time) / hopSec - 1e-9));
    if (end - i < Math.round(.4 / hopSec)) return null;
    const part = frames.slice(i, end);
    return octave.map((_, k) => quantile(part.map(f => floorDb(f.bands[k])), .5));
  };
  const before = near(-.65, -.15), after = near(.15, .65);
  if (!before || !after) return null;
  const p = before.map(db => 10 ** (db / 10)), q = after.map(db => 10 ** (db / 10));
  const total = Math.max(sum(p), sum(q));
  const active = before.map((x, i) => Math.max(x, after[i]) >= Math.max(-65, floorDb(total) - 46));
  const delta = after.map((x, i) => x - before[i]);
  const retained = sum(delta.map((d, i) => active[i] && Math.abs(d) <= 4 ? Math.min(p[i], q[i]) : 0)) / total;
  if (retained < .08) return null;
  let best = null;
  for (const sign of [-1, 1]) {
    for (const [a, b] of runs(delta.map((d, i) => active[i] && d * sign >= STEP_MIN_CHANGE_DB && d * sign <= 30))) {
      const lowHz = octave[a][1], highHz = octave[b - 1][2], octaves = Math.log2(highHz / lowHz);
      const contrast = quantile(delta.slice(a, b).map(d => sign * d), .5);
      const score = 10 * clamp((octaves - 2) / 2.5, 0, 1) ** 2 * clamp((contrast - STEP_MIN_CHANGE_DB) / 10, 0, 1) *
        Math.min(1, retained / .25);
      if (score > (best?.score ?? 0)) best = { score, direction: sign < 0 ? "drop" : "rise",
        lowHz, highHz, octaves, medianChangeDb: sign * contrast, retainedEnergyRatio: retained };
    }
  }
  if (!best) return null;
  const rangeSuggestion = best.score >= TONE_REVIEW_SCORE
    ? estimateListeningRange(near, before, after, active, delta, octave, best, time, duration)
    : null;
  return { step: best, rangeSuggestion };
}

const related = (a, b) => a.types.some(t => b.types.includes(t));

export async function analyzeDiscontinuity(shared, audio, config, options = {}) {
  const sensitivity = options.sensitivity ?? 1;
  if (!(Number.isFinite(sensitivity) && sensitivity > 0 && sensitivity <= 10)) throw new RangeError("Invalid sensitivity");
  const hits = [];
  for (const window of TIMESCALES) {
    hits.push(...scanScale(shared, window, sensitivity));
    await cooperate(options, "discontinuity", window / .8);
  }
  hits.sort((a, b) => a.timeSec - b.timeSec || a.window - b.window);
  const groups = [];
  for (const hit of hits) {
    const group = groups.at(-1), last = group?.at(-1);
    if (!last || hit.timeSec - last.timeSec > .3 || (hit.timeSec - last.timeSec > .15 && !related(hit, last))) groups.push([hit]);
    else group.push(hit);
  }
  const events = [];
  for (const group of groups) {
    const peak = group.reduce((best, hit) => hit.score > best.score ? hit : best);
    const widths = new Set(group.filter(x => Math.abs(x.timeSec - peak.timeSec) <= .3 && related(x, peak)).map(x => x.window));
    const changeScore = peak.score * (1 + .12 * (widths.size - 1));
    if (widths.size === 1 && changeScore < 1.35) continue;
    const { step = null, rangeSuggestion = null } =
      spectralStep(shared, peak.timeSec, audio.duration) ?? {};
    const rawScore = step?.score ?? 0;
    events.push({
      id: "discontinuity-" + (events.length + 1), timeSec: peak.timeSec,
      detectionRange: { startSec: Math.max(0, group[0].timeSec - shared.hopSec / 2),
        endSec: Math.min(audio.duration, group.at(-1).timeSec + shared.hopSec / 2) },
      affectedRange: null, rangeStatus: "unconfirmed", rangeSuggestion, rawScore, scoreScale: [0, 10],
      anomalyLevel: rawScore >= TONE_REVIEW_SCORE ? "high" : "low", changeScore, confidence: widths.size === 2 ? "corroborated" : "singleScale",
      types: peak.types, levelChangeDb: peak.levelChangeDb,
      displayBands: config.displayBands.map(([id, lowHz, highHz], i) => ({ id, lowHz, highHz,
        changeDb: lowHz >= audio.sampleRate / 2 ? null : peak.displayChangesDb[i] })),
      detailBands: peak.changes, stereoChange: peak.stereoChange, spectralStep: step,
      comparisonWindowSec: peak.window, matchedWindowsSec: [...widths].sort(), requiresListening: true,
    });
  }
  const high = events.filter(x => x.anomalyLevel === "high");
  const others = events.filter(x => x.anomalyLevel === "low");
  if (!options.includeTransitions) return high;
  const scores = others.map(x => x.changeScore), median = quantile(scores, .5);
  const threshold = others.length < 8 ? 0 : median + 3 * 1.4826 * quantile(scores.map(x => Math.abs(x - median)), .5) / sensitivity;
  // Keep the population used for the track-relative threshold unchanged.
  return high.concat(others.filter(x => hasToneChange(x) && x.changeScore >= threshold)).sort((a, b) => a.timeSec - b.timeSec);
}
