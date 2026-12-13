import { assertPlan } from "./mastering/plan.js";
import { cooperate } from "./core/audio.js";
import { analyze } from "./analyzers/index.js";
import { assessFeasibility } from "./diagnostics/findings.js";
import { proposeMastering } from "./mastering/advisor.js";
import { validatePlan } from "./mastering/plan.js";
import { applyMastering } from "./mastering/processor.js";
import { compareAndVerify } from "./mastering/verify.js";
import { decodeWav, encodeWav } from "./io/wav.js";
import { createReport, formatJson, formatLog } from "./reports/index.js";

export { createAudio } from "./core/audio.js";
export { extractSegment, createComparisonAudio, comparisonGains } from "./mastering/verify.js";
export { createEngineWorker } from "./workers/client.js";
export { ENGINE_VERSION, SCHEMA_VERSION, ALGORITHM_VERSION } from "./version.js";
export { analyze, assessFeasibility, proposeMastering, validatePlan, applyMastering, compareAndVerify,
  decodeWav, encodeWav, createReport, formatJson, formatLog };

function reports(input) {
  const report = createReport(input);
  return { report, json: formatJson(report), log: formatLog(report) };
}

export async function runMastering(audio, {
  analysisOptions = {}, policyOptions = {}, selections = [], executionOptions = {}, outputOptions = {},
} = {}) {
  const before = await analyze(audio, { ...analysisOptions, ...executionOptions });
  const assessment = assessFeasibility(before, policyOptions);
  const proposal = await proposeMastering(audio, before, assessment, policyOptions);
  return renderMastering(audio, before, assessment, proposal, selections, { executionOptions, outputOptions });
}

export async function renderMastering(audio, before, assessment, proposal, selections, {
  executionOptions = {}, outputOptions = {},
} = {}) {
  const plan = validatePlan(proposal, selections);
  let rendering;
  try {
    rendering = await applyMastering(audio, plan, executionOptions);
  } catch (error) {
    if (error.name === "AbortError") throw error;
    const verification = exportError(error);
    return { audio, wav: null, ...reports({ before, assessment, proposal, plan, verification }) };
  }
  return verifyMasterExport(audio, before, assessment, proposal, plan, rendering, { executionOptions, outputOptions });
}

function exportError(error) {
  return { status: "failed", issues: [{ severity: "failed", code: "RENDER_OR_EXPORT_FAILED", message: error.message }] };
}

export async function verifyMasterExport(audio, before, assessment, proposal, plan, rendering, {
  executionOptions = {}, outputOptions = {},
} = {}) {
  assertPlan(audio, plan);
  const processed = { appliedOperations: rendering.appliedOperations };
  let wav, output, after, verification;
  try {
    await cooperate(executionOptions, "encoding", 0);
    wav = encodeWav(rendering.audio, outputOptions);
    output = await decodeWav(wav, executionOptions);
    await cooperate(executionOptions, "reanalysis", 0);
    after = await analyze(output, { ...before.settings, ...executionOptions });
    await cooperate(executionOptions, "verification", 0);
    verification = compareAndVerify(before, after, processed.appliedOperations, plan);
  } catch (error) {
    if (error.name === "AbortError") throw error;
    verification = exportError(error);
  }
  const failed = verification.status === "failed";
  return { audio: failed ? audio : output, wav: failed ? null : wav,
    ...reports({ before, assessment, proposal, plan, processed, after, verification, wav }) };
}
