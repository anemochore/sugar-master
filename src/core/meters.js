import { checkpoint, cooperate } from "./audio.js";
import { amplitudeDb, clamp, floorDb, gain, mean, powerDb, quantile } from "./math.js";

export function biquad(filter) {
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  return x => {
    const y = filter.b0 * x + filter.b1 * x1 + filter.b2 * x2 - filter.a1 * y1 - filter.a2 * y2;
    x2 = x1; x1 = x; y2 = y1; y1 = y;
    return y;
  };
}

function kWeighting(rate) {
  const K = f => Math.tan(Math.PI * Math.min(f, 0.45 * rate) / rate);
  const k = K(1681.974450955533), q = 0.7071752369554196;
  const vh = gain(3.999843853973347), vb = vh ** 0.4996667741545416;
  const d = 1 + k / q + k * k;
  const shelf = biquad({
    b0: (vh + vb * k / q + k * k) / d, b1: 2 * (k * k - vh) / d,
    b2: (vh - vb * k / q + k * k) / d,
    a1: 2 * (k * k - 1) / d, a2: (1 - k / q + k * k) / d,
  });
  const h = K(38.13547087602444), r = h / 0.5003270373238773;
  const den = 1 + r + h * h;
  const highPass = biquad({
    b0: 1, b1: -2, b2: 1,
    a1: 2 * (h * h - 1) / den, a2: (1 - r + h * h) / den,
  });
  return x => highPass(shelf(x));
}

const lufs = p => p > 0 ? -0.691 + 10 * Math.log10(p) : null;
const fromLufs = value => 10 ** ((value + 0.691) / 10);
function gate(blocks, relative) {
  const abs = blocks.filter(p => p >= fromLufs(-70));
  if (!abs.length) return [];
  const threshold = mean(abs) * 10 ** (relative / 10);
  return abs.filter(p => p >= threshold);
}

export async function loudness(audio, options = {}, dc = []) {
  const rate = audio.sampleRate, hop = Math.max(1, Math.round(rate * 0.1));
  const block = Math.round(rate * 0.4), short = 3 * rate;
  const capacity = Math.max(short, block);
  const ring = new Float64Array(capacity), filters = audio.channels.map(() => kWeighting(rate));
  const momentary = [], shortTerm = [], momentaryPower = [], shortPower = [];
  let sumM = 0, sumS = 0;
  for (let i = 0; i < audio.length; i++) {
    let energy = 0;
    for (let ch = 0; ch < filters.length; ch++) {
      const weighted = filters[ch](audio.channels[ch][i] - (dc[ch] ?? 0));
      energy += weighted * weighted;
    }
    if (i >= block) sumM -= ring[(i - block) % capacity];
    if (i >= short) sumS -= ring[(i - short) % capacity];
    ring[i % capacity] = energy;
    sumM += energy; sumS += energy;
    const end = i + 1;
    if (end >= block && (end - block) % hop === 0) {
      const power = Math.max(0, sumM / block);
      momentaryPower.push(power);
      momentary.push({ timeSec: (end - block / 2) / rate, lufs: lufs(power) });
    }
    if (end >= short && (end - short) % Math.round(rate) === 0) {
      const power = Math.max(0, sumS / short);
      shortPower.push(power);
      shortTerm.push({ timeSec: (end - short / 2) / rate, lufs: lufs(power) });
    }
    if (i && i % 262144 === 0) await cooperate(options, "loudness", i / audio.length);
  }
  const integratedLufs = lufs(mean(gate(momentaryPower, -10)));
  const gatedShort = gate(shortPower, -20).map(lufs);
  return { integratedLufs, loudnessRangeLu: gatedShort.length ? quantile(gatedShort, 0.95) - quantile(gatedShort, 0.10) : null,
    momentary, shortTerm };
}

function i0(x) {
  let sum = 1, term = 1;
  for (let k = 1; k < 16; k++) { term *= (x / (2 * k)) ** 2; sum += term; }
  return sum;
}

function polyphase(factor) {
  const radius = 10 * factor, filter = new Map();
  let sum = 0;
  for (let i = -radius; i <= radius; i++) {
    const x = i / factor;
    const sinc = !i ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
    const weight = sinc * i0(5 * Math.sqrt(1 - (i / radius) ** 2)) / i0(5);
    filter.set(i, weight);
    sum += weight;
  }
  return Array.from({ length: factor }, (_, phase) => {
    const from = Math.ceil((phase - radius) / factor), to = Math.floor((phase + radius) / factor);
    const weights = Float64Array.from({ length: to - from + 1 },
      (_, i) => filter.get(phase - factor * (i + from)) * factor / sum);
    return { from, weights };
  });
}

