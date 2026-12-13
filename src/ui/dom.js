export const $ = (id) => document.getElementById(id);
export function h(tag, attrs, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs ?? {})) {
    if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else if (key === "class") node.className = value;
    else if (key in node && !key.startsWith("aria") && key !== "list") {
      node[key] = value;
    } else node.setAttribute(key, value);
  }
  node.append(
    ...children.flat(Infinity).filter((x) =>
      x !== null && x !== undefined && x !== false
    ),
  );
  return node;
}
export const num = (x, unit = "", digits = 2) =>
  Number.isFinite(x)
    ? x.toFixed(digits) + (unit ? " " + unit : "")
    : "측정 불가";
export const signed = (x, unit = "dB") => (x > 0 ? "+" : "") + num(x, unit);
export function time(x, decimals = 0) {
  if (!Number.isFinite(x)) return "미확인";
  const ticks = Math.round(Math.max(0, x) * 10 ** decimals);
  const sec = ticks / 10 ** decimals;
  return Math.floor(sec / 60) + ":" +
    (sec % 60).toFixed(decimals).padStart(decimals ? 3 + decimals : 2, "0");
}
export function interval(range) {
  if (!range) return "범위 미확인";
  const start = time(range.startSec, 3), end = time(range.endSec, 3);
  return start === end && range.endSec > range.startSec
    ? start + " · " + num((range.endSec - range.startSec) * 1000, "ms", 3)
    : start + "–" + end;
}
export const types = {
  declick: "디클릭",
  microburst: "마이크로 버스트",
  spectral_denoise: "지속 잡음 완화",
  equalizer: "밴드 EQ",
  residual_eq: "잔차 EQ",
  subsonic: "초저역 필터",
  leveler: "레벨러",
  compressor: "컴프레서",
  bass_mono: "저역 모노",
  stereo_width: "스테레오 폭",
  normalize: "최종 게인",
  limiter: "리미터",
  local_spectral_correction: "국소 음색 보정",
};
export const strengths = { weak: "약", medium: "중", strong: "강" };
export const judgments = {
  good: "양호",
  mastering_recommended: "마스터링 권장",
  limited_improvement: "제한적 개선 가능",
  source_revision_recommended: "원본 수정 권장",
  pass: "검증 통과",
  review: "검토 필요",
  failed: "검증 실패",
  met: "목표 도달",
  belowTarget: "목표 미달",
  aboveTarget: "목표 초과",
  unset: "목표 없음",
  unavailable: "측정 불가",
  unchanged: "유지",
  changed: "변화",
  improved: "개선",
  worsened: "악화",
  withinCeiling: "상한 이내",
  aboveCeiling: "상한 초과",
  noSignal: "신호 없음",
};
export const labels = {
  integratedLufs: ["통합 음량", "LUFS"],
  truePeakDbtp: ["True Peak", "dBTP"],
  samplePeakDbfs: ["Sample Peak", "dBFS"],
  rmsDbfs: ["RMS", "dBFS"],
  loudnessRangeLu: ["LRA", "LU"],
  crestFactorDb: ["크레스트 팩터", "dB"],
  plrDb: ["PLR", "dB"],
  dr: ["DR", "dB"],
  clipEvents: ["−0.1 dBFS 근접 구간", "개"],
  hardClipEvents: ["풀스케일 반복 구간", "개"],
  longestHardClipRun: ["최장 풀스케일 반복", "샘플"],
  longestClipRun: ["최장 근접 구간", "샘플"],
  dcOffsetDbfs: ["DC 오프셋", "dBFS"],
  width: ["스테레오 폭", ""],
  correlation: ["상관도", ""],
  balanceDb: ["좌우 밸런스", "dB"],
  monoLossDb: ["모노 손실", "dB"],
};
export const pick = (options, value, onChange, disabled = false, key = "") => {
  const select = h(
    "select",
    {
      disabled,
      "data-key": key,
      onchange: (e) => onChange(e.target.value),
    },
    Object.entries(options).map(([id, label]) =>
      h("option", { value: id }, label)
    ),
  );
  select.value = value;
  return select;
};
export const button = (text, onclick, options) =>
  h("button", { type: "button", class: "button", onclick, ...options }, text);
export const chip = (text, flavor) =>
  h("span", { class: "badge " + (flavor ?? "") }, text);
export const note = (text) => h("p", { class: "note" }, text);
export function table(heads, rows) {
  const header = h(
    "thead",
    null,
    h("tr", null, heads.map((label) => h("th", { scope: "col" }, label))),
  );
  const body = h(
    "tbody",
    null,
    rows.map((row) =>
      h(
        "tr",
        null,
        row.map((value, i) =>
          i ? h("td", null, value) : h("th", { scope: "row" }, value)
        ),
      )
    ),
  );
  return h("div", { class: "scroll-table" }, h("table", null, header, body));
}
export function down(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = h("a", { href: url, download: filename });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
