import { SuiteTemFft } from "../../vendor/ems-fft.js";
import { TEM_HIGH_RES_FREQUENCIES } from "../../vendor/ems-residual.js";
import { checkpoint, cooperate } from "./audio.js";
import { floorDb, nearestPow2, powerDb } from "./math.js";
import { stereoStats } from "./meters.js";

export const DISPLAY_BANDS = [
  ["bass", 20, 250], ["lowMid", 250, 2000], ["highMid", 2000, 8000], ["high", 8000, 20000],
];
export const BH_BANDS = [
  ["sub_bass", 20, 60], ["bass", 60, 250], ["low_mid", 250, 500], ["mid", 500, 2000],
  ["upper_mid", 2000, 4000], ["presence", 4000, 6000], ["brilliance", 6000, 20000],
];
const STEREO_BANDS = [
  ["sub_bass", 20, 120], ["low_mid", 120, 500], ["mid", 500, 2000],
  ["upper_mid", 2000, 8000], ["air", 8000, 20000], ["bass20To200", 20, 200],
];

export function octaveBands(upper) {
  const result = [];
  for (let i = 0; 20 * 2 ** (i / 3) < upper; i++) {
    result.push([String(i), 20 * 2 ** (i / 3), Math.min(upper, 20 * 2 ** ((i + 1) / 3))]);
  }
  return result;
}

export function hann(size) {
  return Float64Array.from({ length: size }, (_, i) => .5 - .5 * Math.cos(2 * Math.PI * i / (size - 1)));
}

export function validateBands(bands) {
  let end = 20;
  const ids = new Set();
  if (!Array.isArray(bands) || bands.length !== 4) throw new RangeError("Four display bands required");
  for (const [id, lo, hi] of bands) {
    if (typeof id !== "string" || !id || ids.has(id) || !(lo >= end && hi > lo && hi <= 20000)) {
      throw new RangeError("Invalid display bands");
    }
    ids.add(id); end = hi;
  }
}

function binRange(lo, hi, increment, bins) {
  return [Math.min(bins, Math.ceil(lo / increment)), Math.min(bins, Math.ceil(hi / increment))];
}

const sumRange = (bins, from, to) => {
  let sum = 0;
  for (let i = from; i < to; i++) sum += bins[i];
  return sum;
};

function descriptors(power, from, to, increment) {
  let sum = 0, fsum = 0, f2sum = 0, logsum = 0;
  for (let k = from; k < to; k++) {
    const f = k * increment, p = power[k];
    sum += p; fsum += p * f; f2sum += p * f * f; logsum += Math.log(Math.max(p, 1e-24));
  }
  if (sum <= 1e-20) return null;
  const centroid = fsum / sum;
  let cumulative = 0, rolloff = from;
  while (rolloff < to - 1 && cumulative + power[rolloff] < .85 * sum) cumulative += power[rolloff++];
  return [centroid, Math.sqrt(Math.max(0, f2sum / sum - centroid ** 2)), rolloff * increment,
    Math.exp(logsum / (to - from)) / (sum / (to - from))];
}