export async function truePeak(audio, options = {}, trace = null) {
  const factor = audio.sampleRate >= 96000 ? 2 : 4;
  const phases = polyphase(factor);
  let peak = 0;
  for (const channel of audio.channels) {
    const n = channel.length;
    let block = 0;
    for (let i = 0; i < n; i++) {
      let samplePeak = Math.abs(channel[i]);
      for (const { from, weights } of phases) {
        let output = 0, start = i + from;
        const first = Math.max(0, -start), last = Math.min(weights.length, n - start);
        for (let j = first; j < last; j++) output += channel[start + j] * weights[j];
        samplePeak = Math.max(samplePeak, Math.abs(output));
      }
      peak = Math.max(peak, samplePeak);
      if (trace) {
        if (i >= (block + 1) * trace.blockSamples) block++;
        trace.peaks[block] = Math.max(trace.peaks[block], samplePeak);
      }
      if (i && i % 262144 === 0) await cooperate(options, "truePeak", i / n);
    }
  }
  checkpoint(options, "truePeak", 1);
  return amplitudeDb(peak);
}

function mergedCount(intervals) {
  intervals.sort((a, b) => a[0] - b[0]);
  let count = 0, end = -1;
  for (const [start, stop] of intervals) {
    if (start > end) count++;
    end = Math.max(end, stop);
  }
  return count;
}

export async function measureWaveform(audio, options = {}) {
  const n = audio.length, rate = audio.sampleRate;
  const threshold = gain(-0.1), clipRuns = [], hardRuns = [], channels = [];
  const positiveRail = audio.format?.encoding === "pcm" ? 1 - 2 ** (1 - audio.format.bitDepth) : 1;
  const blockSamples = 3 * rate, completeBlocks = Math.floor(n / blockSamples);
  let peak = 0, longestClipRun = 0, longestHardClipRun = 0;
  for (const [channel, ch] of audio.channels.entries()) {
    let total = 0, square = 0, start = -1, channelPeak = 0, railStart = -1;
    const recordRail = end => {
      const length = end - railStart;
      if (length >= 3) {
        hardRuns.push([railStart, end, channel]);
        longestHardClipRun = Math.max(longestHardClipRun, length);
      }
      railStart = -1;
    };
    for (let i = 0; i < n; i++) {
      const x = ch[i], a = Math.abs(x);
      if (!Number.isFinite(x)) throw new TypeError("Non-finite PCM sample");
      total += x; square += x * x; channelPeak = Math.max(channelPeak, a);
      if (railStart >= 0 && x !== ch[railStart]) recordRail(i);
      if (railStart < 0 && (x === -1 || x === positiveRail)) railStart = i;
      if (railStart >= 0 && i === n - 1) recordRail(n);
      if (a >= threshold && start < 0) start = i;
      if (start >= 0 && (a < threshold || i === n - 1)) {
        const end = a >= threshold ? i + 1 : i;
        if (end - start >= 3) { clipRuns.push([start, end]); longestClipRun = Math.max(longestClipRun, end - start); }
        start = -1;
      }
      if (i && i % 524288 === 0) await cooperate(options, "waveform", i / n);
    }
    peak = Math.max(peak, channelPeak);
    const dc = total / n, acPower = Math.max(0, square / n - dc * dc);
    let acPeak = 0;
    const drPeaks = new Float64Array(completeBlocks), drPowers = new Float64Array(completeBlocks);
    for (let i = 0; i < n; i++) {
      const x = ch[i] - dc, a = Math.abs(x);
      acPeak = Math.max(acPeak, a);
      const block = Math.floor(i / blockSamples);
      if (block < completeBlocks) {
        drPeaks[block] = Math.max(drPeaks[block], a);
        drPowers[block] += (2 * x * x) / blockSamples;
      }
    }
    const blockDynamics = Array.from(drPeaks, (p, i) => {
      const rms = Math.sqrt(drPowers[i] / 2);
      return { dr: rms > 0 ? amplitudeDb(p / (rms * Math.SQRT2)) : null,
        crestFactorDb: rms > 0 ? amplitudeDb(p / rms) : null };
    });
    drPeaks.sort(); drPowers.sort();
    const loud = mean(Array.from(drPowers.slice(-Math.max(1, Math.round(completeBlocks * .2)))));
    const dr = loud > 0 ? amplitudeDb(drPeaks[Math.max(0, completeBlocks - 2)] / Math.sqrt(loud)) : null;
    channels.push({ dc, acPower, crest: acPower > 1e-16 ? amplitudeDb(acPeak / Math.sqrt(acPower)) : null, dr, blockDynamics });
  }

  const window = Math.max(1, Math.floor(rate * .01)), count = Math.floor(n / window);
  let first = -1, last = -1;
  for (let b = 0; b < count; b++) {
    let power = 0;
    for (let i = b * window; i < (b + 1) * window; i++) {
      let p = 0;
      for (let ch = 0; ch < channels.length; ch++) p = Math.max(p, (audio.channels[ch][i] - channels[ch].dc) ** 2);
      power += p;
    }
    if (power >= window * 1e-6) { if (first < 0) first = b; last = b; }
  }
  const rmsTimeline = Array.from({ length: Math.min(50, n) }, (_, b) => {
    const segments = Math.min(50, n), from = Math.floor(b * n / segments), to = Math.floor((b + 1) * n / segments);
    let power = 0;
    for (let ch = 0; ch < channels.length; ch++) for (let i = from; i < to; i++) power += (audio.channels[ch][i] - channels[ch].dc) ** 2;
    return { timeSec: (from + to) / (2 * rate), dbfs: floorDb(power / ((to - from) * channels.length)) };
  });
  const dc = channels.map(x => x.dc);
  const dynamicsBlocks = Array.from({ length: completeBlocks }, (_, i) => ({
    timeSec: 3 * i + 1.5,
    dr: mean(channels.map(x => x.blockDynamics[i].dr).filter(Number.isFinite)),
    crestFactorDb: mean(channels.map(x => x.blockDynamics[i].crestFactorDb).filter(Number.isFinite)),
  }));
  const hardClipEvents = mergedCount(hardRuns);
  const hardClipExamples = hardRuns.slice(0, 5).map(([start, end, channel]) => ({
    startSec: start / rate, endSec: end / rate, channel, samples: end - start,
  }));
  return {
    dc, dynamicsBlocks, rmsDbfs: powerDb(mean(channels.map(c => c.acPower))), samplePeakDbfs: amplitudeDb(peak),
    dcOffsetDbfs: amplitudeDb(Math.max(...dc.map(Math.abs))), dr: mean(channels.map(c => c.dr).filter(Number.isFinite)),
    crestFactorDb: mean(channels.map(c => c.crest).filter(Number.isFinite)), rmsTimeline,
    clipEvents: mergedCount(clipRuns), longestClipRun, hardClipEvents, longestHardClipRun, hardClipExamples,
    leadingSilenceSec: count ? first < 0 ? audio.duration : first * window / rate : null,
    trailingSilenceSec: count ? last < 0 ? audio.duration : (count - 1 - last) * window / rate : null,
  };
}

