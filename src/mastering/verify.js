import { createAudio, sampleRange, withChannels } from "../core/audio.js";
import { gain } from "../core/math.js";

const differs = (a, b, limit) => Math.abs(a - b) > limit;
function compareValue(before, after, tolerance, preference = 0) {
  if (!Number.isFinite(before) || !Number.isFinite(after)) return { before, after, delta: null, status: "unavailable" };
  const delta = after - before;
  const status = !differs(before, after, tolerance) ? "unchanged" :
    !preference ? "changed" : delta * preference > 0 ? "improved" : "worsened";
  return { before, after, delta, status };
}

export function compareAndVerify(before, after, appliedOperations, plan) {
  const issues = [];
  const add = (severity, code) => issues.push({ severity, code });
  const a = before.info, b = after.info;
  for (const key of ["sampleRate", "channels", "sampleCountPerChannel"]) {
    if (a[key] !== b[key]) add("failed", "TIMELINE_OR_FORMAT_CHANGED_" + key.toUpperCase());
  }
  const qcBefore = before.qc, qcAfter = after.qc;
  const exactClipping = Number.isFinite(qcBefore.hardClipEvents) && Number.isFinite(qcAfter.hardClipEvents);
  const countKey = exactClipping ? "hardClipEvents" : "clipEvents";
  const runKey = exactClipping ? "longestHardClipRun" : "longestClipRun";
  if (qcAfter[countKey] > qcBefore[countKey] || qcAfter[runKey] > qcBefore[runKey]) add("failed", "NEW_CLIPPING");
  else if (exactClipping && (qcAfter.clipEvents > qcBefore.clipEvents || qcAfter.longestClipRun > qcBefore.longestClipRun)) {
    add("review", "NEW_NEAR_FULL_SCALE_RUNS");
  }
  const peak = after.loudness.truePeakDbtp, ceiling = plan.policy.truePeakCeilingDbtp;
  const peakControl = plan.operations.some(op => ["normalize", "limiter"].includes(op.type));
  const truePeakStatus = peak === null ? "noSignal" : peak <= ceiling + .01 ? "withinCeiling" : "aboveCeiling";
  if (truePeakStatus === "aboveCeiling") add(
    peakControl || peak > (before.loudness.truePeakDbtp ?? ceiling) + .1 ? "failed" : "review", "TRUE_PEAK_CEILING_EXCEEDED",
  );
  const target = plan.policy.targetLufs, measured = after.loudness.integratedLufs;
  const targetStatus = target === null ? "unset" : measured === null ? "unavailable" :
    Math.abs(measured - target) <= .15 ? "met" : measured < target ? "belowTarget" : "aboveTarget";
  if (targetStatus === "belowTarget" && peakControl) add("review", "SAFE_GAIN_LIMITED_TARGET");
  const old = before.discontinuities.filter(x => x.anomalyLevel === "high");
  const next = after.discontinuities.filter(x => x.anomalyLevel === "high");
  const local = old.map(event => {
    const matched = next.filter(x => Math.abs(x.timeSec - event.timeSec) <= .35)
      .sort((first, second) => Math.abs(first.timeSec - event.timeSec) - Math.abs(second.timeSec - event.timeSec))[0];
    return { beforeId: event.id, afterId: matched?.id ?? null, timeSec: event.timeSec,
      score: compareValue(event.rawScore, matched?.rawScore ?? null, .25),
      status: matched ? "tracked" : "noLongerDetectedAtSameThreshold" };
  });
  const newFindings = next.filter(event => !old.some(x => Math.abs(x.timeSec - event.timeSec) <= .35))
    .map(x => ({ id: x.id, timeSec: x.timeSec, rawScore: x.rawScore }));
  if (newFindings.length) add("review", "NEW_LOCAL_CHANGE");
  const previousFindings = new Map(before.findings.filter(x => !["impulse", "microburst", "level_variation", "spectral_discontinuity"].includes(x.type))
    .map(x => [x.id, x]));
  const retainedFindingIds = after.findings.filter(x => previousFindings.has(x.id)).map(x => x.id);
  const mono = compareValue(before.stereo.monoLossDb, after.stereo.monoLossDb, .1, 1);
  if (mono.delta !== null && mono.delta < -.5) add("review", "MONO_TRANSLATION_WORSENED");
  if (appliedOperations.some(op => !op.applied && !["ALREADY_AT_TARGET", "NO_CHANGE", "PEAK_ALREADY_WITHIN_CEILING"].includes(op.reason))) {
    add("review", "OPERATION_BYPASSED");
  }
  const levelDelta = compareValue(before.loudness.integratedLufs, after.loudness.integratedLufs, .1);
  const frequencies = (base, processed) => base.map((band, i) => {
    const delta = compareValue(band.dbfs, processed[i]?.dbfs ?? null, .15);
    const fromRatio = band.ratio > 0 ? 10 * Math.log10(band.ratio) : null;
    const toRatio = processed[i]?.ratio > 0 ? 10 * Math.log10(processed[i].ratio) : null;
    return { id: band.id, ...delta, tonalChange: compareValue(fromRatio, toRatio, .15) };
  });
  const group = (key, fields, tolerance, preference = 0) => Object.fromEntries(fields.map(field => [
    field, compareValue(before[key][field] ?? null, after[key][field] ?? null, tolerance, preference),
  ]));
  const status = issues.some(i => i.severity === "failed") ? "failed" : issues.length ? "review" : "pass";
  return {
    status, issues, target: { requestedLufs: target, measuredLufs: measured, targetStatus, ceilingDbtp: ceiling,
      measuredTruePeakDbtp: peak, truePeakStatus },
    comparison: {
      integratedLufs: levelDelta,
      ...group("loudness", ["rmsDbfs", "samplePeakDbfs", "truePeakDbtp", "loudnessRangeLu"], .1),
      ...group("dynamics", ["crestFactorDb", "plrDb", "dr"], .1),
      ...group("qc", ["clipEvents", "longestClipRun", "hardClipEvents", "longestHardClipRun", "dcOffsetDbfs"], .001, -1),
      stereo: { ...group("stereo", ["width", "correlation", "balanceDb"], .01), monoLossDb: mono },
      displayBands: frequencies(before.spectrum.displayBands, after.spectrum.displayBands),
      detailedBands: frequencies(before.spectrum.bhBands, after.spectrum.bhBands),
      discontinuities: local, newFindings, retainedFindingIds,
    },
  };
}

