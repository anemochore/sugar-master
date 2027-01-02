// Copyright (c) 2026 cityedge. MIT, see EMS-LICENSE.

// Extracted from EMS ba30cf0473f052f8cea33f5de74409193879534f index.html.

import { clamp, dbToGain, nextFrame } from "./ems-support.js";

const ADAPTIVE_DENOISE_IMPULSE_CALIBRATION = Object.freeze({
  statisticsWindowMs: 20,
  zThreshold: 10,
  mergeGapMs: 0.25,
  paddingSamples48k: 2,
  contextMs: 4,
  trackedCandidateLimit: 2000,
  sigmaFloor: 1e-8,
});

function denoiseSelectK(values, count, k) {
  let left = 0,
    right = count - 1;
  while (left < right) {
    const pivot = values[(left + right) >> 1];
    let i = left,
      j = right;
    while (i <= j) {
      while (values[i] < pivot) i++;
      while (values[j] > pivot) j--;
      if (i <= j) {
        const swap = values[i];
        values[i] = values[j];
        values[j] = swap;
        i++;
        j--;
      }
    }
    if (k <= j) right = j;
    else if (k >= i) left = i;
    else return values[k];
  }
  return values[left];
}

function denoiseRobustBlockStats(channel, start, end, scratch, deviations) {
  let count = 0;
  const stride = Math.max(1, Math.floor((end - start) / 256));
  for (let i = Math.max(2, start); i < end; i += stride) {
    const d2 =
      (channel[i] || 0) - 2 * (channel[i - 1] || 0) + (channel[i - 2] || 0);
    if (Number.isFinite(d2)) scratch[count++] = d2;
  }
  if (!count)
    return {
      median: 0,
      sigma: ADAPTIVE_DENOISE_IMPULSE_CALIBRATION.sigmaFloor,
    };
  const middle = count >> 1,
    median = denoiseSelectK(scratch, count, middle);
  for (let i = 0; i < count; i++) deviations[i] = Math.abs(scratch[i] - median);
  const mad = denoiseSelectK(deviations, count, middle);
  return {
    median,
    sigma: Math.max(
      ADAPTIVE_DENOISE_IMPULSE_CALIBRATION.sigmaFloor,
      1.4826 * mad,
    ),
  };
}

function denoiseWindowRms(channel, start, end) {
  start = Math.max(0, start);
  end = Math.min(channel.length, end);
  if (end <= start) return 0;
  let sum = 0;
  for (let i = start; i < end; i++) {
    const value = channel[i] || 0;
    sum += value * value;
  }
  return Math.sqrt(sum / (end - start));
}

function denoiseImpulseFeatures(
  channel,
  candidate,
  sampleRate,
  maxAutoSamples,
  maxCandidateSamples,
  hasPeer,
  isStereo,
) {
  const start = candidate.coreStart,
    end = candidate.coreEnd,
    supportLength = end - start + 1,
    durationLength = Math.max(1, supportLength - 2),
    context = Math.max(
      8,
      Math.round(
        (sampleRate * ADAPTIVE_DENOISE_IMPULSE_CALIBRATION.contextMs) / 1000,
      ),
    ),
    beforeRms = denoiseWindowRms(channel, start - context, start),
    afterRms = denoiseWindowRms(channel, end + 1, end + 1 + context),
    candidateRms = denoiseWindowRms(channel, start, end + 1),
    left = Math.max(0, start - 1),
    right = Math.min(channel.length - 1, end + 1),
    leftValue = channel[left] || 0,
    rightValue = channel[right] || 0;
  let predictionEnergy = 0;
  for (let i = start; i <= end; i++) {
    const t = (i - left) / Math.max(1, right - left),
      predicted = leftValue + (rightValue - leftValue) * t,
      error = (channel[i] || 0) - predicted;
    predictionEnergy += error * error;
  }
  const predictionRms = Math.sqrt(
      predictionEnergy / Math.max(1, supportLength),
    ),
    surroundingRms = Math.max(1e-8, (beforeRms + afterRms) * 0.5),
    predictionDb =
      20 * Math.log10(Math.max(1e-8, predictionRms) / surroundingRms),
    predictionError = clamp((predictionDb - 3) / 18, 0, 1),
    zStrength = clamp(
      Math.log10(
        Math.max(
          ADAPTIVE_DENOISE_IMPULSE_CALIBRATION.zThreshold,
          candidate.peakZ,
        ) / ADAPTIVE_DENOISE_IMPULSE_CALIBRATION.zThreshold,
      ) / Math.log10(8),
      0,
      1,
    ),
    isolation = clamp(0.35 + 0.65 * zStrength, 0, 1),
    shortDuration =
      durationLength <= maxAutoSamples
        ? 1 - (0.2 * (durationLength - 1)) / Math.max(1, maxAutoSamples - 1)
        : (0.8 * (maxCandidateSamples - durationLength)) /
          Math.max(1, maxCandidateSamples - maxAutoSamples),
    edgeJump =
      Math.abs((channel[start] || 0) - leftValue) +
      Math.abs(rightValue - (channel[end] || 0)),
    bridgeStep =
      (2 * Math.abs(rightValue - leftValue)) / Math.max(1, right - left),
    continuityImprovement = clamp(
      (edgeJump - bridgeStep) / Math.max(1e-8, edgeJump),
      0,
      1,
    ),
    channelEvidence = isStereo ? (hasPeer ? 0.25 : 1) : 0.5,
    riseDb = 20 * Math.log10((afterRms + 1e-8) / (beforeRms + 1e-8)),
    sustain = clamp(
      (afterRms / Math.max(1e-8, candidateRms) - 0.12) / 0.55,
      0,
      1,
    ),
    transientPenalty =
      clamp(Math.max(0, riseDb - 4) / 18, 0, 1) * (0.18 + 0.22 * sustain) +
      (isStereo && hasPeer ? clamp(Math.max(0, riseDb - 2) / 18, 0, 0.12) : 0),
    tonalPenalty = predictionError < 0.25 ? (0.25 - predictionError) * 0.32 : 0,
    confidence = clamp(
      0.28 * isolation +
        0.22 * shortDuration +
        0.22 * predictionError +
        0.18 * continuityImprovement +
        0.1 * channelEvidence -
        transientPenalty -
        tonalPenalty,
      0,
      1,
    );
  return {
    confidence,
    durationLength,
    reasons: {
      isolation,
      shortDuration,
      predictionError,
      continuityImprovement,
      channelEvidence,
      transientPenalty,
      tonalPenalty,
      peakZ: candidate.peakZ,
      predictionErrorDb: predictionDb,
      beforeRms,
      afterRms,
      candidateRms,
    },
  };
}

function denoiseConstrainHermiteSlopes(y0, y1, h, m0, m1) {
  const delta = (y1 - y0) / Math.max(1, h);
  if (Math.abs(delta) < 1e-12) return { m0: 0, m1: 0 };
  if (m0 * delta <= 0) m0 = 0;
  if (m1 * delta <= 0) m1 = 0;
  let alpha = m0 / delta,
    beta = m1 / delta,
    magnitude = Math.hypot(alpha, beta);
  if (magnitude > 3) {
    const scale = 3 / magnitude;
    m0 = scale * alpha * delta;
    m1 = scale * beta * delta;
  }
  return { m0, m1 };
}

function denoiseHermiteProposal(channel, start, end, sampleRate) {
  const left = start - 1,
    right = end + 1;
  if (left < 1 || right >= channel.length - 1)
    return { accepted: false, reason: "insufficient-context" };
  const y0 = channel[left] || 0,
    y1 = channel[right] || 0,
    h = right - left,
    slopes = denoiseConstrainHermiteSlopes(
      y0,
      y1,
      h,
      (channel[left] || 0) - (channel[left - 1] || 0),
      (channel[right + 1] || 0) - (channel[right] || 0),
    ),
    values = new Float32Array(end - start + 1),
    context = Math.max(16, Math.round(sampleRate * 0.003)),
    localStart = Math.max(0, start - context),
    localEnd = Math.min(channel.length, end + 1 + context);
  let localPeak = Math.max(Math.abs(y0), Math.abs(y1)),
    contextEnergy = 0,
    contextCount = 0;
  for (let i = localStart; i < localEnd; i++)
    if (i < start || i > end) {
      const value = channel[i] || 0;
      localPeak = Math.max(localPeak, Math.abs(value));
      contextEnergy += value * value;
      contextCount++;
    }
  const peakLimit = Math.max(1e-7, localPeak * 1.08),
    minimum = Math.min(y0, y1),
    maximum = Math.max(y0, y1);
  let diffEnergy = 0,
    sourceEnergy = 0,
    outputPeak = 0;
  for (let i = start; i <= end; i++) {
    const t = (i - left) / h,
      t2 = t * t,
      t3 = t2 * t,
      h00 = 2 * t3 - 3 * t2 + 1,
      h10 = t3 - 2 * t2 + t,
      h01 = -2 * t3 + 3 * t2,
      h11 = t3 - t2,
      interpolated =
        h00 * y0 + h10 * h * slopes.m0 + h01 * y1 + h11 * h * slopes.m1,
      value = clamp(interpolated, minimum, maximum),
      offset = i - start,
      original = channel[i] || 0,
      difference = original - value;
    values[offset] = value;
    diffEnergy += difference * difference;
    sourceEnergy += original * original;
    outputPeak = Math.max(outputPeak, Math.abs(value));
  }
  const beforeBoundary =
      Math.abs((channel[start] || 0) - y0) + Math.abs(y1 - (channel[end] || 0)),
    afterBoundary =
      Math.abs(values[0] - y0) + Math.abs(y1 - values[values.length - 1]),
    contextRms = Math.sqrt(contextEnergy / Math.max(1, contextCount)),
    diffRms = Math.sqrt(diffEnergy / Math.max(1, values.length)),
    sourceRms = Math.sqrt(sourceEnergy / Math.max(1, values.length));
  if (outputPeak > peakLimit + 1e-7)
    return {
      accepted: false,
      reason: "local-peak-overshoot",
      beforeBoundary,
      afterBoundary,
    };
  if (afterBoundary >= beforeBoundary - 1e-9)
    return {
      accepted: false,
      reason: "boundary-not-improved",
      beforeBoundary,
      afterBoundary,
    };
  if (diffRms > Math.max(sourceRms * 1.5, contextRms * 16 + 1e-6))
    return {
      accepted: false,
      reason: "excessive-difference-energy",
      beforeBoundary,
      afterBoundary,
    };
  return {
    accepted: true,
    values,
    beforeBoundary,
    afterBoundary,
    localPeak,
    outputPeak,
    diffRms,
  };
}

