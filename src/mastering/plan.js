import { SCHEMA_VERSION } from "../version.js";
import { audioFingerprint } from "../core/audio.js";

export function availableOperations(proposal) {
  return proposal ? [...proposal.operations, ...(proposal.manualOperations ?? [])] : [];
}

export const ORDER = [
  "declick", "microburst", "spectral_denoise", "dynamic_eq", "equalizer", "residual_eq", "subsonic",
  "local_spectral_correction", "leveler", "compressor", "bass_mono", "stereo_width", "normalize", "limiter",
];
const STRENGTHS = ["weak", "medium", "strong"];
const validated = new WeakSet();

function deepFreeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

function within(range, container) {
  return range && container &&
    Number.isFinite(range.startSec) && Number.isFinite(range.endSec) &&
    range.startSec >= container.startSec - 1e-9 && range.startSec < range.endSec &&
    range.endSec <= container.endSec + 1e-9;
}

function verifyOverlaps(operations) {
  const channelSet = op => op.type === "declick" ? [op.parameters.channel] :
    op.type === "microburst" ? op.parameters.regions.map(r => r.channel) : null;
  const locals = operations.filter(op => op.scope === "local").sort((a, b) => a.range.startSec - b.range.startSec);
  for (const [i, a] of locals.entries()) {
    for (let j = i + 1; j < locals.length && locals[j].range.startSec < a.range.endSec; j++) {
      const b = locals[j], ca = channelSet(a), cb = channelSet(b);
      const repairOverlap = ca && cb && ca.some(ch => cb.includes(ch));
      if (repairOverlap || (a.type === b.type && !ca && !cb)) throw new RangeError("Overlapping duplicate corrections: " + a.id + ", " + b.id);
    }
  }
}

export function validatePlan(proposal, selections = []) {
  if (proposal?.schemaVersion !== SCHEMA_VERSION || !Array.isArray(proposal.operations) ||
      !(proposal.source?.durationSec > 0)) throw new TypeError("Invalid mastering proposal");
  if (selections === "defaults") selections = proposal.operations.filter(x => x.selectedByDefault).map(x => x.id);
  if (!Array.isArray(selections)) throw new TypeError("Selections must be an explicit list or 'defaults'");
  const proposed = new Map(availableOperations(proposal).map(op => [op.id, op])), used = new Set();
  const operations = selections.map(entry => {
    const request = typeof entry === "string" ? { id: entry } : entry;
    const op = proposed.get(request?.id);
    if (!op || used.has(op.id) || !ORDER.includes(op.type)) throw new RangeError("Unknown or duplicate selection");
    if (op.type === "limiter" && !proposal.policy.allowLimiting) throw new RangeError("Limiting requires explicit permission");
    used.add(op.id);
    const strength = request.strength ?? op.recommendedStrength;
    if (!STRENGTHS.includes(strength) || !op.allowedStrengths.includes(strength)) throw new RangeError("Strength outside policy");
    const allowedRange = op.type === "leveler" ? op.parameters.ranges[strength] : op.range;
    const range = request.range ?? allowedRange;
    if (!within(range, allowedRange) || !within(range, { startSec: 0, endSec: proposal.source.durationSec })) {
      throw new RangeError("Ineligible or out-of-bounds correction range: " + op.id);
    }
    if (request.range && !["leveler", "local_spectral_correction"].includes(op.type)) {
      throw new RangeError("This operation must use the analyzed range");
    }
    return { ...op, strength, range };
  }).sort((a, b) => ORDER.indexOf(a.type) - ORDER.indexOf(b.type) || a.range.startSec - b.range.startSec);
  verifyOverlaps(operations);
  const levelerCurve = operations.some(op => op.type === "leveler") ? proposal.levelerCurve : null;
  if (levelerCurve && (!(levelerCurve.hopSec > 0) || operations.some(op => {
    if (op.type !== "leveler") return false;
    const curve = levelerCurve.curves?.[op.strength];
    return !Array.isArray(curve) || !curve.length || curve.some(x => !Number.isFinite(x));
  }))) throw new RangeError("Invalid Leveler curve");
  if (!levelerCurve && operations.some(op => op.type === "leveler")) throw new RangeError("Missing Leveler curve");
  const result = deepFreeze(structuredClone({ schemaVersion: SCHEMA_VERSION, policy: proposal.policy,
    source: proposal.source, analysisSettings: proposal.analysisSettings, operations, levelerCurve }));
  validated.add(result);
  return result;
}

export function assertPlan(audio, plan) {
  if (!validated.has(plan)) throw new TypeError("Use validatePlan() before rendering");
  if (plan.source.sampleRate !== audio.sampleRate || plan.source.channels !== audio.numChannels ||
      plan.source.sampleCountPerChannel !== audio.length ||
      plan.source.audioFingerprint !== audioFingerprint(audio)) throw new TypeError("Plan belongs to different PCM");
}
