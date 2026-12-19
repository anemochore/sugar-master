import { TEM_HIGH_RES_FREQUENCIES } from "../../vendor/ems-residual.js";
import {
  $,
  button,
  chip,
  h,
  interval,
  judgments,
  labels,
  note,
  num,
  pick,
  signed,
  strengths,
  table,
  time,
  types,
} from "./dom.js";

const names = {
  bass: "저역",
  lowMid: "중저역",
  highMid: "중고역",
  high: "고역",
};
const findingSections = {
  bass_balance_review: "01",
  impulse: "02",
  microburst: "02",
  spectral_noise: "02",
  subsonic_energy: "03",
  level_variation: "04",
  restricted_dynamics: "05",
  bass_mono_loss: "06",
  printed_clipping: "07",
  near_full_scale: "07",
  spectral_discontinuity: "08",
};
const findingSeverity = {
  minor: "청취 확인",
  moderate: "주의",
  severe: "심각",
};
const metric = (key, block) => {
  const [label, unit] = labels[key];
  return label + " " +
    num(block[key], unit, unit === "샘플" || unit === "개" ? 0 : 2);
};
const field = (label, input) => h("label", { class: "inline" }, label, input);
const empty = () => note("분석 후 확인할 수 있어.");
const noProposal = () => note("현재 설정에서 엔진이 제안한 보정이 없어.");
const info = (title, ...lines) =>
  h("div", null, h("strong", null, title), ...lines);

function row(left, right, options = {}) {
  return h(
    "div",
    {
      class: "pair" +
        (options.selected ? " selected" : "") +
        (options.highlighted ? " highlighted" : ""),
      ...(options.id ? { id: "row-" + options.id } : {}),
    },
    h("div", null, left),
    h("div", null, right),
  );
}
function header(section, title, controls) {
  return { section, title, controls };
}
function showFindingSection(section) {
  const group = $("analysis-section-" + section);
  if (!group) return;
  group.open = true;
  group.scrollIntoView({ block: "start" });
  group.querySelector("summary").focus({ preventScroll: true });
}
function numeric(value, limits, handler, opts = {}) {
  return h("input", {
    type: "number",
    class: "number-input",
    value,
    ...limits,
    ...opts,
    onchange: (e) => handler(e.target),
  });
}
function check(label, checked, action, opts = {}) {
  return field(
    label,
    h("input", {
      type: "checkbox",
      checked,
      ...opts,
      onchange: (e) => action(e.target.checked),
    }),
  );
}
function refs(object) {
  return object ? JSON.stringify(object, null, 2) : "—";
}
function details(label, value) {
  const detail = h("details", null, h("summary", null, label));
  detail.addEventListener("toggle", () => {
    if (detail.open && detail.childElementCount === 1) {
      detail.append(h("pre", null, refs(value)));
    }
  });
  return detail;
}
function band(b) {
  return info(
    b.label ?? names[b.id] ?? b.id,
    h(
      "span",
      { class: "frequency" },
      b.frequency ? num(b.frequency, "Hz", 1) : num(b.lowHz, "Hz", 0) + "–" +
        num(b.effectiveHighHz ?? b.highHz, "Hz", 0),
    ),
    h(
      "div",
      { class: "meter-line" },
      h("meter", {
        class: "band-bar",
        min: 0,
        max: 1,
        value: b.ratio || 0,
        "aria-label": "에너지 비율",
      }),
      b.status === "unavailable" ? "측정 불가" : num(b.dbfs, "dBFS") +
        (b.ratio == null ? "" : " · " + num(b.ratio * 100, "%", 1)),
    ),
  );
}
const current = (state, op) =>
  state.edits.get(op.id) ??
    { enabled: op.selectedByDefault, strength: op.recommendedStrength };