function denoiseMicroBurstFrame(channel, start, end) {
  let sum = 0,
    highSum = 0,
    peak = 0,
    positive = 0,
    negative = 0,
    highCount = 0;
  for (let index = start; index < end; index++) {
    const value = channel[index] || 0,
      absolute = Math.abs(value);
    sum += value * value;
    peak = Math.max(peak, absolute);
    positive = Math.max(positive, value);
    negative = Math.max(negative, -value);
    if (index >= 2 && index < channel.length - 2) {
      const high =
        value - 0.5 * ((channel[index - 2] || 0) + (channel[index + 2] || 0));
      highSum += high * high;
      highCount++;
    }
  }
  return {
    start,
    end,
    peak,
    rms: Math.sqrt(sum / Math.max(1, end - start)),
    highRms: Math.sqrt(highSum / Math.max(1, highCount)),
    positive,
    negative,
  };
}


import { SuiteTemFft } from "./ems-fft.js";

function adaptiveDenoiseDefaultConfig() {
  return {
    enabled: true,
    presetId: "weak",
    impulseRepair: {
      enabled: true,
      mode: "auto",
      confidenceThreshold: 0.8,
      reviewThreshold: 0.65,
      maxAutoRepairSamples48k: 16,
      maxCandidateSamples48k: 48,
      maxRepairsPerMinute: 40,
      maxRepairsPerFile: 500,
    },
    spectralDenoise: {
      enabled: false,
      mode: "auto",
      fftSize: 2048,
      hopSize: 1024,
      maxReductionDb: 0.5,
      attackMs: 15,
      releaseMs: 120,
      frequencySmoothingOct: 1 / 12,
      globalBypassThreshold: 0.2,
      segmentBypassThreshold: 0.32,
    },
    microBurstRepair: {
      enabled: true,
      mode: "standard",
      detectionThreshold: 0.5,
      maxReductionDb: 4.5,
      residualThreshold: 2.2,
      paddingMs: 1.2,
      smoothingRadiusSamples48k: 6,
      maxEventMs: 28,
      maxEventsPerFile: 1200,
      tailEnabled: true,
      tailThresholdRatio: 1.75,
      tailMaxMs: 28,
      tailHoldMs: 4,
      tailReductionDb: 3.5,
      transientProtection: 0.85,
      localizedSpectralEnabled: true,
      localizedSpectralThresholdDb: 3,
      localizedSpectralMinHz: 3500,
      localizedSpectralMaxReductionDb: 4,
    },
  };
}

function denoiseFindPeerCandidate(candidate, otherCandidates, tolerance) {
  let low = 0,
    high = otherCandidates.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (otherCandidates[middle].end < candidate.start - tolerance)
      low = middle + 1;
    else high = middle;
  }
  const peer = otherCandidates[low];
  return !!(peer && peer.start <= candidate.end + tolerance);
}

function denoiseKeepStrongestCandidate(target, candidate, limit) {
  if (target.length < limit) {
    target.push(candidate);
    if (
      target.length === 1 ||
      candidate.peakZ < target[target._weakestIndex || 0].peakZ
    )
      target._weakestIndex = target.length - 1;
    return false;
  }
  let weakestIndex = Number.isInteger(target._weakestIndex)
    ? target._weakestIndex
    : 0;
  if (candidate.peakZ > target[weakestIndex].peakZ) {
    target[weakestIndex] = candidate;
    weakestIndex = 0;
    for (let index = 1; index < target.length; index++)
      if (target[index].peakZ < target[weakestIndex].peakZ)
        weakestIndex = index;
    target._weakestIndex = weakestIndex;
  }
  return true;
}

async function analyzeAdaptiveDenoiseImpulse(
  audio,
  settings,
  progress = () => {},
) {
  const sampleRate = audio.sampleRate,
    channelCount = audio.numChannels,
    blockSize = Math.max(
      64,
      Math.round(
        (sampleRate * ADAPTIVE_DENOISE_IMPULSE_CALIBRATION.statisticsWindowMs) /
          1000,
      ),
    ),
    blockCount = Math.max(1, Math.ceil(audio.length / blockSize)),
    mergeSamples = Math.max(
      1,
      Math.round(
        (sampleRate * ADAPTIVE_DENOISE_IMPULSE_CALIBRATION.mergeGapMs) / 1000,
      ),
    ),
    paddingSamples = Math.max(
      1,
      Math.round(
        settings.maxCandidateSamples48k
          ? (sampleRate / 48000) *
              ADAPTIVE_DENOISE_IMPULSE_CALIBRATION.paddingSamples48k
          : 2,
      ),
    ),
    maxAutoSamples = Math.max(
      1,
      Math.round((settings.maxAutoRepairSamples48k * sampleRate) / 48000),
    ),
    maxCandidateSamples = Math.max(
      maxAutoSamples,
      Math.round((settings.maxCandidateSamples48k * sampleRate) / 48000),
    ),
    trackedLimit = Math.max(
      128,
      Math.min(
        ADAPTIVE_DENOISE_IMPULSE_CALIBRATION.trackedCandidateLimit,
        settings.maxRepairsPerFile * 4,
      ),
    ),
    perChannelLimit = Math.max(32, Math.ceil(trackedLimit / channelCount)),
    channelCandidates = Array.from({ length: channelCount }, () => []);
  let rawCandidateCount = 0,
    overlongCandidateCount = 0,
    storageLimitDroppedCount = 0,
    inputPeak = 0;
  for (let channelIndex = 0; channelIndex < channelCount; channelIndex++) {
    const channel = audio.channels[channelIndex],
      medians = new Float32Array(blockCount),
      sigmas = new Float32Array(blockCount),
      scratch = new Float64Array(Math.min(blockSize, 512)),
      deviations = new Float64Array(scratch.length);
    for (let block = 0; block < blockCount; block++) {
      const start = block * blockSize,
        end = Math.min(audio.length, start + blockSize),
        stats = denoiseRobustBlockStats(
          channel,
          start,
          end,
          scratch,
          deviations,
        );
      medians[block] = stats.median;
      sigmas[block] = stats.sigma;
      if ((block & 255) === 0) {
        progress((channelIndex + (block / blockCount) * 0.35) / channelCount);
        await nextFrame();
      }
    }
    let openStart = -1,
      lastHit = -1,
      peakZ = 0,
      peakIndex = -1;
    const closeCandidate = () => {
      if (openStart < 0) return;
      const coreStart = openStart,
        coreEnd = lastHit,
        coreLength = Math.max(1, coreEnd - coreStart - 1),
        start = Math.max(0, coreStart - paddingSamples),
        end = Math.min(audio.length - 1, coreEnd + paddingSamples);
      rawCandidateCount++;
      if (coreLength <= maxCandidateSamples) {
        if (
          denoiseKeepStrongestCandidate(
            channelCandidates[channelIndex],
            {
              start,
              end,
              coreStart,
              coreEnd,
              peakZ,
              peakIndex,
              channel: channelIndex,
            },
            perChannelLimit,
          )
        )
          storageLimitDroppedCount++;
      } else overlongCandidateCount++;
      openStart = -1;
      lastHit = -1;
      peakZ = 0;
      peakIndex = -1;
    };
    for (let i = 0; i < audio.length; i++) {
      const absolute = Math.abs(channel[i] || 0);
      if (absolute > inputPeak) inputPeak = absolute;
      if (i < 2) continue;
      const blockPosition = i / blockSize - 0.5,
        low = Math.max(0, Math.min(blockCount - 1, Math.floor(blockPosition))),
        high = Math.max(0, Math.min(blockCount - 1, low + 1)),
        fraction = clamp(blockPosition - low, 0, 1),
        median = medians[low] + (medians[high] - medians[low]) * fraction,
        sigma = Math.max(
          ADAPTIVE_DENOISE_IMPULSE_CALIBRATION.sigmaFloor,
          sigmas[low] + (sigmas[high] - sigmas[low]) * fraction,
        ),
        d2 =
          (channel[i] || 0) - 2 * (channel[i - 1] || 0) + (channel[i - 2] || 0),
        z = Math.abs(d2 - median) / sigma;
      if (z >= ADAPTIVE_DENOISE_IMPULSE_CALIBRATION.zThreshold) {
        if (openStart < 0 || i - lastHit > mergeSamples) {
          closeCandidate();
          openStart = i;
        }
        lastHit = i;
        if (z > peakZ) {
          peakZ = z;
          peakIndex = i;
        }
      } else if (openStart >= 0 && i - lastHit > mergeSamples) closeCandidate();
      if ((i & 1048575) === 0) {
        progress(
          (channelIndex + 0.35 + (0.65 * i) / audio.length) / channelCount,
        );
        await nextFrame();
      }
    }
    closeCandidate();
    progress((channelIndex + 1) / channelCount);
  }
  for (const candidates of channelCandidates)
    candidates.sort((a, b) => a.start - b.start || a.channel - b.channel);
  const scored = [];
  let highConfidenceCount = 0,
    reviewCount = 0,
    leftCount = 0,
    rightCount = 0,
    maxCandidateLength = 0,
    maxConfidence = 0;
  for (let channelIndex = 0; channelIndex < channelCount; channelIndex++) {
    const candidates = channelCandidates[channelIndex];
    for (const candidate of candidates) {
      let hasPeer = false;
      if (channelCount > 1)
        for (let other = 0; other < channelCount && !hasPeer; other++)
          if (other !== channelIndex)
            hasPeer = denoiseFindPeerCandidate(
              candidate,
              channelCandidates[other],
              mergeSamples,
            );
      const features = denoiseImpulseFeatures(
          audio.channels[channelIndex],
          candidate,
          sampleRate,
          maxAutoSamples,
          maxCandidateSamples,
          hasPeer,
          channelCount > 1,
        ),
        length = features.durationLength,
        length48k = (length * 48000) / sampleRate,
        high =
          features.confidence >= settings.confidenceThreshold &&
          length <= maxAutoSamples,
        review = !high && features.confidence >= settings.reviewThreshold;
      if (!high && !review) continue;
      if (high) highConfidenceCount++;
      else reviewCount++;
      if (channelIndex === 0) leftCount++;
      if (channelIndex === 1) rightCount++;
      maxCandidateLength = Math.max(maxCandidateLength, length);
      maxConfidence = Math.max(maxConfidence, features.confidence);
      scored.push({
        timeSec: candidate.peakIndex / sampleRate,
        startSample: candidate.start,
        endSample: candidate.end,
        candidateStartSample: candidate.coreStart,
        candidateEndSample: candidate.coreEnd,
        repairStartSample: candidate.coreStart,
        repairEndSample: Math.max(candidate.coreStart, candidate.coreEnd - 2),
        lengthSamples: length,
        lengthSamples48k: length48k,
        channel: channelIndex,
        confidence: features.confidence,
        classification: high ? "high-confidence" : "review",
        eligibleForAutoRepair: high,
        reasons: features.reasons,
      });
    }
  }
  const displayEvents = scored
      .slice()
      .sort((a, b) => a.startSample - b.startSample || a.channel - b.channel),
    candidateLimitReached = storageLimitDroppedCount > 0,
    repairCandidates = scored
      .filter((event) => event.eligibleForAutoRepair)
      .sort((a, b) => a.timeSec - b.timeSec || a.channel - b.channel),
    discardedCandidateCount = overlongCandidateCount + storageLimitDroppedCount;
  return {
    detectedCount: highConfidenceCount + reviewCount,
    highConfidenceCount,
    repairedCount: 0,
    reviewCount,
    repairedPerMinute: 0,
    leftCount,
    rightCount,
    maxCandidateSamples: maxCandidateLength,
    maxCandidateSamples48k: (maxCandidateLength * 48000) / sampleRate,
    maxConfidence,
    confidenceThreshold: settings.confidenceThreshold,
    maxAutoRepairSamples48k: settings.maxAutoRepairSamples48k,
    limitReached: candidateLimitReached,
    candidateLimitReached,
    rawCandidateCount,
    discardedCandidateCount,
    overlongCandidateCount,
    storageLimitDroppedCount,
    trackedCandidateCount: channelCandidates.reduce(
      (sum, list) => sum + list.length,
      0,
    ),
    displayEvents,
    inputPeak,
    repairCandidates,
  };
}

