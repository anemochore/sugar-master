// Copyright (c) 2026 cityedge. MIT, see EMS-LICENSE.

// Extracted from EMS ba30cf0473f052f8cea33f5de74409193879534f index.html.

import { clamp, dbToGain, gainToDb, nextFrame } from "./ems-support.js";

async function analyzeEnvelope(audio, settings, progress) {
  const sr = audio.sampleRate,
    win = Math.max(1, Math.round(settings.windowSec * sr)),
    hop = Math.max(1, Math.round(settings.hopSec * sr));
  const times = [],
    envDb = [];
  const frames = Math.ceil(audio.length / hop);
  for (let f = 0; f < frames; f++) {
    const center = f * hop,
      start = Math.max(0, center - Math.floor(win / 2)),
      end = Math.min(audio.length, center + Math.ceil(win / 2));
    const env = measurePeak(audio.channels, start, end);
    times.push(center / sr);
    envDb.push(gainToDb(env));
    if ((f & 15) === 0) {
      progress && progress(f / frames);
      await nextFrame();
    }
  }
  progress && progress(1);
  return {
    times,
    envDb,
    peak: peakOfAudio(audio),
    clipCount: countClips(audio),
  };
}

function measurePeak(channels, start, end) {
  let peak = 0;
  for (const data of channels)
    for (let i = start; i < end; i++) {
      const a = Math.abs(data[i]);
      if (a > peak) peak = a;
    }
  return Math.max(peak, 1e-9);
}

function predictDbFromGain(envDb, gainDb) {
  return envDb.map((v, i) => v + gainDb[i]);
}

function medianFilter(arr, radiusOrSize) {
  const size = radiusOrSize % 2 ? radiusOrSize : radiusOrSize + 1;
  const half = Math.floor(size / 2);
  const out = new Array(arr.length);
  for (let i = 0; i < arr.length; i++) {
    const s = Math.max(0, i - half),
      e = Math.min(arr.length, i + half + 1);
    const tmp = [];
    for (let j = s; j < e; j++) tmp.push(arr[j]);
    tmp.sort((a, b) => a - b);
    out[i] = tmp[Math.floor(tmp.length / 2)];
  }
  return out;
}

function smoothBox(arr, size) {
  if (size <= 1) return arr.slice();
  const half = Math.floor(size / 2);
  const out = new Array(arr.length);
  const prefix = [0];
  for (let i = 0; i < arr.length; i++) prefix[i + 1] = prefix[i] + arr[i];
  for (let i = 0; i < arr.length; i++) {
    const s = Math.max(0, i - half),
      e = Math.min(arr.length, i + half + 1);
    out[i] = (prefix[e] - prefix[s]) / (e - s);
  }
  return out;
}

function despikeToLocalMedian(arr, size, toleranceDb) {
  if (size <= 1) return arr.slice();
  const med = medianFilter(arr, size);
  const tol = Math.max(0, toleranceDb);
  return arr.map((v, i) => med[i] + clamp(v - med[i], -tol, tol));
}

function slewLimitForward(arr, maxStep) {
  if (maxStep <= 0) return arr.slice();
  const out = arr.slice();
  for (let i = 1; i < out.length; i++)
    out[i] = clamp(out[i], out[i - 1] - maxStep, out[i - 1] + maxStep);
  return out;
}

function slewLimitBidirectional(arr, maxStep) {
  if (maxStep <= 0) return arr.slice();
  const f = slewLimitForward(arr, maxStep);
  const rev = slewLimitForward(f.slice().reverse(), maxStep).reverse();
  return rev;
}

