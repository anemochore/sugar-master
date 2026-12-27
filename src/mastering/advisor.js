import { levelerCandidateEvidence } from "../analyzers/leveler.js";
import { audioFingerprint, sampleRange } from "../core/audio.js";
import { clamp, quantile } from "../core/math.js";
import { suiteTemDetectResidualBands, TEM_HIGH_RES_FREQUENCIES } from "../../vendor/ems-residual.js";
import { assessFeasibility, BASS_REVIEW_GAIN_DB, POLICY_VERSION, THRESHOLDS } from "../diagnostics/findings.js";
import { SCHEMA_VERSION } from "../version.js";

const TYPES = ["suno_original", "suno_remastered", "mastered", "unknown"];
const STRENGTHS = ["weak", "medium", "strong"];

export function allowsCompressorProposal(sourceType) {
  return sourceType === "suno_original";
}

export function resolvePolicy(options = {}) {
  const { sourceType = "unknown", masteringPolicy = "conservative" } = options;
  if (!TYPES.includes(sourceType) || masteringPolicy !== "conservative") throw new RangeError("Unknown mastering policy");
  const targetLufs = options.targetLufs === undefined ? (sourceType === "suno_original" ? -14 : null) : options.targetLufs;
  const truePeakCeilingDbtp = options.truePeakCeilingDbtp ?? -1;
  if (targetLufs !== null && !(Number.isFinite(targetLufs) && targetLufs >= -40 && targetLufs <= -6) ||
      !(Number.isFinite(truePeakCeilingDbtp) && truePeakCeilingDbtp >= -12 && truePeakCeilingDbtp <= 0)) {
    throw new RangeError("Target or peak ceiling outside the supported conservative range");
  }
  return { sourceType, masteringPolicy, targetLufs, truePeakCeilingDbtp,
    targetReason: options.targetLufs !== undefined ? "USER_TARGET" : targetLufs !== null ? "SUNO_ORIGINAL_SUGGESTION" : "PRESERVE_CURRENT_LOUDNESS",
    allowLimiting: options.allowLimiting === true,
    strengthCap: sourceType === "suno_original" ? "medium" : "weak" };
}

function proposalItem(id, type, range, params, options = {}) {
  const { scope = "local", selectedByDefault = false, requiresReview = true,
    findingIds = [], reasonCodes = [], limitations = [], repairability = "partial",
    allowedStrengths = STRENGTHS, recommendedStrength = "weak" } = options;
  return { id, type, scope, range, parameters: params, findingIds, reasonCodes, limitations,
    selectedByDefault, requiresReview, repairability, recommended: Boolean(range),
    recommendedStrength, allowedStrengths };
}

const allowedStrengths = policy => STRENGTHS.slice(0, STRENGTHS.indexOf(policy.strengthCap) + 1);

export function levelerCandidates(analysis, policy) {
  const allowed = allowedStrengths(policy);
  const candidates = [];
  const levelerReviews = Object.fromEntries(allowed.map(strength => [strength,
    analysis.leveler.segments[strength].flatMap(segment => {
      const evidence = levelerCandidateEvidence(analysis.leveler, segment, analysis.discontinuities);
      return evidence ? [{ range: segment.range, evidence }] : [];
    }),
  ]));
  for (const segment of analysis.leveler.segments.strong) {
    const matches = allowed.flatMap(strength => {
      const match = levelerReviews[strength].find(item => item.range.startSec < segment.range.endSec &&
        item.range.endSec > segment.range.startSec);
      return match ? [[strength, match]] : [];
    });
    if (!matches.length) continue;
    const [recommendedStrength, recommended] = matches[0];
    candidates.push(proposalItem(segment.id, "leveler", recommended.range, {
      ranges: Object.fromEntries(matches.map(([strength, match]) => [strength, match.range])),
      evidence: Object.fromEntries(matches.map(([strength, match]) => [strength, match.evidence])),
    }, { allowedStrengths: matches.map(([strength]) => strength), recommendedStrength,
      findingIds: analysis.findings.filter(f => f.type === "level_variation" && f.range.startSec < segment.range.endSec &&
        f.range.endSec > segment.range.startSec).map(f => f.id),
      reasonCodes: ["LOCAL_LEVEL_EXCURSION"], limitations: ["LEVEL_CHANGE_MAY_BE_INTENTIONAL"] }));
  }
  return candidates;
}