export function stereoStats(leftPower, rightPower, cross, normalization = "equal-rms") {
  const energy = leftPower + rightPower;
  if (!(energy > 1e-20)) return { correlation: null, width: null, balanceDb: null, monoLossDb: null, midDbfs: null, sideDbfs: null };
  const norm = Math.sqrt(leftPower * rightPower);
  const correlation = norm > 1e-20 ? clamp(cross / norm, -1, 1) : null;
  const mid = Math.max(0, (energy + 2 * cross) / 4);
  const side = Math.max(0, (energy - 2 * cross) / 4);
  const ratio = normalization === "equal-rms" ? correlation : clamp(2 * cross / energy, -1, 1);
  const midRatio = ratio === null ? 0 : Math.sqrt(1 + ratio);
  const sideRatio = ratio === null ? 0 : Math.sqrt(1 - ratio);
  return {
    correlation, width: ratio === null ? null : sideRatio / (midRatio + sideRatio),
    balanceDb: floorDb(leftPower) - floorDb(rightPower),
    monoLossDb: floorDb(mid / (energy / 2)), midDbfs: powerDb(mid), sideDbfs: powerDb(side),
  };
}

export async function measureStereo(audio, options = {}, dc = []) {
  if (audio.numChannels !== 2) return { status: "unavailable", reason: "mono", blocks: [] };
  const [left, right] = audio.channels, n = left.length;
  const block = Math.max(1, Math.floor(audio.sampleRate * .05));
  let lp = 0, rp = 0, cross = 0;
  const blocks = [];
  for (let i = 0; i < n; i += block) {
    let ll = 0, rr = 0, lr = 0, ls = 0, rs = 0;
    const end = Math.min(n, i + block), size = end - i;
    for (let j = i; j < end; j++) {
      const a = left[j] - (dc[0] ?? 0), b = right[j] - (dc[1] ?? 0);
      ll += a * a; rr += b * b; lr += a * b; ls += a; rs += b;
    }
    lp += ll; rp += rr; cross += lr;
    if (size === block) blocks.push({ timeSec: (i + size / 2) / audio.sampleRate,
      correlation: stereoStats(Math.max(0, ll - ls * ls / size), Math.max(0, rr - rs * rs / size), lr - ls * rs / size).correlation });
    if (blocks.length && blocks.length % 128 === 0) await cooperate(options, "stereo", end / n);
  }
  const stats = stereoStats(lp / n, rp / n, cross / n);
  return { status: "measured", ...stats, msRatioDb: stats.midDbfs === null || stats.sideDbfs === null ? null : stats.midDbfs - stats.sideDbfs,
    blocks, lowBlockCorrelation: quantile(blocks.map(x => x.correlation), .05) };
}
