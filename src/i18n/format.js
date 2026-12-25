import {
  advice,
  boundary,
  changeTypes,
  findingSeverity,
  judgments,
  labels,
  noiseText,
  peakReview,
  skipped,
  text,
} from "./index.js";
export const num = (x, unit = "", digits = 2) =>
  Number.isFinite(x)
    ? x.toFixed(digits) + (unit && unit !== "%" ? " " : "") + unit
    : judgments.unavailable;
export const signed = (x, unit = "dB") => (x > 0 ? "+" : "") + num(x, unit);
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
  type !== "equalizer";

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

export function spectralNoiseEvidence(spectral) {
  const { thresholds: t, residualScreen: screen, bypassReason } = spectral;
  if (spectral.reason === "disabled") return [noiseText.disabled];
  if (
    spectral.status === "unavailable" ||
    ["insufficient-audio-length", "no-valid-analysis-band"].includes(
      bypassReason,
    )
  ) {
    return [skipped[bypassReason] ?? judgments.unavailable];
  }
  const lines = [
    spectral.recommendedBypass ? noiseText.bypass : noiseText.pass,
  ];
  if (!spectral.recommendedBypass) lines.push(advice.spectral_noise);
  if (t) {
    lines.push(
      noiseText.scores(
        num(spectral.globalScore),
        num(t.globalScore),
        num(spectral.maxSegmentScore),
        num(t.segmentScore),
      ),
      noiseText.confidence(
        num(spectral.estimationConfidence),
        num(t.estimationConfidence),
      ),
    );
  }
  if (screen) {
    lines.push(
      noiseText.segments(
        screen.activeSegments,
        screen.totalSegments,
        screen.minimumSegments,
      ),
      noiseText.bands(
        num(screen.minimumPowerDbfs, "dBFS", 0),
        num(screen.minimumFlatness),
        num(screen.minimumBandScore),
      ),
    );
  }
  return lines;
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
export function findingLine(f, analysis) {
  const event = f.type === "spectral_discontinuity" &&
    analysis?.discontinuities.find((e) => e.id === f.sourceId);
  return [
    event && labelDetection(event),
    event && changeScores(event),
    advice[f.type] ?? f.message,
    findingSeverity[f.severity],
    f.range && interval(f.range),
  ].filter(Boolean).join(" / ");
}
export const labelDetection = (event) =>
  text.detected + " " + time(event.timeSec, 3);
