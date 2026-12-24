import { reportSections } from "./content.js";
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

export function formatLog(report) {
  return reportSections(report).map(({ title, lines, headers, rows, major }) => {
    const rule = "-".repeat(60);
    const block = major ? [rule, title, rule, ...lines] : [title, ...lines];
    if (rows?.length) {
      block.push(headers.join(" / "));
      for (const row of rows) block.push("  " + row.join(" / "));
    }
    return block.join("\n");
  }).join("\n\n") + "\n";
}
