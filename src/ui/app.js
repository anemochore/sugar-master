import {
  allowsCompressorProposal,
  resolvePolicy,
} from "../mastering/advisor.js";
import { validatePlan } from "../mastering/plan.js";
import { createReport, formatJson, formatLog } from "../reports/index.js";
import {
  $,
  button,
  down,
  h,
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
  resultBody,
  timeline,
  workspace,
} from "./views.js";
import { ALGORITHM_VERSION, SCHEMA_VERSION } from "../version.js";
import {
  cacheAnalysis,
  canCacheAnalysis,
  readCachedAnalysis,
} from "./analysis-cache.js";
import { openEngine } from "./engine-adapter.js";
import { setupPlayer } from "./player.js";

const stageNames = {
  analysis: "분석 시작",
  waveform: "파형 측정",
  stereo: "스테레오 측정",
  clicks: "클릭 검사",
  microbursts: "미세 잡음 검사",
  spectralNoise: "지속 잡음 검사",
  gainCurve: "레벨러 적용",
  denoiseAnalysis: "잡음 프로필 검사",
  denoiseRender: "잡음 완화",
  decode: "WAV 읽기",
  loading: "WAV 읽기",
  loudness: "음량 측정",
  truePeak: "True Peak 측정",
  spectrum: "스펙트럼 분석",
  discontinuity: "음색 변화 검사",
  noise: "잡음 검사",
  envelope: "레벨러 분석",
  processing: "보정 적용",
  encoding: "WAV 인코딩",
  reanalysis: "출력 재분석",
  verification: "출력 검증",
  limiter: "피크 제어",
};
let engine, job, taskType;
const state = {
  source: "",
  bands: "four",
  curve: "weak",
  goal: "auto",
  target: -14,
  ceiling: -1,
  width: 1,
  allowLimit: false,
  eq: {},
  ranges: {},
  pages: {},
  edits: new Map(),
  revision: 0,
  format: 24,
};
const sourceOptions = { auto: "음원 유형 기본값", keep: "원본 유지" };
const need = () => engine ??= openEngine();
const player = setupPlayer(
  (payload) => task("차분 준비", "difference", payload, () => {}),
  (message) => showError(message),
);
const localTypes = new Set([
  "declick",
  "microburst",
  "leveler",
  "local_spectral_correction",
]);
let reportKind = "before", raw = false, reportCache;

