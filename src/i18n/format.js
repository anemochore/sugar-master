import { LOCAL_EQ_MIN_DBFS } from "../analyzers/discontinuity.js";
import {
  advice,
  toneAdvice,
  boundary,
  changeTypes,
  findingSeverity,
  judgments,
  labels,
  noiseText,
  peakReview,
  dynamicEqText,
  text,
} from "./index.js";
export const num = (x, unit = "", digits = 2) =>
  Number.isFinite(x)
    ? x.toFixed(digits) + (unit && unit !== "%" ? " " : "") + unit
    : judgments.unavailable;
export const signed = (x, unit = "dB") => (x > 0 ? "+" : "") + num(x, unit);
export function localEqEvidence({ eventTimeSec, bands }) {
  if (!bands?.length) return [];
  const hz = (x) => Math.round(x).toLocaleString("ko-KR");
  const dbfs = (x) => String(x).replace("-", "−") + " dBFS";
  return [
    text.localEqEvidence(time(eventTimeSec, 3), dbfs(LOCAL_EQ_MIN_DBFS)),
    ...bands.map(({ lowHz, highHz, afterDbfs }) => {
      const level = afterDbfs.toFixed(2);
      // Avoid rounding a passing level down to the strict threshold.
      return text.localEqBand(hz(lowHz), hz(highHz),
        dbfs(Number(level) === LOCAL_EQ_MIN_DBFS ? afterDbfs : level));
    }),
  ];
}
export function subsonicReference(spectrum) {
  const band = spectrum.bhBands.find((b) => b.id === "sub_bass");
  return text.subReference + " " + num(band?.dbfs, "dBFS");
}
export function time(x, decimals = 0) {
  if (!Number.isFinite(x)) return text.unknown;
  const ticks = Math.round(Math.max(0, x) * 10 ** decimals);
  const sec = ticks / 10 ** decimals;
  return Math.floor(sec / 60) + ":" +
    (sec % 60).toFixed(decimals).padStart(decimals ? 3 + decimals : 2, "0");
}
export function interval(range) {
  if (!range) return text.noRange;
  const start = time(range.startSec, 3), end = time(range.endSec, 3);
  return start === end && range.endSec > range.startSec
    ? start + " (" + num((range.endSec - range.startSec) * 1000, "ms", 3) + ")"
    : start + "–" + end;
}
export const hasAdjustableStrength = (type) =>
  type !== "normalize" && type !== "limiter" && type !== "stereo_width" &&
  type !== "equalizer" && type !== "dynamic_eq";

export function metric(key, block) {
  const [label, unit] = labels[key];
  const integer = [
    "clipEvents",
    "hardClipEvents",
    "longestHardClipRun",
    "longestClipRun",
  ].includes(key);
  return label + " " + num(block[key], unit, integer ? 0 : 2);
}

export const peakReviewMessage = (peak) =>
  peakReview(
    num(peak.centerHz, "Hz", 0),
    signed(peak.suggestedGainDb),
    num(peak.meanProminenceDb, "dB", 1),
    peak.matchingWindows,
    peak.activeWindows,
  );

export function dynamicEqEvidence(eq) {
  const t = dynamicEqText;
  if (eq?.reason === "low_sample_rate") return [t.lowSampleRate];
  if (eq?.reason === "disabled") return [t.disabled];
  if (eq?.status !== "measured") return [t.unavailable];
  if (!eq.range) return [t.inactive];
  return [
    eq.listenRecommended ? t.recommended : t.optional,
    t.band(num(eq.bandReductionDb, "dB")),
    t.reduction(num(eq.averageReductionDb, "dB"), num(eq.maximumReductionDb, "dB")),
    t.activity(num(eq.activePercent, "%"), num(eq.activeSec, "초", 1)),
    t.best(interval(eq.range), num(eq.bestAverageDb, "dB")),
    t.guidance,
  ];
}

