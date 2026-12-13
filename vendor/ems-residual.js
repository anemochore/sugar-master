// Copyright (c) 2026 cityedge. MIT, see EMS-LICENSE.

import { clamp } from "./ems-support.js";

const TEM_GRID_MIN = 20,
  TEM_GRID_MAX = 20000,
  TEM_BINS_PER_OCTAVE = 24,
  TEM_HIGH_RES_FREQUENCIES = [];

for (
  let x = Math.log2(TEM_GRID_MIN);
  x <= Math.log2(TEM_GRID_MAX) + 1e-9;
  x += 1 / TEM_BINS_PER_OCTAVE
)
  TEM_HIGH_RES_FREQUENCIES.push(Math.pow(2, x));


function suiteTemBinsFromOct(o) {
  return Math.max(1, Math.round(o * TEM_BINS_PER_OCTAVE));
}

function suiteTemSmoothBox(values, size) {
  size = Math.max(1, Math.round(size));
  if (size <= 1) return values.slice();
  const half = size >> 1,
    out = new Array(values.length),
    prefix = [0];
  for (let i = 0; i < values.length; i++) prefix[i + 1] = prefix[i] + values[i];
  for (let i = 0; i < values.length; i++) {
    const start = Math.max(0, i - half),
      end = Math.min(values.length, i + half + 1);
    out[i] = (prefix[end] - prefix[start]) / (end - start);
  }
  return out;
}

function suiteTemDetectResidualBands(residual, settings) {
  if (!settings?.residualEnabled || !Array.isArray(residual)) return [];
  const curve = suiteTemSmoothBox(
      residual,
      Math.max(3, suiteTemBinsFromOct(0.08)),
    ),
    candidates = [],
    peaks = [];
  for (let i = 3; i < curve.length - 3; i++) {
    if (
      curve[i] >= -settings.peakThresholdDb ||
      !(curve[i] <= curve[i - 1] && curve[i] < curve[i + 1])
    )
      continue;
    const shoulder = Math.max(3, suiteTemBinsFromOct(0.35)),
      left = temMedian(
        curve.slice(
          Math.max(0, i - shoulder),
          Math.max(0, i - suiteTemBinsFromOct(0.12)),
        ),
      ),
      right = temMedian(
        curve.slice(
          Math.min(curve.length, i + suiteTemBinsFromOct(0.12)),
          Math.min(curve.length, i + shoulder),
        ),
      ),
      prominence = Math.min(left, right) - curve[i];
    if (prominence < 0.55) continue;
    const half = curve[i] / 2;
    let low = i - 1,
      high = i + 1;
    while (low > 0 && curve[low] < half) low--;
    while (high < curve.length - 1 && curve[high] < half) high++;
    const widthOct = Math.log2(
      TEM_HIGH_RES_FREQUENCIES[high] / TEM_HIGH_RES_FREQUENCIES[low],
    );
    if (widthOct < 0.08 || widthOct > 1.1) continue;
    const q =
      1 /
      Math.max(0.08, Math.pow(2, widthOct / 2) - Math.pow(2, -widthOct / 2));
    candidates.push({
      enabled: true,
      freq: TEM_HIGH_RES_FREQUENCIES[i],
      gain: clamp(
        (curve[i] * settings.peakAmountPct) / 100,
        -settings.peakMaxCutDb,
        -0.3,
      ),
      q: clamp(q, 0.35, 12),
      widthOct,
      prominence,
      confidence: 1,
    });
  }
  candidates.sort((a, b) => a.gain - b.gain);
  for (const candidate of candidates) {
    if (
      peaks.some(
        (peak) => Math.abs(Math.log2(peak.freq / candidate.freq)) < 0.22,
      )
    )
      continue;
    peaks.push(candidate);
    if (peaks.length >= 5) break;
  }
  return peaks;
}

function temMedian(values) {
  const a = values
      .filter(Number.isFinite)
      .slice()
      .sort((x, y) => x - y),
    m = a.length >> 1;
  return a.length ? (a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2) : 0;
}

export { suiteTemDetectResidualBands, TEM_HIGH_RES_FREQUENCIES };
