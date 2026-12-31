export { formatLog } from "./log.js";
import { ENGINE_VERSION, SCHEMA_VERSION, ALGORITHM_VERSION } from "../version.js";

export function createReport({ before, assessment, proposal, plan, processed, after, verification, wav, outputPolicy }) {
  const encoding = wav ? {
    bitDepth: wav.bitDepth, encoding: wav.encoding, dither: wav.dither, clippedSamples: wav.clippedSamples,
  } : null;
  return { schemaVersion: SCHEMA_VERSION, engineVersion: ENGINE_VERSION, algorithmVersion: ALGORITHM_VERSION,
    before, assessment, proposal, plan, appliedOperations: processed?.appliedOperations ?? [],
    ...(outputPolicy ? { outputPolicy } : {}),
    after: after ?? null, verification: verification ?? null, encoding };
}

export const formatJson = report => JSON.stringify(report, (_, value) =>
  typeof value === "number" && !Number.isFinite(value) ? null : value, 2) + "\n";
