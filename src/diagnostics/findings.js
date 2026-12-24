import { advice, bassReview } from "../i18n/index.js";
import { num, peakReviewMessage } from "../i18n/format.js";
import { levelerCandidateEvidence } from "../analyzers/leveler.js";

export const POLICY_VERSION = "conservative-5";

export const THRESHOLDS = Object.freeze({
  clipRunSevereMs: 5, repeatedClipEvents: 8, subsonicToBassDb: -18,
  bassListeningReviewRatio: .35, stereoBassLossDb: -2, heavyCompressionDr: 5, severeDiscontinuity: 8,
});

export const BASS_REVIEW_GAIN_DB = -1;

export function bassReviewMessage(lowEndReliance) {
  return bassReview(num(BASS_REVIEW_GAIN_DB, "dB"), num(lowEndReliance * 100, "%", 1),
    num(THRESHOLDS.bassListeningReviewRatio * 100, "%", 0));
}

const whole = analysis => ({ startSec: 0, endSec: analysis.info.durationSec });
function finding(id, type, { severity, confidence, repairability, range, reasons, message, sourceId }) {
  return { id: id ?? type, type, severity, confidence, repairability, range, reasons, message, sourceId: sourceId ?? null,
    requiresListening: confidence !== "measured" };
}

export function makeFindings(analysis) {
  const { qc, spectrum, stereo, dynamics, discontinuities, noise, leveler } = analysis;
  const results = [];
  const all = whole(analysis);
  if (qc.hardClipEvents) {
    const severe = qc.longestHardClipRun * 1000 / analysis.info.sampleRate >= THRESHOLDS.clipRunSevereMs ||
      qc.hardClipEvents >= THRESHOLDS.repeatedClipEvents;
    results.push(finding(null, "printed_clipping", { severity: severe ? "severe" : "moderate",
      confidence: "measured", repairability: "notRepairable", range: null, reasons: ["FULL_SCALE_FLAT_RUNS"],
      message: advice.printed_clipping }));
  } else if (qc.clipEvents) {
    results.push(finding(null, "near_full_scale", { severity: "minor", confidence: "review",
      repairability: "partial", range: null, reasons: ["NEAR_FULL_SCALE_RUNS"],
      message: advice.near_full_scale }));
  }
  for (const event of discontinuities.filter(x => x.anomalyLevel === "high")) {
    results.push(finding(event.id, "spectral_discontinuity", {
      severity: event.rawScore >= THRESHOLDS.severeDiscontinuity ? "moderate" : "minor",
      confidence: event.confidence, repairability: "partial", range: event.affectedRange,
      reasons: ["LOCAL_SPECTRAL_STEP", "AFFECTED_END_UNCONFIRMED"], sourceId: event.id,
      message: advice.spectral_discontinuity,
    }));
  }
  for (const click of noise.clicks) results.push(finding(click.id, "impulse", {
    severity: "minor", confidence: click.safeAuto ? "high" : "review", repairability: "repairable",
    range: click.range, sourceId: click.id, reasons: ["ISOLATED_PREDICTION_ERROR"],
    message: advice.impulse,
  }));
  for (const burst of noise.bursts) results.push(finding(burst.id, "microburst", {
    severity: "minor", confidence: "review", repairability: "partial", range: burst.range, sourceId: burst.id,
    reasons: ["LOCAL_HIGH_FREQUENCY_RESIDUAL"], message: advice.microburst,
  }));
  if (noise.spectral.status === "measured" && !noise.spectral.recommendedBypass) results.push(finding(null, "spectral_noise", {
    severity: "minor", confidence: "review", repairability: "partial", range: all,
    reasons: ["PERSISTENT_FLAT_RESIDUAL"], message: advice.spectral_noise,
  }));
  for (const p of leveler.segments.medium) {
    if (!levelerCandidateEvidence(leveler, p, discontinuities)) continue;
    results.push(finding(p.id, "level_variation", {
      severity: "minor", confidence: "review", repairability: "partial", range: p.range, sourceId: p.id,
      reasons: ["LOCAL_LEVEL_EXCURSION"], message: advice.level_variation,
    }));
  }
  const sub = spectrum.bhBands.find(b => b.id === "sub_bass");
  if (spectrum.subsonicDbfs !== null && Number.isFinite(sub?.dbfs) &&
      spectrum.subsonicDbfs - sub.dbfs > THRESHOLDS.subsonicToBassDb &&
      spectrum.subsonicDbfs > -42) results.push(finding(null, "subsonic_energy", {
    severity: "minor", confidence: "measured", repairability: "repairable", range: all,
    reasons: ["SUBSONIC_BAND_ENERGY"], message: advice.subsonic_energy,
  }));
  const bassBalance = spectrum.displayBands.find(b => b.id === "bass");
  if (spectrum.lowEndReliance > THRESHOLDS.bassListeningReviewRatio && bassBalance?.status === "measured") {
    results.push(finding(null, "bass_balance_review", {
      severity: "minor", confidence: "review", repairability: "partial", range: all,
      reasons: ["MONO_ENERGY_SHARE_BELOW_120_HZ"],
      message: bassReviewMessage(spectrum.lowEndReliance),
    }));
  }
  for (const peak of spectrum.eqPeakReviews ?? []) {
    results.push(finding("eq-peak-" + peak.bandId, "persistent_band_peak", {
      severity: "minor", confidence: "review", repairability: "partial", range: all,
      reasons: ["PERSISTENT_NEIGHBOR_BAND_PROMINENCE"],
      message: peakReviewMessage(peak),
    }));
  }
  const bass = stereo.bands.find(b => b.id === "bass20To200");
  if (bass?.monoLossDb !== null && bass?.monoLossDb <= THRESHOLDS.stereoBassLossDb) results.push(finding(null, "bass_mono_loss", {
    severity: "moderate", confidence: "measured", repairability: "partial", range: all,
    reasons: ["MONO_ENERGY_LOSS_20_200"], message: advice.bass_mono_loss,
  }));
  if (dynamics.dr !== null && dynamics.dr < THRESHOLDS.heavyCompressionDr && dynamics.plrDb !== null && dynamics.plrDb < 7) {
    results.push(finding(null, "restricted_dynamics", { severity: "moderate", confidence: "measured",
      repairability: "notRepairable", range: all, reasons: ["LOW_DR_AND_PLR"], message: advice.restricted_dynamics }));
  }
  return results;
}

