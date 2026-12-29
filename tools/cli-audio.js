import { decodeInput as decode } from "../src/io/input.js";

export const audioExtension = /\.(?:wav|flac|wv)$/i;

export function decodeInput(bytes) {
  return decode(bytes, (kind) => kind === "flac"
    ? import("npm:@wasm-audio-decoders/flac@0.2.10")
    : import("npm:@audio/decode-wavpack@2.0.0"));
}
