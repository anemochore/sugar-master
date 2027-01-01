import { SuiteTemFft } from "../../vendor/ems-fft.js";
import { checkpoint, cooperate, sampleRange, withChannels } from "../core/audio.js";

const N = 1024, HOP = 256;
const hann = Float64Array.from({ length: N }, (_, i) => .5 - .5 * Math.cos(2 * Math.PI * i / N));
const energy = hann.reduce((sum, x) => sum + x * x, 0);
const unit = x => Math.max(0, Math.min(1, x));
const cache = new WeakMap();

async function measure(audio, options) {
  const fft = new SuiteTemFft(N), re = new Float64Array(N), im = re.slice();
  const [ml, mh, hl, hh] = [300, 5000, 6000, 12000].map(f => Math.ceil(f * N / audio.sampleRate));
  const db = x => 10 * Math.log10(Math.max(1e-16, x / (energy * audio.numChannels)));
  const n = Math.ceil(audio.length / HOP);
  const bins = hh - hl, powers = new Float32Array(n * bins);
  const levels = new Float32Array(n), mid = levels.slice(), high = levels.slice();
  for (let j = 0; j < n; j++) {
    if (j % 2048 === 0) await cooperate(options, "dynamicEq", j / n);
    let total = 0, m = 0, h = 0;
    const t = j * HOP - N / 2;
    for (const channel of audio.channels) {
      for (let i = 0; i < N; i++) {
        re[i] = (channel[t + i] ?? 0) * hann[i];
        im[i] = 0;
        total += re[i] ** 2;
      }
      fft.transform(re, im);
      for (let i = ml; i < mh; i++) m += re[i] ** 2 + im[i] ** 2;
      for (let i = hl; i < hh; i++) {
        const power = re[i] ** 2 + im[i] ** 2;
        powers[j * bins + i - hl] += power;
        h += power;
      }
    }
    levels[j] = db(total);
    mid[j] = db(2 * m / N);
    high[j] = db(2 * h / N);
  }
  return { levels, mid, high, hl, bins, powers };
}

// Link both channels. A steady bright passage alone must not trigger attenuation.
function envelope({ levels, mid, high }, dt) {
  const n = levels.length, ref = levels.slice().sort()[Math.floor(.9 * (n - 1))];
  const score = new Float64Array(n), sum = new Float64Array(n + 1), count = new Uint32Array(n + 1);
  for (let i = 0; i < n; i++) {
    const active = levels[i] >= ref - 30 && levels[i] > -100;
    score[i] = .55 * (high[i] - ref) + .45 * Math.min(0, high[i] - mid[i]);
    sum[i + 1] = sum[i] + (active ? Math.max(-60, score[i]) : 0);
    count[i + 1] = count[i] + Number(active);
  }
  // Compare with active frames within one second on each side, omitting the central 100 ms.
  const radius = Math.round(1 / dt), gap = Math.round(.05 / dt);
  const attack = 1 - Math.exp(-dt / .005), release = 1 - Math.exp(-dt / .065);
  const curve = new Float64Array(n);
  let state = 0;
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - radius), b = Math.max(0, i - gap);
    const c = Math.min(n, i + gap), d = Math.min(n, i + radius + 1);
    const frames = count[b] - count[a] + count[d] - count[c];
    const rise = frames ? score[i] - (sum[b] - sum[a] + sum[d] - sum[c]) / frames : 0;
    const target = count[i + 1] > count[i] ? unit((score[i] + 17) / 9) * unit((rise - 2) / 6) : 0;
    state += (target - state) * (target > state ? attack : release);
    curve[i] = 2.68603515625 * state;
  }
  return curve;
}

function summarize(curve, dt, duration, removed = curve) {
  const width = Math.min(curve.length, Math.round(6 / dt));
  let hits = 0, total = 0, maximumReductionDb = 0, running = 0, best = 0, top = 0;
  let windowDb = 0, bestDb = 0;
  for (const [i, db] of curve.entries()) {
    if (db >= 1) hits++;
    maximumReductionDb = Math.max(maximumReductionDb, db);
    total += db;
    running += removed[i];
    windowDb += db;
    if (i >= width) {
      running -= removed[i - width];
      windowDb -= curve[i - width];
    }
    if (i >= width - 1 && running > best) {
      best = running;
      bestDb = windowDb;
      top = i - width + 1;
    }
  }
  const activePercent = 100 * hits / curve.length, bestAverageDb = bestDb / width;
  const startSec = Math.min(top * dt, Math.max(0, duration - 6));
  return { status: "measured", averageReductionDb: total / curve.length, maximumReductionDb,
    activePercent, activeSec: Math.min(duration, hits * dt), bestAverageDb,
    range: maximumReductionDb > 0 ? { startSec, endSec: Math.min(duration, startSec + 6) } : null,
    listenRecommended: duration >= 6 && activePercent >= 10 && bestAverageDb >= 1 };
}

