export const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
export const gain = db => 10 ** (db / 20);
export const powerDb = p => p > 0 ? 10 * Math.log10(p) : null;
export const amplitudeDb = a => a > 0 ? 20 * Math.log10(a) : null;
export const floorDb = p => 10 * Math.log10(Math.max(p, 1e-14));
export const mean = xs => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
export const meanSquare = xs => mean(xs.map(x => x * x));
export const nearestPow2 = x => 2 ** Math.round(Math.log2(x));

export function sortedQuantile(sorted, p) {
  if (!sorted.length) return null;
  const i = (sorted.length - 1) * p;
  const lo = Math.floor(i), hi = Math.ceil(i);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo);
}

export function quantile(xs, p) {
  return sortedQuantile(Array.from(xs).filter(Number.isFinite).sort((a, b) => a - b), p);
}

export function robustLimit(xs) {
  const center = quantile(xs, 0.5);
  if (center === null) return 0;
  return center + 4 * 1.4826 * quantile(xs.map(x => Math.abs(x - center)), 0.5);
}

export function runs(mask) {
  const result = [];
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    const start = i;
    while (mask[i + 1]) i++;
    result.push([start, i + 1]);
  }
  return result;
}
