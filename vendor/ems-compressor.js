// Copyright (c) 2026 cityedge. MIT, see EMS-LICENSE.

// Extracted from EMS ba30cf0473f052f8cea33f5de74409193879534f index.html.

import { clamp } from "./ems-support.js";

function compressorMovingAverage(values, radius) {
  const n = values.length,
    out = new Array(n),
    prefix = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) prefix[i + 1] = prefix[i] + values[i];
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - radius),
      b = Math.min(n, i + radius + 1);
    out[i] = (prefix[b] - prefix[a]) / Math.max(1, b - a);
  }
  return out;
}

function compressorGainReductionAt(levelDb, thresholdDb, cfg) {
  const over = levelDb - thresholdDb,
    knee = Math.max(0.1, cfg.kneeDb),
    slope = 1 - 1 / Math.max(1.0001, cfg.ratio);
  let reduction = 0;
  if (over >= knee / 2) reduction = over * slope;
  else if (over > -knee / 2) {
    const x = over + knee / 2;
    reduction = (slope * x * x) / (2 * knee);
  }
  const activity = clamp((levelDb - cfg.gateDb) / 6, 0, 1);
  return Math.min(cfg.maxReductionDb, Math.max(0, reduction)) * activity;
}

function compressorSmoothReduction(levelDb, thresholdDb, cfg) {
  const smoothed = new Array(levelDb.length),
    attack = Math.exp(-cfg.hopSec / Math.max(0.001, cfg.attackMs / 1000)),
    release = Math.exp(-cfg.hopSec / Math.max(0.001, cfg.releaseMs / 1000));
  let previous = 0;
  for (let i = 0; i < levelDb.length; i++) {
    const target = compressorGainReductionAt(levelDb[i], thresholdDb, cfg),
      coefficient = target > previous ? attack : release;
    previous = coefficient * previous + (1 - coefficient) * target;
    smoothed[i] = Math.min(cfg.maxReductionDb, previous);
  }
  const lookahead = Math.max(
    0,
    Math.round(
      (cfg.detectorSec * 0.5 + Math.min(0.012, (cfg.attackMs / 1000) * 0.35)) /
        cfg.hopSec,
    ),
  );
  return smoothed.map(
    (value, index) =>
      smoothed[Math.min(smoothed.length - 1, index + lookahead)],
  );
}

function compressorAverageActive(values, levelDb, gateDb) {
  let sum = 0,
    count = 0;
  for (let i = 0; i < values.length; i++)
    if (levelDb[i] > gateDb) {
      sum += values[i];
      count++;
    }
  return count ? sum / count : 0;
}

function compressorFindAutoThreshold(levelDb, cfg) {
  const range = seriesRange(levelDb, (value) => value > cfg.gateDb);
  if (!range.count)
    return { thresholdDb: 0, reductionDb: new Array(levelDb.length).fill(0) };
  let low = range.min - 36,
    high = range.max + 6,
    reductionDb = new Array(levelDb.length).fill(0);
  for (let pass = 0; pass < 20; pass++) {
    const threshold = (low + high) / 2,
      candidate = compressorSmoothReduction(levelDb, threshold, cfg),
      average = compressorAverageActive(candidate, levelDb, cfg.gateDb);
    if (average > cfg.targetAverageGrDb) low = threshold;
    else high = threshold;
    reductionDb = candidate;
  }
  const thresholdDb = (low + high) / 2;
  reductionDb = compressorSmoothReduction(levelDb, thresholdDb, cfg);
  return { thresholdDb, reductionDb };
}

function seriesRange(values,predicate=null){let min=Infinity,max=-Infinity,count=0;if(!values)return{min,max,count};for(let i=0;i<values.length;i++){const value=values[i];if(!Number.isFinite(value)||(predicate&&!predicate(value,i)))continue;if(value<min)min=value;if(value>max)max=value;count++;}return{min,max,count};}

function makeBiquadHighPass(sampleRate, freq, q) {
  const fs = Math.max(1, sampleRate);
  const f0 = Math.min(freq, fs * 0.45);
  const w0 = (2 * Math.PI * f0) / fs;
  const cosw0 = Math.cos(w0);
  const sinw0 = Math.sin(w0);
  const alpha = sinw0 / (2 * q);
  let b0 = (1 + cosw0) / 2;
  let b1 = -(1 + cosw0);
  let b2 = (1 + cosw0) / 2;
  let a0 = 1 + alpha;
  let a1 = -2 * cosw0;
  let a2 = 1 - alpha;
  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
}

function suiteTemPeakingCoeffs(sampleRate, frequency, q, gainDb) {
  const A = Math.pow(10, gainDb / 40),
    w = (2 * Math.PI * Math.min(frequency, sampleRate * 0.49)) / sampleRate,
    alpha = Math.sin(w) / (2 * q),
    cos = Math.cos(w),
    b0 = 1 + alpha * A,
    b1 = -2 * cos,
    b2 = 1 - alpha * A,
    a0 = 1 + alpha / A,
    a1 = -2 * cos,
    a2 = 1 - alpha / A;
  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
}

export { compressorMovingAverage, compressorGainReductionAt, compressorSmoothReduction, compressorAverageActive, compressorFindAutoThreshold, seriesRange, makeBiquadHighPass, suiteTemPeakingCoeffs };
