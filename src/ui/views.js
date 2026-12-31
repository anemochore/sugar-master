import { burstGroups } from "../reports/burst-groups.js";
import { resolvePolicy } from "../mastering/advisor.js";
import { availableOperations } from "../mastering/plan.js";
import { TONE_REVIEW_SCORE } from "../analyzers/discontinuity.js";
import {
  appliedRow,
  comparisonRows,
  encodingLine,
  issueLine,
  reportSections,
  targetRows,
} from "../reports/content.js";
import {
  advice,
  issues,
  names,
  noiseFindingLabels,
  noiseText,
  reasons,
  sectionHelp,
  sectionTitles,
  dynamicEqText,
  textureMethods,
  text,
  ui,
} from "../i18n/index.js";
import {
  changeDescription,
  detectionRanges,
  estimatedGain,
  localEqEvidence,
  findingLine,
  labelDetection,
  levelContrast,
  metric,
  noiseEvidence,
  peakReviewMessage,
  changeScores,
  dynamicEqEvidence,
  sunoNoiseAdvice,
  subsonicReference,
  suggestedRange,
} from "../i18n/format.js";
import { EQ_PEAK_REVIEW } from "../analyzers/balance.js";
import {
  BASS_REVIEW_GAIN_DB,
  bassReviewMessage,
  THRESHOLDS,
} from "../diagnostics/findings.js";
import { TEM_HIGH_RES_FREQUENCIES } from "../../vendor/ems-residual.js";
import {
  $,
  button,
  chip,
  h,
  hasAdjustableStrength,
  interval,
  judgments,
  note,
  num,
  pick,
  signed,
  strengths,
  table,
  time,
  types,
} from "./dom.js";

function defaultGoalLabel(sourceType) {
  if (!sourceType) return text.goal;
  const { targetLufs } = resolvePolicy({ sourceType });
  return ui.defaultGoal(targetLufs == null ? ui.keepLoudness : num(targetLufs, "LUFS", 0));
}

const sectionOrder = Object.keys(sectionTitles);
const sectionNumber = (section) =>
  String(sectionOrder.indexOf(section) + 1).padStart(2, "0");

const { sectionSources, assessmentDescriptions, localEqStrengthHelp } =
  sectionHelp({
    THRESHOLDS,
    TONE_REVIEW_SCORE,
    EQ_PEAK_REVIEW,
    BASS_REVIEW_GAIN_DB,
    signed,
  });
const findingSections = {
  bass_balance_review: "frequency",
  persistent_band_peak: "frequency",
  impulse: "noise",
  microburst: "noise",
  subsonic_energy: "subsonic",
  level_variation: "leveler",
  spectral_discontinuity: "local-tone",
  restricted_dynamics: "dynamics",
  bass_mono_loss: "stereo",
  printed_clipping: "loudness",
  near_full_scale: "loudness",
};
const field = (label, input) => h("label", { class: "inline" }, label, input);
const empty = () => note(ui.pending);
const noProposal = () => note(ui.noProposal);
const info = (title, ...lines) =>
  h("div", null, h("strong", null, title), ...lines);

function row(left, right, options = {}) {
  return h(
    "div",
    {
      class: "pair" +
        (options.class ? " " + options.class : "") +
        (options.selected ? " selected" : "") +
        (options.highlighted ? " highlighted" : ""),
      ...(options.id ? { id: "row-" + options.id } : {}),
    },
    h("div", null, left),
    h("div", null, right),
  );
}
function header(section, controls) {
  return { section, controls };
}
function infoTooltip(id, label, content) {
  return h(
    "span",
    { class: "section-info" },
    button("i", (event) => event.preventDefault(), {
      class: "section-info-button",
      "aria-label": label,
      "aria-describedby": id,
    }),
    h(
      "span",
      {
        class: "section-tooltip",
        id,
        role: "tooltip",
        tabIndex: -1,
        onclick: (event) => event.preventDefault(),
      },
      content,
    ),
  );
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
        "aria-label": ui.ratio,
      }),
      b.status === "unavailable" ? judgments.unavailable : num(b.dbfs, "dBFS") +
        (b.ratio == null ? "" : " / " + num(b.ratio * 100, "%", 1)),
    ),
  );
}
const current = (state, op) =>
  state.edits.get(op.id) ??
    { enabled: op.selectedByDefault, strength: op.recommendedStrength };
