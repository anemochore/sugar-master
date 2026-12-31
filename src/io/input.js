import { decodeWav } from "./wav.js";
import { assertFinite, createAudio } from "../core/audio.js";
import { cli } from "../i18n/index.js";

async function decodeFlac(bytes, view, loadCodec) {
  // STREAMINFO stores the sample count in the low 36 bits of bytes 18..25.
  if (bytes.length < 42 || (bytes[4] & 127) !== 0 || (view.getUint32(4) & 0xffffff) !== 34) {
    throw new Error(cli.invalidAudio);
  }
  const frames = (bytes[21] & 15) * 2 ** 32 + view.getUint32(22);
  const channels = ((bytes[20] >> 1) & 7) + 1;
  if (channels > 2) throw new Error(cli.channels);
  const { FLACDecoder } = await loadCodec("flac");
  const decoder = new FLACDecoder();
  await decoder.ready;
  try {
    let result = await decoder.decodeFile(bytes);
    // codec-parser can miss a very short final FLAC frame while looking
    // ahead for another header. Retry only a clean, short decode, and
    // still require the exact STREAMINFO sample count below.
    if (frames && result.samplesDecoded < frames && !result.errors.length) {
      const padded = new Uint8Array(bytes.length + 16);
      padded.set(bytes);
      result = await decoder.decodeFile(padded);
    }
    if (result.errors.length || result.channelData.length !== channels ||
        (frames && frames !== result.samplesDecoded)) {
      throw new Error(cli.invalidAudio);
    }
    // This decoder maps the largest positive PCM code to 1. Recover integer
    // codes first, then use the same power-of-two divisor as decodeWav.
    const scale = 2 ** (result.bitDepth - 1);
    for (const channel of result.channelData) {
      for (let i = 0; i < channel.length; i++) {
        channel[i] = Math.round(channel[i] * (scale - 1)) / scale;
      }
    }
    return createAudio(result.sampleRate, result.channelData, {
      bitDepth: result.bitDepth, encoding: "pcm",
    });
  } finally {
    decoder.free();
  }
}

const WAVPACK = 0x7776706b; // wvpk
const HYBRID = 0x8;
const FLOAT = 0x80;
const DSD = 0x80000000;
const SINGLE_BLOCK = 0x1800; // INITIAL_BLOCK | FINAL_BLOCK

async function decodeWavPack(bytes, view, loadCodec) {
  // Inspect every audio block before handing it to the decoder, which also accepts lossy WV.
  const blockEnds = [];
  let offset = 0, frames = 0, format;
  while (offset + 4 <= bytes.length && view.getUint32(offset) === WAVPACK) {
    if (offset + 32 > bytes.length) throw new Error(cli.invalidAudio);
    const size = view.getUint32(offset + 4, true) + 8;
    if (size < 32 || offset + size > bytes.length) throw new Error(cli.invalidAudio);
    const samples = view.getUint32(offset + 20, true);
    if (samples) {
      const flags = view.getUint32(offset + 24, true);
      if (flags & HYBRID) throw new Error(cli.hybrid);
      if (flags & DSD) throw new Error(cli.dsd);
      if ((flags & SINGLE_BLOCK) !== SINGLE_BLOCK) throw new Error(cli.channels);
      format ??= {
        bitDepth: ((flags & 3) + 1) * 8 - ((flags >>> 13) & 31),
        encoding: flags & FLOAT ? "float" : "pcm",
      };
      frames += samples;
    }
    offset += size;
    blockEnds.push(offset);
  }
  if (!frames) throw new Error(cli.invalidAudio);
  const total = view.getUint32(12, true);
  if (total !== 0xffffffff && frames !== total + bytes[11] * 0xffffffff) {
    throw new Error(cli.invalidAudio);
  }
  // Keep the WASM output buffer bounded even for album-length files.
  const { decoder } = await loadCodec("wv");
  let stream = await decoder();
  try {
    let sampleRate, channels, written = 0;
    // The WASM reader retains compressed input across decode() calls.
    // Rotate on complete mono/stereo block boundaries below its 32 MiB limit.
    let start = 0, streamStart = 0;
    for (const end of blockEnds) {
      if (start > streamStart && end - streamStart > 16 * 1024 * 1024 &&
          view.getUint32(start + 20, true) > 0) {
        stream.free();
        stream = await decoder();
        streamStart = start;
      }
      const chunk = stream.decode(bytes.subarray(start, end));
      start = end;
      if (!chunk.channelData.length) continue;
      sampleRate ??= chunk.sampleRate;
      channels ??= chunk.channelData.map(() => new Float32Array(frames));
      if (chunk.sampleRate !== sampleRate || chunk.channelData.length !== channels.length) {
        throw new Error(cli.invalidAudio);
      }
      channels.forEach((channel, i) => channel.set(chunk.channelData[i], written));
      written += chunk.channelData[0].length;
    }
    if (written !== frames) throw new Error(cli.invalidAudio);
    const audio = createAudio(sampleRate, channels, format);
    assertFinite(audio);
    return audio;
  } finally {
    stream.free();
  }
}

// Older tagging tools sometimes wrap native FLAC/WavPack in ID3.
// Only accept declared tag boundaries immediately followed by a supported stream.
function audioPayload(bytes) {
  const tag = (at, name) => at >= 0 && at + name.length <= bytes.length &&
    [...name].every((ch, i) => bytes[at + i] === ch.charCodeAt(0));
  if (tag(0, "ID3") && bytes.length >= 10 && [2, 3, 4].includes(bytes[3])) {
    if (bytes.subarray(6, 10).some(x => x >= 128)) throw new Error(cli.invalidAudio);
    const length = bytes.subarray(6, 10).reduce((size, x) => size * 128 + x, 0);
    const footer = bytes[3] === 4 && (bytes[5] & 16);
    const end = 10 + length + (footer ? 10 : 0);
    if (end > bytes.length || (footer && !tag(end - 10, "3DI"))) throw new Error(cli.invalidAudio);
    if (tag(end, "fLaC") || tag(end, "wvpk")) bytes = bytes.subarray(end);
  }
  if (tag(0, "fLaC") && tag(bytes.length - 128, "TAG")) bytes = bytes.subarray(0, -128);
  return bytes;
}

export async function decodeInput(bytes, loadCodec, options = {}) {
  bytes = audioPayload(bytes);
  if (bytes.length < 4) throw new Error(cli.invalidAudio);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  switch (view.getUint32(0)) {
    case 0x52494646: return decodeWav(bytes, options); // RIFF
    case 0x664c6143: return decodeFlac(bytes, view, loadCodec); // fLaC
    case WAVPACK: return decodeWavPack(bytes, view, loadCodec);
    default: throw new Error(cli.unsupportedAudio);
  }
}

