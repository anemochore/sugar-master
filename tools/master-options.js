import { cli, sources } from "../src/i18n/index.js";
import { resolvePolicy } from "../src/mastering/advisor.js";
import { availableOperations, ORDER, validatePlan } from "../src/mastering/plan.js";
import { reportSettings } from "../src/mastering/preset.js";
import { DISPLAY_BANDS } from "../src/core/spectrum.js";
import { audioFingerprint, sampleRange } from "../src/core/audio.js";

const variants = ["weak", "medium", "strong"];
const bands = DISPLAY_BANDS.map(([id]) => id);
const methods = ["dynamic", "wiener", "subtract", "static"];
const keys = ["sourceType", "targetLufs", "truePeakCeilingDbtp", "allowLimiting",
  "textureMethod", "eqGains", "stereoWidthScale", "repairRanges"];

function check(ok, message) {
  if (!ok) throw new Error(message);
}
function object(value, allowed, name) {
  check(value && typeof value === "object" && !Array.isArray(value), name + " 객체가 필요해.");
  for (const key of Object.keys(value)) {
    check(allowed.includes(key), name + "에서 지원하지 않는 항목: " + key);
  }
}
function number(value) {
  check(value?.trim() && Number.isFinite(Number(value)), "숫자를 확인해: " + value);
  return Number(value);
}
function split(value) {
  const parts = value.split(":");
  check(parts.length === 2, "시작초:끝초 형식으로 지정해.");
  const [startSec, endSec] = parts.map(number);
  check(startSec >= 0 && endSec > startSec, "비교 구간을 확인해.");
  return { startSec, endSec };
}
function selection(value) {
  if (typeof value === "string") {
    const [id, strength, ...extra] = value.split(":");
    check(!extra.length, "항목:강도 형식으로 지정해.");
    value = { id, strength };
  }
  object(value, ["id", "strength", "range"], "selection");
  check(typeof value.id === "string" && value.id.length, "보정 ID가 필요해.");
  check(value.strength === undefined || variants.includes(value.strength), "지원하지 않는 강도: " + value.strength);
  return value;
}

function validateSettings(settings) {
  object(settings, ["policy", "bitDepth", "selections", "apply", "skip", "defaults", "limiter"], "preset");
  const { policy: p = {}, bitDepth = 24, selections, apply = [], skip = [], defaults = true, limiter } = settings;
  object(p, keys, "policy");
  if (p.sourceType !== undefined) check(Object.hasOwn(sources, p.sourceType), cli.invalidSource(p.sourceType));
  resolvePolicy(p);
  if (p.allowLimiting !== undefined) check(typeof p.allowLimiting === "boolean", "allowLimiting은 true 또는 false야.");
  if (p.textureMethod !== undefined) check(methods.includes(p.textureMethod), "고역 질감 방식을 확인해.");
  if (p.stereoWidthScale !== undefined) check(Number.isFinite(p.stereoWidthScale) &&
    p.stereoWidthScale >= .8 && p.stereoWidthScale <= 1.2, "폭 배율은 0.8~1.2야.");
  if (p.eqGains !== undefined) {
    object(p.eqGains, bands, "eqGains");
    check(Object.values(p.eqGains).every(v => Number.isFinite(v) && Math.abs(v) <= 2), "EQ는 ±2 dB 이내야.");
  }
  if (p.repairRanges !== undefined) {
    check(p.repairRanges && typeof p.repairRanges === "object" && !Array.isArray(p.repairRanges), "repairRanges를 확인해.");
    for (const range of Object.values(p.repairRanges)) object(range, ["startSec", "endSec"], "range");
  }
  check([16, 24, 32].includes(bitDepth), "출력 형식은 16, 24, 32 중 하나야.");
  if (limiter !== undefined) check(["off", "suggest", "auto"].includes(limiter), "리미터는 off, suggest, auto 중 하나야.");
  check(typeof defaults === "boolean" && Array.isArray(apply) && Array.isArray(skip) &&
    skip.every(x => typeof x === "string"), "defaults, apply, skip 형식을 확인해.");
  apply.forEach(selection);
  if (selections !== undefined) {
    check(Array.isArray(selections), "selections 배열이 필요해.");
    selections.forEach(selection);
  }
}