export async function proposeMastering(audio, analysis, assessment = null, options = {}) {
  if (analysis.info.audioFingerprint !== audioFingerprint(audio)) throw new TypeError("Analysis belongs to different PCM");
  const policy = resolvePolicy(options);
  assessment ??= assessFeasibility(analysis, policy);
  const all = { startSec: 0, endSec: audio.duration };
  const constrained = assessment.status === "source_revision_recommended";
  const allowed = allowedStrengths(policy);
  const result = [];
  const add = (id, type, range, parameters, meta = {}) => result.push(
    proposalItem(id, type, range, parameters, { allowedStrengths: allowed, ...meta }));

  for (const click of analysis.noise.clicks) add(click.id, "declick", click.range, { channel: click.channel },
    { selectedByDefault: click.safeAuto, requiresReview: !click.safeAuto, findingIds: [click.id],
      repairability: "repairable", reasonCodes: ["ISOLATED_IMPULSE"], limitations: ["MUSICAL_TRANSIENT"] });
  for (const event of analysis.noise.bursts) add(event.id, "microburst", event.range, { regions: event.regions },
    { findingIds: [event.id], reasonCodes: ["LOCAL_HIGH_FREQUENCY_RESIDUAL"], limitations: ["MUSICAL_TRANSIENT"] });
  const manualOperations = [];
  const method = options.textureMethod ?? "dynamic";
  if (!["dynamic", "wiener", "subtract", "static"].includes(method)) {
    throw new RangeError("Unknown high-frequency processing method");
  }
  if (analysis.noise.dynamicEq?.methods?.[method]?.range) {
    const eq = proposalItem("dynamic-eq", "dynamic_eq", all, { method }, {
      scope: "global", allowedStrengths: ["weak"], limitations: ["TEXTURE_LOSS"],
    });
    manualOperations.push({ ...eq, recommended: false, manualOnly: true });
  }
  if (options.compareDenoise === true && analysis.noise.spectral.status === "measured") {
    const manual = proposalItem("spectral-denoise", "spectral_denoise", all, {}, {
      scope: "global", allowedStrengths: STRENGTHS,
      limitations: ["TEXTURE_LOSS"],
    });
    manualOperations.push({ ...manual, recommended: false, manualOnly: true });
  }

  for (const event of analysis.discontinuities.filter(x => x.anomalyLevel === "high")) {
    const range = options.repairRanges?.[event.id] ?? event.affectedRange;
    const step = event.spectralStep;
    if (range) {
      sampleRange(audio, range);
      if (range.startSec < event.timeSec - .25 || range.startSec > event.timeSec + 1) throw new RangeError("Local EQ range must start near the event");
    }
    const target = event.detailBands.filter(band => step && band.lowHz < step.highHz && band.highHz > step.lowHz &&
      band.afterDbfs > -62 && Math.sign(band.changeDb) === Math.sign(step.medianChangeDb));
    const actualRange = target.length ? range : null;
    add("local-eq-" + event.id, "local_spectral_correction", actualRange, {
      eventTimeSec: event.timeSec, bands: target, levelChangeDb: event.levelChangeDb,
    }, { findingIds: [event.id], reasonCodes: ["SPECTRAL_BALANCE_CHANGE",
      ...(actualRange ? ["EXPLICIT_RANGE", "RESIDUAL_ENERGY_AVAILABLE"] : ["AFFECTED_RANGE_OR_RESIDUAL_UNCONFIRMED"])],
    limitations: ["MISSING_MUSICAL_CONTENT_CANNOT_BE_RESTORED"] });
  }

  result.push(...levelerCandidates(analysis, policy));

  if (analysis.findings.some(f => f.id === "subsonic_energy")) add("subsonic", "subsonic", all, {
    subToBassDb: analysis.spectrum.subsonicDbfs - analysis.spectrum.bhBands[0].dbfs,
  }, { scope: "global", findingIds: ["subsonic_energy"], reasonCodes: ["EXCESS_SUBSONIC_ENERGY"] });
  if (analysis.findings.some(f => f.id === "bass_mono_loss")) add("bass-mono", "bass_mono", all, { cutoffHz: 150 },
    { scope: "global", findingIds: ["bass_mono_loss"], reasonCodes: ["MEASURED_MONO_LOSS"], limitations: ["STEREO_IMAGE_CHANGE"] });

  const bassReview = analysis.findings.some(f => f.id === "bass_balance_review");
  const peakReviews = new Map((analysis.spectrum.eqPeakReviews ?? []).map(peak => [peak.bandId, peak]));
  for (const band of analysis.spectrum.displayBands) {
    const bassSuggested = band.id === "bass" && bassReview;
    const peak = peakReviews.get(band.id);
    const explicitGain = options.eqGains?.[band.id];
    const amount = explicitGain ?? (bassSuggested ? BASS_REVIEW_GAIN_DB : peak?.suggestedGainDb ?? 0);
    if (!Number.isFinite(amount) || Math.abs(amount) > 2) throw new RangeError("EQ gain is limited to ±2 dB");
    if (!amount || band.status === "unavailable") continue;

    const usePeakRange = explicitGain === undefined && peak;
    const reason = explicitGain !== undefined ? "USER_EQ_REQUEST" :
      usePeakRange ? "PERSISTENT_NEIGHBOR_BAND_PROMINENCE" : "ELEVATED_LOW_END_REVIEW";
    add("eq-" + band.id, "equalizer", all, {
      bandId: band.id,
      lowHz: usePeakRange ? peak.lowHz : band.lowHz,
      highHz: usePeakRange ? peak.highHz : band.effectiveHighHz,
      gainDb: amount,
      ...(bassSuggested ? { suggestedGainDb: BASS_REVIEW_GAIN_DB, lowEndReliance: analysis.spectrum.lowEndReliance,
        reviewRatio: THRESHOLDS.bassListeningReviewRatio } : {}),
      ...(peak ? { suggestedGainDb: peak.suggestedGainDb, peakReview: peak } : {}),
    }, { scope: "global",
      findingIds: bassSuggested ? ["bass_balance_review"] : peak ? ["eq-peak-" + band.id] : [],
      reasonCodes: [reason], limitations: ["BELL_FILTER_SPILLS_INTO_ADJACENT_BANDS"] });
  }
  if (options.referenceSpectrum) {
    const actual = analysis.spectrum.referenceGrid, reference = options.referenceSpectrum;
    if (reference.version !== actual.version || !Array.isArray(reference.densityDb) ||
        reference.densityDb.length !== actual.densityDb.length ||
        reference.densityDb.some(x => x !== null && !Number.isFinite(x))) throw new RangeError("Incompatible spectral reference");
    const common = actual.densityDb.map((a, i) => Number.isFinite(a) && Number.isFinite(reference.densityDb[i]) ?
      reference.densityDb[i] - a : null);
    const offset = quantile(common.filter((_, i) => TEM_HIGH_RES_FREQUENCIES[i] >= 80 &&
      TEM_HIGH_RES_FREQUENCIES[i] <= 12000), .5);
    const residual = common.map(x => x === null ? 0 : x - offset);
    const bands = offset === null ? [] : suiteTemDetectResidualBands(residual, {
      residualEnabled: true, peakThresholdDb: 2.3, peakAmountPct: 45, peakMaxCutDb: 2,
    });
    if (bands.length) add("residual-eq", "residual_eq", all, { bands }, {
      scope: "global", reasonCodes: ["USER_REFERENCE_LOCAL_PEAKS"], limitations: ["REFERENCE_MAY_REFLECT_DIFFERENT_ARRANGEMENT"],
    });
  }
  if (options.stereoWidthScale !== undefined) {
    const value = options.stereoWidthScale;
    if (!Number.isFinite(value) || value < .8 || value > 1.2) throw new RangeError("Stereo width scale must be 0.8–1.2");
    if (audio.numChannels === 2 && value !== 1) add("stereo-width", "stereo_width", all, { scale: value },
      { scope: "global", reasonCodes: ["USER_STEREO_REQUEST"], limitations: ["MONO_COMPATIBILITY_RECHECK"] });
  }

  const dynamics = analysis.dynamics;
  if (!constrained && !analysis.findings.some(x => x.id === "restricted_dynamics") &&
      dynamics.dr !== null && dynamics.dr > 12 && dynamics.plrDb > 16 && allowsCompressorProposal(policy.sourceType)) {
    add("compressor", "compressor", all, {}, { scope: "global", reasonCodes: ["HIGH_CREST_AND_PLR_REVIEW"],
      limitations: ["TRANSIENT_AND_DYNAMICS_CHANGE"] });
  }

  const { integratedLufs, truePeakDbtp } = analysis.loudness;
  const peakCeiling = policy.truePeakCeilingDbtp;
  let limiterStatus = policy.targetLufs === null ? "keep" : "unmeasured";
  if (truePeakDbtp !== null && (policy.targetLufs !== null && integratedLufs !== null || truePeakDbtp > peakCeiling)) {
    const desiredGainDb = policy.targetLufs !== null && integratedLufs !== null ? policy.targetLufs - integratedLufs : Math.min(0, peakCeiling - truePeakDbtp);
    const feasibleGainDb = Math.min(clamp(desiredGainDb, -12, 12), peakCeiling - truePeakDbtp);
    if (Math.abs(feasibleGainDb) >= .1) add("normalize", "normalize", all, {
      targetLufs: policy.targetLufs, ceilingDbtp: peakCeiling, desiredGainDb, expectedGainDb: feasibleGainDb,
      estimatedLufs: integratedLufs === null ? null : integratedLufs + feasibleGainDb,
    }, { scope: "global", selectedByDefault: !constrained, requiresReview: constrained,
      repairability: "repairable", reasonCodes: [policy.targetReason, ...(feasibleGainDb < desiredGainDb - .1 ? ["PEAK_LIMITS_GAIN"] : [])] });
    if (policy.targetLufs !== null && integratedLufs !== null) {
      if (desiredGainDb <= feasibleGainDb + .1) limiterStatus = "unneeded";
      else if (constrained) limiterStatus = "source";
      else if (analysis.findings.some(f => f.id === "restricted_dynamics")) limiterStatus = "dynamics";
      else limiterStatus = "offered";
    }
    if (policy.allowLimiting && limiterStatus === "offered") {
      add("limiter", "limiter", all, { ceilingDbtp: peakCeiling, maxReductionDb: 1 },
        { scope: "global", reasonCodes: ["EXPLICIT_LIMITING_ALLOWED"], limitations: ["PEAK_ONLY_LIMITER_WITH_TRUE_PEAK_RECHECK"] });
    }
  }
  return { schemaVersion: SCHEMA_VERSION, policyVersion: POLICY_VERSION, source: analysis.info,
    limiterStatus: policy.allowLimiting ? limiterStatus : "disabled",
    analysisSettings: analysis.settings, assessmentStatus: assessment.status, policy, operations: result, manualOperations,
    levelerCurve: result.some(op => op.type === "leveler") ?
      { curves: analysis.leveler.curves, hopSec: analysis.leveler.hopSec } : null };
}
