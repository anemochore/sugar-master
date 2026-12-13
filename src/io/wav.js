import { createAudio, checkpoint } from "../core/audio.js";

const PCM_TAIL = [0, 0, 16, 0, 128, 0, 0, 170, 0, 56, 155, 113];
const tag = (v, i) => String.fromCharCode(...new Uint8Array(v.buffer, v.byteOffset + i, 4));

function formatAt(view, offset, size) {
  if (size < 16) throw new RangeError("Incomplete WAV fmt chunk");
  let code = view.getUint16(offset, true);
  const channelCount = view.getUint16(offset + 2, true);
  const sampleRate = view.getUint32(offset + 4, true);
  const bytesPerFrame = view.getUint16(offset + 12, true);
  const bitDepth = view.getUint16(offset + 14, true);
  if (code === 0xfffe) {
    if (size < 40 || view.getUint16(offset + 16, true) < 22 ||
        view.getUint16(offset + 18, true) !== bitDepth ||
        !PCM_TAIL.every((byte, i) => view.getUint8(offset + 28 + i) === byte)) {
      throw new RangeError("Unsupported WAV extensible format");
    }
    code = view.getUint32(offset + 24, true);
  }
  const floating = code === 3;
  if (!([1, 2].includes(channelCount) && sampleRate > 0 &&
      ((code === 1 && [16, 24, 32].includes(bitDepth)) || (floating && bitDepth === 32)) &&
      bytesPerFrame === channelCount * bitDepth / 8 &&
      view.getUint32(offset + 8, true) === sampleRate * bytesPerFrame)) {
    throw new RangeError("Unsupported WAV format; expected mono/stereo PCM 16/24/32 or float32");
  }
  return { sampleRate, channelCount, bytesPerFrame, bitDepth, floating };
}

export async function decodeWav(input, options = {}) {
  checkpoint(options, "decode", 0);
  if (input?.blob instanceof Blob) input = input.blob;
  if (typeof input?.arrayBuffer === "function") input = await input.arrayBuffer();
  const view = ArrayBuffer.isView(input)
    ? new DataView(input.buffer, input.byteOffset, input.byteLength)
    : new DataView(input);
  if (view.byteLength < 12 || tag(view, 0) !== "RIFF" || tag(view, 8) !== "WAVE") {
    throw new RangeError("Expected little-endian RIFF/WAVE");
  }
  const limit = view.getUint32(4, true) + 8;
  if (limit < 12 || limit > view.byteLength) throw new RangeError("Truncated WAV container");
  let format = null, payload = null;
  for (let i = 12; i < limit;) {
    if (i + 8 > limit) throw new RangeError("Truncated WAV chunk header");
    const size = view.getUint32(i + 4, true), offset = i + 8;
    if (offset + size > limit) throw new RangeError("Truncated WAV chunk");
    const name = tag(view, i);
    if (name === "fmt " && !format) format = formatAt(view, offset, size);
    if (name === "data" && !payload) payload = { offset, size };
    i = offset + size + (size & 1);
  }
  if (!format || !payload?.size || payload.size % format.bytesPerFrame) {
    throw new RangeError("WAV is missing a complete format or audio payload");
  }
  const { channelCount, bytesPerFrame, bitDepth, floating } = format;
  const length = payload.size / bytesPerFrame;
  // 16/24-bit integer and IEEE float32 samples are represented exactly in float32.
  const PCMArray = bitDepth === 32 && !floating ? Float64Array : Float32Array;
  const channels = Array.from({ length: channelCount }, () => new PCMArray(length));
  for (let i = 0, at = payload.offset; i < length; i++) {
    for (const channel of channels) {
      let sample;
      if (floating) sample = view.getFloat32(at, true);
      else if (bitDepth === 16) sample = view.getInt16(at, true) / 32768;
      else if (bitDepth === 32) sample = view.getInt32(at, true) / 2147483648;
      else sample = ((view.getUint16(at, true) | (view.getInt8(at + 2) << 16))) / 8388608;
      if (!Number.isFinite(sample)) throw new TypeError("Non-finite WAV sample");
      channel[i] = sample;
      at += bitDepth / 8;
    }
  }
  checkpoint(options, "decode", 1);
  return createAudio(format.sampleRate, channels, { bitDepth, encoding: floating ? "float" : "pcm" });
}

export function encodeWav(audio, { bitDepth = 24, encoding = bitDepth === 32 ? "float" : "pcm",
  clipping = "error" } = {}) {
  const floating = encoding === "float";
  if (!(floating ? bitDepth === 32 : encoding === "pcm" && [16, 24, 32].includes(bitDepth)) ||
      !["error", "clamp"].includes(clipping)) throw new RangeError("Unsupported WAV output options");
  const bytes = bitDepth / 8, align = bytes * audio.numChannels;
  const size = audio.length * align, header = floating ? 56 : 44;
  const total = header + size + (size & 1);
  if (total - 8 > 4294967295 || audio.sampleRate * align > 4294967295) {
    throw new RangeError("RIFF size or rate limit exceeded");
  }
  const buffer = new ArrayBuffer(total), view = new DataView(buffer);
  const writeTag = (index, name) => [...name].forEach((c, i) => view.setUint8(index + i, c.charCodeAt(0)));
  writeTag(0, "RIFF"); view.setUint32(4, total - 8, true); writeTag(8, "WAVE");
  writeTag(12, "fmt "); view.setUint32(16, 16, true);
  view.setUint16(20, floating ? 3 : 1, true);
  view.setUint16(22, audio.numChannels, true); view.setUint32(24, audio.sampleRate, true);
  view.setUint32(28, audio.sampleRate * align, true);
  view.setUint16(32, align, true); view.setUint16(34, bitDepth, true);
  if (floating) {
    writeTag(36, "fact"); view.setUint32(40, 4, true); view.setUint32(44, audio.length, true);
  }
  writeTag(header - 8, "data"); view.setUint32(header - 4, size, true);
  const scale = 2 ** (bitDepth - 1);
  let clippedSamples = 0;
  for (let i = 0, at = header; i < audio.length; i++) {
    for (const channel of audio.channels) {
      const sample = channel[i];
      if (!Number.isFinite(sample)) throw new TypeError("Non-finite PCM sample");
      if (floating) {
        if (!Number.isFinite(Math.fround(sample))) throw new RangeError("Float32 sample overflow");
        view.setFloat32(at, sample, true);
      } else {
        if (sample < -1 || sample > 1) {
          if (clipping === "error") throw new RangeError("PCM export would clip");
          clippedSamples++;
        }
        const integer = Math.max(-scale, Math.min(scale - 1, Math.round(sample * scale)));
        if (bitDepth === 16) view.setInt16(at, integer, true);
        if (bitDepth === 32) view.setInt32(at, integer, true);
        if (bitDepth === 24) {
          view.setUint16(at, integer & 0xffff, true);
          view.setInt8(at + 2, integer >> 16);
        }
      }
      at += bytes;
    }
  }
  return { blob: new Blob([buffer], { type: "audio/wav" }), bitDepth, encoding, clippedSamples, dither: "none" };
}