export function parseArgs(command, args) {
  const paths = [], settings = { policy: {}, apply: [], skip: [] }, p = settings.policy;
  const options = { paths, settings }, used = new Set();
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--") { paths.push(...args.slice(i + 1)); break; }
    if (arg === "--help" || arg === "-h") return { help: true };
    if (!arg.startsWith("-")) { paths.push(arg); continue; }
    const key = arg.split("=", 1)[0].replace(/^-s$/, "--source-type");
    const flag = ["--json", "--no-defaults", "--output-report"].includes(key);
    const repeated = ["--apply", "--skip", "--eq"].includes(key);
    check(repeated || !used.has(key), "중복 옵션: " + key);
    used.add(key);
    if (command !== "master" && ["--compare", "--range", "--output-report", "--denoise"].includes(key)) {
      throw new Error(cli.invalidOption(key));
    }
    check(!flag || !arg.includes("="), cli.invalidOption(arg));
    const value = flag ? true : arg.includes("=") ? arg.slice(arg.indexOf("=") + 1) : args[++i];
    check(value && (flag || !value.startsWith("-") || Number.isFinite(Number(value))), key + " 값을 확인해.");
    switch (key) {
      case "--bands":
        check(["four", "seven", "detail"].includes(value), "대역 보기는 four, seven, detail 중 하나야.");
        options.bands = value;
        break;
      case "--curve":
        check(variants.includes(value), "곡선 미리보기 단계를 확인해.");
        options.curve = value;
        break;
      case "--listen":
        check(command === "analyze", "--listen은 analyze에서 사용해.");
        options.listen = split(value);
        break;
      case "--source-type": p.sourceType = value; break;
      case "--target": p.targetLufs = value === "keep" ? null : number(value); break;
      case "--true-peak": p.truePeakCeilingDbtp = number(value); break;
      case "--limiter": settings.limiter = value; break;
      case "--width": p.stereoWidthScale = number(value); break;
      case "--texture": p.textureMethod = value; break;
      case "--eq": {
        const [band, db, ...extra] = value.split("=");
        check(!extra.length && bands.includes(band) && !Object.hasOwn(p.eqGains ?? {}, band), "EQ 대역을 확인해: " + value);
        (p.eqGains ??= {})[band] = number(db);
        break;
      }
      case "--bit-depth": settings.bitDepth = number(value); break;
      case "--no-defaults": settings.defaults = false; break;
      case "--apply": settings.apply.push(...value.split(",")); break;
      case "--skip": settings.skip.push(...value.split(",")); break;
      case "--denoise":
        check([...variants, "all"].includes(value), cli.invalidDenoise);
        options.denoise = value;
        break;
      case "--out-dir": options.outDir = value; break;
      case "--preset": options.preset = value; break;
      case "--json": options.json = true; break;
      case "--output-report": options.outputReport = true; break;
      case "--compare":
        check(["raw", "matched"].includes(value), "--compare는 raw 또는 matched야.");
        options.compare = value;
        break;
      case "--range": options.range = split(value); break;
      default: throw new Error(cli.invalidOption(arg));
    }
  }
  check(paths.length, cli.missingInput);
  check(!options.range || options.compare, "--range는 --compare와 함께 사용해.");
  if (options.denoise) {
    check([...used].every(x => ["--source-type", "--denoise", "--out-dir", "--json", "--bit-depth",
      "--compare", "--range", "--output-report"].includes(x)), "--denoise는 다른 보정 설정과 함께 쓸 수 없어.");
  }
  validateSettings(settings);
  return { ...options, sourceType: p.sourceType ?? "unknown" };
}