function showError(message = "") {
  $("error").hidden = !message;
  $("error").textContent = message;
}
function policy() {
  const p = {
    sourceType: state.source,
    truePeakCeilingDbtp: state.ceiling,
    allowLimiting: state.allowLimit,
    eqGains: state.eq,
    stereoWidthScale: state.width,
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
  return state.proposal.operations.flatMap((op) => {
    const value = state.edits.get(op.id);
    const enabled = value?.enabled ?? op.selectedByDefault;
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
  state.plan = undefined;
  state.planError = "";
  if (state.proposal) {
    try {
      state.plan = validatePlan(state.proposal, selected());
    } catch (error) {
      state.planError = error.message;
    }
  }
}
function setProposal(value) {
  state.assessment = value.assessment;
  state.proposal = value.proposal;
  for (const op of state.proposal.operations) {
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
      "result",
      "failed",
      "planError",
      "focusId",
      "resultRevision",
      "resultNumber",
    ]
  ) {
    state[key] = undefined;
  }
  state.pages = {};
  state.openPlanGroups = new Set();
  state.eq = {};
  state.ranges = {};
  state.width = 1;
  state.edits.clear();
  state.revision = 0;
  reportCache = undefined;
  reportKind = "before";
}
async function task(label, type, payload, commit, onError) {
  if (state.busy) return;
  const controller = new AbortController();
  job = controller;
  taskType = type;
  state.busy = true;
  showError();
  $("progress").removeAttribute("value");
  $("task-status").textContent = label;
  render();
  try {
    const result = await need().request(type, payload, {
      signal: controller.signal,
      progress: ({ stage, fraction }) => {
        $("task-status").textContent = stageNames[stage] ?? stage;
        if (Number.isFinite(fraction)) {
          $("progress").value = Math.max(0, Math.min(1, fraction));
        } else $("progress").removeAttribute("value");
      },
    });
    await commit(result);
    $("task-status").textContent = label + " 완료";
    return result;
  } catch (error) {
    onError?.();
    const cancelled = error.name === "AbortError";
    $("task-status").textContent = cancelled ? "작업 취소" : label + " 실패";
    if (!cancelled) showError(error.message || String(error));
  } finally {
    job = undefined;
    taskType = undefined;
    state.busy = false;
    render();
  }
}
async function changePolicy(keys, { resetEdits = false } = {}) {
  if (state.busy || !state.before) return;
  const saved = Object.fromEntries(
    Object.keys(keys).map((key) => [key, state[key]]),
  );
  Object.assign(state, keys);
  await task("보정 제안 갱신", "propose", { policy: policy() }, (result) => {
    if (resetEdits) state.edits.clear();
    setProposal(result);
    state.revision++;
  }, () => Object.assign(state, saved));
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
function listen(range) {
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
    render();
  },
  bands(value) {
    state.bands = value;
    render();
  },
  curve(value) {
    state.curve = value;
    render();
  },
  listen,
  listenAt(value) {
    listen({ startSec: value, endSec: value });
  },
  goal(value) {
    changePolicy({
      goal: value,
      ...(!sourceOptions[value] && value !== "custom"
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
  width(input) {
    changeNumber(input, "width");
  },
  allowLimit(value) {
    changePolicy({ allowLimit: value });
  },
  eq(id, input) {
    const value = constrained(input);
    if (value !== null) changePolicy({ eq: { ...state.eq, [id]: value } });
  },
  range(id, start, end) {
    const startSec = constrained(start), endSec = constrained(end);
    if (startSec === null || endSec === null) return;
    if (endSec <= startSec) {
      return showError("종료 시각을 시작 시각보다 뒤로 지정해.");
    }
    api.confirmRange(id, { startSec, endSec });
  },
  confirmRange(id, range) {
    changePolicy({ ranges: { ...state.ranges, [id]: range } });
  },
  bulkControls(type, ops) {
    const eligible = ops.filter((op) => op.range);
    const isSelected = (op) =>
      state.edits.get(op.id)?.enabled ?? op.selectedByDefault;
    return h(
      "div",
      { class: "control-group" },
      button("전체 선택", () => api.batch(type, true), {
        disabled: state.busy || !eligible.some((op) => !isSelected(op)),
        "data-key": "batch-select:" + type,
        "aria-label": types[type] + " 전체 선택",
      }),
      button("전체 해제", () => api.batch(type, false), {
        disabled: state.busy || !eligible.some(isSelected),
        "data-key": "batch-clear:" + type,
        "aria-label": types[type] + " 전체 해제",
      }),
    );
  },
  batch(type, enabled) {
    if (state.busy || !state.proposal) return;
    const original = selected();
    const chosen = new Set(original.map((request) => request.id));
    const group = state.proposal.operations.filter((op) =>
      op.type === type && op.range
    );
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
    if (operations.length) state.revision++;
    plan();
    $("task-status").textContent = types[type] + " " + operations.length +
      (enabled ? "개 선택" : "개 해제") +
      (operations.length < count
        ? " · 기존 계획과 충돌하는 " + (count - operations.length) + "개 제외"
        : "");
    render();
  },
  edit(op, patch) {
    if (state.busy) return;
    const prior = state.edits.get(op.id) ??
      { enabled: op.selectedByDefault, strength: op.recommendedStrength };
    if (patch.strength && patch.strength !== prior.strength) delete prior.range;
    state.edits.set(op.id, { ...prior, ...patch });
    state.revision++;
    plan();
    render();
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
  await task("WAV 읽기", "load", { file }, (meta) => {
    state.file = file;
    state.meta = meta;
    player.original(file, meta);
  });
}
async function analyze() {
  if (!state.file || !state.source || state.busy) return;
  await task("음원 분석", "analyze", { policy: policy() }, async (result) => {
    state.before = result.before;
    setProposal(result);
    state.revision++;
    if (canCacheAnalysis) {
      const { source, goal, target, ceiling, width, allowLimit, eq, ranges } =
        state;
      try {
        await cacheAnalysis({
          file: state.file,
          before: state.before,
          settings: {
            source,
            goal,
            target,
            ceiling,
            width,
            allowLimit,
            eq,
            ranges,
          },
        });
        showCacheStatus(
          "이 분석을 브라우저에 저장했어. ?resume=1로 다시 열 수 있어.",
        );
      } catch {
        showCacheStatus("분석을 브라우저에 저장하지 못했어.");
      }
    }
  });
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
    showCacheStatus("브라우저에 저장된 분석을 읽을 수 없어.");
    return;
  }
  if (state.file || state.busy) return;
  if (!cached) {
    showCacheStatus(
      "저장된 분석이 없어. WAV를 열고 분석하면 이후에 복원할 수 있어.",
    );
    return;
  }
  if (
    cached.before.schemaVersion !== SCHEMA_VERSION ||
    cached.before.algorithmVersion !== ALGORITHM_VERSION
  ) {
    await loadFile(cached.file);
    if (state.file) {
      state.source = cached.settings.source;
      showCacheStatus(
        "분석 엔진 버전이 달라졌어. 이 WAV를 다시 분석하면 새 결과를 저장해.",
      );
      render();
    }
    return;
  }

  const originalSettings = Object.fromEntries(
    Object.keys(cached.settings).map((key) => [key, state[key]]),
  );
  Object.assign(state, cached.settings);
  await task("저장된 분석 복원", "restore", {
    file: cached.file,
    before: cached.before,
    policy: policy(),
  }, (result) => {
    state.file = cached.file;
    state.meta = result.meta;
    state.before = result.before;
    setProposal(result);
    state.revision++;
    player.original(state.file, state.meta);
  }, () => Object.assign(state, originalSettings));
}
function downloadResult(result, revision, run) {
  if (!result.wav) {
    state.failed = result;
    showError(
      "출력 검증에 실패했어. 검증 내역은 마스터링 결과에서 확인할 수 있어.",
    );
    return;
  }
  state.failed = undefined;
  state.result = result;
  state.resultRevision = revision;
  state.resultNumber = run;
  reportCache = undefined;
  reportKind = "master";
  player.result(result.wav.blob, result.playback);
}
async function master() {
  if (!state.plan || state.busy) return;
  const operations = state.plan.operations;
  const reviewed = operations.filter((x) => x.requiresReview);
  const globals = operations.filter((x) => x.type === "equalizer");
  const hasLocalEq = operations.some((x) =>
    x.type === "local_spectral_correction"
  );
  if (reviewed.length || !operations.length || (globals.length && hasLocalEq)) {
    const dialog = $("review-dialog");
    $("review-list").replaceChildren(
      note(
        operations.length
          ? "아래 보정은 청취 확인이 권장돼."
          : "선택한 보정 없이 원본을 지정된 WAV 형식으로 내보낼게.",
      ),
      globals.length && hasLocalEq
        ? note("전역 EQ와 국소 EQ가 같은 실행 계획에 들어 있어.")
        : "",
      h(
        "ul",
        null,
        reviewed.map((op) =>
          h(
            "li",
            null,
            types[op.type] + " · " + strengths[op.strength] +
              (op.scope === "local"
                ? " · " + interval(op.range)
                : " · 곡 전체"),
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
    if (!accepted || state.busy) return;
  }
  const revision = state.revision, run = (state.resultNumber ?? 0) + 1;
  const result = await task("마스터링", "render", {
    selections: selected(),
    outputOptions: { bitDepth: state.format },
  }, (result) => downloadResult(result, revision, run));
  if (result && !result.wav) {
    $("task-status").textContent = "마스터링 검증 실패";
  }
}
async function changeFormat() {
  const desired = +$("bit-depth").value;
  if (state.busy || desired === state.format) return;
  if (!state.result) {
    state.format = desired;
    render();
    return;
  }
  const { resultRevision, resultNumber } = state;
  const result = await task("WAV 형식 변경", "reencode", {
    outputOptions: { bitDepth: desired },
  }, (result) => {
    downloadResult(result, resultRevision, resultNumber);
    if (result.wav) state.format = desired;
  });
  if (result && !result.wav) {
    $("task-status").textContent = "WAV 형식 검증 실패";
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
    state.focusId = op.id;
    if (range) listen(range);
    else api.listenAt(position);
    const same = state.proposal?.operations.filter((x) => x.type === op.type) ??
      [];
    const index = same.findIndex((x) => x.id === op.id);
    if (index >= 0) state.pages[op.type] = Math.floor(index / 12);
    render();
    const row = $("row-" + op.id);
    if (row) {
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
      types[type] + " · " + selected + " / " + candidates.length + " 선택",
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
          ["시간 구간", "강도", "상태", "청취"],
          candidates.map((op) => [
            op.range
              ? interval(op.range)
              : time(op.parameters.eventTimeSec, 3) + " · 범위 미확인",
            op.range
              ? strengths[
                state.edits.get(op.id)?.strength ?? op.recommendedStrength
              ]
              : "—",
            op.enabled ? "적용 예정" : op.range ? "미선택" : "청취 확인",
            button(
              "청취",
              () => anchor(op, op.range, op.parameters?.eventTimeSec),
              { class: "text-button" },
            ),
          ]),
        ),
      );
    }
    return group;
  });
  $("plan-list").replaceChildren(...groups.filter(Boolean));
  if (state.result) {
    const meta = { ...state.meta, waveform: state.result.waveform };
    const operations = state.result.report.appliedOperations.filter((op) =>
      op.applied
    );
    timeline($("actual-timeline"), meta, operations, state.focusId, {
      seek: player.seek,
      marker: (op, range) => listen(range),
    }, true);
  } else $("actual-timeline").replaceChildren();
}
function renderResults() {
  const result = state.result ?? state.failed;
  $("results").hidden = !result;
  if (!result) return;
  const v = result.report.verification;
  $("verification-badge").textContent = judgments[v.status] ?? v.status;
  $("verification-badge").className = "badge " + v.status;
  $("result-note").textContent = state.result
    ? "실행 " + state.resultNumber +
      (state.resultRevision !== state.revision
        ? " · 이전 설정의 결과"
        : " · 현재 설정의 결과")
    : "저장 가능한 WAV가 없어.";
  $("result-body").replaceChildren(resultBody(result.report));
  if (state.failed && state.failed !== result) {
    $("result-body").append(
      h(
        "details",
        null,
        h("summary", null, "최근 실행의 검증 실패 내역"),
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
  reportCache = { before };
  if (state.result) {
    reportCache.master = state.result.report;
    reportCache.after = createReport({ after: state.result.report.after });
  }
  return reportCache;
}
const reportLabels = {
  before: "원본 분석",
  master: "마스터링 통합",
  after: "출력 분석",
};
function save(type) {
  if (!state.file) return;
  const stem = state.file.name.replace(/\.wav$/i, "");
  if (type === "wav") {
    if (state.result) down(state.result.wav.blob, stem + ".master.wav");
    return;
  }
  const report = reports()[reportKind];
  if (!report) return;
  const content = type === "log" ? formatLog(report) : formatJson(report);
  down(
    new Blob([content], {
      type: type === "log" ? "text/plain;charset=utf-8" : "application/json",
    }),
    stem + "." + reportKind + "." + type,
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
  $("dialog-source").textContent = state.file.name + " · " +
    reportLabels[reportKind] +
    (reportKind === "before" ? "" : " · 실행 " + state.resultNumber);
  $("log-raw").setAttribute("aria-pressed", raw);
  $("log-formatted").setAttribute("aria-pressed", !raw);
  $("dialog-body").replaceChildren(
    raw ? h("pre", null, formatLog(report)) : formatted(report),
  );
  $("copy-status").textContent = "";
}
function render() {
  const { busy, meta, file, before, result } = state;
  $("main").classList.toggle(
    "analysis-pending",
    !before || taskType === "analyze",
  );
  $("file-label").hidden = !meta;
  $("file-name").textContent = file?.name ?? "";
  $("file-meta").textContent = meta
    ? time(meta.durationSec) + " · " + num(meta.sampleRate, "Hz", 0) +
      " · " + meta.channels + "채널 · " + meta.bitDepth + "비트 " +
      (meta.encoding ?? "")
    : "";
  $("source-type").disabled = busy || !meta;
  $("source-type").value = state.source;
  $("choose-file").disabled = busy;
  $("analyze").disabled = busy || !meta || !state.source;
  $("cancel").hidden = !busy;
  $("cancel").disabled = job?.signal.aborted ?? true;
  $("progress-wrap").hidden = !busy;
  const currentPolicy = state.source ? resolvePolicy(policy()) : null;
  const target = currentPolicy?.targetLufs;
  $("target-summary").textContent = !currentPolicy
    ? "—"
    : target == null
    ? "원본 유지"
    : num(target, "LUFS", 1);
  $("strength-summary").textContent = currentPolicy
    ? strengths[currentPolicy.strengthCap]
    : "—";
  $("compressor-summary").textContent = !currentPolicy
    ? "—"
    : allowsCompressorProposal(currentPolicy.sourceType)
    ? "분석 결과에 따라 제안"
    : "제안 없음";
  $("source-history-summary").hidden = currentPolicy?.sourceType !== "unknown";
  $("plan-section").hidden = !before;
  const planned = state.plan?.operations ?? [];
  const locals = planned.filter((op) => op.scope === "local").length;
  const review = planned.filter((op) => op.requiresReview).length;
  $("plan-summary").textContent = state.plan
    ? planned.length
      ? "전역 " + (planned.length - locals) + "개 · 국소 " + locals +
        "개 · 청취 검토 " + review + "개"
      : "선택된 보정 없음 · 원본 유지"
    : "";
  $("plan-error").hidden = !state.planError;
  $("plan-error").textContent = state.planError ?? "";
  $("reset").disabled = busy || !before;
  $("master").disabled = busy || !state.plan;
  $("listen").hidden = !meta;
  $("bit-depth").disabled = busy;
  $("bit-depth").value = state.format;
  $("download-wav").disabled = !result;
  for (const id of ["download-json", "download-log", "view-log"]) {
    $(id).disabled = !before;
  }
  $("report-status").textContent = before
    ? "저장할 보고서 · " + reportLabels[reportKind] +
      (reportKind === "before" ? "" : " · 실행 " + state.resultNumber)
    : "분석을 완료하면 보고서를 저장할 수 있어.";
  assessment(state);
  workspace(state, api);
  renderTimelines();
  renderResults();
  player.updateBusy(busy);
}
$("source-type").onchange = (e) => {
  const source = e.target.value;
  if (!source || !state.file || state.busy) return;
  if (state.before) changePolicy({ source });
  else {
    state.source = source;
    render();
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
$("analyze").onclick = analyze;
$("cancel").onclick = () => {
  job?.abort();
  $("cancel").disabled = true;
  $("task-status").textContent = "취소 중";
};
$("master").onclick = master;
$("reset").onclick = () =>
  changePolicy({
    goal: "auto",
    target: -14,
    ceiling: -1,
    allowLimit: false,
    eq: {},
    width: 1,
    ranges: {},
  }, { resetEdits: true });
$("bit-depth").onchange = changeFormat;
$("download-wav").onclick = () => save("wav");
$("download-json").onclick = () => save("json");
$("download-log").onclick = () => save("log");
$("dialog-download").onclick = () => save("log");
$("view-log").onclick = () => {
  raw = false;
  reportDialog();
  $("report-dialog").showModal();
};
$("close-log-top").onclick = $("close-log").onclick = () =>
  $("report-dialog").close();
$("report-dialog").addEventListener("close", () => {
  $("view-log").focus();
  render();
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
    $("copy-status").textContent = "LOG를 복사했어.";
  } catch {
    const area = h("textarea", {
      value: content,
      readOnly: true,
      "aria-label": "복사할 원시 LOG",
    });
    $("dialog-body").replaceChildren(area);
    area.focus();
    area.select();
    $("copy-status").textContent = document.execCommand("copy")
      ? "LOG를 복사했어."
      : "선택한 원시 LOG를 복사해.";
  }
};
render();
resumeAnalysis();