export async function measureSpectrum(audio, config, options = {}) {
  const rate = audio.sampleRate, increment = rate / config.fftSize, bins = config.fftSize / 2 + 1;
  const size = config.fftSize, hop = Math.round(config.hopSec * rate);
  const limit = Math.min(20000, rate / 2), short = audio.length < size;
  const count = short ? 1 : Math.floor((audio.length - size) / hop) + 1;
  const maxFrames = 120000;
  if (count > maxFrames) throw new RangeError("Audio exceeds the spectral feature budget");
  const [audibleFrom, audibleTo] = binRange(20, limit, increment, bins);
  const octave = octaveBands(limit);
  const indices = bands => bands.map(([, lo, hi]) => binRange(lo, Math.min(hi, limit), increment, bins));
  const octaveIdx = indices(octave), displayIdx = indices(config.displayBands), bhIdx = indices(BH_BANDS);
  const stereoIdx = indices(STEREO_BANDS);
  const bassBins = binRange(0, Math.min(120, limit), increment, bins);
  const subsonicBins = binRange(0, Math.min(20, limit), increment, bins);
  const fft = new SuiteTemFft(size), window = hann(size), stereo = audio.numChannels === 2;
  const norm = size * window.reduce((a, w) => a + w * w, 0);
  const real = audio.channels.map(() => new Float64Array(size));
  const imag = audio.channels.map(() => new Float64Array(size));
  const p = new Float64Array(bins), pl = new Float64Array(bins), pr = new Float64Array(bins);
  const cross = new Float64Array(bins);
  const summary = new Float64Array(bins), stereoSum = stereoIdx.map(() => [0, 0, 0]);
  const frames = [], descriptorsSum = [0, 0, 0, 0];
  let descriptorsCount = 0, low = 0, monoSum = 0;
  for (let frame = 0; frame < count; frame++) {
    const start = short ? Math.floor((audio.length - size) / 2) : frame * hop;
    let leftEnergy = 0, rightEnergy = 0, bothEnergy = 0;
    for (let ch = 0; ch < audio.numChannels; ch++) {
      const src = audio.channels[ch];
      for (let i = 0; i < size; i++) real[ch][i] = (src[start + i] ?? 0) * window[i];
      imag[ch].fill(0);
    }
    if (stereo) {
      for (let i = 0; i < size; i++) {
        const l = real[0][i], r = real[1][i];
        leftEnergy += l * l; rightEnergy += r * r; bothEnergy += l * r;
      }
    }
    const localStereo = stereo ? stereoStats(leftEnergy / size, rightEnergy / size, bothEnergy / size, "raw-ms") : null;
    for (let ch = 0; ch < real.length; ch++) fft.transform(real[ch], imag[ch]);
    let monoAll = 0, monoBass = 0;
    for (let k = 0; k < bins; k++) {
      const scale = (k === 0 || k === bins - 1 ? 1 : 2) / norm;
      pl[k] = (real[0][k] ** 2 + imag[0][k] ** 2) * scale;
      pr[k] = stereo ? (real[1][k] ** 2 + imag[1][k] ** 2) * scale : 0;
      cross[k] = stereo ? (real[0][k] * real[1][k] + imag[0][k] * imag[1][k]) * scale : 0;
      p[k] = (pl[k] + pr[k]) / audio.numChannels;
      summary[k] += p[k];
      const mono = stereo ? Math.max(0, (pl[k] + pr[k] + 2 * cross[k]) / 4) : p[k];
      monoAll += mono;
      if (k < bassBins[1]) monoBass += mono;
    }
    if (stereo) stereoIdx.forEach(([lo, hi], i) => {
      stereoSum[i][0] += sumRange(pl, lo, hi);
      stereoSum[i][1] += sumRange(pr, lo, hi);
      stereoSum[i][2] += sumRange(cross, lo, hi);
    });
    const shape = descriptors(p, audibleFrom, audibleTo, increment);
    if (shape) { shape.forEach((value, i) => descriptorsSum[i] += value); descriptorsCount++; }
    low += monoBass; monoSum += monoAll;
    const noiseFrom = Math.min(audibleTo, Math.ceil(3500 / increment));
    const noise = descriptors(p, noiseFrom, audibleTo, increment);
    frames.push({
      time: (start + size / 2) / rate,
      bands: octaveIdx.map(([from, to]) => sumRange(p, from, to)),
      display: displayIdx.map(([from, to]) => sumRange(p, from, to)),
      level: sumRange(p, audibleFrom, audibleTo),
      spatial: localStereo ? [localStereo.width, localStereo.balanceDb, localStereo.correlation] : [null, null, null],
      highPower: sumRange(p, noiseFrom, audibleTo),
      highFlatness: noise?.[3] ?? null,
    });
    if (frame % 32 === 0) await cooperate(options, "spectrum", frame / count);
  }
  checkpoint(options, "spectrum", 1);
  const full = sumRange(summary, audibleFrom, audibleTo);
  const reportBands = (bands, bandIndices) => bands.map(([id, lowHz, highHz], i) => {
    const [from, to] = bandIndices[i], energy = sumRange(summary, from, to);
    return { id, lowHz, highHz, effectiveHighHz: from < to ? Math.min(highHz, limit) : null,
      status: from >= to ? "unavailable" : energy > 0 ? "measured" : "silence",
      power: from < to ? energy / count : null, dbfs: from < to ? powerDb(energy / count) : null,
      ratio: full > 0 && from < to ? energy / full : null,
      relativeDensityDb: energy > 0 && full > 0 ? powerDb(energy / (to - from) / (full / (audibleTo - audibleFrom))) : null };
  });
  return {
    frames, octave, hopSec: hop / rate,
    spectrum: {
      displayBands: reportBands(config.displayBands, displayIdx),
      bhBands: reportBands(BH_BANDS, bhIdx),
      referenceGrid: { version: "linear-bin-density-24ppo-1", densityDb: TEM_HIGH_RES_FREQUENCIES.map(f => {
        if (f >= limit) return null;
        const k = f / increment, first = Math.floor(k), weight = k - first;
        return powerDb((summary[first] * (1 - weight) + summary[first + 1] * weight) / count);
      }) },
      lowEndReliance: monoSum > 0 ? low / monoSum : null,
      subsonicDbfs: powerDb(sumRange(summary, ...subsonicBins) / count),
      descriptors: Object.fromEntries(["centroidHz", "bandwidthHz", "rolloff85Hz", "flatness"].map(
        (key, i) => [key, descriptorsCount ? descriptorsSum[i] / descriptorsCount : null])),
      energyReference: "20–min(20000, Nyquist) Hz average-channel one-sided linear power",
    },
    stereoBands: stereo ? STEREO_BANDS.map(([id, lowHz, highHz], i) => {
      const [left, right, xy] = stereoSum[i];
      return { id, lowHz, highHz, effectiveHighHz: stereoIdx[i][1] > stereoIdx[i][0] ? Math.min(limit, highHz) : null,
        ...stereoStats(left, right, xy) };
    }) : [],
  };
}

export function spectrumConfig(audio, options) {
  const fftSize = options.fftSize ?? nearestPow2(audio.sampleRate * 16384 / 48000);
  const hopSec = options.hopSec ?? .05;
  const displayBands = options.displayBands ?? DISPLAY_BANDS;
  if (!(fftSize >= 32 && fftSize <= 131072 && !(fftSize & (fftSize - 1)) && Number.isInteger(fftSize) &&
      Number.isFinite(hopSec) && hopSec >= .005 && hopSec <= .2 && Math.round(hopSec * audio.sampleRate) > 0)) {
    throw new RangeError("Unsupported FFT size or hop");
  }
  validateBands(displayBands);
  return { fftSize, hopSec, displayBands: displayBands.map(band => [...band]) };
}

export const bandDb = power => Array.from(power, floorDb);
