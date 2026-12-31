import { labels, text } from "../i18n/index.js";
import { reportSections } from "./content.js";

const ruleWidth = 88;
const heavy = "═".repeat(ruleWidth);

// Count terminal cells rather than UTF-16 code units, including decomposed Hangul.
export function cells(value) {
  let n = 0;
  for (const c of String(value).normalize("NFC")) {
    if (/\p{Mark}/u.test(c)) continue;
    n += /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\uff01-\uff60]|\p{Extended_Pictographic}/u.test(c) ? 2 : 1;
  }
  return n;
}
const pad = (value, size) => value + " ".repeat(Math.max(0, size - cells(value)));
const right = (value, size) => " ".repeat(Math.max(0, size - cells(value))) + value;

// Use plain ASCII in aligned cells for signs and rules whose width varies by font.
const cellText = value => String(value ?? "").replaceAll("−", "-").replaceAll("–", "-");

function comparisonTable(headers, rows) {
  // Keep signs and decimal points aligned independently of the unit.
  const values = rows.map(([name, ...rest]) => {
    const status = rest.pop();
    const numbers = rest.map(value => {
      const match = /^([+-]?\d+(?:\.\d+)?)(?: (.*))?$/.exec(value);
      if (!match) return [value, ""];
      let [, number, unit = ""] = match;
      if (/^[+-]0\.00$/.test(number)) number = "0.00";
      if (unit === "개" || unit === "샘플") number = number.replace(/\.00$/, "");
      return [number, unit];
    });
    return { name, numbers, status };
  });
  const numberWidths = headers.slice(1, -1).map((_, i) =>
    Math.max(...values.map(row => cells(row.numbers[i][0]))));
  return values.map(({ name, numbers, status }) => [
    name, ...numbers.map(([v, unit], i) => right(v, numberWidths[i]) + (unit ? " " + unit : "")), status,
  ]);
}

function table(headers, rows) {
  const details = headers === text.proposalHeaders || headers === text.appliedHeaders;
  const titles = details ? headers.slice(0, -1) : headers;
  const data = rows.map(row => (details ? row.slice(0, -1) : row).map(cellText));
  const records = headers === text.comparisonHeaders ? comparisonTable(headers, data) : data;
  const sizes = titles.map((header, i) =>
    Math.max(cells(header), ...records.map(row => cells(row[i]))));
  const render = row => "  " + sizes.map((size, i) => pad(row[i], size)).join("   ").trimEnd();
  const output = [render(titles), "  " + sizes.map(n => "-".repeat(n)).join("   ")];
  for (const [i, row] of records.entries()) {
    output.push(render(row));
    if (details) for (const item of rows[i].at(-1)) output.push("    ▸ " + item);
  }
  return output;
}

function sparkline(points) {
  if (!points?.length) return "";
  const bars = "▁▂▃▄▅▆▇█";
  const count = Math.min(points.length, 48);
  const values = Array.from({ length: count }, (_, i) => {
    const part = points.slice(Math.floor(i * points.length / count), Math.floor((i + 1) * points.length / count));
    const finite = part.filter(p => Number.isFinite(p.lufs));
    return finite.length ? finite.reduce((sum, p) => sum + p.lufs, 0) / finite.length : null;
  });
  const peak = Math.max(...values.filter(Number.isFinite));
  return values.map(v => v == null ? " " : bars[Math.max(0, 7 + Math.round((v - peak) / 3))]).join("");
}

function body(section) {
  const { lines, headers, rows, spectrum, timeline } = section;
  const out = [];
  for (const line of lines) {
    if (typeof line !== "string") {
      if (line.summary) out.push("  " + line.summary);
      for (const item of line.details) out.push("    ▸ " + item);
      continue;
    }
    const parts = line.split(" / ");
    const metrics = parts.map(s => Object.values(labels).find(([name]) => s.startsWith(name + " ")));
    if (metrics.every(Boolean) && parts.length > 1) {
      for (const [i, [name]] of metrics.entries()) {
        out.push("  " + pad(cellText(name), 26) + right(parts[i].slice(name.length + 1), 16));
      }
      continue;
    }
    out.push("  " + line);
  }
  if (section.curve?.length) {
    const gain = section.curve;
    const peak = gain.reduce((max, v) => Math.max(max, Math.abs(v)), 0);
    out.push("  " + pad(text.curveScale, 26) + "±" + peak.toFixed(2) + " dB");
    const n = Math.min(48, gain.length);
    let chart = "";
    for (let i = 0; i < n; i++) {
      const part = gain.slice(Math.floor(i * gain.length / n), Math.floor((i + 1) * gain.length / n));
      const value = part.reduce((max, v) => Math.abs(v) > Math.abs(max) ? v : max, 0);
      chart += "▁▂▃▄▅▆▇█"[Math.round(3.5 + 3.5 * value / (peak || 1))];
    }
    out.push("  " + pad(text.curveGain, 26) + chart);
  }
  if (timeline?.length) out.push("  " + pad(text.levelHistory, 26) + sparkline(timeline));
  if (spectrum) {
    out.push("  " + text.energy);
    out.push("  " + pad(headers[0], 30) + right("dBFS", 10) + right("%", 12));
    for (const [i, [band, energy]] of rows.entries()) {
      const [db, ratio = ""] = energy.split(" / ");
      const fraction = spectrum[i].ratio;
      const bar = fraction > 0 ? "█".repeat(Math.max(1, Math.round(fraction * 30))) : "";
      out.push(("  " + pad(cellText(band), 30) + right(db.replace(/ dBFS$/, ""), 10) + right(ratio, 12) + "  " + bar).trimEnd());
    }
  } else if (rows?.length) out.push(...table(headers, rows));
  return out;
}

export function formatLog(report, view = {}) {
  return reportSections(report, view).map((block, i) => {
    const title = "  " + block.title;
    const header = !i || block.major ? [heavy, title, heavy] :
      ["── " + block.title + " " + "─".repeat(Math.max(0, ruleWidth - 4 - cells(block.title)))];
    return [...header, ...body(block)].join("\n");
  }).join("\n\n") + "\n";
}
