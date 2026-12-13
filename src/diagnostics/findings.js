export const POLICY_VERSION = "conservative-3";

export const THRESHOLDS = Object.freeze({
  clipRunSevereMs: 5, repeatedClipEvents: 8, subsonicToBassDb: -18,
  bassListeningReviewRatio: .35, stereoBassLossDb: -2, heavyCompressionDr: 5, severeDiscontinuity: 8,
});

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
      message: "풀스케일에 붙어 평평해진 구간이 검출됐어. 게인을 낮춰도 이미 잘린 파형은 복원되지 않아." }));
  } else if (qc.clipEvents) {
    results.push(finding(null, "near_full_scale", { severity: "minor", confidence: "review",
      repairability: "partial", range: null, reasons: ["NEAR_FULL_SCALE_RUNS"],
      message: "풀스케일에 가까운 연속 피크가 있어. 같은 최대값이 반복되는 구간은 검출되지 않았어." }));
  }
  for (const event of discontinuities.filter(x => x.anomalyLevel === "high")) {
    results.push(finding(event.id, "spectral_discontinuity", {
      severity: event.rawScore >= THRESHOLDS.severeDiscontinuity ? "moderate" : "minor",
      confidence: event.confidence, repairability: "partial", range: event.affectedRange,
      reasons: ["LOCAL_SPECTRAL_STEP", "AFFECTED_END_UNCONFIRMED"], sourceId: event.id,
      message: "접합 전후 음색 차이가 커. 실제로 바뀐 구간의 끝과 보정 가능 여부는 비교 청취로 확인해.",
    }));
  }
  for (const click of noise.clicks) results.push(finding(click.id, "impulse", {
    severity: "minor", confidence: click.safeAuto ? "high" : "review", repairability: "repairable",
    range: click.range, sourceId: click.id, reasons: ["ISOLATED_PREDICTION_ERROR"],
    message: "짧은 파형 이상 후보야. 타격음인지 들어볼 수 있어.",
  }));
  for (const burst of noise.bursts) results.push(finding(burst.id, "microburst", {
    severity: "minor", confidence: "review", repairability: "partial", range: burst.range, sourceId: burst.id,
    reasons: ["LOCAL_HIGH_FREQUENCY_RESIDUAL"], message: "짧은 고역 잔차 후보야. 음악 성분 보호를 위해 먼저 들어봐.",
  }));
  if (noise.spectral.status === "measured" && !noise.spectral.recommendedBypass) results.push(finding(null, "spectral_noise", {
    severity: "minor", confidence: "review", repairability: "partial", range: all,
    reasons: ["PERSISTENT_FLAT_RESIDUAL"], message: "지속 고역 잔차가 의심돼. 디노이즈로 음악의 질감도 달라질 수 있어.",
  }));
  for (const p of leveler.segments.medium) results.push(finding(p.id, "level_variation", {
    severity: "minor", confidence: "review", repairability: "partial", range: p.range, sourceId: p.id,
    reasons: ["SMOOTH_PEAK_ENVELOPE_DEVIATION"], message: "완만한 레벨 조절이 가능한 구간이야. 의도적인 강약일 수 있어.",
  }));
  const sub = spectrum.bhBands.find(b => b.id === "sub_bass");
  if (spectrum.subsonicDbfs !== null && Number.isFinite(sub?.dbfs) &&
      spectrum.subsonicDbfs - sub.dbfs > THRESHOLDS.subsonicToBassDb &&
      spectrum.subsonicDbfs > -42) results.push(finding(null, "subsonic_energy", {
    severity: "minor", confidence: "measured", repairability: "repairable", range: all,
    reasons: ["SUBSONIC_BAND_ENERGY"], message: "20 Hz 아래 에너지가 비교적 커. 필요한 저음인지 확인해.",
  }));
  const bassBalance = spectrum.displayBands.find(b => b.id === "bass");
  if (spectrum.lowEndReliance > THRESHOLDS.bassListeningReviewRatio && bassBalance?.status === "measured") {
    results.push(finding(null, "bass_balance_review", {
      severity: "minor", confidence: "review", repairability: "partial", range: all,
      reasons: ["MONO_ENERGY_SHARE_BELOW_120_HZ"],
      message: "120 Hz 아래 저역 비중이 높아. 가벼운 저역 EQ를 원본과 비교해 들어봐.",
    }));
  }
  const bass = stereo.bands.find(b => b.id === "bass20To200");
  if (bass?.monoLossDb !== null && bass?.monoLossDb <= THRESHOLDS.stereoBassLossDb) results.push(finding(null, "bass_mono_loss", {
    severity: "moderate", confidence: "measured", repairability: "partial", range: all,
    reasons: ["MONO_ENERGY_LOSS_20_200"], message: "20–200 Hz의 모노 손실이 커. 스테레오 처리를 비교 청취할 만해.",
  }));
  if (dynamics.dr !== null && dynamics.dr < THRESHOLDS.heavyCompressionDr && dynamics.plrDb !== null && dynamics.plrDb < 7) {
    results.push(finding(null, "restricted_dynamics", { severity: "moderate", confidence: "measured",
      repairability: "notRepairable", range: all, reasons: ["LOW_DR_AND_PLR"], message: "피크 대비 다이내믹스가 작아. 추가 압축을 피하는 게 좋아." }));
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