export function extractSegment(audio, range) {
  const { start, end } = sampleRange(audio, range);
  return createAudio(audio.sampleRate, audio.channels.map(c => c.slice(start, end)), audio.format);
}

export function comparisonGains(before, after) {
  const l = before.loudness.integratedLufs, r = after.loudness.integratedLufs;
  const matched = Number.isFinite(l) && Number.isFinite(r);
  const gainA = matched ? Math.min(0, r - l) : 0, gainB = matched ? Math.min(0, l - r) : 0;
  return { gainA, gainB, loudnessMatched: matched };
}

export function createComparisonAudio(original, processed, before, after, range = null) {
  if (original.sampleRate !== processed.sampleRate || original.length !== processed.length ||
      original.numChannels !== processed.numChannels) throw new RangeError("Unaligned comparison audio");
  const a = range ? extractSegment(original, range) : original;
  const b = range ? extractSegment(processed, range) : processed;
  const { gainA, gainB, loudnessMatched } = comparisonGains(before, after);
  const scale = (audio, change) => change === 0 ? audio : withChannels(audio, audio.channels.map(c => c.map(x => x * gain(change))));
  const diff = (first, second) => withChannels(first, first.channels.map((c, ch) => c.map((x, i) => second.channels[ch][i] - x)));
  const matchedA = scale(a, gainA), matchedB = scale(b, gainB);
  return { original: a, processed: b, matchedA, matchedB, rawDifference: diff(a, b),
    loudnessMatchedDifference: diff(matchedA, matchedB), gainA, gainB, loudnessMatched, differenceConvention: "B minus A",
    alignment: "shared sample indices, zero inserted delay", differenceGainDb: 0 };
}
