import { ui } from "../i18n/index.js";
import { decodeInput } from "../io/input.js";
import { encodeWav } from "../io/wav.js";

// Exact npm distributions used by the CLI. Verify bytes before executing CDN code.
const assets = {
  flac: ["@wasm-audio-decoders/flac@0.2.10/dist/flac-decoder.min.js", "sY4CwreAyxbbsxQLYgnhvl9jXXQOAHruPATZMsqzkAI="],
  wv: ["@audio/decode-wavpack@2.0.0/decode-wavpack.js", "5xpkKvEW3RAROhmUSCrg7DaAQjW54uXihs0OQcDK6Nk="],
  wasm: ["@audio/decode-wavpack@2.0.0/src/wavpack.wasm.js", "NbjsvdOJTrgHc9LcYeSCz4flJvHOV7ULh2ipUrIIIl4="],
};
const codecs = new Map();

async function source(key, signal) {
  const [path, digest] = assets[key];
  const response = await fetch("https://cdn.jsdelivr.net/npm/" + path, {
    signal, integrity: "sha256-" + digest, credentials: "omit", referrerPolicy: "no-referrer",
  });
  if (!response.ok) throw new Error(response.statusText);
  return response.text();
}

// The pinned 0.2.10 UMD distribution minifies the public errors field to U.
function browserFlacDecoder() {
  return class extends globalThis["flac-decoder"].FLACDecoder {
    async decodeFile(bytes) {
      const result = await super.decodeFile(bytes);
      return { ...result, errors: result.errors ?? result.U };
    }
  };
}

async function loadCodec(kind, ctx) {
  if (codecs.has(kind)) return codecs.get(kind);
  ctx.onProgress?.({ stage: kind === "flac" ? "loadFlac" : "loadWavPack" });
  const urls = [];
  function moduleUrl(script) {
    const url = URL.createObjectURL(new Blob([script], { type: "text/javascript" }));
    urls.push(url);
    return url;
  }
  try {
    let script;
    if (kind === "flac") {
      // The distribution registers its exports on globalThis, including in module workers.
      script = await source("flac", ctx.signal);
    } else {
      const [entry, wasm] = await Promise.all([source("wv", ctx.signal), source("wasm", ctx.signal)]);
      script = entry.replace("./src/wavpack.wasm.js", moduleUrl(wasm));
    }
    const url = moduleUrl(script);
    const module = await import(url);
    const codec = kind === "flac" ? { FLACDecoder: browserFlacDecoder() } : module;
    codecs.set(kind, codec);
    return codec;
  } catch (error) {
    if (ctx.signal.aborted) throw error;
    throw new Error(ui.decoderFailed(kind === "flac" ? "FLAC" : "WavPack"), { cause: error });
  } finally {
    for (const url of urls) URL.revokeObjectURL(url);
  }
}

export async function readInput(file, ctx) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  ctx.signal.throwIfAborted();
  let compressed = false;
  const audio = await decodeInput(bytes, (kind) => {
    compressed = true;
    return loadCodec(kind, ctx);
  }, ctx);
  ctx.signal.throwIfAborted();
  // Use the exact decoded samples for playback even without native browser codec support.
  const playback = compressed ? encodeWav(audio, { bitDepth: 32 }).blob : null;
  return { audio, playback };
}