const ADAPTIVE_DENOISE_MICRO_BURST_CALIBRATION = Object.freeze({
  frameMs: 1.5,
  hopMs: 0.75,
  blockMs: 120,
  contextMs: 120,
  mergeGapMs: 18,
  sigmaFloor: 1e-7,
});

function denoiseMicroBurstEmpty(mode = "disabled") {
  return {
    mode,
    detectedCount: 0,
    repairedCount: 0,
    reviewCount: 0,
    channelCandidateCount: 0,
    repairedPerMinute: 0,
    maxScore: 0,
    maxEventMs: 0,
    averageReductionDb: 0,
    maxReductionDb: 0,
    limitReached: false,
    displayEvents: [],
    repairedRegions: [],
    repairCandidates: [],
  };
}

function denoiseMicroBurstMedian(values) {
  if (!values.length) return 0;
  const copy = values.slice(),
    middle = copy.length >> 1;
  return denoiseSelectK(copy, copy.length, middle);
}

function denoiseMicroBurstMergeChannel(
  target,
  candidate,
  mergeSamples,
  maxEventSamples,
) {
  const previous = target.at(-1);
  if (
    previous &&
    candidate.start - previous.end <= mergeSamples &&
    candidate.end - previous.start <= maxEventSamples
  ) {
    previous.end = Math.max(previous.end, candidate.end);
    previous.frameCount++;
    if (candidate.score > previous.score)
      Object.assign(previous, {
        timeSec: candidate.timeSec,
        score: candidate.score,
        excessDb: candidate.excessDb,
        crest: candidate.crest,
        polarity: candidate.polarity,
        peak: candidate.peak,
        baselinePeak: candidate.baselinePeak,
      });
    return;
  }
  target.push({ ...candidate, frameCount: 1 });
}

async function analyzeAdaptiveDenoiseMicroBurst(
  audio,
  settings,
  progress = () => {},
  acceptEvent = () => true,
) {
  if (!settings.enabled) {
    progress(1);
    return denoiseMicroBurstEmpty("disabled");
  }
  const sampleRate = audio.sampleRate,
    frameSize = Math.max(
      32,
      Math.round(
        (sampleRate * ADAPTIVE_DENOISE_MICRO_BURST_CALIBRATION.frameMs) / 1000,
      ),
    ),
    hop = Math.max(
      16,
      Math.round(
        (sampleRate * ADAPTIVE_DENOISE_MICRO_BURST_CALIBRATION.hopMs) / 1000,
      ),
    ),
    blockSize = Math.max(
      frameSize,
      Math.round(
        (sampleRate * ADAPTIVE_DENOISE_MICRO_BURST_CALIBRATION.blockMs) / 1000,
      ),
    ),
    contextSize = Math.round(
      (sampleRate * ADAPTIVE_DENOISE_MICRO_BURST_CALIBRATION.contextMs) / 1000,
    ),
    mergeSamples = Math.round(
      (sampleRate * ADAPTIVE_DENOISE_MICRO_BURST_CALIBRATION.mergeGapMs) / 1000,
    ),
    maxEventSamples = Math.round((sampleRate * settings.maxEventMs) / 1000),
    channelCandidates = Array.from({ length: audio.numChannels }, () => []),
    blockCount = Math.max(1, Math.ceil(audio.length / blockSize));
  // Sugar Master: process both channels together and only cap reviewed events.
  // Keep the last event open until a gap separates it from the next candidate.
  const limited = [];
  let event, nextId = 0, channelCandidateCount = 0, detectedCount = 0,
    discardedCandidateCount = 0, processedBlocks = 0;
  function finishEvent() {
    if (!event) return;
    const penalty = settings.mode !== "strong" &&
      event.channels.length === audio.numChannels &&
      event.end - event.start > sampleRate * 0.004 ? 0.04 : 0;
    if (event.score - penalty < settings.detectionThreshold) return;
    detectedCount++;
    if (!acceptEvent(event)) return;
    if (limited.length < settings.maxEventsPerFile) limited.push(event);
    else discardedCandidateCount++;
  }
  function mergeCandidate(candidate) {
    channelCandidateCount++;
    if (!event || candidate.start - event.end > mergeSamples) {
      finishEvent();
      event = {
        id: nextId++,
        start: candidate.start,
        end: candidate.end,
        timeSec: candidate.timeSec,
        score: candidate.score,
        channels: [candidate.channel],
        regions: [candidate],
      };
    } else {
      event.start = Math.min(event.start, candidate.start);
      event.end = Math.max(event.end, candidate.end);
      event.score = Math.max(event.score, candidate.score);
      if (!event.channels.includes(candidate.channel))
        event.channels.push(candidate.channel);
      event.regions.push(candidate);
      if (candidate.score >= event.score) event.timeSec = candidate.timeSec;
    }
  }
  for (let blockStart = 0; blockStart < audio.length; blockStart += blockSize) {
    for (let channelIndex = 0; channelIndex < audio.numChannels; channelIndex++) {
      const channel = audio.channels[channelIndex],
        target = channelCandidates[channelIndex];
      const centralEnd = Math.min(audio.length, blockStart + blockSize),
        analysisStart = Math.max(0, blockStart - contextSize),
        analysisEnd = Math.min(audio.length, centralEnd + contextSize),
        frames = [];
      for (
        let start = analysisStart;
        start + frameSize <= analysisEnd;
        start += hop
      )
        frames.push(denoiseMicroBurstFrame(channel, start, start + frameSize));
      const baselinePeak = Math.max(
          ADAPTIVE_DENOISE_MICRO_BURST_CALIBRATION.sigmaFloor,
          denoiseMicroBurstMedian(frames.map((frame) => frame.peak)),
        ),
        baselineHigh = Math.max(
          ADAPTIVE_DENOISE_MICRO_BURST_CALIBRATION.sigmaFloor,
          denoiseMicroBurstMedian(frames.map((frame) => frame.highRms)),
        );
      for (const frame of frames) {
        if (frame.start < blockStart || frame.start >= centralEnd) continue;
        const crest =
            frame.peak /
            Math.max(
              ADAPTIVE_DENOISE_MICRO_BURST_CALIBRATION.sigmaFloor,
              frame.rms,
            ),
          polarity =
            Math.max(frame.positive, frame.negative) /
            Math.max(
              ADAPTIVE_DENOISE_MICRO_BURST_CALIBRATION.sigmaFloor,
              Math.min(frame.positive, frame.negative),
            ),
          excessDb =
            20 *
            Math.log10(
              Math.max(
                ADAPTIVE_DENOISE_MICRO_BURST_CALIBRATION.sigmaFloor,
                frame.peak,
              ) / baselinePeak,
            ),
          roughnessDb =
            20 *
            Math.log10(
              Math.max(
                ADAPTIVE_DENOISE_MICRO_BURST_CALIBRATION.sigmaFloor,
                frame.highRms,
              ) / baselineHigh,
            ),
          legacyScore =
            0.52 * clamp((excessDb - 2) / 12, 0, 1) +
            0.28 * clamp((crest - 2.2) / 4, 0, 1) +
            0.2 * clamp((polarity - 1.35) / 4, 0, 1),
          score = clamp(
            legacyScore + 0.34 * clamp((roughnessDb - 1) / 7, 0, 1),
            0,
            1,
          );
        if (score < settings.detectionThreshold) continue;
        denoiseMicroBurstMergeChannel(
          target,
          {
            channel: channelIndex,
            start: frame.start,
            end: frame.end,
            timeSec: ((frame.start + frame.end) * 0.5) / sampleRate,
            score,
            excessDb,
            roughnessDb,
            crest,
            polarity,
            peak: frame.peak,
            baselinePeak,
            baselineHigh,
          },
          mergeSamples,
          maxEventSamples,
        );
      }
    }
    // A later frame cannot extend a region that started more than
    // maxEventSamples ago. Hold back both channels to preserve tie order.
    const boundary = blockStart + blockSize;
    const cutoff = boundary >= audio.length ? Infinity : boundary - maxEventSamples;
    const ready = [];
    for (const list of channelCandidates) {
      let count = 0;
      while (count < list.length && list[count].start < cutoff) {
        ready.push(list[count++]);
      }
      list.splice(0, count);
    }
    ready.sort((a, b) => a.start - b.start || b.score - a.score);
    for (const candidate of ready) mergeCandidate(candidate);
    processedBlocks++;
    if ((processedBlocks * audio.numChannels) % 16 === 0) {
      progress(processedBlocks / blockCount);
      await nextFrame();
    }
  }
  finishEvent();
  const limitReached = discardedCandidateCount > 0,
    maxScore = limited.reduce(
      (value, event) => Math.max(value, event.score),
      0,
    ),
    maxEventMs = limited.reduce(
      (value, event) =>
        Math.max(value, (1000 * (event.end - event.start)) / sampleRate),
      0,
    ),
    displayEvents = limited.map((event) => ({
      id: event.id,
      timeSec: event.timeSec,
      startSample: event.start,
      endSample: event.end,
      channels: event.channels.slice(),
      score: event.score,
      confidence: event.score,
      classification: "micro-burst",
      repairStatus: "pending",
    }));
  progress(1);
  return {
    mode: settings.mode,
    detectedCount,
    repairedCount: 0,
    reviewCount: discardedCandidateCount,
    channelCandidateCount,
    discardedCandidateCount,
    repairedPerMinute: 0,
    maxScore,
    maxEventMs,
    averageReductionDb: 0,
    maxReductionDb: 0,
    limitReached,
    displayEvents,
    repairedRegions: [],
    repairCandidates: limited,
  };
}

