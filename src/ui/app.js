import {
  findingSeverity,
  locale,
  reportLabels,
  stageNames,
  text,
  ui,
} from "../i18n/index.js";
import {
  allowsCompressorProposal,
  resolvePolicy,
} from "../mastering/advisor.js";
import { availableOperations, validatePlan } from "../mastering/plan.js";
import { exportName } from "../reports/filename.js";
import { createReport, formatJson, formatLog } from "../reports/index.js";
import {
  $,
  button,
  down,
  h,
  hasAdjustableStrength,
  interval,
  judgments,
  note,
  num,
  strengths,
  table,
  time,
  types,
} from "./dom.js";
import {
  assessment,
  formatted,
  globalPlan,
  refreshLimiter,
  resultBody,
  timeline,
  workspace,
} from "./views.js";
import {
  cacheAnalysis,
  canCacheAnalysis,
  readCachedAnalysis,
} from "./analysis-cache.js";
import { openEngine } from "./engine-adapter.js";
import { setupPlayer } from "./player.js";

document.documentElement.lang = locale;
for (const node of document.querySelectorAll("[data-i18n]")) {
  node.textContent = ui[node.dataset.i18n];
}
for (const node of document.querySelectorAll("[data-i18n-prepend]")) {
  node.prepend(ui[node.dataset.i18nPrepend] + " ");
}
for (const node of document.querySelectorAll("[data-i18n-aria]")) {
  node.setAttribute("aria-label", ui[node.dataset.i18nAria]);
}

let engine, job, taskType;
const state = {
  source: "",
  bands: "four",
  curve: "weak",
  goal: "auto",
  target: -14,
  ceiling: -1,
  widthEnabled: false,
  width: 1,
  allowLimit: false,
  textureMethod: "dynamic",
  pinnedTexture: null,
  eq: {},
  ranges: {},
  pages: {},
  edits: new Map(),
  format: 24,
};
function engineFor(type) {
  // Only these requests carry the file needed to initialize a fresh worker.
  if (type === "load" || type === "restore") {
    if (!engine || engine.closed) engine = openEngine();
  }
  if (!engine || engine.closed) throw new Error(ui.workerFailed);
  return engine;
}
const player = setupPlayer(
  (payload) => task(ui.prepareDiff, "difference", payload, () => {}),
  (message) => showError(message),
);
const localTypes = new Set([
  "declick",
  "microburst",
  "leveler",
  "local_spectral_correction",
]);
const operationSections = {
  declick: "noise", microburst: "noise", dynamic_eq: "persistent",
  leveler: "leveler", local_spectral_correction: "local-tone",
  equalizer: "frequency", subsonic: "subsonic", compressor: "dynamics",
  bass_mono: "stereo", stereo_width: "stereo", normalize: "loudness", limiter: "limiter",
};
const policySections = {
  goal: "loudness", target: "loudness", ceiling: "loudness", allowLimit: "limiter",
  textureMethod: "persistent", eq: "frequency", width: "stereo", widthEnabled: "stereo", ranges: "local-tone",
};
let reportKind = "before", raw = false, reportCache;