// Compare the power expected after filtering 6–12 kHz, using the same stereo
// analysis frames for all methods. Mask values are linked across channels.
function frequencyShape(rate) {
  return hann.map((_, i) => {
    const f = Math.min(i, N - i) * rate / N;
    return .5 - .5 * Math.cos(Math.PI * unit(Math.min((f - 3500) / 3800, (13400 - f) / 2200)));
  });
}

function fit(target, estimate) {
  let lo = 0, hi = 1;
  for (let i = 0; i < 18; i++) {
    const mid = (lo + hi) / 2;
    if (estimate(mid) > target) lo = mid;
    else hi = mid;
  }
  return hi;
}

function floorProfile(powers, bins, levels, start, end) {
  // Approximate the 20th percentile in 1 dB buckets without sorting each bin.
  const hist = new Uint32Array(192 * bins);
  let count = 0;
  for (let j = start; j < end; j++) {
    if (levels[j] < -100) continue;
    count++;
    for (let k = 0; k < bins; k++) {
      const db = Math.round(10 * Math.log10(powers[j * bins + k] + 1e-14));
      hist[k * 192 + Math.min(191, Math.max(0, db + 130))]++;
    }
  }
  const floor = new Float64Array(bins);
  for (let k = 0; k < bins; k++) {
    let cumulative = 0;
    for (let b = 0; b < 192; b++) {
      cumulative += hist[k * 192 + b];
      if (cumulative > .2 * (count - 1)) {
        floor[k] = b ? 10 ** ((b - 130) / 10) : 0;
        break;
      }
    }
  }
  // Average adjacent bins to avoid tracking narrow spectral holes.
  return floor.map((_, k) => {
    const lo = Math.max(0, k - 3), hi = Math.min(bins, k + 4);
    let sum = 0;
    for (let i = lo; i < hi; i++) sum += floor[i];
    return sum / (hi - lo);
  });
}

async function spectralMask(data, profiles, step, target, wiener, shape, options) {
  const { powers, bins, levels, hl } = data;
  const mask = new Uint8Array(powers.length);
  const smooth = new Float64Array(bins), weights = new Float64Array(bins * 256);
  // Match renderDynamicEq: its dB attenuation is multiplied by the frequency shape.
  // Keeping separate histograms per frequency bin preserves the taper at both edges.
  const maskPower = new Float64Array(bins * 256);
  for (let k = 0; k < bins; k++) {
    for (let i = 0; i < 256; i++) maskPower[k * 256 + i] = 10 ** (-3 * i * shape[hl + k] / 2550);
  }
  // Log-spaced noise-to-input ratios. Fit one noise multiplier per track,
  // bounded to avoid arbitrarily amplifying an uncertain floor estimate.
  for (let j = 0; j < levels.length; j++) {
    if (j % 8192 === 0) await cooperate(options, "dynamicEq", j / levels.length);
    const pos = j / step, segment = Math.floor(pos);
    const left = profiles[segment], right = profiles[segment + 1];
    for (let k = 0; k < bins; k++) {
      const noise = left[k] + (right[k] - left[k]) * (pos - segment);
      const index = j * bins + k, p = powers[index];
      smooth[k] = j ? .85 * smooth[k] + .15 * p : p;
      if (!noise || !p || levels[j] < -100) {
        weights[k * 256] += p;
        continue;
      }
      const ratio = noise / (wiener ? smooth[k] : p);
      const code = Math.min(255, Math.max(1, 193 + Math.round(20 * Math.log10(ratio))));
      mask[index] = code;
      weights[k * 256 + code] += p;
    }
  }
  // Wiener amplitude gain S/(S+N), or subtraction in the power domain.
  const table = new Uint8Array(256);
  function estimate(scale) {
    for (let i = 1; i < 256; i++) {
      const fraction = 32 * scale * 10 ** ((i - 193) / 20);
      const db = -(wiener ? 20 : 10) * Math.log10(Math.max(1e-8, 1 - fraction));
      table[i] = Math.round(255 * unit(db / 3));
    }
    let sum = 0;
    for (let k = 0; k < bins; k++) {
      const offset = k * 256;
      for (let i = 0; i < 256; i++) sum += weights[offset + i] * maskPower[offset + table[i]];
    }
    return sum;
  }
  const output = estimate(target >= powers.reduce((s, p) => s + p, 0) ? 0 : fit(target, estimate));
  const curve = new Float64Array(levels.length), removed = curve.slice();
  for (let j = 0; j < curve.length; j++) {
    let before = 0, after = 0;
    for (let k = 0; k < bins; k++) {
      const index = j * bins + k;
      mask[index] = table[mask[index]];
      before += powers[index];
      after += powers[index] * maskPower[k * 256 + mask[index]];
    }
    curve[j] = before ? Math.min(3, -10 * Math.log10(after / before)) : 0;
    removed[j] = before - after;
  }
  return { mask, curve, output, removed };
}