function operation(state, api, op, extras, candidateLabel) {
  if (!op) return noProposal();
  const value = current(state, op);
  const hasRangeSetup = op.type === "local_spectral_correction";
  const strengthRequiresSelection = hasRangeSetup;
  const adjustableStrength = hasAdjustableStrength(op.type);
  const range = op.type === "leveler"
    ? op.parameters.ranges[value.strength]
    : op.range;
  return h(
    "div",
    null,
    hasRangeSetup ? extras : null,
    h(
      "div",
      { class: "operation-head" },
      check(
        candidateLabel
          ? text.apply
          : ui.operationLabels[op.type] ?? types[op.type] ?? op.type,
        value.enabled,
        (enabled) => api.edit(op, { enabled }),
        {
          disabled: state.busy || !range,
          "data-key": op.id + ":on",
          ...(candidateLabel
            ? { "aria-label": ui.applyTo(candidateLabel) }
            : {}),
        },
      ),
      range
        ? chip(
          value.enabled ? text.selected : text.unselected,
          value.enabled ? "planned" : "",
        )
        : chip(text.noRange, "review"),
    ),
    h(
      "div",
      {
        class: hasRangeSetup
          ? "control-group local-eq-strength"
          : "control-group",
      },
      adjustableStrength
        ? field(
          text.strength,
          pick(
            Object.fromEntries(
              op.allowedStrengths.map((x) => [x, strengths[x]]),
            ),
            value.strength,
            (strength) => api.edit(op, { strength }),
            state.busy || !range ||
              (strengthRequiresSelection && !value.enabled),
            op.id + ":strength",
          ),
        )
        : null,
      hasRangeSetup
        ? infoTooltip(
          op.id + "-strength-help",
          ui.strengthHelp,
          localEqStrengthHelp,
        )
        : null,
      op.scope === "local" && range
        ? button(ui.listen, () => api.listen(range, op.id), { class: "text-button" })
        : null,
      adjustableStrength && !op.manualOnly
        ? note(text.recommended + " " + strengths[op.recommendedStrength])
        : null,
      op.requiresReview && (!op.manualOnly || value.enabled) ? chip(text.listen, "review") : null,
    ),
    hasRangeSetup ? null : note(
      op.scope === "local"
        ? (range ? ui.onlyDetected(interval(range)) : ui.pendingRange)
        : text.full,
    ),
    hasRangeSetup ? null : extras,
    details(ui.rationale, {
      reasonCodes: op.reasonCodes,
      limitations: op.limitations,
      parameters: op.parameters,
    }),
  );
}
const local = ["declick", "microburst", "leveler", "local_spectral_correction"];
const pageSize = 12;
function burstRows(state, api, groups, ops, left, output) {
  const byId = new Map(ops.map((op) => [op.id, op]));
  for (const { events, range } of groups) {
    const members = events.map((event) => byId.get(event.id));
    const id = "cluster-" + members[0].id;
    const selected = state.proposal ? members.filter((op) => current(state, op).enabled).length : null;
    const play = {
      startSec: Math.max(0, range.startSec - 0.5),
      endSec: Math.min(state.meta.durationSec, range.endSec + 0.5),
    };
    output.push(row(
      h("div", { class: "control-group" }, h("strong", null, interval(range)),
        button(text.burstListen, () => api.listen(play, id), {
          class: "text-button", "data-key": id + ":play",
        })),
      state.proposal ? api.bulkControls("microburst", members, ":" + id) : null,
      { id, class: "burst-heading", highlighted: state.focusId === id },
    ));
    const detailId = "details-" + id;
    output.push(h("details", {
      id: detailId, class: "burst-cluster", open: $(detailId)?.open ?? false,
    }, h("summary", null, text.burstDetails(members.length, selected)),
    members.map((op) => row(left(op),
      state.proposal
        ? operation(state, api, op, null, types.microburst + " " + interval(op.range))
        : button(ui.listen, () => api.listen(op.range, op.id), { class: "text-button" }),
      { id: op.id, class: "noise-candidate", selected: current(state, op).enabled,
        highlighted: state.focusId === op.id },
    ))));
  }
}
function candidates(state, api, type, ops, left, right, output, countLabel, groups) {
  const label = type === "declick" ? noiseFindingLabels.impulse[0] : types[type];
  output.push(row(
    h(
      "div",
      { class: "candidate-group-heading" },
      h("h4", null, label),
      note(groups ? text.reviewCount(ops.length, groups.length) : countLabel ?? text.candidates(ops.length)),
      ops.length && type === "microburst" ? note(advice.microburst) : null,
      ops.length && type === "declick" ? note(advice.impulse) : null,
    ),
    !state.proposal ? null : ops.length ? api.bulkControls(type, ops) : noProposal(),
    { id: "group-" + type, class: "candidate-group" },
  ));
  if (!ops.length) return;
  if (groups) return burstRows(state, api, groups, ops, left, output);
  const page = Math.min(
    state.pages[type] ?? 0,
    Math.ceil(ops.length / pageSize) - 1,
  );
  for (const op of ops.slice(page * pageSize, (page + 1) * pageSize)) {
    const noiseCandidate = type === "declick";
    const candidateLabel = noiseCandidate
      ? types[type] + " " + interval(op.range)
      : undefined;
    output.push(row(
      left(op),
      state.proposal ? operation(state, api, op, right?.(op), candidateLabel)
        : noiseCandidate ? button(ui.listen, () => api.listen(op.range, op.id), { class: "text-button" }) : null,
      {
        id: op.id,
        class: noiseCandidate ? "noise-candidate" : undefined,
        selected: current(state, op).enabled,
        highlighted: state.focusId === op.id,
      },
    ));
  }
  if (ops.length > pageSize) {
    output.push(
      row(
        note(ui.count(label, ops.length)),
        h(
          "div",
          { class: "page-controls" },
          button(ui.previous, () => api.page(type, page - 1), {
            disabled: page === 0,
          }),
          h(
            "span",
            null,
            (page + 1) + " / " + Math.ceil(ops.length / pageSize),
          ),
          button(ui.next, () => api.page(type, page + 1), {
            disabled: (page + 1) * pageSize >= ops.length,
          }),
        ),
      ),
    );
  }
}
function drawLine(points, className, description, kind = "wave", fixedScale) {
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
    const scale = fixedScale ?? points.reduce(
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
function globalLabel(op, strength) {
  const p = op.parameters;
  if (op.type === "dynamic_eq") return types.dynamic_eq + " (" + textureMethods[p.method] + ")";
  if (op.type === "normalize") return ui.planGain(signed(p.expectedGainDb));
  if (op.type === "equalizer") {
    return types.equalizer + " (" + names[p.bandId] + " " + signed(p.gainDb) + ")";
  }
  const label = types[op.type] ?? op.type;
  return hasAdjustableStrength(op.type) ? label + " (" + strengths[strength] + ")" : label;
}

export function globalPlan(state, api) {
  const target = $("global-options");
  const focus = target.contains(document.activeElement) && document.activeElement.dataset.key;
  const options = [];
  for (const op of availableOperations(state.proposal)) {
    if (op.scope !== "global" || op.type === "stereo_width") continue;
    const value = current(state, op);
    options.push(check(
      globalLabel(op, value.strength),
      value.enabled,
      (enabled) => api.edit(op, { enabled }),
      { "data-key": "global:" + op.id },
    ));
  }
  // Keep the manual scale available when switching it off removes the proposal.
  if (state.meta?.channels === 2 && state.width !== 1) {
    options.push(check(ui.planWidth(num(state.width)), state.widthEnabled, api.enableWidth,
      { "data-key": "global:stereo-width" }));
  }
  $("global-plan").hidden = !options.length;
  target.replaceChildren(...options);
  if (focus) target.querySelector('[data-key="' + CSS.escape(focus) + '"]')?.focus({ preventScroll: true });
}

function limiterContent(state, api) {
  const status = state.proposal?.limiterStatus;
  if (!state.allowLimit || !status || status === "disabled") return [];
  const limit = state.proposal.operations.find((op) => op.type === "limiter");
  const content = [note(ui.limiterStatus[status])];
  if (limit) {
    content.push(operation(state, api, limit, note(
      text.peakReduction + " " + num(limit.parameters.maxReductionDb, "dB", 0),
    )));
  }
  return content;
}

export function refreshLimiter(state, api) {
  $("analysis-section-loudness").querySelector('[data-key="allowLimit"]').checked = state.allowLimit;
  const empty = $("no-level-proposal");
  if (empty) empty.hidden = state.allowLimit;
  const slot = $("limiter-proposal");
  const restoreFocus = slot.contains(document.activeElement);
  slot.replaceChildren(...limiterContent(state, api));
  if (restoreFocus) slot.querySelector("input")?.focus({ preventScroll: true });
}

function renderGroups(state, api, sections) {
  const wanted = (key) => !sections || sections.includes(key);
  const b = state.before, ops = availableOperations(state.proposal);
  const all = (type) => ops.filter((x) => x.type === type);
  const single = (type) => all(type)[0];
  const out = [];
  const disabled = state.busy || !b;
  const readOnly = b && !state.proposal;
  if (wanted("frequency")) {
    const views = { four: ui.four, seven: ui.seven, detail: ui.detail };
    out.push(
      header(
        "frequency",
        field(
          ui.bandView,
          pick(views, state.bands, api.bands, disabled, "bands"),
        ),
      ),
    );
    if (!b) out.push(row(empty(), note(ui.manualEq)));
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
            readOnly ? null : state.bands === "four" ? eqRow(entry) : note(ui.eqInFour),
          ),
        );
      }
      out.push(
        row(
          state.bands === "detail" ? null : note(
            ui.shareGuide,
          ),
          readOnly ? null : note(
            ui.eqGuide,
          ),
        ),
      );
    }
    function eqRow(b) {
      const op = ops.find((x) => x.id === "eq-" + b.id);
      const recommendation = op?.parameters.suggestedGainDb;
      const peak = op?.parameters.peakReview;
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
            text.apply,
            current(state, op).enabled,
            (enabled) => api.edit(op, { enabled }),
            { disabled, "data-key": op.id + ":on" },
          )
          : note(ui.eqIdle),
        peak
          ? note(
            peakReviewMessage(peak),
          )
          : recommendation == null
          ? null
          : note(bassReviewMessage(op.parameters.lowEndReliance)),
        peak
          ? note(
            state.eq[b.id] == null ? ui.peakGuide : ui.manualGuide,
          )
          : null,
      );
    }
  }
  if (wanted("noise")) {
    out.push(
      header("noise"),
    );
    if (!b) out.push(row(empty(), noProposal()));
    else {
      const found = new Map(
        [...b.noise.clicks, ...b.noise.bursts].map((x) => [x.id, x]),
      );
      for (const type of ["declick", "microburst"]) {
        const candidatesOfType = readOnly ? (type === "declick" ? b.noise.clicks : b.noise.bursts) : all(type);
        candidates(
          state,
          api,
          type,
          candidatesOfType,
          (op) => {
            const detection = found.get(op.id);
            return info(
              interval(detection.range),
              note(noiseEvidence(detection, b.info.channels).join(" / ")),
              details(ui.detection, detection),
            );
          },
          null,
          out,
          undefined,
          type === "microburst"
            ? burstGroups(candidatesOfType.map((op) => found.get(op.id)))
            : undefined,
        );
      }
      const remaster = sunoNoiseAdvice(b, state.source);
      if (remaster) out.push(row(note(remaster), null, { id: "suno-remaster" }));
    }
  }
  if (wanted("persistent")) {
    const result = b?.noise.dynamicEq;
    const methods = result?.methods;
    const eq = result?.status === "measured" ? methods?.[state.textureMethod] : result;
    const t = dynamicEqText;
    const testUrl = location.protocol === "file:" ? "https://anemochore.github.io/sugar-master/listen/"
      : globalThis.SUGAR_WORKER_SOURCE ? "./listen/" : "../../listen/?dev=1";
    const [status, ...lines] = dynamicEqEvidence(eq);
    out.push(
      header("persistent"),
      row(
        b ? h("div", null,
          chip(status, eq?.listenRecommended ? "review" : ""),
          lines.map(note),
          state.pinnedTexture ? note(t.listen(interval(state.pinnedTexture))) : null,
          !readOnly && eq?.range ? check(t.pin, !!state.pinnedTexture, api.pinTexture, { "data-key": "texture-pin" }) : null,
          !readOnly && eq?.range ? h("div", { class: "control-group" },
            button(ui.eqOriginal, () => api.previewEq(false), { "data-key": "eq-original" }),
            button(ui.eqPreview, () => api.previewEq(true), { "data-key": "eq-preview" }),
          ) : null,
        ) : empty(),
        h("div", null,
          readOnly ? null : field(t.method, pick(textureMethods, state.textureMethod, api.textureMethod,
            disabled || !methods?.dynamic?.range, "texture-method")),
          readOnly ? null : note(t.description[state.textureMethod]),
          note(t.preference),
          h("a", { href: testUrl, target: "_blank", rel: "noopener noreferrer", class: "text-button texture-test" }, t.test),
          readOnly ? null : operation(state, api, single("dynamic_eq")),
        ),
      ),
    );
  }
  if (wanted("subsonic")) {
    out.push(
      header("subsonic"),
      row(
        b
          ? info(
            text.sub,
            note(num(b.spectrum.subsonicDbfs, "dBFS")),
            note(subsonicReference(b.spectrum)),
          )
          : empty(),
        readOnly ? null : operation(state, api, single("subsonic")),
      ),
    );
  }
  if (wanted("leveler")) {
    out.push(header("leveler"));
    if (!b) out.push(row(empty(), noProposal()));
    else {
      const curve = b.leveler.curves[state.curve];
      const previewScale = b.leveler.curves.strong.reduce(
        (max, gainDb) => Math.max(max, Math.abs(gainDb)),
        1,
      );
      const segments = b.leveler.segments[state.curve] ?? [];
      const totalDuration = segments.reduce(
        (total, segment) => total + segment.durationSec,
        0,
      );
      out.push(
        row(
          h(
            "div",
            { class: "leveler-analysis" },
            info(
              ui.originalPeak,
              note(
                ui.peakGuideChart,
              ),
              drawLine(
                b.leveler.envelopeDb,
                "curve-canvas",
                ui.peakChart,
                "curve",
              ),
              details(ui.window, {
                windowSec: b.leveler.windowSec,
                hopSec: b.leveler.hopSec,
                targetDb: b.leveler.targetDb,
                risk: b.leveler.risk,
              }),
            ),
            info(
              ui.preview,
              h(
                "div",
                { class: "control-group" },
                field(
                  ui.fullPreview,
                  pick(
                    { weak: ui.step1, medium: ui.step2, strong: ui.step3 },
                    state.curve,
                    api.curve,
                    false,
                    "curve",
                  ),
                ),
              ),
              note(
                ui.previewGuide,
              ),
              drawLine(
                curve ?? [],
                "curve-canvas",
                ui.gainChart,
                "curve",
                previewScale,
              ),
              note(
                ui.previewCount(segments.length, time(totalDuration, 1)),
              ),
            ),
          ),
          null,
        ),
      );
      const levelerOps = all("leveler");
      if (!readOnly) candidates(
        state,
        api,
        "leveler",
        levelerOps,
        (op) => {
          const strength = current(state, op).strength;
          const range = op.parameters.ranges[strength];
          const evidence = op.parameters.evidence?.[strength];
          return info(
            interval(range),
            evidence
              ? note(
                levelContrast(evidence),
              )
              : null,
            details(ui.segmentData, evidence),
          );
        },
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
            ui.curve(strengths[sel.strength]),
            "curve",
          );
        },
        out,
        text.correctionCount(levelerOps.length),
      );
    }
  }
  if (wanted("local-tone")) {
    out.push(header("local-tone"));
    if (!b) out.push(row(empty(), noProposal()));
    else {
      const events = new Map(b.discontinuities.map((x) => [x.id, x]));
      const review = readOnly
        ? b.discontinuities.filter(event => event.anomalyLevel === "high")
        : all("local_spectral_correction");
      candidates(
        state,
        api,
        "local_spectral_correction",
        review,
        (op) => {
          const event = readOnly ? op : events.get(op.findingIds[0]);
          return info(
            labelDetection(event),
            note(changeScores(event)),
            note(b.findings.find(f => f.sourceId === event.id && f.reasons.includes("DROP_BEYOND_LOCAL_EQ"))?.message ?? ""),
            note(changeDescription(event)),
            note(
              detectionRanges(event),
            ),
            button(ui.listenHere, () => api.listenAt(event.timeSec, op.id), {
              class: "text-button",
            }),
            table(
              [ui.band, ui.energyDelta],
              event.displayBands.map(
                (b) => [names[b.id] ?? b.id, signed(b.changeDb)],
              ),
            ),
            details(ui.evidence, event),
          );
        },
        (op) => {
          const event = events.get(op.findingIds[0]);
          if (!op.parameters.bands.length) {
            return note(ui.noBand);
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
            (input) => input.setCustomValidity(""),
            { disabled, required: true },
          );
          const end = numeric(
            value ? +value.endSec.toFixed(3) : "",
            { min: 0, max: b.info.durationSec, step: .001 },
            (input) => input.setCustomValidity(""),
            { disabled, required: true },
          );
          return h(
            "div",
            { class: "local-eq-range" },
            localEqEvidence(op.parameters).map((line) => note(line)),
            draft
              ? h(
                "div",
                null,
                note(
                  suggestedRange(suggestion),
                ),
                h(
                  "div",
                  { class: "control-group" },
                  button(ui.listenSuggestion, () => api.listen(draft, op.id), {
                    "data-key": op.id + ":suggested-listen",
                  }),
                  button(
                    suggestedInUse ? ui.usingSuggestion : ui.useSuggestion,
                    () => api.confirmRange(event.id, draft),
                    {
                      disabled: disabled || suggestedInUse,
                      "data-key": op.id + ":use-range",
                    },
                  ),
                ),
              )
              : note(ui.insufficientRange),
            h(
              "details",
              { open: !draft },
              h("summary", null, ui.customRange),
              h(
                "div",
                { class: "control-group" },
                field(ui.start, start),
                field(ui.end, end),
                button(
                  ui.useInput,
                  () => api.range(event.id, start, end),
                  {
                    disabled,
                  },
                ),
              ),
            ),
            note(
              op.range ? ui.chosenRange(interval(op.range)) : ui.selectRange,
            ),
          );
        },
        out,
        text.reviewChanges(review.length, TONE_REVIEW_SCORE),
      );
      const reference = b.discontinuities.filter((event) => event.anomalyLevel === "low");
      if (reference.length) {
        out.push(row(
          h(
            "details",
            { open: true },
            h("summary", null, text.referenceChanges(reference.length, TONE_REVIEW_SCORE)),
            table([...ui.scoreColumns, ui.listen], reference.map((event) => [
              time(event.timeSec, 3),
              num(event.changeScore),
              num(event.rawScore),
              button(ui.listen, (e) => api.listenAt(event.timeSec, undefined, e.currentTarget.closest("tr")), {
                class: "text-button",
              }),
            ])),
          ),
          note(ui.referenceHint),
        ));
      }
    }
  }
  const items = (group, keys) =>
    b ? keys.map((key) => note(metric(key, b[group]))) : empty();
  if (wanted("dynamics")) {
    out.push(
      header("dynamics"),
      row(
        info(
          ui.dynamics,
          items("dynamics", ["dr", "plrDb", "crestFactorDb"]),
          items("loudness", ["loudnessRangeLu"]),
        ),
        readOnly ? null : operation(state, api, single("compressor")),
      ),
    );
  }
  if (wanted("stereo")) {
    const bass = single("bass_mono");
    const stereoControlsDisabled = disabled || b?.info.channels !== 2;
    out.push(
      header("stereo"),
      row(
        info(
          ui.stereo,
          items("stereo", ["width", "correlation", "balanceDb", "monoLossDb"]),
        ),
        readOnly ? null : h(
          "div",
          null,
          operation(state, api, bass),
          h(
            "div",
            { class: "operation-head" },
            check(ui.manualWidth, state.widthEnabled, api.enableWidth, {
              disabled: stereoControlsDisabled,
              "data-key": "stereo-width:on",
            }),
          ),
          h(
            "div",
            { class: "control-group" },
            field(
              text.width,
              numeric(state.width, { min: .8, max: 1.2, step: .01 }, api.width, {
                disabled: stereoControlsDisabled || !state.widthEnabled,
                "data-key": "width",
              }),
            ),
            state.widthEnabled ? note(ui.unityWidth) : null,
          ),
        ),
      ),
    );
  }
  if (wanted("loudness")) {
    const norm = single("normalize");
    out.push(
      header("loudness"),
      row(
        info(
          ui.originalLevel,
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
              h("summary", null, ui.listenClip),
              table(
                [ui.time, ui.channel, ui.samples, ui.listen],
                b.qc.hardClipExamples.map((example) => [
                  interval(example),
                  b.info.channels === 1
                    ? noiseText.mono
                    : example.channel === 0
                    ? "L"
                    : "R",
                  String(example.samples),
                  button(ui.listen, (e) => api.listen(example, undefined, e.currentTarget.closest("tr")), {
                    class: "text-button",
                  }),
                ]),
              ),
            )
            : null,
        ),
        readOnly ? null : h(
          "div",
          null,
          h(
            "div",
            { class: "control-group" },
            field(
              text.target,
              pick(
                {
                  auto: defaultGoalLabel(state.source),
                  keep: ui.keepLoudness,
                  "-18": "−18 LUFS",
                  "-16": "−16 LUFS",
                  "-14": "−14 LUFS",
                  "-12": "−12 LUFS",
                  "-10": "−10 LUFS",
                  custom: ui.custom,
                },
                state.goal,
                api.goal,
                disabled,
                "goal",
              ),
            ),
            state.goal === "custom"
              ? field(
                ui.targetLufs,
                numeric(
                  state.target,
                  { min: -40, max: -6, step: .1 },
                  api.target,
                  { disabled, "data-key": "target" },
                ),
              )
              : null,
            field(
              text.peakCeiling,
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
                estimatedGain(norm.parameters),
              ),
            )
            : h("div", { id: "no-level-proposal", hidden: state.allowLimit }, noProposal()),
          note(
            ui.targetHelp,
          ),
          check(
            reasons.EXPLICIT_LIMITING_ALLOWED,
            state.allowLimit,
            api.allowLimit,
            {
              disabled,
              "data-key": "allowLimit",
            },
          ),
          h("div", { id: "limiter-proposal", role: "status" }, ...limiterContent(state, api)),
        ),
      ),
    );
  }
  if (b && wanted("extra")) {
    out.push(
      header("extra"),
      row(
        h(
          "div",
          null,
          details(ui.spectrum, b.spectrum.descriptors),
          details(ui.stereoBands, b.stereo.bands),
          details(ui.dynamicsTimeline, b.dynamics.timeline),
          details(ui.qc, b.qc),
          details(ui.pitch, b.pitch),
        ),
        note(ui.readOnlyMetrics),
      ),
    );
  }
  return out;
}
export function assessment(state) {
  const help = $("assessment-help");
  if (!help.childElementCount) {
    help.append(infoTooltip(
      "assessment-judgments",
      ui.assessmentHelp,
      h(
        "span",
        { class: "assessment-judgment-list" },
        h("strong", { class: "assessment-tooltip-title" }, text.assessment),
        h("span", null, ui.firstMatch),
        Object.entries(assessmentDescriptions).map(([status, description]) =>
          h(
            "span",
            null,
            h("strong", null, judgments[status]),
            ": " + description,
          )
        ),
      ),
    ));
  }
  const a = state.assessment;
  if (!a) {
    $("assessment").removeAttribute("data-status");
    $("assessment-title").textContent = text.assessment;
    $("assessment-summary").textContent = ui.intro;
    $("assessment-reasons").replaceChildren();
    return;
  }
  $("assessment").dataset.status = a.status;
  $("assessment-title").textContent = text.labeled(text.assessment, judgments[a.status] ?? a.status);
  $("assessment-summary").textContent = text.basis(a.findingIds.length);
  const remaster = sunoNoiseAdvice(state.before, state.source, a);
  $("assessment-reasons").replaceChildren(
    ...state.before.findings.filter((x) => a.findingIds.includes(x.id)).map(
      (f) => {
        const section = findingSections[f.type];
        return h(
          "p",
          null,
          findingLine(f, state.before),
          section
            ? h("a", {
              class: "finding-link",
              href: "#analysis-section-" + section,
              onclick: (event) => {
                event.preventDefault();
                showFindingSection(section);
              },
            }, ui.sectionLink(sectionNumber(section)))
            : null,
        );
      },
    ),
    remaster ? note(remaster) : "",
    a.cautions.length
      ? note(a.cautions.map((code) => issues[code] ?? code).join(" / "))
      : "",
  );
}
export function workspace(state, api, sections) {
  const focus = document.activeElement?.dataset.key;
  const target = $("analysis-rows");
  const collapsed = state.collapsedAnalysisSections ??= new Set();
  for (const group of target.querySelectorAll(".analysis-group")) {
    if (group.open) collapsed.delete(group.dataset.section);
    else collapsed.add(group.dataset.section);
  }
  const bySection = new Map();
  const noiseCounts = new Map();
  for (const finding of state.before?.findings ?? []) {
    const section = findingSections[finding.type];
    if (!section || finding.type === "level_variation") continue;
    if (section === "noise") {
      noiseCounts.set(finding.type, (noiseCounts.get(finding.type) ?? 0) + 1);
    }
    const flags = bySection.get(section) ?? { count: 0, issue: false };
    flags.count++;
    flags.issue ||= finding.severity === "severe" ||
      finding.severity === "moderate";
    bySection.set(section, flags);
  }
  const noiseSummary = Object.entries(noiseFindingLabels)
    .filter(([type]) => noiseCounts.has(type))
    .map(([type, [label, unit]]) => text.labeled(label, noiseCounts.get(type) + unit))
    .join(" / ");
  const groups = new Map();
  let group;
  for (const entry of renderGroups(state, api, sections)) {
    if (entry.section) {
      const { section, controls } = entry;
      const title = sectionTitles[section];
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
          section === "extra"
            ? null
            : h("span", { class: "number" }, sectionNumber(section)),
          h("span", { class: "fold-title" }, title),
          infoTooltip(
            "analysis-source-" + section,
            ui.method(title),
            section === "local-tone" && state.before?.discontinuities.length
              ? [sectionSources[section], ...state.before.discontinuities.map((event) =>
                text.labeled(time(event.timeSec, 3), changeScores(event))
              )].join("\n")
              : sectionSources[section],
          ),
          flags
            ? h(
              "span",
              { class: "section-flag " + (flags.issue ? "issue" : "check") },
              h("span", { "aria-hidden": "true" }, "★"),
              section === "noise"
                ? noiseSummary
                : ui.flag(flags.issue, flags.count),
            )
            : null,
        ),
      );
      if (controls) {
        group.append(row(null, h("div", { class: "control-group" }, controls)));
      }
      groups.set(section, group);
    } else {
      group.append(entry);
    }
  }
  if (sections) {
    for (const [key, next] of groups) {
      const current = $("analysis-section-" + key);
      // Keep the heading, tooltip, expanded state and all other sections intact.
      for (const old of Array.from(current.children).slice(1)) old.remove();
      current.append(...Array.from(next.children).slice(1));
    }
  } else {
    target.replaceChildren(
      ...sectionOrder.map((section) => groups.get(section)).filter(Boolean),
    );
  }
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
    drawLine(meta.waveform, "waveform", ui.waveform),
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
      h(
        "div",
        { class: "track-name" },
        actual ? ui.outputWave : ui.originalWave,
      ),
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
      const markerLabel = types[type] + ": " +
        (range ? interval(range) : time(position, 3) + " / " + ui.noRange);
      const marker = button(" ", () => callbacks.marker(op, range, position), {
        class: "mark " + disposition + (active === op.id ? " active" : ""),
        "data-kind": type,
        "data-operation": op.id,
        title: markerLabel,
        "aria-label": markerLabel,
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
        h("div", { class: "track-name" }, text.labeled(types[type], marks.length)),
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
      actual ? ui.actualLegend : ui.planLegend,
    ),
  );
}
export function compareTable(comparison) {
  return table(text.comparisonHeaders, comparisonRows(comparison));
}
export function resultBody(report) {
  const { verification: v, appliedOperations: ops, encoding } = report;
  if (!v) return note(text.noVerification);
  const result = h("div", null);
  if (ops.length) {
    result.append(
      h("h3", null, text.applied),
      table(
        text.appliedHeaders,
        ops.map((op) => {
          const [type, range, detail] = appliedRow(
            op,
            v.comparison,
            report.before?.info.channels,
          );
          return [
            type,
            range,
            h(
              "div",
              null,
              detail,
              details(ui.actualSettings, {
                requestedRange: op.requestedRange,
                ...op.actualSettings,
              }),
            ),
          ];
        }),
      ),
    );
  }
  if (v.target) {
    result.append(
      h("h3", null, text.verified),
      table(text.verifyHeaders, targetRows(v.target)),
    );
  }
  if (encoding) result.append(note(encodingLine(encoding)));
  if (v.issues.length) {
    result.append(
      h("ul", null, v.issues.map((issue) => h("li", null, issueLine(issue)))),
    );
  }
  if (v.comparison) {
    const comparison = v.comparison;
    const measurements = h(
      "details",
      null,
      h("summary", null, text.comparison),
      compareTable(comparison),
    );
    for (
      const [title, bands] of [[ui.displayBands, comparison.displayBands], [
        ui.detail,
        comparison.detailedBands,
      ]]
    ) {
      measurements.append(
        h(
          "details",
          null,
          h("summary", null, ui.changes(title)),
          table(
            [ui.band, ui.originalDb, ui.outputDb, ui.levelDelta, ui.toneDelta],
            bands.map(
              (x) => [
                names[x.id] ?? x.id,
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
    result.append(measurements);
    if (comparison.discontinuities.length || comparison.newFindings.length) {
      result.append(
        details(ui.localVerification, {
          tracked: comparison.discontinuities,
          newFindings: comparison.newFindings,
        }),
      );
    }
  }
  return result;
}
function reportDetails(items) {
  return h("ul", { class: "report-details" }, items.map(item => h("li", null, item)));
}

export function formatted(report) {
  const result = h("div", null);
  for (const { title, lines, headers, rows, major, key } of reportSections(report)) {
    if (major) result.append(h("hr", null));
    result.append(h(major ? "h2" : "h3", key ? { "data-section": key } : null, title));
    for (const line of lines) {
      if (typeof line === "string") result.append(note(line));
      else {
        if (line.summary) result.append(note(line.summary));
        if (line.details.length) result.append(reportDetails(line.details));
      }
    }
    if (rows?.length) result.append(table(headers, rows.map(row =>
      row.map(cell => Array.isArray(cell) ? reportDetails(cell) : cell)
    )));
  }
  return result;
}