const taskPrefix = (type) => type === "render" ? "master-" : "";
function showError(message = "", prefix = taskPrefix(taskType)) {
  const error = $(prefix + "error");
  error.hidden = !message;
  error.textContent = message;
}
function showTaskControls(prefix, visible) {
  $(prefix + "cancel").hidden = !visible;
  $(prefix + "cancel").disabled = job?.signal.aborted ?? true;
  $(prefix + "progress-wrap").hidden = !visible;
}
function cancelTask() {
  if (!job || job.signal.aborted) return;
  const prefix = taskPrefix(taskType);
  job.abort();
  $(prefix + "cancel").disabled = true;
  $(prefix + "task-status").textContent = ui.cancelling;
}
function policy() {
  const p = {
    sourceType: state.source,
    truePeakCeilingDbtp: state.ceiling,
    allowLimiting: state.allowLimit,
    textureMethod: state.textureMethod,
    eqGains: state.eq,
    stereoWidthScale: state.widthEnabled ? state.width : undefined,
    repairRanges: state.ranges,
  };
  if (state.goal === "keep") p.targetLufs = null;
  if (state.goal === "custom" || Number.isFinite(Number(state.goal))) {
    p.targetLufs = state.target;
  }
  return p;
}
function selected() {
  if (!state.proposal) return [];
  return availableOperations(state.proposal).flatMap((op) => {
    const value = state.edits.get(op.id);
    const enabled = op.type === "stereo_width"
      ? state.widthEnabled
      : value?.enabled ?? op.selectedByDefault;
    return enabled && op.range
      ? [{
        id: op.id,
        strength: value?.strength ?? op.recommendedStrength,
        ...(value?.range ? { range: value.range } : {}),
      }]
      : [];
  });
}
function plan() {
  reportCache = undefined;
  state.plan = undefined;
  state.planKey = undefined;
  state.planError = "";
  if (state.proposal) {
    try {
      state.plan = validatePlan(state.proposal, selected());
      // Proposal permissions and explanatory metadata don't change the render.
      state.planKey = JSON.stringify(state.plan.operations.map(
        ({ id, type, strength, range, parameters }) => [id, type, strength, range, parameters],
      ));
    } catch (error) {
      state.planError = error.message;
    }
  }
}
function setProposal(value) {
  state.assessment = value.assessment;
  state.proposal = value.proposal;
  if (!state.proposal) {
    reportCache = undefined;
    plan();
    return;
  }
  if (!state.proposal.operations.some((op) => op.type === "limiter")) {
    state.edits.delete("limiter");
  }
  for (const op of availableOperations(state.proposal)) {
    const edit = state.edits.get(op.id);
    if (edit && !op.allowedStrengths.includes(edit.strength)) {
      state.edits.set(op.id, {
        ...edit,
        strength: op.recommendedStrength,
        range: undefined,
      });
    }
  }
  reportCache = undefined;
  plan();
}
function clearAnalysis() {
  for (
    const key of [
      "before",
      "assessment",
      "proposal",
      "plan",
      "planKey",
      "result",
      "failed",
      "planError",
      "focusId",
      "resultPlanKey",
      "resultNumber",
    ]
  ) {
    state[key] = undefined;
  }
  state.pages = {};
  state.openPlanGroups = new Set();
  $("master-task-status").textContent = "";
  showError("", "master-");
  state.textureMethod = "dynamic";
  state.pinnedTexture = null;
  state.eq = {};
  state.ranges = {};
  state.widthEnabled = false;
  state.width = 1;
  state.edits.clear();
  reportCache = undefined;
  reportKind = "before";
}
async function task(label, type, payload, commit, onError, refresh) {
  if (state.busy) return;
  const startedAt = performance.now();
  const controller = new AbortController();
  const prefix = taskPrefix(type);
  const status = $(prefix + "task-status");
  const progressBar = $(prefix + "progress");
  job = controller;
  taskType = type;
  state.busy = true;
  showError("", prefix);
  progressBar.removeAttribute("value");
  status.textContent = label;
  // Lock existing controls in place. Preserve the disabled state of dependent inputs.
  const focusKey = type === "propose" && document.activeElement?.dataset.key;
  const locked = document.querySelectorAll(
    "#analysis-rows :is(input, select, button[data-key]):enabled, #plan-list button[data-key]:enabled, #global-options input:enabled",
  );
  for (const control of locked) control.disabled = true;
  render("controls");
  let completed;
  try {
    const result = await engineFor(type).request(type, payload, {
      signal: controller.signal,
      progress: ({ stage, fraction }) => {
        if (controller.signal.aborted) return;
        status.textContent = stageNames[stage] ?? stage;
        if (Number.isFinite(fraction)) {
          progressBar.value = Math.max(0, Math.min(1, fraction));
        } else progressBar.removeAttribute("value");
      },
    });
    await commit(result);
    completed = result;
  } catch (error) {
    onError?.();
    const cancelled = error.name === "AbortError";
    status.textContent = cancelled ? ui.cancelled : ui.failed(label);
    if (!cancelled) showError(error.message || String(error), prefix);
  } finally {
    job = undefined;
    taskType = undefined;
    state.busy = false;
    for (const control of locked) control.disabled = false;
  }
  try {
    render(refresh ?? (["load", "analyze", "restore", "propose"].includes(type) ? "all" : "controls"));
    if (focusKey && document.activeElement === document.body) {
      document.querySelector('[data-key="' + CSS.escape(focusKey) + '"]')?.focus({ preventScroll: true });
    }
  } catch (error) {
    status.textContent = ui.displayFailed(label);
    showError(error.message || String(error), prefix);
    return;
  }
  if (completed) {
    const elapsed = type === "analyze"
      ? ui.elapsed(num((performance.now() - startedAt) / 1000, "", 1))
      : "";
    status.textContent = ui.completed(label, elapsed);
  }
  return completed;
}
async function changePolicy(keys, { resetEdits = false } = {}) {
  if (state.busy || !state.before) return;
  const saved = Object.fromEntries(
    Object.keys(keys).map((key) => [key, state[key]]),
  );
  Object.assign(state, keys);
  const sections = new Set(Object.keys(keys).map((key) => policySections[key]));
  const refresh = !resetEdits && sections.size === 1 ? [...sections][0] : "all";
  return task(ui.updateProposal, "propose", { policy: policy() }, (result) => {
    if (resetEdits) state.edits.clear();
    setProposal(result);
  }, () => Object.assign(state, saved), refresh);
}
function constrained(input) {
  if (!input.validity.valid || !Number.isFinite(input.valueAsNumber)) {
    input.reportValidity();
    return null;
  }
  return input.valueAsNumber;
}
function changeNumber(input, key) {
  const value = constrained(input);
  if (value !== null) changePolicy({ [key]: value });
}
function listen(range, id, row = id ? $("row-" + id) : null) {
  state.focusId = id;
  $("analysis-rows").querySelector(".highlighted")?.classList.remove("highlighted");
  row?.classList.add("highlighted");
  for (const mark of document.querySelectorAll(".mark[data-operation]")) {
    mark.classList.toggle("active", mark.dataset.operation === id);
  }
  const duration = state.meta.durationSec;
  if (range.endSec - range.startSec >= 0.5) player.listen(range);
  else {player.listen({
      startSec: Math.max(0, range.startSec - .5),
      endSec: Math.min(duration, range.endSec + .5),
    });}
}
const api = {
  page(type, page) {
    state.pages[type] = page;
    render(operationSections[type]);
  },
  bands(value) {
    state.bands = value;
    render("frequency");
  },
  curve(value) {
    state.curve = value;
    render("leveler");
  },
  listen,
  textureMethod(value) {
    changePolicy({ textureMethod: value });
  },
  pinTexture(enabled) {
    state.pinnedTexture = enabled ? state.before.noise.dynamicEq.methods[state.textureMethod].range : null;
    render("persistent");
  },
  previewEq(corrected) {
    if (state.busy) return;
    const method = state.textureMethod;
    const range = state.pinnedTexture ?? state.before.noise.dynamicEq.methods[method].range;
    player.previewEq(corrected, method, range,
      () => task(ui.prepareEq, "previewEq", { method, range }, () => {}));
  },
  listenAt(value, id, row) {
    listen({ startSec: value, endSec: value }, id, row);
  },
  goal(value) {
    changePolicy({
      goal: value,
      ...(!["auto", "keep", "custom"].includes(value)
        ? { target: Number(value) }
        : {}),
    });
  },
  target(input) {
    changeNumber(input, "target");
  },
  ceiling(input) {
    changeNumber(input, "ceiling");
  },
  enableWidth(value) {
    changePolicy({ widthEnabled: value });
  },
  width(input) {
    if (state.widthEnabled) changeNumber(input, "width");
  },
  allowLimit(value) {
    changePolicy({ allowLimit: value });
  },
  eq(id, input) {
    const value = constrained(input);
    if (value !== null) changePolicy({ eq: { ...state.eq, [id]: value } });
  },
  range(id, start, end) {
    end.setCustomValidity("");
    const startSec = constrained(start);
    if (startSec === null) return;
    const endSec = constrained(end);
    if (endSec === null) return;
    if (endSec <= startSec) {
      end.setCustomValidity(ui.invalidEnd);
      end.reportValidity();
      return;
    }
    api.confirmRange(id, { startSec, endSec });
  },
  confirmRange(id, range) {
    changePolicy({ ranges: { ...state.ranges, [id]: range } });
  },
  bulkControls(type, ops, scope = "") {
    const key = type + scope;
    const selectLabel = scope ? ui.selectGroup : ui.selectAll;
    const clearLabel = scope ? ui.clearGroup : ui.clearAll;
    const eligible = ops.filter((op) => op.range);
    const isSelected = (op) =>
      state.edits.get(op.id)?.enabled ?? op.selectedByDefault;
    return h(
      "div",
      { class: "control-group" },
      button(selectLabel, () => api.batch(type, true, eligible), {
        disabled: state.busy || !eligible.some((op) => !isSelected(op)),
        "data-key": "batch-select:" + key,
        "aria-label": types[type] + " " + selectLabel,
      }),
      button(clearLabel, () => api.batch(type, false, eligible), {
        disabled: state.busy || !eligible.some(isSelected),
        "data-key": "batch-clear:" + key,
        "aria-label": types[type] + " " + clearLabel,
      }),
    );
  },
  batch(type, enabled, group) {
    if (state.busy || !state.proposal) return;
    const original = selected();
    const chosen = new Set(original.map((request) => request.id));

    let operations = group.filter((op) => chosen.has(op.id) !== enabled);
    const count = operations.length;
    if (enabled) {
      const request = (op) => {
        const edit = state.edits.get(op.id);
        return {
          id: op.id,
          strength: edit?.strength ?? op.recommendedStrength,
          ...(edit?.range ? { range: edit.range } : {}),
        };
      };
      try {
        validatePlan(state.proposal, [...original, ...operations.map(request)]);
      } catch {
        const compatible = [...original];
        operations = operations.filter((op) => {
          const candidate = request(op);
          try {
            validatePlan(state.proposal, [...compatible, candidate]);
            compatible.push(candidate);
            return true;
          } catch {
            return false;
          }
        });
      }
    }
    for (const op of operations) {
      const previous = state.edits.get(op.id);
      state.edits.set(op.id, {
        strength: op.recommendedStrength,
        ...previous,
        enabled,
      });
    }
    plan();
    $("task-status").textContent = ui.batch(
      types[type],
      enabled,
      operations.length,
      count - operations.length,
    );
    render(operationSections[type]);
  },
  edit(op, patch) {
    if (state.busy) return;
    const prior = state.edits.get(op.id) ??
      { enabled: op.selectedByDefault, strength: op.recommendedStrength };
    if (patch.strength && patch.strength !== prior.strength) delete prior.range;
    state.edits.set(op.id, { ...prior, ...patch });
    plan();
    render(operationSections[op.type]);
  },
};
async function loadFile(file) {
  if (!file || state.busy) return;
  clearAnalysis();
  state.file = undefined;
  state.meta = undefined;
  state.source = "";
  showCacheStatus();
  player.original();
  const loaded = await task(stageNames.decode, "load", { file }, ({ meta, playback }) => {
    state.file = file;
    state.meta = meta;
    player.original(playback ?? file, meta);
  });
  if (loaded) await analyze();
}
async function analyze() {
  if (!state.file || state.before || state.busy) return;
  const completed = await task(ui.analyze, "analyze", {}, async (result) => {
    state.before = result.before;
    setProposal(result);
    if (canCacheAnalysis) {
      const {
        source,
        goal,
        target,
        ceiling,
        widthEnabled,
        width,
        allowLimit,
        eq,
        ranges,
      } = state;
      try {
        const bytes = await cacheAnalysis({
          file: state.file,
          before: state.before,
          settings: {
            source,
            goal,
            target,
            ceiling,
            widthEnabled,
            width,
            allowLimit,
            eq,
            ranges,
          },
        });
        showCacheStatus(
          ui.cached(num(bytes / 1_000_000, "MB", 2)),
        );
      } catch {
        showCacheStatus(ui.cacheFailed);
      }
    }
  });
  if (completed && state.source) {
    // Use the last selection made during analysis. Keep the measurements if proposal generation fails.
    const source = state.source;
    const status = $("task-status").textContent;
    state.source = "";
    if (await changePolicy({ source })) $("task-status").textContent = status;
  }
}