function denoiseMicroBurstSmoothAt(channel, index, radius) {
  let sum = 0,
    weight = 0;
  for (let offset = -radius; offset <= radius; offset++) {
    const sourceIndex = clamp(index + offset, 0, channel.length - 1),
      w = radius + 1 - Math.abs(offset);
    sum += (channel[sourceIndex] || 0) * w;
    weight += w;
  }
  return sum / Math.max(1, weight);
}

function denoiseMicroBurstTailFrame(channel, start, end) {
  let highEnergy = 0,
    sourceEnergy = 0,
    count = 0;
  for (
    let index = Math.max(2, start);
    index < Math.min(channel.length - 2, end);
    index += 2
  ) {
    const value = channel[index] || 0,
      high =
        value - 0.5 * ((channel[index - 2] || 0) + (channel[index + 2] || 0));
    highEnergy += high * high;
    sourceEnergy += value * value;
    count++;
  }
  const highRms = Math.sqrt(highEnergy / Math.max(1, count)),
    sourceRms = Math.sqrt(sourceEnergy / Math.max(1, count));
  return { highRms, sourceRms, fraction: highRms / Math.max(1e-7, sourceRms) };
}

function denoiseMicroBurstTailRegion(channel, region, sampleRate, settings) {
  const coreStart = Math.max(0, region.start),
    coreEnd = Math.min(channel.length - 1, region.end - 1);
  if (!settings.tailEnabled || settings.tailMaxMs <= 0)
    return {
      start: coreStart,
      end: coreEnd,
      leftMs: 0,
      rightMs: 0,
      baselineHighRms: 0,
    };
  const frameSize = Math.max(24, Math.round(sampleRate * 0.002)),
    hop = Math.max(12, Math.round(sampleRate * 0.001)),
    maxSamples = Math.round((sampleRate * settings.tailMaxMs) / 1000),
    holdSamples = Math.max(
      hop,
      Math.round((sampleRate * settings.tailHoldMs) / 1000),
    ),
    scanStart = Math.max(0, coreStart - maxSamples),
    scanEnd = Math.min(channel.length - 1, coreEnd + maxSamples),
    contextSamples = Math.max(frameSize, Math.round(sampleRate * 0.024)),
    baseline = [];
  for (const range of [
    [Math.max(0, scanStart - contextSamples), scanStart],
    [scanEnd + 1, Math.min(channel.length, scanEnd + 1 + contextSamples)],
  ])
    for (let start = range[0]; start + frameSize <= range[1]; start += hop)
      baseline.push(
        denoiseMicroBurstTailFrame(channel, start, start + frameSize),
      );
  if (!baseline.length)
    return {
      start: coreStart,
      end: coreEnd,
      leftMs: 0,
      rightMs: 0,
      baselineHighRms: 0,
    };
  const baselineHigh = Math.max(
      1e-7,
      denoiseMicroBurstMedian(baseline.map((frame) => frame.highRms)),
    ),
    baselineFraction = Math.max(
      0.015,
      denoiseMicroBurstMedian(baseline.map((frame) => frame.fraction)),
    ),
    active = (frame) => {
      const energyRatio = frame.highRms / baselineHigh,
        fractionRatio = frame.fraction / baselineFraction;
      return (
        energyRatio >= settings.tailThresholdRatio &&
        (fractionRatio >= 0.72 ||
          energyRatio >= settings.tailThresholdRatio * 1.35)
      );
    };
  let left = coreStart,
    right = coreEnd,
    calm = 0;
  for (let end = coreStart; end > scanStart; end -= hop) {
    const start = Math.max(scanStart, end - frameSize),
      frame = denoiseMicroBurstTailFrame(channel, start, end);
    if (active(frame)) {
      left = start;
      calm = 0;
    } else {
      calm += hop;
      if (calm >= holdSamples) break;
    }
  }
  calm = 0;
  for (let start = coreEnd + 1; start < scanEnd; start += hop) {
    const end = Math.min(scanEnd + 1, start + frameSize),
      frame = denoiseMicroBurstTailFrame(channel, start, end);
    if (active(frame)) {
      right = end - 1;
      calm = 0;
    } else {
      calm += hop;
      if (calm >= holdSamples) break;
    }
  }
  return {
    start: left,
    end: right,
    leftMs: (1000 * (coreStart - left)) / sampleRate,
    rightMs: (1000 * (right - coreEnd)) / sampleRate,
    baselineHighRms: baselineHigh,
  };
}

function denoiseMicroBurstSpectralPower(channel, center, fftSize, fft, window) {
  const re = new Float64Array(fftSize),
    im = new Float64Array(fftSize),
    start = Math.round(center - fftSize / 2);
  for (let index = 0; index < fftSize; index++)
    re[index] = (channel[start + index] || 0) * window[index];
  fft.transform(re, im, false);
  const power = new Float64Array(fftSize / 2 + 1);
  for (let bin = 0; bin < power.length; bin++)
    power[bin] = re[bin] * re[bin] + im[bin] * im[bin];
  return power;
}

function denoiseMicroBurstLocalizedSpectral(
  channel,
  seedValues,
  start,
  end,
  tracked,
  coreStart,
  coreEnd,
  sampleRate,
  settings,
  transientFactor,
) {
  const fftSize = 512,
    length = seedValues.length;
  if (
    !settings.localizedSpectralEnabled ||
    settings.localizedSpectralMaxReductionDb <= 0 ||
    length < fftSize
  )
    return {
      values: seedValues,
      averageReductionDb: 0,
      maxReductionDb: 0,
      activeBins: 0,
    };
  const hop = fftSize >> 2,
    fft = new SuiteTemFft(fftSize),
    window = new Float64Array(fftSize);
  for (let index = 0; index < fftSize; index++)
    window[index] = Math.sqrt(
      0.5 - 0.5 * Math.cos((2 * Math.PI * index) / (fftSize - 1)),
    );
  const referenceOffset = fftSize * 0.75,
    prePower = denoiseMicroBurstSpectralPower(
      channel,
      tracked.start - referenceOffset,
      fftSize,
      fft,
      window,
    ),
    postPower = denoiseMicroBurstSpectralPower(
      channel,
      tracked.end + referenceOffset,
      fftSize,
      fft,
      window,
    ),
    output = new Float64Array(length),
    norm = new Float64Array(length),
    frameOffsets = [];
  for (let offset = 0; offset + fftSize <= length; offset += hop)
    frameOffsets.push(offset);
  const lastOffset = Math.max(0, length - fftSize);
  if (frameOffsets.at(-1) !== lastOffset) frameOffsets.push(lastOffset);
  const protection = 1 - 0.45 * settings.transientProtection * transientFactor,
    maxReduction = settings.localizedSpectralMaxReductionDb * protection,
    raw = new Float64Array(fftSize / 2 + 1),
    smooth = new Float64Array(fftSize / 2 + 1);
  let reductionSum = 0,
    maxReductionDb = 0,
    activeBins = 0;
  for (const offset of frameOffsets) {
    const center = start + offset + fftSize / 2,
      distance =
        center < tracked.start
          ? tracked.start - center
          : center > tracked.end
            ? center - tracked.end
            : 0,
      timeEnvelope =
        distance >= fftSize / 2
          ? 0
          : Math.cos((0.5 * Math.PI * distance) / (fftSize / 2)) ** 2,
      re = new Float64Array(fftSize),
      im = new Float64Array(fftSize);
    for (let index = 0; index < fftSize; index++) {
      re[index] = (seedValues[offset + index] || 0) * window[index];
      im[index] = 0;
    }
    fft.transform(re, im, false);
    const position = clamp(
      (center - tracked.start) / Math.max(1, tracked.end - tracked.start),
      0,
      1,
    );
    for (let bin = 0; bin <= fftSize / 2; bin++) {
      const frequency = (bin * sampleRate) / fftSize,
        power = re[bin] * re[bin] + im[bin] * im[bin],
        reference = Math.max(
          1e-20,
          prePower[bin] * (1 - position) + postPower[bin] * position,
        ),
        excessDb = 10 * Math.log10(Math.max(1e-20, power) / reference),
        frequencyWeight = clamp(
          (frequency - (settings.localizedSpectralMinHz - 1000)) / 1000,
          0,
          1,
        ),
        neighbor =
          ((re[bin - 2] || 0) ** 2 +
            (im[bin - 2] || 0) ** 2 +
            (re[bin - 1] || 0) ** 2 +
            (im[bin - 1] || 0) ** 2 +
            (re[bin + 1] || 0) ** 2 +
            (im[bin + 1] || 0) ** 2 +
            (re[bin + 2] || 0) ** 2 +
            (im[bin + 2] || 0) ** 2) *
          0.25,
        tonalProtection = power > Math.max(1e-20, neighbor) * 4 ? 0.25 : 1;
      raw[bin] =
        clamp(
          (excessDb - settings.localizedSpectralThresholdDb) * 0.92,
          0,
          maxReduction,
        ) *
        frequencyWeight *
        tonalProtection;
    }
    for (let bin = 0; bin <= fftSize / 2; bin++) {
      let sum = 0,
        count = 0;
      for (
        let neighbor = Math.max(0, bin - 2);
        neighbor <= Math.min(fftSize / 2, bin + 2);
        neighbor++
      ) {
        sum += raw[neighbor];
        count++;
      }
      smooth[bin] = sum / count;
    }
    for (let bin = 0; bin <= fftSize / 2; bin++) {
      const reduction = smooth[bin] * timeEnvelope,
        gain = dbToGain(-reduction);
      re[bin] *= gain;
      im[bin] *= gain;
      if (bin > 0 && bin < fftSize / 2) {
        re[fftSize - bin] *= gain;
        im[fftSize - bin] *= gain;
      }
      if (reduction > 0.01) {
        reductionSum += reduction;
        activeBins++;
        maxReductionDb = Math.max(maxReductionDb, reduction);
      }
    }
    fft.transform(re, im, true);
    for (let index = 0; index < fftSize; index++) {
      const target = offset + index,
        weight = window[index];
      output[target] += re[index] * weight;
      norm[target] += weight * weight;
    }
  }
  const values = new Float32Array(length);
  for (let index = 0; index < length; index++)
    values[index] =
      norm[index] > 1e-9 ? output[index] / norm[index] : seedValues[index];
  return {
    values,
    averageReductionDb: reductionSum / Math.max(1, activeBins),
    maxReductionDb,
    activeBins,
  };
}