function operation(state, api, op, extras) {
  if (!op) return noProposal();
  const value = current(state, op);
  const range = op.type === "leveler"
    ? op.parameters.ranges[value.strength]
    : op.range;
  return h(
    "div",
    null,
    h(
      "div",
      { class: "operation-head" },
      check(
        types[op.type] ?? op.type,
        value.enabled,
        (enabled) => api.edit(op, { enabled }),
        { disabled: state.busy || !range, "data-key": op.id + ":on" },
      ),
      range
        ? chip(
          value.enabled ? "선택됨" : "미선택",
          value.enabled ? "planned" : "",
        )
        : chip("범위 미확인", "review"),
    ),
    h(
      "div",
      { class: "control-group" },
      field(
        "강도",
        pick(
          Object.fromEntries(op.allowedStrengths.map((x) => [x, strengths[x]])),
          value.strength,
          (strength) => api.edit(op, { strength }),
          state.busy || !range,
          op.id + ":strength",
        ),
      ),
      op.scope === "local" && range
        ? button("청취", () => api.listen(range), { class: "text-button" })
        : null,
      note("권장 강도 " + strengths[op.recommendedStrength]),
      op.requiresReview ? chip("청취 후 확인", "review") : null,
    ),
    note(
      op.scope === "local"
        ? (range
          ? interval(range) + " · 검출 구간만 적용"
          : "영향 범위가 확인되면 보정할 수 있어.")
        : "곡 전체",
    ),
    extras,
    details("보정 근거와 한계", {
      reasonCodes: op.reasonCodes,
      limitations: op.limitations,
      parameters: op.parameters,
    }),
  );
}
const local = ["declick", "microburst", "leveler", "local_spectral_correction"];
const pageSize = 12;
function candidates(state, api, type, ops, left, right, output) {
  if (!ops.length) {
    output.push(
      row(info(types[type], note("탐지된 후보가 없어.")), noProposal()),
    );
    return;
  }
  output.push(row(
    info(types[type], note(ops.length + "개 후보")),
    api.bulkControls(type, ops),
  ));
  const page = Math.min(
    state.pages[type] ?? 0,
    Math.ceil(ops.length / pageSize) - 1,
  );
  for (const op of ops.slice(page * pageSize, (page + 1) * pageSize)) {
    output.push(row(left(op), operation(state, api, op, right?.(op)), {
      id: op.id,
      selected: current(state, op).enabled,
      highlighted: state.focusId === op.id,
    }));
  }
  if (ops.length > pageSize) {
    output.push(
      row(
        note(types[type] + " " + ops.length + "개"),
        h(
          "div",
          { class: "page-controls" },
          button("이전", () => api.page(type, page - 1), {
            disabled: page === 0,
          }),
          h(
            "span",
            null,
            (page + 1) + " / " + Math.ceil(ops.length / pageSize),
          ),
          button("다음", () => api.page(type, page + 1), {
            disabled: (page + 1) * pageSize >= ops.length,
          }),
        ),
      ),
    );
  }
}
function drawLine(points, className, description, kind = "wave") {
  const canvas = h("canvas", {
    class: className,
    width: 800,
    height: kind === "wave" ? 74 : 52,
    role: "img",
    "aria-label": description,
  });
  const ctx = canvas.getContext("2d");
  const width = canvas.width, middle = canvas.height / 2;
  ctx.strokeStyle = "#40575a";
  ctx.beginPath();
  ctx.moveTo(0, middle);
  ctx.lineTo(width, middle);
  ctx.stroke();
  ctx.strokeStyle = "#80e6be";
  ctx.beginPath();
  if (kind === "wave") {
    points.forEach((peak, i) => {
      const x = (i + 0.5) * width / points.length,
        y = Math.min(1, peak) * (middle - 3);
      ctx.moveTo(x, middle - y);
      ctx.lineTo(x, middle + y);
    });
  } else {
    const scale = points.reduce(
      (max, value) => Math.max(max, Math.abs(value)),
      1,
    );
    points.forEach((value, i) => {
      const x = i * width / Math.max(1, points.length - 1),
        y = middle - value * (middle - 3) / scale;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
  }
  ctx.stroke();
  return canvas;
}
function renderGroups(state, api) {
  const b = state.before, ops = state.proposal?.operations ?? [];
  const all = (type) => ops.filter((x) => x.type === type);
  const single = (type) => all(type)[0];
  const out = [];
  const disabled = state.busy || !b;
  const views = { four: "4대역", seven: "7대역", detail: "상세 대역" };
  out.push(
    header(
      "01",
      "주파수 밸런스",
      field(
        "대역 보기",
        pick(views, state.bands, api.bands, disabled, "bands"),
      ),
    ),
  );
  if (!b) out.push(row(empty(), note("±2 dB 수동 EQ")));
  else {
    const bands = b.spectrum.displayBands;
    const viewBands = state.bands === "four"
      ? bands
      : state.bands === "seven"
      ? b.spectrum.bhBands
      : b.spectrum.referenceGrid.densityDb.map((dbfs, i) => ({
        id: String(i),
        frequency: TEM_HIGH_RES_FREQUENCIES[i],
        dbfs,
        status: dbfs === null ? "unavailable" : "measured",
      }));
    for (const entry of viewBands ?? []) {
      out.push(
        row(
          band(entry),
          state.bands === "four"
            ? eqRow(entry)
            : note("전역 EQ 설정은 4대역 보기에서 조정해."),
        ),
      );
    }
    out.push(
      row(
        state.bands === "detail" ? null : note(
          "비중은 이 곡의 가청 대역 에너지에서 각 대역이 차지하는 비율이야.",
        ),
        note("곡 전체 EQ · 대역별 청취 제안이 있으면 해당 행에 표시돼."),
      ),
    );
  }
  function eqRow(b) {
    const op = ops.find((x) => x.id === "eq-" + b.id);
    const recommendation = op?.parameters.suggestedGainDb;
    const value = state.eq[b.id] ?? op?.parameters.gainDb ?? 0;
    return h(
      "div",
      { class: "control-group" },
      field(
        "EQ " + (b.label ?? names[b.id] ?? b.id),
        numeric(
          value,
          { min: -2, max: 2, step: .1 },
          (input) => api.eq(b.id, input),
          {
            disabled: disabled || b.status === "unavailable",
            "data-key": "eq:" + b.id,
          },
        ),
      ),
      op
        ? check(
          "적용",
          current(state, op).enabled,
          (enabled) => api.edit(op, { enabled }),
          { disabled, "data-key": op.id + ":on" },
        )
        : note("0 dB · 대기"),
      recommendation == null ? null : note(
        "저역 컷 청취 제안 " + signed(recommendation) + " · 120 Hz 아래 비중 " +
          num(op.parameters.lowEndReliance * 100, "%", 1) + " (청취 기준 " +
          num(op.parameters.reviewRatio * 100, "%", 0) + ")",
      ),
    );
  }
  out.push(header("02", "클릭·짧은 잡음", "검출된 후보별 적용"));
  if (!b) out.push(row(empty(), noProposal()));
  else {
    const found = new Map(
      [...b.noise.clicks, ...b.noise.bursts].map((x) => [x.id, x]),
    );
    if (b.noise.burstReview) {
      const { minimumScore, detectedCount, reviewCount } = b.noise.burstReview;
      out.push(row(
        info(
          "마이크로 버스트",
          note(
            "검출 " + detectedCount + "개 · 검토 표시 " + reviewCount + "개",
          ),
        ),
        note(
          "검출 점수 " + num(minimumScore) +
            " 이상만 표시 · 음악 성분일 수 있어.",
        ),
      ));
    }
    for (const type of ["declick", "microburst"]) {
      candidates(
        state,
        api,
        type,
        all(type),
        (op) => {
          const detection = found.get(op.id);
          return info(
            types[type],
            note(
              interval(detection.range) +
                (type === "microburst" ? " · 검출 점수 " : " · 신뢰도 ") +
                (typeof detection.confidence === "number"
                  ? num(detection.confidence)
                  : detection.confidence),
            ),
            details("검출값", detection),
          );
        },
        null,
        out,
      );
    }
    out.push(
      row(
        info(
          "스펙트럼 잡음",
          note(
            b.noise.spectral.status === "unavailable"
              ? "측정 불가"
              : "지속성 잔류 성분",
          ),
          details("잡음 분석값", b.noise.spectral),
        ),
        operation(state, api, single("spectral_denoise")),
      ),
    );
  }
  out.push(
    header("03", "서브소닉", null),
    row(
      b
        ? info(
          "초저역",
          note(num(b.spectrum.subsonicDbfs, "dBFS")),
          b.spectrum.lowEndReliance == null ? null : note(
            "저역 의존도 " + num(b.spectrum.lowEndReliance * 100, "%", 1),
          ),
        )
        : empty(),
      operation(state, api, single("subsonic")),
    ),
  );
  out.push(
    header(
      "04",
      "국소 레벨 변동",
      b
        ? field(
          "미리보기 강도",
          pick(strengths, state.curve, api.curve, false, "curve"),
        )
        : null,
    ),
  );
  if (!b) out.push(row(empty(), noProposal()));
  else {
    const curve = b.leveler.curves[state.curve];
    const segments = b.leveler.segments[state.curve] ?? [];
    const totalDuration = segments.reduce(
      (total, segment) => total + segment.durationSec,
      0,
    );
    out.push(
      row(
        info(
          "레벨러 분석",
          note(
            "게인 조절 구간 " + segments.length + "개 · 총 " +
              time(totalDuration, 1),
          ),
          note("같은 방향으로 이어지는 조절은 한 구간으로 묶어."),
          drawLine(
            b.leveler.envelopeDb,
            "curve-canvas",
            "시간별 입력 엔벨로프",
            "curve",
          ),
          details("분석 창", {
            windowSec: b.leveler.windowSec,
            hopSec: b.leveler.hopSec,
            targetDb: b.leveler.targetDb,
            risk: b.leveler.risk,
          }),
        ),
        info(
          "게인 곡선 미리보기",
          drawLine(curve ?? [], "curve-canvas", "레벨러 게인 곡선", "curve"),
        ),
      ),
    );
    candidates(
      state,
      api,
      "leveler",
      all("leveler"),
      (op) =>
        info(
          "레벨러 후보",
          note(interval(op.range)),
          note(num(op.range.endSec - op.range.startSec, "초")),
          note("의도적인 고조일 수 있어."),
          details(
            "구간별 검출값",
            b.leveler.segments.strong.find((seg) => seg.id === op.id),
          ),
        ),
      (op) => {
        const sel = current(state, op),
          range = op.parameters.ranges[sel.strength],
          hop = b.leveler.hopSec;
        const curve = b.leveler.curves[sel.strength].slice(
          Math.floor(range.startSec / hop),
          Math.ceil(range.endSec / hop) + 1,
        );
        return drawLine(
          curve,
          "curve-canvas",
          "구간별 " + strengths[sel.strength] + " 게인 곡선",
          "curve",
        );
      },
      out,
    );
  }
  const items = (group, keys) =>
    b ? keys.map((key) => note(metric(key, b[group]))) : empty();
  out.push(
    header("05", "다이내믹", null),
    row(
      info(
        "다이내믹 측정",
        items("dynamics", ["dr", "plrDb", "crestFactorDb"]),
        items("loudness", ["loudnessRangeLu"]),
      ),
      operation(state, api, single("compressor")),
    ),
  );
  const width = single("stereo_width"), bass = single("bass_mono");
  out.push(
    header("06", "스테레오", null),
    row(
      info(
        "스테레오·모노 호환성",
        items("stereo", ["width", "correlation", "balanceDb", "monoLossDb"]),
      ),
      h(
        "div",
        null,
        field(
          "폭 배율",
          numeric(state.width, { min: .8, max: 1.2, step: .01 }, api.width, {
            disabled: disabled || b?.info.channels !== 2,
            "data-key": "width",
          }),
        ),
        width ? operation(state, api, width) : null,
        bass ? operation(state, api, bass) : null,
        !width && !bass ? noProposal() : null,
      ),
    ),
  );
  const norm = single("normalize"), limit = single("limiter");
  out.push(
    header("07", "음량 및 피크", null),
    row(
      info(
        "원본 음량",
        items("loudness", [
          "integratedLufs",
          "truePeakDbtp",
          "samplePeakDbfs",
          "rmsDbfs",
        ]),
        items("qc", [
          "hardClipEvents",
          "longestHardClipRun",
          "clipEvents",
          "dcOffsetDbfs",
        ]),
        b?.qc.hardClipExamples?.length
          ? h(
            "details",
            null,
            h("summary", null, "풀스케일 반복 구간 청취"),
            table(
              ["시간", "채널", "연속 샘플", "청취"],
              b.qc.hardClipExamples.map((example) => [
                interval(example),
                b.info.channels === 1
                  ? "모노"
                  : example.channel === 0
                  ? "L"
                  : "R",
                String(example.samples),
                button("청취", () => api.listen(example), {
                  class: "text-button",
                }),
              ]),
            ),
          )
          : null,
      ),
      h(
        "div",
        null,
        h(
          "div",
          { class: "control-group" },
          field(
            "목표",
            pick(
              {
                auto: "음원 유형 기본값",
                keep: "원본 유지",
                "-18": "−18 LUFS",
                "-16": "−16 LUFS",
                "-14": "−14 LUFS",
                "-12": "−12 LUFS",
                "-10": "−10 LUFS",
                custom: "직접 지정",
              },
              state.goal,
              api.goal,
              disabled,
              "goal",
            ),
          ),
          state.goal === "custom"
            ? field(
              "목표 LUFS",
              numeric(
                state.target,
                { min: -40, max: -6, step: .1 },
                api.target,
                { disabled, "data-key": "target" },
              ),
            )
            : null,
          field(
            "True Peak 상한",
            numeric(
              state.ceiling,
              { min: -12, max: 0, step: .1 },
              api.ceiling,
              { disabled, "data-key": "peak" },
            ),
          ),
        ),
        norm
          ? operation(
            state,
            api,
            norm,
            note(
              "예상 게인 " + signed(norm.parameters.expectedGainDb) +
                " · 예상 " + num(norm.parameters.estimatedLufs, "LUFS"),
            ),
          )
          : noProposal(),
        note(
          "Suno에서 만들었고 리마스터하지 않은 곡은 기본 목표 음량으로 −14 LUFS를 권장해.",
        ),
        check("리미팅 제안 허용", state.allowLimit, api.allowLimit, {
          disabled,
          "data-key": "allowLimit",
        }),
        limit ? operation(state, api, limit) : null,
      ),
    ),
  );
  out.push(header("08", "국소 음색 변화", null));
  if (!b) out.push(row(empty(), noProposal()));
  else {
    const events = new Map(b.discontinuities.map((x) => [x.id, x]));
    candidates(
      state,
      api,
      "local_spectral_correction",
      all("local_spectral_correction"),
      (op) => {
        const event = events.get(op.findingIds[0]);
        return info(
          time(event.timeSec, 3) + " · " +
            num(event.rawScore, "/ " + event.scoreScale[1]),
          note(event.types.join(" · ") + " · " + event.confidence),
          note(
            "검출 창 " + interval(event.detectionRange) + " · 영향 " +
              interval(event.affectedRange),
          ),
          button("이 시점 청취", () => api.listenAt(event.timeSec), {
            class: "text-button",
          }),
          table(
            ["대역", "에너지 변화"],
            event.displayBands.map(
              (b) => [names[b.id] ?? b.id, signed(b.changeDb)],
            ),
          ),
          details("변화 근거", event),
        );
      },
      (op) => {
        const event = events.get(op.findingIds[0]);
        if (!op.parameters.bands.length) {
          return note("보정 가능한 잔류 대역이 확인되지 않았어.");
        }
        const suggestion = event.rangeSuggestion;
        const draft = suggestion?.range;
        const confirmed = state.ranges[event.id];
        const value = confirmed ?? draft;
        const suggestedInUse = confirmed && draft &&
          confirmed.startSec === draft.startSec &&
          confirmed.endSec === draft.endSec;
        const start = numeric(
          +(value?.startSec ?? event.timeSec).toFixed(3),
          { min: 0, max: b.info.durationSec, step: .001 },
          () => {},
          { disabled },
        );
        const end = numeric(
          value ? +value.endSec.toFixed(3) : "",
          { min: 0, max: b.info.durationSec, step: .001 },
          () => {},
          { disabled },
        );
        const boundary = {
          scan_limit: "분석한 범위의 끝",
          track_end: "음원의 끝에 근접",
          insufficient_signal: "끝 이후 신호가 약해",
          contrast_not_confirmed: "끝 이후 같은 대역 변화가 확인되지 않아",
        };
        return h(
          "div",
          null,
          draft
            ? h(
              "div",
              null,
              note(
                "청취 구간 제안 " + interval(draft) + " · " +
                  boundary[suggestion.stopReason],
              ),
              h(
                "div",
                { class: "control-group" },
                button("제안 구간 듣기", () => api.listen(draft), {
                  "data-key": op.id + ":suggested-listen",
                }),
                button(
                  "제안 범위 사용",
                  () => api.confirmRange(event.id, draft),
                  {
                    disabled: disabled || suggestedInUse,
                    "data-key": op.id + ":use-range",
                  },
                ),
              ),
            )
            : note("연속해서 확인할 수 있는 청취 구간이 부족해."),
          h(
            "div",
            { class: "control-group" },
            field("시작(초)", start),
            field("끝(초)", end),
            button("입력 범위 확인", () => api.range(event.id, start, end), {
              disabled,
            }),
          ),
        );
      },
      out,
    );
    const other = b.discontinuities.filter((ev) =>
      !all("local_spectral_correction").some((op) =>
        op.findingIds.includes(ev.id)
      )
    );
    if (other.length) {
      out.push(
        row(
          h(
            "details",
            null,
            h("summary", null, "그 밖의 변화 " + other.length + "건"),
            other.map((event) =>
              h(
                "div",
                { class: "row-line" },
                time(event.timeSec, 3) + " · " + num(event.rawScore, "/10") +
                  " · " + event.anomalyLevel,
                button("청취", () => api.listenAt(event.timeSec), {
                  class: "text-button",
                }),
              )
            ),
          ),
          note("현재 분석의 보정 제안에 포함되지 않은 변화"),
        ),
      );
    }
  }
  if (b) {
    out.push(
      header("extra", "추가 분석", null),
      row(
        h(
          "div",
          null,
          details("스펙트럼 특성", b.spectrum.descriptors),
          details("스테레오 대역", b.stereo.bands),
          details("다이내믹스 타임라인", b.dynamics.timeline),
          details("무음·DC·클리핑", b.qc),
          details("피치 분석", b.pitch),
        ),
        note("읽기 전용 측정값"),
      ),
    );
  }
  return out;
}
export function assessment(state) {
  const a = state.assessment;
  if (!a) {
    $("assessment").removeAttribute("data-status");
    $("assessment-title").textContent = "종합 판정";
    $("assessment-summary").textContent =
      "WAV를 불러와 분석을 시작하면 아래에서 음량, 음색, 보정 가능성을 확인할 수 있어.";
    $("assessment-reasons").replaceChildren();
    return;
  }
  $("assessment").dataset.status = a.status;
  $("assessment-title").textContent = judgments[a.status] ?? a.status;
  $("assessment-summary").textContent = a.findingIds.length
    ? "판정 근거 " + a.findingIds.length + "개"
    : "판정에 사용된 추가 보정 근거가 없어.";
  $("assessment-reasons").replaceChildren(
    ...state.before.findings.filter((x) => a.findingIds.includes(x.id)).map(
      (f) =>
        h(
          "p",
          null,
          f.message,
          " · " + (findingSeverity[f.severity] ?? f.severity),
          f.range ? " · " + interval(f.range) : "",
          findingSections[f.type]
            ? h("a", {
              class: "finding-link",
              href: "#analysis-section-" + findingSections[f.type],
              onclick: (event) => {
                event.preventDefault();
                showFindingSection(findingSections[f.type]);
              },
            }, findingSections[f.type] + "번 섹션 보기")
            : null,
        ),
    ),
    a.cautions.length ? note(a.cautions.join(" · ")) : "",
  );
}
export function workspace(state, api) {
  const focus = document.activeElement?.dataset.key;
  const target = $("analysis-rows");
  const collapsed = state.collapsedAnalysisSections ??= new Set();
  for (const group of target.querySelectorAll(".analysis-group")) {
    if (group.open) collapsed.delete(group.dataset.section);
    else collapsed.add(group.dataset.section);
  }
  const bySection = new Map();
  for (const finding of state.before?.findings ?? []) {
    const section = findingSections[finding.type];
    if (!section) continue;
    const flags = bySection.get(section) ?? { count: 0, issue: false };
    flags.count++;
    flags.issue ||= finding.severity === "severe" ||
      finding.severity === "moderate";
    bySection.set(section, flags);
  }
  const groups = [];
  let group;
  for (const entry of renderGroups(state, api)) {
    if (entry.section) {
      const { section, title, controls } = entry;
      const flags = bySection.get(section);
      group = h(
        "details",
        {
          id: "analysis-section-" + section,
          class: "analysis-group",
          "data-section": section,
          open: !collapsed.has(section),
        },
        h(
          "summary",
          { class: "fold-heading" },
          section === "extra" ? null : h("span", { class: "number" }, section),
          h("span", { class: "fold-title" }, title),
          flags
            ? h(
              "span",
              { class: "section-flag " + (flags.issue ? "issue" : "check") },
              h("span", { "aria-hidden": "true" }, "★"),
              (flags.issue ? "주의 " : "청취 확인 ") + flags.count,
            )
            : null,
        ),
      );
      if (controls) {
        group.append(row(null, h("div", { class: "control-group" }, controls)));
      }
      groups.push(group);
    } else {
      group.append(entry);
    }
  }
  target.replaceChildren(...groups);
  if (focus) {
    Array.from($("analysis-rows").querySelectorAll("[data-key]")).find((x) =>
      x.dataset.key === focus
    )?.focus({ preventScroll: true });
  }
}
export function timeline(
  target,
  meta,
  operations,
  active,
  callbacks,
  actual = false,
) {
  target.replaceChildren();
  if (!meta) return;
  const cursor = h("span", { class: "playhead", "aria-hidden": "true" });
  const wave = h(
    "div",
    { class: "track-space wave" },
    drawLine(meta.waveform, "waveform", "음원 피크 파형"),
    cursor,
  );
  wave.addEventListener("click", (e) => {
    const bounds = wave.getBoundingClientRect();
    callbacks.seek((e.clientX - bounds.left) / bounds.width * meta.durationSec);
  });
  const chart = h(
    "div",
    { class: "timeline" },
    h(
      "div",
      { class: "track" },
      h("div", { class: "track-name" }, actual ? "출력 파형" : "원본 파형"),
      wave,
    ),
  );
  for (const type of local) {
    const marks = operations.filter((op) => op.type === type);
    const track = h("div", { class: "track-space" });
    for (const op of marks) {
      const range = actual ? op.actualRange : op.range;
      const position = range?.startSec ?? op.parameters?.eventTimeSec;
      if (!Number.isFinite(position)) continue;
      const disposition = actual
        ? "applied"
        : op.enabled && range
        ? "planned"
        : op.requiresReview
        ? "review"
        : "excluded";
      const text = types[type] + " · " +
        (range ? interval(range) : time(position, 3) + " · 범위 미확인");
      const marker = button(" ", () => callbacks.marker(op, range, position), {
        class: "mark " + disposition + (active === op.id ? " active" : ""),
        "data-kind": type,
        title: text,
        "aria-label": text,
      });
      marker.style.left = (100 * position / meta.durationSec) + "%";
      if (range) {
        marker.style.width = Math.max(
          .55,
          100 * (range.endSec - range.startSec) / meta.durationSec,
        ) + "%";
      }
      track.append(marker);
    }
    chart.append(
      h(
        "div",
        { class: "track" },
        h("div", { class: "track-name" }, types[type] + " · " + marks.length),
        track,
      ),
    );
  }
  chart.append(
    h(
      "div",
      { class: "axis" },
      [0, .25, .5, .75, 1].map((r) =>
        h("span", null, time(meta.durationSec * r))
      ),
    ),
  );
  target.append(
    chart,
    h(
      "p",
      { class: "legend" },
      actual
        ? "채운 마커 · 실제 적용 범위"
        : "채운 마커 · 적용 예정 / 점선 · 미선택 / 빗금 · 청취 검토",
    ),
  );
}
export function compareTable(comparison) {
  const models = Object.entries(labels).map(([key, [label, unit]]) => {
    const item = comparison[key] ?? comparison.stereo?.[key] ?? {};
    return [
      label,
      num(item.before, unit),
      num(item.after, unit),
      signed(item.delta, key === "integratedLufs" ? "LU" : unit),
      judgments[item.status] ?? item.status ?? "측정 불가",
    ];
  });
  return table(["측정값", "원본", "출력", "변화", "판정"], models);
}
export function resultBody(report) {
  const { verification: v, appliedOperations: ops, encoding } = report;
  if (!v) return note("검증 결과가 없어.");
  const result = h("div", null);
  if (v.target) {
    result.append(
      note(
        "목표 " + num(v.target.requestedLufs, "LUFS") + " · " +
          num(v.target.measuredLufs, "LUFS") + " · " +
          (judgments[v.target.targetStatus] ?? v.target.targetStatus) +
          " / 상한 " + num(v.target.ceilingDbtp, "dBTP") + " · " +
          num(v.target.measuredTruePeakDbtp, "dBTP") + " · " +
          (judgments[v.target.truePeakStatus] ?? v.target.truePeakStatus),
      ),
    );
  }
  if (encoding) {
    result.append(
      note(
        encoding.bitDepth + "비트 " + encoding.encoding + " · 클리핑 " +
          encoding.clippedSamples + "샘플",
      ),
    );
  }
  if (v.issues.length) {
    result.append(h(
      "ul",
      null,
      v.issues.map((issue) =>
        h("li", null, issue.code, issue.message ? " · " + issue.message : null)
      ),
    ));
  }
  if (ops.length) {
    result.append(
      h("h3", null, "실제 적용 범위"),
      table(
        ["보정", "요청 범위", "실제 범위", "결과"],
        ops.map(
          (op) => [
            types[op.type],
            interval(op.requestedRange),
            op.actualRange ? interval(op.actualRange) : "—",
            h(
              "div",
              null,
              op.applied ? strengths[op.strength] + " · 적용" : op.reason,
              details("실제 설정값", op.actualSettings),
            ),
          ],
        ),
      ),
    );
  }
  if (v.comparison) {
    const comparison = v.comparison;
    result.append(compareTable(comparison));
    for (
      const [title, bands] of [["표시 대역", comparison.displayBands], [
        "상세 대역",
        comparison.detailedBands,
      ]]
    ) {
      result.append(
        h(
          "details",
          null,
          h("summary", null, title + " 전후 변화"),
          table(
            ["대역", "원본 dBFS", "출력 dBFS", "레벨 Δ", "음색 Δ"],
            bands.map(
              (x) => [
                x.id,
                num(x.before),
                num(x.after),
                signed(x.delta),
                signed(x.tonalChange.delta),
              ],
            ),
          ),
        ),
      );
    }
    if (comparison.discontinuities.length || comparison.newFindings.length) {
      result.append(
        details("국소 변화 검증", {
          tracked: comparison.discontinuities,
          newFindings: comparison.newFindings,
        }),
      );
    }
  }
  return result;
}
export function formatted(report) {
  const result = h(
    "div",
    null,
    note(
      "Sugar Master " + report.engineVersion + " · 분석 " +
        report.algorithmVersion,
    ),
  );
  for (
    const [title, analysis] of [["원본 분석", report.before], [
      "출력 분석",
      report.after,
    ]]
  ) {
    if (!analysis) continue;
    result.append(
      h("h3", null, title),
      note(
        analysis.info.sampleRate + " Hz · " + analysis.info.channels +
          "채널 · " + time(analysis.info.durationSec, 3),
      ),
      note(
        [
          "integratedLufs",
          "samplePeakDbfs",
          "truePeakDbtp",
          "rmsDbfs",
          "loudnessRangeLu",
        ].map((k) => metric(k, analysis.loudness)).join(" · "),
      ),
      note(
        ["dr", "plrDb", "crestFactorDb"].map((k) =>
          metric(k, analysis.dynamics)
        ).join(" · "),
      ),
      note(
        ["width", "correlation", "balanceDb", "monoLossDb"].map((k) =>
          metric(k, analysis.stereo)
        ).join(" · "),
      ),
      table(
        ["주파수 대역", "에너지"],
        analysis.spectrum.displayBands.map((b) => [b.id, num(b.dbfs, "dBFS")]),
      ),
      h(
        "details",
        null,
        h("summary", null, "분석 소견 " + analysis.findings.length + "개"),
        analysis.findings.map((f) =>
          note(f.message + (f.range ? " · " + interval(f.range) : ""))
        ),
      ),
    );
  }
  if (report.assessment) {
    result.append(
      h(
        "h3",
        null,
        judgments[report.assessment.status] ?? report.assessment.status,
      ),
      note(report.assessment.findingIds.join(" · ") || "추가 판정 근거 없음"),
    );
  }
  if (report.proposal) {
    result.append(
      h(
        "details",
        null,
        h(
          "summary",
          null,
          "보정 제안 " + report.proposal.operations.length + "개",
        ),
        note("선택 " + (report.plan?.operations.length ?? 0) + "개"),
        details("제안 및 선택 범위", {
          proposed: report.proposal.operations,
          chosen: report.plan?.operations ?? [],
        }),
      ),
    );
  }
  if (report.verification) result.append(resultBody(report));
  else result.append(note("보정 및 출력 검증은 아직 실행하지 않았어."));
  return result;
}