function showCacheStatus(message = "") {
  const status = $("cache-status");
  status.textContent = message;
  status.hidden = !message;
}

async function resumeAnalysis() {
  if (
    !canCacheAnalysis ||
    new URLSearchParams(location.search).get("resume") !== "1"
  ) return;
  let cached;
  try {
    cached = await readCachedAnalysis();
  } catch {
    showCacheStatus(ui.cacheReadFailed);
    return;
  }
  if (state.file || state.busy) return;
  if (!cached) {
    showCacheStatus(
      ui.noCache,
    );
    return;
  }
  const originalSettings = Object.fromEntries(
    Object.keys(cached.settings).map((key) => [key, state[key]]),
  );
  Object.assign(state, cached.settings);
  await task(ui.restore, "restore", {
    file: cached.file,
    before: cached.before,
    policy: policy(),
  }, async (result) => {
    state.file = cached.file;
    state.meta = result.meta;
    state.before = result.before;
    setProposal(result);
    player.original(result.playback ?? state.file, state.meta);
    if (cached.before.algorithmVersion !== result.before.algorithmVersion) {
      try {
        await cacheAnalysis({ ...cached, before: result.before });
      } catch {
        showCacheStatus(ui.cacheFailed);
      }
    }
  }, () => Object.assign(state, originalSettings));
}
function downloadResult(result, planKey, run) {
  if (!result.wav) {
    state.failed = result;
    showError(
      ui.verificationFailed,
    );
    return;
  }
  state.failed = undefined;
  state.result = result;
  state.resultPlanKey = planKey;
  state.resultNumber = run;
  reportCache = undefined;
  reportKind = "master";
  player.result(result.wav.blob, result.playback);
}
function hasCurrentResult() {
  return !!state.result && state.resultPlanKey === state.planKey;
}
function canMaster() {
  return !!state.source && !!state.proposal && !state.busy && !!state.plan?.operations.length && !hasCurrentResult();
}
async function master() {
  if (!canMaster()) return;
  const { planKey } = state;
  const operations = state.plan.operations;
  const reviewed = operations.filter((x) => x.requiresReview);
  const globals = operations.filter((x) => x.type === "equalizer");
  const hasLocalEq = operations.some((x) =>
    x.type === "local_spectral_correction"
  );
  if (reviewed.length || (globals.length && hasLocalEq)) {
    const dialog = $("review-dialog");
    $("review-list").replaceChildren(
      reviewed.length ? note(ui.listenReview) : null,
      globals.length && hasLocalEq ? note(ui.combinedEq) : "",
      h(
        "ul",
        null,
        reviewed.map((op) =>
          h(
            "li",
            null,
            text.labeled(
              types[op.type],
              (hasAdjustableStrength(op.type) ? strengths[op.strength] + " / " : "") +
                (op.scope === "local" ? interval(op.range) : text.full),
            ),
          )
        ),
      ),
    );
    dialog.returnValue = "cancel";
    dialog.showModal();
    const accepted = await new Promise((resolve) =>
      dialog.addEventListener(
        "close",
        () => resolve(dialog.returnValue === "accept"),
        { once: true },
      )
    );
    if (!accepted || !canMaster() || state.planKey !== planKey) return;
  }
  const run = (state.resultNumber ?? 0) + 1;
  const result = await task(ui.master, "render", {
    selections: selected(),
    outputOptions: { bitDepth: state.format },
  }, (result) => downloadResult(result, planKey, run));
  if (result?.wav) openReport(true);
  else if (result) $("master-task-status").textContent = ui.masterFailed;
}
async function changeFormat() {
  const desired = +$("bit-depth").value;
  if (state.busy || desired === state.format) return;
  if (!state.result) {
    state.format = desired;
    reportCache = undefined;
    render("controls");
    return;
  }
  const { resultPlanKey, resultNumber } = state;
  const result = await task(ui.reencode, "reencode", {
    outputOptions: { bitDepth: desired },
  }, (result) => {
    downloadResult(result, resultPlanKey, resultNumber);
    if (result.wav) state.format = desired;
  });
  if (result && !result.wav) {
    $("task-status").textContent = ui.reencodeFailed;
  }
}
function markers() {
  const selectedPlan = new Map(state.plan?.operations.map((op) => [op.id, op]));
  return state.proposal?.operations.filter((op) => localTypes.has(op.type)).map(
    (op) => {
      const edit = state.edits.get(op.id), planned = selectedPlan.get(op.id);
      const range = planned?.range ??
        (op.type === "leveler"
          ? op.parameters.ranges[edit?.strength ?? op.recommendedStrength]
          : op.range);
      return { ...op, enabled: !!planned, range };
    },
  ) ?? [];
}
function renderTimelines() {
  const ops = markers();
  const anchor = (op, range, position) => {
    if (range) listen(range, op.id);
    else api.listenAt(position, op.id);
    const same = state.proposal?.operations.filter((x) => x.type === op.type) ??
      [];
    const index = same.findIndex((x) => x.id === op.id);
    if (index >= 0 && !$("row-" + op.id)) {
      state.pages[op.type] = Math.floor(index / 12);
      render(operationSections[op.type]);
    }
    const row = $("row-" + op.id);
    if (row) {
      const cluster = row.closest(".burst-cluster");
      if (cluster) cluster.open = true;
      const group = row.closest(".analysis-group");
      if (group) group.open = true;
      row.scrollIntoView({ block: "nearest" });
      row.querySelector("input:not(:disabled),button:not(:disabled)")?.focus({
        preventScroll: true,
      });
    }
  };
  timeline($("plan-timeline"), state.meta, ops, state.focusId, {
    seek: player.seek,
    marker: anchor,
  });
  const groups = Array.from(localTypes, (type) => {
    const candidates = ops.filter((op) => op.type === type);
    if (!candidates.length) return null;
    const selected = candidates.filter((op) => op.enabled).length;
    const summary = h(
      "summary",
      null,
      ui.selection(types[type], selected, candidates.length),
    );
    const expanded = state.openPlanGroups ??= new Set();
    const group = h("details", { open: expanded.has(type) }, summary);
    group.addEventListener("toggle", () => {
      if (!group.isConnected) return;
      if (group.open) {
        expanded.add(type);
        fill();
      } else {
        expanded.delete(type);
      }
    });
    if (group.open) fill();
    function fill() {
      if (group.childElementCount > 1) return;
      group.append(
        api.bulkControls(type, candidates),
        table(
          [ui.period, text.strength, ui.status, ui.listen],
          candidates.map((op) => [
            op.range
              ? interval(op.range)
              : time(op.parameters.eventTimeSec, 3) + " / " + text.noRange,
            op.range
              ? strengths[
                state.edits.get(op.id)?.strength ?? op.recommendedStrength
              ]
              : "—",
            op.enabled
              ? ui.planned
              : op.range
              ? text.unselected
              : findingSeverity.minor,
            button(
              ui.listen,
              () => anchor(op, op.range, op.parameters?.eventTimeSec),
              { class: "text-button" },
            ),
          ]),
        ),
      );
    }
    return group;
  });
  $("local-plan").hidden = !ops.length;
  $("plan-list").replaceChildren(...groups.filter(Boolean));
}
function renderActualTimeline() {
  if (state.result) {
    const meta = { ...state.meta, waveform: state.result.waveform };
    const operations = state.result.report.appliedOperations.filter((op) =>
      op.applied
    );
    timeline($("actual-timeline"), meta, operations, state.focusId, {
      seek: player.seek,
      marker: (op, range) => listen(range, op.id),
    }, true);
  } else $("actual-timeline").replaceChildren();
}
let shownResult, shownFailure;
function renderResults() {
  const result = state.result ?? state.failed;
  $("results").hidden = !result;
  $("result-note").textContent = state.result
    ? ui.run(state.resultNumber) +
      (hasCurrentResult() ? ui.currentResult : ui.previousResult)
    : ui.noDownload;
  if (shownResult === state.result && shownFailure === state.failed) return;
  shownResult = state.result;
  shownFailure = state.failed;
  renderActualTimeline();
  if (!result) {
    $("result-body").replaceChildren();
    return;
  }
  const v = result.report.verification;
  $("verification-badge").textContent = judgments[v.status] ?? v.status;
  $("verification-badge").className = "badge " + v.status;
  $("result-body").replaceChildren(resultBody(result.report));
  if (state.failed && state.failed !== result) {
    $("result-body").append(
      h(
        "details",
        null,
        h("summary", null, ui.lastFailure),
        resultBody(state.failed.report),
      ),
    );
  }
}
function reports() {
  if (reportCache) return reportCache;
  if (!state.before) return {};
  const before = createReport({
    before: state.before,
    assessment: state.assessment,
    proposal: state.proposal,
  });
  if (state.proposal) before.masteringSettings = { policy: policy(), selections: selected(), bitDepth: state.format };
  reportCache = { before };
  if (state.result) {
    reportCache.master = state.result.report;
    reportCache.after = createReport({
      after: state.result.report.after,
      outputPolicy: state.result.report.proposal.policy,
    });
  }
  return reportCache;
}
function save(type) {
  if (!state.file) return;
  const name = exportName(state.file.name, reportKind, type);
  if (type === "wav") {
    if (state.result) down(state.result.wav.blob, name);
    return;
  }
  const report = reports()[reportKind];
  if (!report) return;
  const content = type === "log" ? formatLog(report) : formatJson(report);
  down(
    new Blob([content], {
      type: type === "log" ? "text/plain;charset=utf-8" : "application/json",
    }),
    name,
  );
}
function reportDialog() {
  const entries = reports(), report = entries[reportKind];
  if (!report) return;
  $("log-select").replaceChildren(
    ...Object.keys(entries).map((key) =>
      h("option", { value: key }, reportLabels[key])
    ),
  );
  $("log-select").value = reportKind;
  $("dialog-source").textContent = state.file.name + " / " +
    reportLabels[reportKind] +
    (reportKind === "before" ? "" : " / " + ui.run(state.resultNumber));
  $("log-raw").setAttribute("aria-pressed", raw);
  $("log-formatted").setAttribute("aria-pressed", !raw);
  $("dialog-body").replaceChildren(
    raw ? h("pre", null, formatLog(report)) : formatted(report),
  );
  $("dialog-body").scrollTop = 0;
  $("copy-status").textContent = "";
}