function denoiseMicroBurstProposal(channel, region, sampleRate, settings) {
  const tracked = denoiseMicroBurstTailRegion(
      channel,
      region,
      sampleRate,
      settings,
    ),
    padding = Math.max(1, Math.round((sampleRate * settings.paddingMs) / 1000)),
    spectralPadding = settings.localizedSpectralEnabled ? 512 : padding,
    start = Math.max(0, tracked.start - spectralPadding),
    end = Math.min(channel.length - 1, tracked.end + spectralPadding),
    coreStart = Math.max(start, region.start),
    coreEnd = Math.min(end, region.end - 1),
    radius = Math.max(
      2,
      Math.round((settings.smoothingRadiusSamples48k * sampleRate) / 48000),
    ),
    context = Math.max(radius + 2, Math.round(sampleRate * 0.008)),
    seedValues = new Float32Array(end - start + 1);
  let contextEnergy = 0,
    contextSourceEnergy = 0,
    contextCount = 0;
  for (const range of [
    [Math.max(radius, start - context), start],
    [end + 1, Math.min(channel.length - radius, end + 1 + context)],
  ])
    for (let index = range[0]; index < range[1]; index++) {
      const original = channel[index] || 0,
        residual = original - denoiseMicroBurstSmoothAt(channel, index, radius);
      contextEnergy += residual * residual;
      contextSourceEnergy += original * original;
      contextCount++;
    }
  const contextRms = Math.sqrt(contextEnergy / Math.max(1, contextCount)),
    contextSourceRms = Math.sqrt(
      contextSourceEnergy / Math.max(1, contextCount),
    );
  let regionSourceEnergy = 0;
  for (let index = tracked.start; index <= tracked.end; index++)
    regionSourceEnergy += (channel[index] || 0) ** 2;
  const regionSourceRms = Math.sqrt(
      regionSourceEnergy / Math.max(1, tracked.end - tracked.start + 1),
    ),
    transientRiseDb =
      20 *
      Math.log10(
        Math.max(1e-7, regionSourceRms) / Math.max(1e-7, contextSourceRms),
      ),
    transientFactor = clamp((transientRiseDb - 0.75) / 3.75, 0, 1),
    protectionStrength = clamp(Number(settings.transientProtection) || 0, 0, 2),
    sourceDurationMs =
      (1000 * Math.max(1, region.end - region.start)) / sampleRate;
  if (protectionStrength >= 0.35 && sourceDurationMs > 26)
    return { accepted: false, reason: "musical-transient-duration" };
  if (protectionStrength * transientFactor >= 0.82)
    return { accepted: false, reason: "musical-transient-energy" };
  const coreProtection = clamp(
      1 - 0.78 * protectionStrength * transientFactor,
      0.08,
      1,
    ),
    tailProtection = clamp(
      1 - 0.9 * protectionStrength * transientFactor,
      0.05,
      1,
    ),
    scoreStrength = clamp(
      (region.score - settings.detectionThreshold) /
        Math.max(0.001, 1 - settings.detectionThreshold),
      0,
      1,
    ),
    coreDepthDb =
      settings.maxReductionDb * (0.55 + 0.45 * scoreStrength) * coreProtection,
    tailDepthDb = Math.min(
      coreDepthDb,
      settings.tailReductionDb * tailProtection,
    );
  let weightedReduction = 0,
    timeMaximumReductionDb = 0,
    timeActiveSamples = 0;
  for (let index = start; index <= end; index++) {
    const original = channel[index] || 0,
      smoothed = denoiseMicroBurstSmoothAt(channel, index, radius),
      residual = original - smoothed,
      insideCore = index >= coreStart && index <= coreEnd,
      thresholdRatio = insideCore
        ? settings.residualThreshold
        : Math.max(1.05, settings.tailThresholdRatio * 0.76),
      eventThreshold = Math.max(1e-7, contextRms * thresholdRatio),
      activity = clamp(
        (Math.abs(residual) - eventThreshold) /
          Math.max(eventThreshold * (insideCore ? 2 : 1.25), 1e-7),
        0,
        1,
      ),
      regionEnvelope =
        index < tracked.start
          ? clamp((index - (tracked.start - padding)) / padding, 0, 1)
          : index > tracked.end
            ? clamp((tracked.end + padding - index) / padding, 0, 1)
            : 1,
      envelope = Math.sin(Math.PI * 0.5 * regionEnvelope) ** 2,
      minimumGain = dbToGain(-(insideCore ? coreDepthDb : tailDepthDb)),
      gain = 1 - (1 - minimumGain) * activity * envelope,
      value = smoothed + residual * gain;
    seedValues[index - start] = value;
    const reduction = -20 * Math.log10(Math.max(1e-7, gain));
    weightedReduction += reduction;
    timeActiveSamples += reduction > 0.01 ? 1 : 0;
    timeMaximumReductionDb = Math.max(timeMaximumReductionDb, reduction);
  }
  const spectral = denoiseMicroBurstLocalizedSpectral(
      channel,
      seedValues,
      start,
      end,
      tracked,
      coreStart,
      coreEnd,
      sampleRate,
      settings,
      transientFactor,
    ),
    values = spectral.values;
  let diffEnergy = 0,
    sourceEnergy = 0,
    outputPeak = 0,
    sourcePeak = 0,
    changedSamples = 0;
  for (let index = start; index <= end; index++) {
    const original = channel[index] || 0,
      value = values[index - start] || 0,
      difference = original - value;
    diffEnergy += difference * difference;
    sourceEnergy += original * original;
    outputPeak = Math.max(outputPeak, Math.abs(value));
    sourcePeak = Math.max(sourcePeak, Math.abs(original));
    if (Math.abs(difference) > 1e-7) changedSamples++;
  }
  if (!timeActiveSamples && !spectral.activeBins)
    return { accepted: false, reason: "no-residual-excess" };
  const diffRms = Math.sqrt(diffEnergy / values.length),
    sourceRms = Math.sqrt(sourceEnergy / values.length),
    tailExtensionMs = tracked.leftMs + tracked.rightMs;
  if (outputPeak > sourcePeak * 1.05 + 1e-7)
    return { accepted: false, reason: "local-peak-overshoot" };
  if (diffRms > Math.max(sourceRms * 0.9, contextRms * 10 + 1e-7))
    return { accepted: false, reason: "excessive-difference-energy" };
  return {
    accepted: true,
    start,
    end,
    values,
    diffRms,
    averageReductionDb: Math.max(
      weightedReduction / values.length,
      spectral.averageReductionDb,
    ),
    maxReductionDb: Math.max(timeMaximumReductionDb, spectral.maxReductionDb),
    localizedSpectralAverageReductionDb: spectral.averageReductionDb,
    localizedSpectralMaxReductionDb: spectral.maxReductionDb,
    localizedSpectralActiveBins: spectral.activeBins,
    changedSamplePercent: (100 * changedSamples) / values.length,
    sourcePeak,
    outputPeak,
    tailExtensionMs,
    leftTailMs: tracked.leftMs,
    rightTailMs: tracked.rightMs,
  };
}

const ADAPTIVE_DENOISE_SPECTRAL_CALIBRATION = Object.freeze({
  fullSampleRate: 40000,
  minimumSampleRate: 32000,
  segmentSeconds: 20,
  minimumSegments: 8,
  maximumSegments: 24,
  framesPerSegment: 24,
  noisePercentile: 0.15,
  noiseFloorProcessingScale: 0.15,
  silenceFloor: 1e-7,
  minimumEligibleRatio: 0.18,
  flatnessLow: 0.12,
  flatnessHigh: 0.62,
  persistenceLow: 0.35,
  persistenceHigh: 0.9,
  noiseRatioLow: 0.2,
  noiseRatioHigh: 0.9,
  nonHarmonicLow: 0.35,
  nonHarmonicHigh: 0.9,
  transientFlux: 0.55,
  transientRiseDb: 5,
  tonalFlatnessLow: 0.05,
  tonalFlatnessHigh: 0.35,
  tonalPenaltyMax: 0.45,
  transientPenaltyMax: 0.35,
});

