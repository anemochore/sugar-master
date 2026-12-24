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
export { judgments, labels, strengths, types } from "../i18n/index.js";
export { hasAdjustableStrength, interval, num, signed, time } from "../i18n/format.js";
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