export function assessFeasibility(analysis, policy = {}) {
  const sourceType = policy.sourceType ?? "unknown";
  const findings = analysis.findings;
  const irreparable = findings.filter(x => x.repairability === "notRepairable");
  const improvements = findings.filter(x => x.repairability === "repairable" && x.confidence !== "review");
  const sourceRevision = irreparable.some(x => x.severity === "severe" && x.confidence === "measured");
  const constrained = irreparable.length || findings.some(x => x.severity === "moderate" && x.repairability === "partial");
  const status = sourceRevision ? "source_revision_recommended" : constrained ? "limited_improvement" :
    improvements.length ? "mastering_recommended" : "good";
  const basis = sourceRevision ? irreparable.filter(x => x.severity === "severe") :
    constrained ? findings.filter(x => x.severity === "moderate" || x.repairability === "notRepairable") : improvements;
  return {
    status, sourceType, policyVersion: POLICY_VERSION, findingIds: basis.map(x => x.id),
    improvementIds: improvements.map(x => x.id), limitedIds: findings.filter(x => x.repairability !== "repairable").map(x => x.id),
    findings: findings.map(({ id, severity, confidence, repairability, range }) => ({ id, severity, confidence, repairability,
      range, fraction: range ? (range.endSec - range.startSec) / analysis.info.durationSec : null })),
    actions: sourceRevision ? ["REVIEW_SOURCE_OR_REGENERATE", "ALLOW_INDEPENDENT_SAFE_REPAIRS"] :
      constrained ? ["LISTEN_BEFORE_MASTERING"] : improvements.length ? ["REVIEW_SAFE_REPAIRS"] : ["KEEP_ORIGINAL_IF_NO_GOAL"],
    cautions: sourceType === "unknown" ? ["MASTERING_HISTORY_UNKNOWN"] : [],
  };
}