function denoiseSpectralEmpty(mode, bypassReason) {
  return {
    mode,
    bypassReason,
    recommendedBypass: true,
    globalScore: 0,
    maxSegmentScore: 0,
    averageReductionDb: 0,
    maxReductionDb: 0,
    activeFramePercent: 0,
    primaryBands: [],
    estimationConfidence: 0,
    riskCurve: [],
    displayReductionEnvelope: [],
    segmentCount: 0,
    analyzedFrameCount: 0,
    eligibleFrameCount: 0,
    segments: [],
  };
}

function denoiseSpectralBands(sampleRate, mode, fftSize) {
  const nyquist = sampleRate / 2,
    upper = nyquist * (1 - 2 / fftSize),
    raw =
      mode === "limited"
        ? [
            { id: "4-8k", lowHz: 4000, highHz: Math.min(8000, upper) },
            { id: "8k-nyquist", lowHz: 8000, highHz: upper },
          ]
        : [
            { id: "4-8k", lowHz: 4000, highHz: Math.min(8000, upper) },
            { id: "8-12k", lowHz: 8000, highHz: Math.min(12000, upper) },
            { id: "12k-nyquist", lowHz: 12000, highHz: upper },
          ];
  return raw
    .map((band) => {
      const firstBin = Math.max(
          1,
          Math.ceil((band.lowHz * fftSize) / sampleRate),
        ),
        lastBin = Math.min(
          fftSize / 2 - 1,
          Math.floor((band.highHz * fftSize) / sampleRate),
        );
      return {
        ...band,
        firstBin,
        lastBin,
        binCount: lastBin - firstBin + 1,
        centerHz: Math.sqrt(
          Math.max(1, band.lowHz) * Math.max(band.lowHz + 1, band.highHz),
        ),
      };
    })
    .filter((band) => band.binCount >= 8);
}

function denoisePercentile(values, fraction) {
  if (!values.length) return 0;
  const sorted = values.slice().sort((a, b) => a - b),
    position = clamp(fraction, 0, 1) * (sorted.length - 1),
    index = Math.floor(position),
    amount = position - index;
  return (
    sorted[index] * (1 - amount) +
    (sorted[Math.min(sorted.length - 1, index + 1)] || sorted[index]) * amount
  );
}

function denoiseSpectralFrame(power, bands, previousPower, previousEnergy) {
  let totalPower = 0,
    fluxNumerator = 0,
    fluxDenominator = 0;
  for (let bin = 1; bin < power.length - 1; bin++) {
    const value = power[bin];
    totalPower += value;
    if (previousPower) {
      const magnitude = Math.sqrt(Math.max(0, value)),
        previousMagnitude = Math.sqrt(Math.max(0, previousPower[bin]));
      fluxNumerator += Math.max(0, magnitude - previousMagnitude);
      fluxDenominator += magnitude + previousMagnitude;
    }
  }
  const flux = previousPower
      ? fluxNumerator / Math.max(1e-20, fluxDenominator)
      : 0,
    riseDb =
      previousEnergy > 1e-20
        ? 10 * Math.log10(Math.max(1e-20, totalPower) / previousEnergy)
        : 0,
    transient =
      flux > ADAPTIVE_DENOISE_SPECTRAL_CALIBRATION.transientFlux ||
      riseDb > ADAPTIVE_DENOISE_SPECTRAL_CALIBRATION.transientRiseDb,
    bandMetrics = bands
      .filter(
        (band) =>
          Number.isFinite(band.firstBin) &&
          Number.isFinite(band.lastBin) &&
          band.binCount > 0,
      )
      .map((band) => {
        let arithmetic = 0,
          logSum = 0,
          peaks = 0;
        for (let bin = band.firstBin; bin <= band.lastBin; bin++) {
          const value = Math.max(1e-20, power[bin]);
          arithmetic += value;
          logSum += Math.log(value);
          const neighbor =
            (power[bin - 2] || 0) +
            (power[bin - 1] || 0) +
            (power[bin + 1] || 0) +
            (power[bin + 2] || 0);
          if (value > Math.max(1e-20, neighbor * 0.25) * 2.511886) peaks++;
        }
        arithmetic /= band.binCount;
        const geometric = Math.exp(logSum / band.binCount),
          flatness = clamp(geometric / Math.max(1e-20, arithmetic), 0, 1),
          tonalDensity = peaks / band.binCount;
        return { power: arithmetic, flatness, tonalDensity };
      });
  return { totalPower, flux, riseDb, transient, bandMetrics };
}

function denoiseSpectralSegmentScore(frames, bands) {
  const maxRms = Math.max(0, ...frames.map((frame) => frame.rms)),
    silenceThreshold = Math.max(
      ADAPTIVE_DENOISE_SPECTRAL_CALIBRATION.silenceFloor,
      maxRms * 0.01,
    ),
    eligible = frames.filter(
      (frame) =>
        frame.rms > silenceThreshold && !frame.transient && frame.flux < 0.72,
    ),
    eligibleRatio = eligible.length / Math.max(1, frames.length),
    confidence = clamp(eligibleRatio / 0.55, 0, 1),
    transientDensity =
      frames.filter((frame) => frame.transient).length /
      Math.max(1, frames.length),
    bandResults = bands.map((band, bandIndex) => {
      if (!eligible.length)
        return {
          ...band,
          score: 0,
          flatness: 0,
          persistence: 0,
          noiseFloorRatio: 0,
          nonHarmonicRatio: 0,
          tonalDensity: 0,
        };
      const powers = eligible.map(
          (frame) => frame.bandMetrics[bandIndex].power,
        ),
        flatness = denoisePercentile(
          eligible.map((frame) => frame.bandMetrics[bandIndex].flatness),
          0.5,
        ),
        tonalDensity = denoisePercentile(
          eligible.map((frame) => frame.bandMetrics[bandIndex].tonalDensity),
          0.5,
        ),
        noiseFloor = denoisePercentile(
          powers,
          ADAPTIVE_DENOISE_SPECTRAL_CALIBRATION.noisePercentile,
        ),
        medianPower = Math.max(1e-20, denoisePercentile(powers, 0.5)),
        persistence =
          powers.filter((power) => power <= noiseFloor * 3.5).length /
          eligible.length,
        noiseFloorRatio = clamp(noiseFloor / medianPower, 0, 1),
        nonHarmonicRatio = clamp(
          flatness * 0.72 + (1 - clamp(tonalDensity / 0.16, 0, 1)) * 0.28,
          0,
          1,
        ),
        flatnessScore = clamp(
          (flatness - ADAPTIVE_DENOISE_SPECTRAL_CALIBRATION.flatnessLow) /
            (ADAPTIVE_DENOISE_SPECTRAL_CALIBRATION.flatnessHigh -
              ADAPTIVE_DENOISE_SPECTRAL_CALIBRATION.flatnessLow),
          0,
          1,
        ),
        persistenceScore = clamp(
          (persistence - ADAPTIVE_DENOISE_SPECTRAL_CALIBRATION.persistenceLow) /
            (ADAPTIVE_DENOISE_SPECTRAL_CALIBRATION.persistenceHigh -
              ADAPTIVE_DENOISE_SPECTRAL_CALIBRATION.persistenceLow),
          0,
          1,
        ),
        noiseRatioScore = clamp(
          (noiseFloorRatio -
            ADAPTIVE_DENOISE_SPECTRAL_CALIBRATION.noiseRatioLow) /
            (ADAPTIVE_DENOISE_SPECTRAL_CALIBRATION.noiseRatioHigh -
              ADAPTIVE_DENOISE_SPECTRAL_CALIBRATION.noiseRatioLow),
          0,
          1,
        ),
        nonHarmonicScore = clamp(
          (nonHarmonicRatio -
            ADAPTIVE_DENOISE_SPECTRAL_CALIBRATION.nonHarmonicLow) /
            (ADAPTIVE_DENOISE_SPECTRAL_CALIBRATION.nonHarmonicHigh -
              ADAPTIVE_DENOISE_SPECTRAL_CALIBRATION.nonHarmonicLow),
          0,
          1,
        ),
        baseScore =
          0.3 * flatnessScore +
          0.3 * persistenceScore +
          0.25 * noiseRatioScore +
          0.15 * nonHarmonicScore,
        transientPenalty =
          transientDensity *
          ADAPTIVE_DENOISE_SPECTRAL_CALIBRATION.transientPenaltyMax,
        tonalPenalty =
          clamp(
            (ADAPTIVE_DENOISE_SPECTRAL_CALIBRATION.tonalFlatnessHigh -
              flatness) /
              (ADAPTIVE_DENOISE_SPECTRAL_CALIBRATION.tonalFlatnessHigh -
                ADAPTIVE_DENOISE_SPECTRAL_CALIBRATION.tonalFlatnessLow),
            0,
            1,
          ) * ADAPTIVE_DENOISE_SPECTRAL_CALIBRATION.tonalPenaltyMax,
        score = clamp(baseScore - transientPenalty - tonalPenalty, 0, 1);
      return {
        ...band,
        score,
        flatness,
        persistence,
        noiseFloorRatio,
        nonHarmonicRatio,
        tonalDensity,
        noiseFloor,
        transientPenalty,
        tonalPenalty,
      };
    }),
    scores = bandResults.map((band) => band.score).sort((a, b) => b - a),
    segmentScore = scores.length
      ? clamp(
          scores[0] * 0.65 +
            (scores.slice(1).reduce((sum, value) => sum + value, 0) /
              Math.max(1, scores.length - 1)) *
              0.35,
          0,
          1,
        )
      : 0;
  return {
    score: segmentScore,
    confidence,
    eligibleFrames: eligible.length,
    totalFrames: frames.length,
    transientDensity,
    bandResults,
  };
}