function openReport(showResult = false) {
  raw = false;
  $("report-dialog").showModal();
  reportDialog();
  if (showResult) {
    $("dialog-body").querySelector('[data-section="mastering-result"]')
      ?.scrollIntoView({ block: "start" });
  }
}

function render(section = "all") {
  const { busy, meta, file, before, result } = state;
  $("main").classList.toggle(
    "analysis-pending",
    !before || taskType === "analyze",
  );
  $("file-label").hidden = !meta;
  $("file-name").textContent = file?.name ?? "";
  $("file-meta").textContent = meta
    ? ui.fileMeta(
      time(meta.durationSec),
      num(meta.sampleRate, "Hz", 0),
      meta.channels,
      meta.bitDepth,
      meta.encoding ?? "",
    )
    : "";
  $("source-type").disabled = !meta || (busy && (taskType !== "analyze" || !!before));
  $("source-hint").hidden = !!state.source;
  $("policy-summary").hidden = !state.source;
  $("source-type").value = state.source;
  $("choose-file").disabled = busy;
  $("retry-analysis").hidden = busy || !meta || !!before;
  const mastering = taskType === "render";
  showTaskControls("", busy && !mastering);
  showTaskControls("master-", busy && mastering);
  const currentPolicy = state.source ? resolvePolicy(policy()) : null;
  const target = currentPolicy?.targetLufs;
  $("target-summary").textContent = !currentPolicy
    ? "—"
    : target == null
    ? text.keep
    : num(target, "LUFS", 1);
  $("strength-summary").textContent = currentPolicy
    ? strengths[currentPolicy.strengthCap]
    : "—";
  let compressorSummary = "—";
  if (currentPolicy) {
    const proposal = state.proposal;
    if (proposal?.policy.sourceType === currentPolicy.sourceType) {
      compressorSummary = proposal.operations.some((op) => op.type === "compressor")
        ? ui.compressorProposed
        : ui.noSuggestion;
    } else {
      compressorSummary = allowsCompressorProposal(currentPolicy.sourceType)
        ? ui.compressorPending
        : ui.noSuggestion;
    }
  }
  $("compressor-summary").textContent = compressorSummary;
  $("source-history-summary").hidden = currentPolicy?.sourceType !== "unknown";
  const analysisOnly = !!before && !state.proposal;
  $("settings-heading").hidden = analysisOnly;
  $("settings-prompt").hidden = !analysisOnly;
  $("analysis-rows").classList.toggle("analysis-only", analysisOnly);
  $("plan-source").hidden = !analysisOnly;
  $("plan-section").hidden = !before;
  const planned = state.plan?.operations ?? [];
  const locals = planned.filter((op) => op.scope === "local").length;
  const review = planned.filter((op) => op.requiresReview).length;
  $("plan-summary").textContent = before && !state.proposal ? ui.sourceHint : state.plan
    ? planned.length
      ? ui.planSummary(planned.length - locals, locals, review)
      : ui.noSelection
    : "";
  $("plan-error").hidden = !state.planError;
  $("plan-error").textContent = state.planError ?? "";
  $("reset").disabled = busy || !state.proposal;
  $("master").disabled = !canMaster();
  $("listen").hidden = !meta;
  $("bit-depth").disabled = busy;
  $("bit-depth").value = state.format;
  $("download-wav").disabled = !result;
  for (const id of ["download-json", "download-log", "view-log"]) {
    $(id).disabled = !before;
  }
  $("report-status").textContent = before
    ? ui.saving(reportLabels[reportKind]) +
      (reportKind === "before" ? "" : " / " + ui.run(state.resultNumber))
    : ui.saveHint;
  if (section === "all") {
    assessment(state);
    workspace(state, api);
  } else if (section === "limiter") {
    refreshLimiter(state, api);
  } else if (section !== "controls") {
    workspace(state, api, [section]);
  }
  const localSection = ["noise", "leveler", "local-tone"].includes(section);
  if (section !== "controls" && !localSection) globalPlan(state, api);
  if (section === "all" || localSection) {
    renderTimelines();
  }
  renderResults();
  player.updateBusy(busy);
}
$("source-type").onchange = (e) => {
  const source = e.target.value;
  if (!source || !state.file || $("source-type").disabled) return;
  if (state.before) changePolicy({ source });
  else {
    state.source = source;
    render("controls");
  }
};
$("choose-file").onclick = () => $("file-input").click();
$("file-input").onchange = (e) => {
  const file = e.target.files[0];
  e.target.value = "";
  loadFile(file);
};
const drop = $("drop-zone");
for (const event of ["dragenter", "dragover", "dragleave", "drop"]) {
  document.addEventListener(event, (e) => {
    if (!e.dataTransfer?.types.includes("Files")) return;
    e.preventDefault();
    const inside = drop.contains(e.target);
    if (event === "drop") {
      drop.classList.remove("drag");
      if (inside) loadFile(e.dataTransfer.files[0]);
    } else {drop.classList.toggle(
        "drag",
        inside && event !== "dragleave" && !state.busy,
      );}
  });
}
$("retry-analysis").onclick = () => {
  if (engine?.closed) loadFile(state.file);
  else analyze();
};
$("cancel").onclick = $("master-cancel").onclick = cancelTask;
$("master").onclick = master;
$("reset").onclick = () =>
  changePolicy({
    goal: "auto",
    target: -14,
    ceiling: -1,
    allowLimit: false,
    textureMethod: "dynamic",
    pinnedTexture: null,
    eq: {},
    widthEnabled: false,
    width: 1,
    ranges: {},
  }, { resetEdits: true });
