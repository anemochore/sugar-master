import { availableOperations } from "./plan.js";

// Reports carry user choices only. Never use serialized DSP parameters as a plan.
export function reportSettings(report) {
  if (!report.before?.info?.audioFingerprint) throw new Error("원본 분석 또는 마스터링 결과 JSON을 사용해.");
  if (report.masteringSettings) return report.masteringSettings;
  const { proposal, plan } = report;
  if (!proposal) return {};
  const { sourceType, targetLufs, targetReason, truePeakCeilingDbtp, allowLimiting } = proposal.policy;
  const policy = { sourceType, truePeakCeilingDbtp, allowLimiting, eqGains: {}, repairRanges: {} };
  if (targetReason === "USER_TARGET") policy.targetLufs = targetLufs;
  for (const op of availableOperations(proposal)) {
    if (op.type === "equalizer" && op.reasonCodes.includes("USER_EQ_REQUEST")) {
      policy.eqGains[op.parameters.bandId] = op.parameters.gainDb;
    }
    if (op.type === "stereo_width") policy.stereoWidthScale = op.parameters.scale;
    if (op.type === "dynamic_eq") policy.textureMethod = op.parameters.method;
    if (op.type === "local_spectral_correction" && op.range) {
      policy.repairRanges[op.findingIds[0]] = op.range;
    }
  }
  const settings = { policy, bitDepth: report.encoding?.bitDepth ?? 24 };
  // Older analysis exports contain proposals, but no live checkbox state.
  if (!plan) settings.selections = proposal.operations.filter(op => op.selectedByDefault).map(op => op.id);
  if (plan) settings.selections = plan.operations.map(({ id, type, strength, range }) => ({
    id, strength, ...(["leveler", "local_spectral_correction"].includes(type) ? { range } : {}),
  }));
  return settings;
}
