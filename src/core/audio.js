import { nextFrame } from "../../vendor/ems-support.js";

export function createAudio(sampleRate, channels, format = null) {
  if (!Number.isInteger(sampleRate) || sampleRate < 1 || sampleRate > 4294967295) {
    throw new RangeError("Invalid sample rate");
  }
  if (!Array.isArray(channels) || ![1, 2].includes(channels.length)) {
    throw new RangeError("Mono or stereo audio is required");
  }
  const length = channels[0].length;
  if (!length || channels.some(c => !(c instanceof Float64Array || c instanceof Float32Array) || c.length !== length)) {
    throw new RangeError("Channels must have equal, nonzero frame counts");
  }
  return Object.freeze({ sampleRate, channels: Object.freeze([...channels]), numChannels: channels.length,
    length, duration: length / sampleRate, format: format && Object.freeze({ ...format }) });
}

export function withChannels(audio, channels) {
  return createAudio(audio.sampleRate, channels);
}

export function assertFinite(audio) {
  for (const channel of audio.channels) {
    for (const value of channel) if (!Number.isFinite(value)) throw new TypeError("Non-finite PCM sample");
  }
}

const fingerprints = new WeakMap();

export function audioFingerprint(audio) {
  const cached = fingerprints.get(audio);
  if (cached) return cached;
  let a = 2166136261, b = 0x9e3779b9;
  for (const channel of audio.channels) {
    const words = new Uint32Array(channel.buffer, channel.byteOffset, channel.byteLength / 4);
    a = Math.imul(a ^ channel.BYTES_PER_ELEMENT, 16777619);
    for (const word of words) {
      a = Math.imul(a ^ word, 16777619);
      b = Math.imul(b ^ word, 0x85ebca6b);
    }
  }
  const key = [audio.sampleRate, audio.length, audio.numChannels, a >>> 0, b >>> 0].join("-");
  fingerprints.set(audio, key);
  return key;
}

export function sampleRange(audio, range) {
  const { startSec, endSec } = range ?? { startSec: 0, endSec: audio.duration };
  if (!Number.isFinite(startSec) || !Number.isFinite(endSec) ||
      startSec < 0 || endSec > audio.duration + 1e-9 || endSec <= startSec) {
    throw new RangeError("Invalid time interval");
  }
  const start = Math.round(startSec * audio.sampleRate);
  const end = Math.min(audio.length, Math.round(endSec * audio.sampleRate));
  if (end <= start) throw new RangeError("Interval contains no frames");
  return { start, end };
}

export function timeRange(audio, start, end) {
  return { startSec: start / audio.sampleRate, endSec: end / audio.sampleRate };
}

export function checkpoint({ signal, onProgress } = {}, stage = "", fraction = 0) {
  if (signal?.aborted) throw new DOMException("Operation cancelled", "AbortError");
  onProgress?.({ stage, fraction });
}

export async function cooperate(options, stage, fraction) {
  checkpoint(options, stage, fraction);
  await nextFrame();
  checkpoint({ signal: options?.signal });
}