async function analyzeAdaptiveDenoiseSpectral(
  audio,
  settings,
  progress = () => {},
) {
  if (!settings.enabled) {
    progress(1);
    return denoiseSpectralEmpty("disabled", "disabled");
  }
  const sampleRate = audio.sampleRate;
  if (sampleRate < ADAPTIVE_DENOISE_SPECTRAL_CALIBRATION.minimumSampleRate) {
    progress(1);
    return denoiseSpectralEmpty("bypass", "sample-rate-below-spectral-minimum");
  }
  const mode =
      sampleRate < ADAPTIVE_DENOISE_SPECTRAL_CALIBRATION.fullSampleRate
        ? "limited"
        : "full",
    fftSize = Math.max(256, Math.round(settings.fftSize || 2048)),
    hopSize = Math.max(1, Math.round(settings.hopSize || fftSize / 2));
  if ((fftSize & (fftSize - 1)) !== 0 || audio.length < fftSize) {
    progress(1);
    return denoiseSpectralEmpty(mode, "insufficient-audio-length");
  }
  const bands = denoiseSpectralBands(sampleRate, mode, fftSize);
  if (!bands.length) {
    progress(1);
    return denoiseSpectralEmpty(mode, "no-valid-analysis-band");
  }
  const segmentCount = clamp(
      Math.ceil(
        audio.duration / ADAPTIVE_DENOISE_SPECTRAL_CALIBRATION.segmentSeconds,
      ),
      ADAPTIVE_DENOISE_SPECTRAL_CALIBRATION.minimumSegments,
      ADAPTIVE_DENOISE_SPECTRAL_CALIBRATION.maximumSegments,
    ),
    framesPerSegment = ADAPTIVE_DENOISE_SPECTRAL_CALIBRATION.framesPerSegment,
    fft = new SuiteTemFft(fftSize),
    window = new Float64Array(fftSize),
    re = new Float64Array(fftSize),
    im = new Float64Array(fftSize),
    power = new Float64Array(fftSize / 2 + 1),
    previousPower = new Float64Array(fftSize / 2 + 1),
    segments = [];
  for (let i = 0; i < fftSize; i++)
    window[i] = Math.sqrt(0.5 - 0.5 * Math.cos((2 * Math.PI * i) / fftSize));
  let analyzedFrameCount = 0,
    eligibleFrameCount = 0;
  for (let segmentIndex = 0; segmentIndex < segmentCount; segmentIndex++) {
    const center = Math.round(
        (audio.length * (segmentIndex + 0.5)) / segmentCount,
      ),
      sequenceLength = fftSize + (framesPerSegment - 1) * hopSize,
      base = clamp(
        Math.round(center - sequenceLength / 2),
        0,
        Math.max(0, audio.length - sequenceLength),
      ),
      frames = [];
    let hasPrevious = false,
      previousEnergy = 0;
    for (let frameIndex = 0; frameIndex < framesPerSegment; frameIndex++) {
      const frameStart = base + frameIndex * hopSize;
      power.fill(0);
      let rmsEnergy = 0,
        rmsCount = 0;
      for (
        let channelIndex = 0;
        channelIndex < audio.numChannels;
        channelIndex++
      ) {
        const channel = audio.channels[channelIndex];
        for (let i = 0; i < fftSize; i++) {
          const sample = channel[frameStart + i] || 0;
          re[i] = sample * window[i];
          im[i] = 0;
          rmsEnergy += sample * sample;
          rmsCount++;
        }
        fft.transform(re, im, false);
        for (let bin = 0; bin < power.length; bin++)
          power[bin] +=
            (re[bin] * re[bin] + im[bin] * im[bin]) / audio.numChannels;
      }
      const metrics = denoiseSpectralFrame(
        power,
        bands,
        hasPrevious ? previousPower : null,
        previousEnergy,
      );
      frames.push({
        ...metrics,
        rms: Math.sqrt(rmsEnergy / Math.max(1, rmsCount)),
      });
      previousPower.set(power);
      previousEnergy = metrics.totalPower;
      hasPrevious = true;
      analyzedFrameCount++;
      if ((analyzedFrameCount & 15) === 0) {
        progress(analyzedFrameCount / (segmentCount * framesPerSegment));
        await nextFrame();
      }
    }
    const scored = denoiseSpectralSegmentScore(frames, bands),
      timeSec = center / sampleRate;
    eligibleFrameCount += scored.eligibleFrames;
    segments.push({
      timeSec,
      score: scored.score,
      confidence: scored.confidence,
      eligibleFrames: scored.eligibleFrames,
      totalFrames: scored.totalFrames,
      transientDensity: scored.transientDensity,
      bands: scored.bandResults.map((band) => ({
        id: band.id,
        lowHz: band.lowHz,
        highHz: band.highHz,
        score: band.score,
        flatness: band.flatness,
        persistence: band.persistence,
        noiseFloorRatio: band.noiseFloorRatio,
        nonHarmonicRatio: band.nonHarmonicRatio,
        tonalDensity: band.tonalDensity,
        noiseFloor: band.noiseFloor,
      })),
    });
  }
  progress(1);
  const validSegments = segments.filter((segment) => segment.confidence > 0),
    confidenceWeight = validSegments.reduce(
      (sum, segment) => sum + segment.confidence,
      0,
    ),
    globalScore =
      confidenceWeight > 0
        ? validSegments.reduce(
            (sum, segment) => sum + segment.score * segment.confidence,
            0,
          ) / confidenceWeight
        : 0,
    maxSegmentScore = validSegments.reduce(
      (maximum, segment) => Math.max(maximum, segment.score),
      0,
    ),
    estimationConfidence = segments.length
      ? segments.reduce((sum, segment) => sum + segment.confidence, 0) /
        segments.length
      : 0,
    bandSummary = bands.map((band, bandIndex) => {
      let weight = 0,
        score = 0;
      for (const segment of segments) {
        score += (segment.bands[bandIndex]?.score || 0) * segment.confidence;
        weight += segment.confidence;
      }
      return {
        id: band.id,
        lowHz: band.lowHz,
        highHz: band.highHz,
        centerHz: band.centerHz,
        score: weight ? score / weight : 0,
      };
    }),
    primaryBands = bandSummary
      .filter((band) => band.score >= 0.15)
      .sort((a, b) => b.score - a.score),
    riskCurve = [
      { frequencyHz: 3500, score: 0 },
      ...bandSummary.map((band) => ({
        frequencyHz: band.centerHz,
        score: band.score,
      })),
      { frequencyHz: sampleRate / 2, score: bandSummary.at(-1)?.score || 0 },
    ],
    displayReductionEnvelope = segments.map((segment) => ({
      timeSec: segment.timeSec,
      score: segment.score,
      confidence: segment.confidence,
    })),
    lowConfidence =
      estimationConfidence <
      ADAPTIVE_DENOISE_SPECTRAL_CALIBRATION.minimumEligibleRatio,
    recommendedBypass =
      lowConfidence ||
      (globalScore < settings.globalBypassThreshold &&
        maxSegmentScore < settings.segmentBypassThreshold),
    bypassReason = lowConfidence
      ? "insufficient-estimation-confidence"
      : recommendedBypass
        ? "artifact-score-below-threshold"
        : "",
    eligibleFramePercent =
      (100 * eligibleFrameCount) / Math.max(1, analyzedFrameCount);
  return {
    mode,
    bypassReason,
    recommendedBypass,
    globalScore,
    maxSegmentScore,
    averageReductionDb: 0,
    maxReductionDb: 0,
    activeFramePercent: 0,
    eligibleFramePercent,
    primaryBands,
    estimationConfidence,
    riskCurve,
    displayReductionEnvelope,
    segmentCount,
    analyzedFrameCount,
    eligibleFrameCount,
    segments,
  };
}

function denoiseSpectralProfileAt(analysis, timeSec, frequency) {
  const segments = analysis.segments || [];
  if (!segments.length) return { score: 0, noiseFloor: 0 };
  let upper = segments.findIndex((segment) => segment.timeSec >= timeSec);
  if (upper < 0) upper = segments.length - 1;
  const lower = Math.max(0, upper - 1),
    a = segments[lower],
    b = segments[upper],
    fraction =
      a === b
        ? 0
        : clamp(
            (timeSec - a.timeSec) / Math.max(1e-9, b.timeSec - a.timeSec),
            0,
            1,
          ),
    select = (segment) => {
      const bands = segment.bands || [];
      if (!bands.length) return { score: 0, noiseFloor: 0 };
      if (frequency <= bands[0].lowHz) return bands[0];
      if (frequency >= bands.at(-1).highHz) return bands.at(-1);
      return (
        bands.find(
          (band) => frequency >= band.lowHz && frequency <= band.highHz,
        ) || { score: 0, noiseFloor: 0 }
      );
    },
    pa = select(a),
    pb = select(b),
    rawNoiseFloor =
      (pa.noiseFloor || 0) +
      ((pb.noiseFloor || 0) - (pa.noiseFloor || 0)) * fraction;
  return {
    score: pa.score + (pb.score - pa.score) * fraction,
    noiseFloor:
      rawNoiseFloor *
      ADAPTIVE_DENOISE_SPECTRAL_CALIBRATION.noiseFloorProcessingScale,
  };
}

function denoiseSpectralFrequencyWeight(frequency) {
  if (frequency <= 3500) return 0;
  if (frequency >= 8000) return 1;
  const t =
    (Math.log2(frequency) - Math.log2(3500)) /
    (Math.log2(8000) - Math.log2(3500));
  return t * t * (3 - 2 * t);
}

