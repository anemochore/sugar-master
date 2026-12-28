import { analyzeDynamicEq } from "./deq.js";
import { analyzeGlobal } from "./global.js";
import { analyzeDiscontinuity } from "./discontinuity.js";
import { analyzeNoise } from "./noise.js";
import { analyzeLeveler } from "./leveler.js";
import { makeFindings } from "../diagnostics/findings.js";
import { ENGINE_VERSION, SCHEMA_VERSION, ALGORITHM_VERSION } from "../version.js";

export async function analyze(audio, options = {}) {
  const { shared, ...global } = await analyzeGlobal(audio, options);
  const discontinuities = await analyzeDiscontinuity(shared, audio, global.settings, options);
  const noise = options.noise !== false ? await analyzeNoise(audio, options) : {
    clicks: [], bursts: [], spectral: { status: "unavailable", reason: "disabled" },
  };
  noise.dynamicEq = options.noise !== false ? await analyzeDynamicEq(audio, options)
    : { status: "unavailable", reason: "disabled" };
  const leveler = await analyzeLeveler(audio, options);
  const result = { schemaVersion: SCHEMA_VERSION, engineVersion: ENGINE_VERSION, algorithmVersion: ALGORITHM_VERSION,
    ...global, settings: { ...global.settings, noise: options.noise !== false, spectral: options.spectral !== false,
      includeTransitions: options.includeTransitions === true, sensitivity: options.sensitivity ?? 1 },
    discontinuities, noise, leveler };
  return { ...result, findings: makeFindings(result) };
}
