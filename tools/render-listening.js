// Prepare the public test excerpts from the full user-supplied Nachhall master.
// Run from the project root. Never write the full song or its metadata.
import { createAudio, decodeWav, encodeWav, extractSegment } from "../src/index.js";
import { renderDynamicEq } from "../src/analyzers/deq.js";

const audio = await decodeWav(await Deno.readFile(Deno.args[0]));
if (audio.sampleRate !== 48000 || audio.numChannels !== 2 || Math.abs(audio.duration - 198.76) > .001) {
  throw new Error("Expected the 48 kHz stereo Nachhall master");
}
const rms = a => Math.sqrt(a.channels.reduce((s, x) =>
  s + x.reduce((sum, v) => sum + v * v, 0), 0) / (a.numChannels * a.length));
const out = "listen/audio";
await Deno.mkdir(out, { recursive: true });
async function renderExcerpt(index, startSec) {
  const range = { startSec, endSec: startSec + 6 };
  const dry = extractSegment(audio, range);
  // Download the source samples without the playback level adjustment or metadata.
  const original = encodeWav(dry, { bitDepth: 16 });
  const check = await decodeWav(original);
  if (check.length !== 6 * audio.sampleRate ||
      check.channels.some((x, c) => x.some((v, i) => v !== dry.channels[c][i]))) {
    throw new Error("Original PCM mismatch");
  }
  await Deno.writeFile(out + "/" + index + "-original.wav", new Uint8Array(await original.blob.arrayBuffer()));
  const clips = [dry];
  for (const method of ["dynamic", "wiener", "subtract", "static"]) {
    clips.push(await renderDynamicEq(audio, range, {}, method));
  }
  const factors = clips.map(clip => rms(dry) / rms(clip));
  let peak = 1;
  for (const [i, clip] of clips.entries()) {
    for (const x of clip.channels) for (const v of x) peak = Math.max(peak, Math.abs(v) * factors[i]);
  }
  for (const [i, clip] of clips.entries()) {
    const gain = .94 * factors[i] / peak;
    const samples = clip.channels.map(x => x.map(v => v * gain));
    const wav = encodeWav(createAudio(audio.sampleRate, samples), { bitDepth: 16 });
    const decoded = await decodeWav(wav);
    const error = 20 * Math.log10(rms(decoded) / (rms(dry) * .94 / peak));
    if (!(Math.abs(error) < .002) || wav.clippedSamples) throw new Error("Level check failed");
    const path = out + "/" + index + "-" + i + ".wav";
    await Deno.writeFile(path, new Uint8Array(await wav.blob.arrayBuffer()));
    console.log(path, decoded.duration, "s", error.toFixed(5), "dB RMS error");
  }
}

await renderExcerpt(0, 106.318);
await renderExcerpt(1, 112.544);