async function applyGainEnvelope(audio, gainDb, hopSec, progress) {
  const outCh = audio.channels.map(() => new Float32Array(audio.length));
  const sr = audio.sampleRate;
  const hop = Math.max(1, Math.round(hopSec * sr));
  for (let i = 0; i < audio.length; i++) {
    const x = i / hop;
    const j = Math.floor(x);
    const t = x - j;
    const g0 = gainDb[Math.max(0, Math.min(gainDb.length - 1, j))];
    const g1 = gainDb[Math.max(0, Math.min(gainDb.length - 1, j + 1))];
    const g = dbToGain(g0 + (g1 - g0) * t);
    for (let ch = 0; ch < audio.numChannels; ch++)
      outCh[ch][i] = audio.channels[ch][i] * g;
    if ((i & 65535) === 0) {
      progress && progress(i / audio.length);
      await nextFrame();
    }
  }
  progress && progress(1);
  return {
    sampleRate: audio.sampleRate,
    numChannels: audio.numChannels,
    length: audio.length,
    duration: audio.duration,
    channels: outCh,
    formatLabel: "processed float32",
  };
}

function computeShapedGainForBatch(
  frames,
  rawGainDb,
  baseSettings,
  shapeSettings,
) {
  const ss = shapeSettings;
  let main = rawGainDb.slice();
  const hop = baseSettings.hopSec;
  main = main.map((v) => clamp(v, -ss.preMaxCutDb, ss.preMaxBoostDb));
  if (ss.spikeSec > 0)
    main = despikeToLocalMedian(
      main,
      Math.max(1, Math.round(ss.spikeSec / hop)),
      ss.spikeToleranceDb,
    );
  if (ss.medianSec > 0)
    main = medianFilter(main, Math.max(1, Math.round(ss.medianSec / hop)));
  if (ss.smoothSec > 0)
    main = smoothBox(main, Math.max(1, Math.round(ss.smoothSec / hop)));
  if (ss.slewDbSec > 0) main = slewLimitBidirectional(main, ss.slewDbSec * hop);
  const amount = ss.shapeAmountPct / 100;
  if (amount !== 1) main = main.map((v) => v * amount);
  main = main.map((v) => clamp(v, -ss.shapeMaxCutDb, ss.shapeMaxBoostDb));
  let postCut = new Array(main.length).fill(0);
  if (ss.postCeilingOn) {
    const target = baseSettings.targetDb;
    const maxOver = ss.postCeilingMarginDb;
    const ratio = clamp(ss.postCompressPct / 100, 0, 1);
    const predictedMain = predictDbFromGain(frames.envDb, main);
    postCut = predictedMain.map((db) => {
      const excess = db - target;
      if (excess <= 0) return 0;
      const basicCut = excess * ratio;
      const remaining = excess - basicCut;
      const extraCut = Math.max(0, remaining - maxOver);
      return Math.max(-ss.postMaxCutDb, -(basicCut + extraCut));
    });
    if (ss.postSmoothSec > 0) {
      postCut = smoothBox(
        postCut,
        Math.max(1, Math.round(ss.postSmoothSec / hop)),
      ).map((v) => Math.min(0, Math.max(-ss.postMaxCutDb, v)));
      postCut = postCut.map((v, i) => {
        const after = predictedMain[i] + v;
        const cap = target + maxOver;
        return after > cap ? Math.max(-ss.postMaxCutDb, v + (cap - after)) : v;
      });
    }
  }
  return main.map((v, i) => v + postCut[i]);
}

function peakOfAudio(audio) {
  if (!audio) return 0;
  let p = 0;
  for (const data of audio.channels)
    for (let i = 0; i < data.length; i++) {
      const a = Math.abs(data[i]);
      if (a > p) p = a;
    }
  return p;
}

function countClips(audio) {
  let c = 0;
  for (const data of audio.channels)
    for (let i = 0; i < data.length; i++) if (Math.abs(data[i]) >= 1) c++;
  return c;
}

export { analyzeEnvelope, measurePeak, predictDbFromGain, medianFilter, smoothBox, despikeToLocalMedian, slewLimitForward, slewLimitBidirectional, applyGainEnvelope, computeShapedGainForBatch, peakOfAudio, countClips };