$("bit-depth").onchange = changeFormat;
$("download-wav").onclick = () => save("wav");
$("download-json").onclick = () => save("json");
$("download-log").onclick = () => save("log");
$("dialog-download").onclick = () => save("log");
$("view-log").onclick = () => openReport();
$("close-log-top").onclick = $("close-log").onclick = () =>
  $("report-dialog").close();
$("report-dialog").addEventListener("close", () => {
  $("view-log").focus({ preventScroll: true });
  render("controls");
});
$("log-select").onchange = (e) => {
  reportKind = e.target.value;
  reportDialog();
};
$("log-raw").onclick = () => {
  raw = true;
  reportDialog();
};
$("log-formatted").onclick = () => {
  raw = false;
  reportDialog();
};
$("copy-log").onclick = async () => {
  const content = formatLog(reports()[reportKind]);
  try {
    if (!navigator.clipboard?.writeText) throw new Error();
    await navigator.clipboard.writeText(content);
    $("copy-status").textContent = ui.copied;
  } catch {
    const area = h("textarea", {
      value: content,
      readOnly: true,
      "aria-label": ui.copySource,
    });
    $("dialog-body").replaceChildren(area);
    area.focus();
    area.select();
    $("copy-status").textContent = document.execCommand("copy")
      ? ui.copied
      : ui.copyManual;
  }
};
render();
resumeAnalysis();
