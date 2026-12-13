import { ENGINE_VERSION, SCHEMA_VERSION, ALGORITHM_VERSION } from "../version.js";

export function createReport({ before, assessment, proposal, plan, processed, after, verification, wav }) {
  const encoding = wav ? {
    bitDepth: wav.bitDepth, encoding: wav.encoding, dither: wav.dither, clippedSamples: wav.clippedSamples,
  } : null;
  return { schemaVersion: SCHEMA_VERSION, engineVersion: ENGINE_VERSION, algorithmVersion: ALGORITHM_VERSION,
    before, assessment, proposal, plan, appliedOperations: processed?.appliedOperations ?? [],
    after: after ?? null, verification: verification ?? null, encoding };
}

export const formatJson = report => JSON.stringify(report, (_, value) =>
  typeof value === "number" && !Number.isFinite(value) ? null : value, 2) + "\n";

function value(number, units) {
  return Number.isFinite(number) ? number.toFixed(2) + " " + units : "측정 불가";
}
const timestamp = seconds => Number.isFinite(seconds) ? seconds.toFixed(3) + "초" : "미확정";
function rangeText(range) {
  return range ? timestamp(range.startSec) + "–" + timestamp(range.endSec) : "미확정";
}

function describeAnalysis(lines, title, analysis) {
  if (!analysis) return;
  const { info, loudness, dynamics, stereo, qc, spectrum } = analysis;
  lines.push("", title, info.sampleRate + " Hz / " + info.channels + "채널 / " + timestamp(info.durationSec),
    "통합 음량 " + value(loudness.integratedLufs, "LUFS") + " · LRA " + value(loudness.loudnessRangeLu, "LU"),
    "True Peak " + value(loudness.truePeakDbtp, "dBTP") + " · Sample Peak " + value(loudness.samplePeakDbfs, "dBFS"),
    "RMS " + value(loudness.rmsDbfs, "dBFS") + " · PLR " + value(dynamics.plrDb, "dB") + " · DR " + value(dynamics.dr, "dB"),
    "스테레오 상관도 " + value(stereo.correlation, "") + " · 모노 손실 " + value(stereo.monoLossDb, "dB"),
    "풀스케일 반복 " + (qc.hardClipEvents ?? "미측정") + " · -0.1 dBFS 근접 구간 " + qc.clipEvents + "개 · DC " + value(qc.dcOffsetDbfs, "dBFS"));
  for (const b of spectrum.displayBands) lines.push("  " + b.id + " " + value(b.dbfs, "dBFS"));
  for (const event of analysis.discontinuities) {
    lines.push("  " + timestamp(event.timeSec) + " " + event.types.join(", ") + " · " + value(event.rawScore, "/10") +
      " · 검출 " + rangeText(event.detectionRange) + " · 영향 " + rangeText(event.affectedRange) +
      (event.rangeSuggestion ? " · 청취 구간 제안 " + rangeText(event.rangeSuggestion.range) : ""));
  }
  for (const item of analysis.findings) lines.push("  " + item.id + " " + item.severity + " " + item.message);
}

export function formatLog(report) {
  const lines = ["Sugar Master " + report.engineVersion];
  describeAnalysis(lines, "원본 분석", report.before);
  if (report.assessment) lines.push("", "적합성 " + report.assessment.status,
    "근거 " + (report.assessment.findingIds.join(", ") || "없음"));
  if (report.proposal) {
    const chosen = new Set(report.plan?.operations.map(x => x.id));
    lines.push("", "보정 제안");
    for (const item of report.proposal.operations) lines.push(
      "  " + item.id + " " + item.type + " " + rangeText(item.range) +
      " · " + (chosen.has(item.id) ? "선택" : item.selectedByDefault ? "기본 제안" : "미선택") +
      " · " + item.reasonCodes.join(", "),
    );
  }
  if (report.appliedOperations.length) {
    lines.push("", "실제 적용");
    for (const x of report.appliedOperations) lines.push(
      "  " + x.id + " " + x.strength + " " + (x.applied ? rangeText(x.actualRange) : "건너뜀 " + x.reason),
    );
  }
  describeAnalysis(lines, "출력 분석", report.after);
  if (report.verification) {
    const { target, status, issues } = report.verification;
    lines.push("", "검증 " + status);
    if (target) lines.push(
      "목표 " + value(target.requestedLufs, "LUFS") + " · 실측 " + value(target.measuredLufs, "LUFS"),
      "True Peak 상한 " + value(target.ceilingDbtp, "dBTP") + " · 실측 " + value(target.measuredTruePeakDbtp, "dBTP"),
    );
    for (const issue of issues) lines.push("  " + issue.severity + " " + issue.code);
  }
  if (report.encoding) lines.push("", "WAV " + report.encoding.bitDepth + "비트 " + report.encoding.encoding +
    " · 디더 " + report.encoding.dither + " · 잘림 " + report.encoding.clippedSamples + "샘플");
  return lines.join("\n") + "\n";
}