async function buildMethods(audio, options) {
  const dt = HOP / audio.sampleRate, data = await measure(audio, options);
  const { powers, bins, hl, levels } = data;
  const shape = frequencyShape(audio.sampleRate);
  const curve = envelope(data, dt);
  const summary = summarize(curve, dt, audio.duration);
  const methods = { dynamic: summary }, masks = {};
  const totals = new Float64Array(bins);
  let target = 0, total = 0;
  for (let j = 0; j < curve.length; j++) {
    for (let k = 0; k < bins; k++) {
      const p = powers[j * bins + k];
      totals[k] += p;
      total += p;
      target += p * 10 ** (-curve[j] * shape[hl + k] / 10);
    }
  }
  const reduction = power => total ? Math.max(0, -10 * Math.log10(power / total)) : 0;
  summary.bandReductionDb = reduction(target);
  const estimate = scale => totals.reduce((s, p, k) => s + p * 10 ** (-3 * scale * shape[hl + k] / 10), 0);
  const fixed = summary.range ? fit(target, estimate) : 0;
  methods.static = { ...summarize(new Float64Array(curve.length).fill(3 * fixed), dt, audio.duration),
    range: summary.range, listenRecommended: false, bandReductionDb: reduction(estimate(fixed)) };
  // Interpolate neighbouring six-second estimates, including at clip boundaries.
  const step = Math.round(3 / dt), profiles = [];
  for (let j = 0; j < levels.length + step; j += step) {
    if (profiles.length % 16 === 0) await cooperate(options, "dynamicEq", Math.min(1, j / levels.length));
    const start = Math.max(0, Math.min(j - step, levels.length - 2 * step));
    profiles.push(floorProfile(powers, bins, levels, start, Math.min(levels.length, start + 2 * step)));
  }
  for (const key of ["wiener", "subtract"]) {
    const result = await spectralMask(data, profiles, step, target, key === "wiener", shape, options);
    masks[key] = result.mask;
    methods[key] = { ...summarize(result.curve, dt, audio.duration, result.removed),
      listenRecommended: false, bandReductionDb: reduction(result.output) };
  }
  return { curve, shape, masks, hl, bins, summary: { ...summary, methods } };
}

export async function analyzeDynamicEq(audio, options = {}) {
  checkpoint(options, "dynamicEq", 0);
  if (audio.sampleRate < 24000) return { status: "unavailable", reason: "low_sample_rate" };
  if (!cache.has(audio)) {
    cache.set(audio, await buildMethods(audio, options));
  }
  checkpoint(options, "dynamicEq", 1);
  return structuredClone(cache.get(audio).summary);
}

// Render only the requested samples, retaining the full song's frame grid and envelope.
// Add the filtered residual to dry PCM. Four overlapping squared Hann windows sum to 1.5.
export async function renderDynamicEq(audio, range, options = {}, method = "dynamic") {
  const summary = await analyzeDynamicEq(audio, options);
  if (!summary.methods?.[method]?.range) throw new RangeError("No dynamic EQ processing available");
  const { curve, shape, masks, hl, bins } = cache.get(audio);
  const mask = masks[method];
  const { start, end } = sampleRange(audio, range);
  const channels = audio.channels.map(x => x.slice(start, end));
  const fft = new SuiteTemFft(N), re = new Float64Array(N), im = re.slice(), delta = re.slice();
  const first = Math.floor(start / HOP) * HOP - N + HOP;
  for (let t = first; t < end; t += HOP) {
    if ((t - first) % (HOP * 1024) === 0) await cooperate(options, "dynamicEq", (t - first) / (end - first));
    const frame = Math.max(0, Math.min(curve.length - 1, (t + N / 2) / HOP));
    const db = method === "static" ? summary.methods.static.maximumReductionDb : curve[frame];
    if (!mask && db < 1e-12) continue;
    for (let i = 1; i <= N / 2; i++) {
      if (!shape[i]) continue;
      const k = Math.max(0, Math.min(bins - 1, i - hl));
      const amount = mask ? 3 * mask[frame * bins + k] / 255 : db;
      delta[i] = delta[N - i] = 10 ** (-amount * shape[i] / 20) - 1;
    }
    for (let c = 0; c < channels.length; c++) {
      const x = audio.channels[c];
      for (let i = 0; i < N; i++) {
        re[i] = (x[t + i] ?? 0) * hann[i];
        im[i] = 0;
      }
      fft.transform(re, im);
      for (let i = 0; i < N; i++) {
        re[i] *= delta[i];
        im[i] *= delta[i];
      }
      fft.transform(re, im, true);
      for (let i = Math.max(0, start - t); i < Math.min(N, end - t); i++) {
        channels[c][t + i - start] += re[i] * hann[i] / 1.5;
      }
    }
  }
  return withChannels(audio, channels);
}