export function combineSettings(options, doc = {}) {
  const report = doc?.before || doc?.after;
  if (report) check(doc.before?.info?.audioFingerprint, "원본 분석 또는 마스터링 결과 JSON을 사용해.");
  const base = report ? reportSettings(doc) : doc;
  validateSettings(base);
  const overrides = options.settings;
  const policy = { ...base.policy, ...overrides.policy,
    eqGains: { ...base.policy?.eqGains, ...overrides.policy.eqGains } };
  if (policy.sourceType === undefined) policy.sourceType = "unknown";
  const limiter = overrides.limiter ?? base.limiter;
  if (limiter) policy.allowLimiting = limiter !== "off";
  if (options.denoise) Object.assign(policy, { targetLufs: null, compareDenoise: true });
  const settings = { ...base, ...overrides, policy, limiter,
    apply: [...(base.apply ?? []), ...overrides.apply],
    skip: [...(base.skip ?? []), ...overrides.skip] };
  // An explicit selection in a web report is authoritative, including an empty array.
  if (overrides.defaults === false) {
    settings.selections = [];
    settings.apply = overrides.apply;
    settings.limiter = overrides.limiter;
  }
  return { ...options, settings, overrides, fingerprint: report ? doc.before.info.audioFingerprint : undefined };
}

export function checkInput(audio, options) {
  if (options.fingerprint) check(audioFingerprint(audio) === options.fingerprint,
    "보고서의 원본 음원과 일치하지 않아. 같은 음원을 지정해.");
  if (options.listen) sampleRange(audio, options.listen);
  if (options.range) sampleRange(audio, options.range);
}

export function selectOperations(proposal, settings, overrides) {
  const all = availableOperations(proposal);
  const { selections, apply, skip, policy, limiter } = settings;
  for (const id of Object.keys(policy.repairRanges ?? {})) {
    check(all.some(op => op.id === "local-eq-" + id && op.range), "적용할 수 없는 음색 변화 구간: " + id);
  }
  const exact = selections?.map(selection);
  const chosen = new Map((exact ?? (settings.defaults === false ? [] :
    all.filter(op => op.selectedByDefault).map(({ id }) => ({ id })))).map(s => [s.id, s]));
  if (exact) check(chosen.size === exact.length, "중복된 보정 ID가 있어.");
  const manual = exact ? overrides.policy : policy;
  if (exact && overrides.policy.sourceType && overrides.policy.targetLufs === undefined &&
      policy.targetLufs === undefined) {
    chosen.delete("normalize");
    if (all.some(op => op.id === "normalize" && op.selectedByDefault)) chosen.set("normalize", { id: "normalize" });
  }
  const enable = id => {
    if (all.some(op => op.id === id)) chosen.set(id, { id });
    else chosen.delete(id);
  };
  if (manual.textureMethod) {
    check(all.some(op => op.id === "dynamic-eq"), "이 음원은 고역 질감 완화를 지원하지 않아.");
    enable("dynamic-eq");
  }
  if (manual.stereoWidthScale !== undefined) {
    check(manual.stereoWidthScale === 1 || all.some(op => op.id === "stereo-width"), "스테레오 음원을 지정해.");
    enable("stereo-width");
  }
  for (const [band, db] of Object.entries(manual.eqGains ?? {})) {
    const id = "eq-" + band;
    check(!db || all.some(op => op.id === id), "사용할 수 없는 EQ 대역: " + band);
    enable(id);
  }
  if (manual.targetLufs !== undefined || manual.truePeakCeilingDbtp !== undefined) enable("normalize");
  if (!all.some(op => op.id === "limiter")) chosen.delete("limiter");
  if (limiter === "auto") enable("limiter");
  else if (limiter) chosen.delete("limiter");

  function matches(key) {
    const group = ORDER.includes(key);
    const ops = all.filter(op => group ? op.type === key : op.id === key);
    check(group || ops.length, "제안에 없는 보정 ID: " + key);
    return ops;
  }
  for (const item of apply) {
    const request = selection(item);
    const targets = matches(request.id);
    if (request.id === "limiter") check(targets.length && limiter !== "suggest",
      "리미터를 적용할 수 없어. --limiter auto와 목표 음량을 확인해.");
    for (const op of targets) {
      check(op.range, "보정 범위를 먼저 확인해: " + op.id);
      chosen.set(op.id, { ...request, id: op.id });
    }
  }
  for (const key of skip) for (const op of matches(key)) chosen.delete(op.id);
  const result = [...chosen.values()];
  validatePlan(proposal, result);
  return result;
}