async function renderAdaptiveDenoiseSpectral(
  audio,
  analysis,
  settings,
  progress = () => {},
  options = {},
) {
  const unityMask = options.unityMask === true,
    fftSize = Math.max(256, Math.round(settings.fftSize || 2048)),
    hopSize = Math.max(1, Math.round(settings.hopSize || fftSize / 2)),
    overlap = Math.max(0, fftSize - hopSize),
    padding = fftSize >> 1,
    firstStart = -padding,
    lastExclusive = audio.length + padding,
    totalFrames = Math.max(
      1,
      Math.ceil((lastExclusive - firstStart) / hopSize),
    ),
    chunkFrames = 64,
    fft = new SuiteTemFft(fftSize),
    window = new Float64Array(fftSize),
    spectra = Array.from({ length: audio.numChannels }, () => ({
      re: new Float64Array(fftSize),
      im: new Float64Array(fftSize),
    })),
    power = new Float64Array(fftSize / 2 + 1),
    previousPower = new Float64Array(fftSize / 2 + 1),
    reductionState = new Float64Array(fftSize / 2 + 1),
    tonalState = new Float64Array(fftSize / 2 + 1),
    rawReduction = new Float64Array(fftSize / 2 + 1),
    smoothedReduction = new Float64Array(fftSize / 2 + 1),
    prefix = new Float64Array(fftSize / 2 + 2),
    mask = new Float64Array(fftSize / 2 + 1),
    outputs = audio.channels.map(() => new Float32Array(audio.length));
  for (let i = 0; i < fftSize; i++)
    window[i] = Math.sqrt(0.5 - 0.5 * Math.cos((2 * Math.PI * i) / fftSize));
  let carryChannels = audio.channels.map(() => new Float64Array(overlap)),
    carryNorm = new Float64Array(overlap),
    frameIndex = 0,
    previousEnergy = 0,
    hasPrevious = false,
    reductionSum = 0,
    reductionBins = 0,
    maxReductionDb = 0,
    activeFrames = 0,
    transientProtection = 1,
    displayReductionEnvelope = [];
  while (frameIndex < totalFrames) {
    const framesInChunk = Math.min(chunkFrames, totalFrames - frameIndex),
      localLength = framesInChunk * hopSize + overlap,
      localChannels = audio.channels.map(() => new Float64Array(localLength)),
      localNorm = new Float64Array(localLength),
      localStart = firstStart + frameIndex * hopSize;
    for (let channel = 0; channel < audio.numChannels; channel++)
      localChannels[channel].set(carryChannels[channel], 0);
    localNorm.set(carryNorm, 0);
    for (
      let localFrame = 0;
      localFrame < framesInChunk;
      localFrame++, frameIndex++
    ) {
      const frameStart = firstStart + frameIndex * hopSize,
        localOffset = localFrame * hopSize;
      power.fill(0);
      for (
        let channelIndex = 0;
        channelIndex < audio.numChannels;
        channelIndex++
      ) {
        const source = audio.channels[channelIndex],
          spectrum = spectra[channelIndex];
        for (let i = 0; i < fftSize; i++) {
          const sourceIndex = frameStart + i;
          spectrum.re[i] =
            (sourceIndex >= 0 && sourceIndex < audio.length
              ? source[sourceIndex] || 0
              : 0) * window[i];
          spectrum.im[i] = 0;
        }
        fft.transform(spectrum.re, spectrum.im, false);
        for (let bin = 0; bin < power.length; bin++)
          power[bin] +=
            (spectrum.re[bin] * spectrum.re[bin] +
              spectrum.im[bin] * spectrum.im[bin]) /
            audio.numChannels;
      }
      let frameReduction = 0;
      if (unityMask) {
        mask.fill(1);
      } else {
        const metrics = denoiseSpectralFrame(
            power,
            analysis.segments?.[0]?.bands || [],
            hasPrevious ? previousPower : null,
            previousEnergy,
          ),
          transient = metrics.transient,
          releaseCoefficient =
            1 - Math.exp(-hopSize / (audio.sampleRate * 0.08));
        transientProtection = transient
          ? 0.25
          : transientProtection +
            (1 - transientProtection) * releaseCoefficient;
        prefix[0] = 0;
        for (let bin = 0; bin < power.length; bin++) {
          const frequency = (bin * audio.sampleRate) / fftSize,
            profile = denoiseSpectralProfileAt(
              analysis,
              (frameStart + fftSize / 2) / audio.sampleRate,
              frequency,
            ),
            activation = clamp((profile.score - 0.15) / 0.65, 0, 1),
            noisePower = Math.max(0, profile.noiseFloor),
            cleanPower = Math.max(
              power[bin] - 0.35 * activation * noisePower,
              power[bin] * Math.pow(10, -settings.maxReductionDb / 10),
            ),
            wienerDb =
              -10 *
              Math.log10(
                Math.max(1e-20, cleanPower) / Math.max(1e-20, power[bin]),
              ),
            neighbor =
              ((power[bin - 2] || 0) +
                (power[bin - 1] || 0) +
                (power[bin + 1] || 0) +
                (power[bin + 2] || 0)) *
              0.25,
            tonal = power[bin] > Math.max(1e-20, neighbor) * 2.511886;
          tonalState[bin] = tonal
            ? tonalState[bin] * 0.7 + 0.3
            : tonalState[bin] * 0.85;
          const tonalProtection = tonalState[bin] > 0.45 ? 0.25 : 1;
          rawReduction[bin] = clamp(
            wienerDb *
              denoiseSpectralFrequencyWeight(frequency) *
              activation *
              transientProtection *
              tonalProtection,
            0,
            settings.maxReductionDb,
          );
          prefix[bin + 1] = prefix[bin] + rawReduction[bin];
        }
        for (let bin = 0; bin < power.length; bin++) {
          const radius = Math.max(
              1,
              Math.round(bin * (Math.pow(2, 1 / 24) - 1)),
            ),
            low = Math.max(0, bin - radius),
            high = Math.min(power.length - 1, bin + radius);
          smoothedReduction[bin] =
            (prefix[high + 1] - prefix[low]) / (high - low + 1);
        }
        const attack =
            1 -
            Math.exp(
              -hopSize /
                (audio.sampleRate * Math.max(0.001, settings.attackMs / 1000)),
            ),
          release =
            1 -
            Math.exp(
              -hopSize /
                (audio.sampleRate * Math.max(0.001, settings.releaseMs / 1000)),
            );
        for (let bin = 0; bin < power.length; bin++) {
          const coefficient =
            smoothedReduction[bin] > reductionState[bin] ? attack : release;
          reductionState[bin] +=
            coefficient * (smoothedReduction[bin] - reductionState[bin]);
          const reduction = clamp(
            reductionState[bin],
            0,
            settings.maxReductionDb,
          );
          mask[bin] = Math.pow(10, -reduction / 20);
          frameReduction = Math.max(frameReduction, reduction);
          reductionSum += reduction;
          reductionBins++;
          maxReductionDb = Math.max(maxReductionDb, reduction);
        }
        if (frameReduction > 0.02) activeFrames++;
        if ((frameIndex & 15) === 0)
          displayReductionEnvelope.push({
            timeSec: clamp(
              (frameStart + fftSize / 2) / audio.sampleRate,
              0,
              audio.duration,
            ),
            reductionDb: frameReduction,
          });
        previousPower.set(power);
        previousEnergy = metrics.totalPower;
        hasPrevious = true;
      }
      for (
        let channelIndex = 0;
        channelIndex < audio.numChannels;
        channelIndex++
      ) {
        const spectrum = spectra[channelIndex];
        for (let bin = 0; bin <= fftSize / 2; bin++) {
          const gain = mask[bin];
          spectrum.re[bin] *= gain;
          spectrum.im[bin] *= gain;
          if (bin > 0 && bin < fftSize / 2) {
            spectrum.re[fftSize - bin] *= gain;
            spectrum.im[fftSize - bin] *= gain;
          }
        }
        fft.transform(spectrum.re, spectrum.im, true);
        for (let i = 0; i < fftSize; i++)
          localChannels[channelIndex][localOffset + i] +=
            spectrum.re[i] * window[i];
      }
      for (let i = 0; i < fftSize; i++)
        localNorm[localOffset + i] += window[i] * window[i];
      if ((frameIndex & 15) === 0) {
        progress(frameIndex / totalFrames);
        await nextFrame();
      }
    }
    const flushLength = framesInChunk * hopSize;
    for (let i = 0; i < flushLength; i++) {
      const outputIndex = localStart + i;
      if (outputIndex < 0 || outputIndex >= audio.length) continue;
      const norm = localNorm[i];
      for (let channel = 0; channel < audio.numChannels; channel++)
        outputs[channel][outputIndex] =
          norm > 1e-12 ? localChannels[channel][i] / norm : 0;
    }
    carryNorm = localNorm.slice(flushLength);
    carryChannels = localChannels.map((channel) => channel.slice(flushLength));
  }
  const carryStart = firstStart + totalFrames * hopSize;
  for (let i = 0; i < carryNorm.length; i++) {
    const outputIndex = carryStart + i;
    if (outputIndex < 0 || outputIndex >= audio.length) continue;
    const norm = carryNorm[i];
    for (let channel = 0; channel < audio.numChannels; channel++)
      outputs[channel][outputIndex] =
        norm > 1e-12 ? carryChannels[channel][i] / norm : 0;
  }
  progress(1);
  return {
    audio: {
      ...audio,
      channels: outputs,
      formatLabel:
        (audio.formatLabel || "audio") +
        (unityMask ? " + spectral unity" : " + adaptive spectral denoise"),
    },
    averageReductionDb: unityMask
      ? 0
      : reductionSum / Math.max(1, reductionBins),
    maxReductionDb: unityMask ? 0 : maxReductionDb,
    activeFramePercent: unityMask ? 0 : (100 * activeFrames) / totalFrames,
    displayReductionEnvelope: unityMask ? [] : displayReductionEnvelope,
  };
}

export {
  ADAPTIVE_DENOISE_IMPULSE_CALIBRATION, denoiseMicroBurstFrame, denoiseHermiteProposal,
  adaptiveDenoiseDefaultConfig,
  denoiseFindPeerCandidate,
  denoiseKeepStrongestCandidate,
  analyzeAdaptiveDenoiseImpulse,
  ADAPTIVE_DENOISE_MICRO_BURST_CALIBRATION,
  denoiseMicroBurstEmpty,
  denoiseMicroBurstMedian,
  denoiseMicroBurstMergeChannel,
  analyzeAdaptiveDenoiseMicroBurst,
  denoiseMicroBurstSmoothAt,
  denoiseMicroBurstTailFrame,
  denoiseMicroBurstTailRegion,
  denoiseMicroBurstSpectralPower,
  denoiseMicroBurstLocalizedSpectral,
  denoiseMicroBurstProposal,
  ADAPTIVE_DENOISE_SPECTRAL_CALIBRATION,
  denoiseSpectralEmpty,
  denoiseSpectralBands,
  denoisePercentile,
  denoiseSpectralFrame,
  denoiseSpectralSegmentScore,
  analyzeAdaptiveDenoiseSpectral,
  denoiseSpectralProfileAt,
  denoiseSpectralFrequencyWeight,
  renderAdaptiveDenoiseSpectral
};