export function sunoNoiseAdvice(analysis, source, assessment) {
  if (!analysis || source !== "suno_original") return null;
  if (assessment && assessment.status !== "mastering_recommended") return null;
  const relevant = analysis.findings.some((f) =>
    (f.type === "impulse" || f.type === "microburst") &&
    (!assessment || assessment.findingIds.includes(f.id))
  );
  return relevant ? advice.sunoRemaster : null;
}

export function noiseEvidence(event, channels) {
  if (event.channel != null) {
    const channel = channels === 1 ? noiseText.mono : noiseText.channels[event.channel];
    return [text.labeled(channel, noiseText.confidenceLabel(num(event.confidence)))];
  }
  const rise = Math.max(
    ...event.regions.map((region) =>
      region.evidence?.localDifferenceRiseDb ?? -Infinity
    ),
  );
  const lines = [noiseText.emsScore(num(event.confidence))];
  const { predictability: prediction, durationMs, highDbfs } =
    event.regions.find(r => r.score === event.confidence)?.evidence ?? {};
  if (Number.isFinite(durationMs) && Number.isFinite(highDbfs)) {
    lines.push(noiseText.burstBand(num(durationMs, "ms"), num(highDbfs, "dBFS")));
  }
  if (Number.isFinite(prediction)) lines.push(noiseText.predictable(num(100 * prediction, "%", 1)));
  if (Number.isFinite(rise)) lines.push(noiseText.rise(signed(rise)));
  return lines;
}

export const levelContrast = (evidence) =>
  text.levelContrast(
    num(evidence.contrastDb, "dB", 1),
    evidence.insideDb > evidence.beforeDb,
  );
export const changeScores = (event) => [
  text.transitionScore(num(event.changeScore)),
  text.score(num(event.rawScore), event.scoreScale[1]),
].join(" / ");
export const changeDescription = (event) =>
  [...event.types, event.confidence].map((key) => changeTypes[key] ?? key).join(
    " / ",
  );
export const detectionRanges = (event) =>
  text.detectionRange + " " + interval(event.detectionRange) +
  " / " + (event.affectedRange
    ? text.affected + " " + interval(event.affectedRange)
    : text.noRange);
export const suggestedRange = (suggestion) =>
  text.suggestion + " " + interval(suggestion.range) + " / " +
  (boundary[suggestion.stopReason] ?? text.unknown);
export const estimatedGain = (p) =>
  text.estimated(signed(p.expectedGainDb), num(p.estimatedLufs, "LUFS"));
export function findingLine(f, analysis, structured = false) {
  const event = f.type === "spectral_discontinuity" &&
    analysis?.discontinuities.find((e) => e.id === f.sourceId);
  const sourceReview = f.reasons?.includes("DROP_BEYOND_LOCAL_EQ");
  const message = sourceReview ? f.message : advice[f.type] ?? f.message;
  if (structured) {
    const details = [];
    let summary = message;
    if (event) {
      summary = [labelDetection(event), changeScores(event)].join(" / ");
      details.push(...(sourceReview ? message.split(/(?<=\.) +/) : toneAdvice));
    } else if (f.type === "bass_balance_review" || f.type === "persistent_band_peak") {
      const [proposal, ...evidence] = message.split(" / ");
      summary = proposal;
      details.push(evidence.join(" / "));
    } else if (advice[f.type]) {
      const [first, ...rest] = message.split(/(?<=\.) +/);
      summary = first;
      details.push(...rest);
    }
    if (f.range) details.push(interval(f.range));
    return { summary, details: [...details, findingSeverity[f.severity]].filter(Boolean) };
  }
  return [
    event && labelDetection(event),
    event && changeScores(event),
    message,
    findingSeverity[f.severity],
    f.range && interval(f.range),
  ].filter(Boolean).join(" / ");
}
export const labelDetection = (event) =>
  text.detected + " " + time(event.timeSec, 3);
