// Compare modeled 6–12 kHz reduction with independently remeasured PCM.
// Run with: deno run --allow-read tools/texture-audit.js input.wav
import { SuiteTemFft } from "../vendor/ems-fft.js";
import { decodeWav } from "../src/io/wav.js";
import { analyzeDynamicEq, renderDynamicEq } from "../src/analyzers/deq.js";

const N = 1024, HOP = 256;
const methods = ["dynamic", "wiener", "subtract", "static"];

// Use the analyzer's frequency-bin and time-grid convention, but calculate
// power from the rendered PCM, not from filter masks or predicted gains.
export function textureBandPower(audio) {
  const fft = new SuiteTemFft(N), re = new Float64Array(N), im = re.slice();
  const window = Float64Array.from({ length: N }, (_, i) => .5 - .5 * Math.cos(2 * Math.PI * i / N));
  const lo = Math.ceil(6000 * N / audio.sampleRate), hi = Math.ceil(12000 * N / audio.sampleRate);
  let sum = 0;
  for (let t = -N / 2; t + N / 2 < audio.length; t += HOP) {
    for (const channel of audio.channels) {
      for (let i = 0; i < N; i++) {
        re[i] = (channel[t + i] ?? 0) * window[i];
        im[i] = 0;
      }
      fft.transform(re, im);
      for (let k = lo; k < hi; k++) sum += re[k] ** 2 + im[k] ** 2;
    }
  }
  return sum;
}

// Render sequentially so only one additional full PCM buffer is needed.
// The original stays unmodified. No loudness normalization or WAV export.
export async function auditTexture(audio) {
  const summary = await analyzeDynamicEq(audio);
  if (!summary.methods || !summary.methods.dynamic.range) return [];
  const before = textureBandPower(audio);
  if (!before) return [];
  const rows = [];
  for (const method of methods) {
    const available = Boolean(summary.methods[method].range);
    const rendered = available ? await renderDynamicEq(audio, null, {}, method) : audio;
    const measuredDb = 10 * Math.log10(before / textureBandPower(rendered));
    const estimatedDb = summary.methods[method].bandReductionDb;
    const targetDb = summary.methods.dynamic.bandReductionDb;
    rows.push({ method, available, targetDb, estimatedDb, measuredDb,
      errorDb: measuredDb - estimatedDb, targetGapDb: measuredDb - targetDb });
  }
  return rows;
}

if (import.meta.main) {
  if (!Deno.args.length) {
    console.error("Usage: deno run --allow-read tools/texture-audit.js input.wav [input2.wav ...]");
    Deno.exit(2);
  }
  for (const path of Deno.args) {
    const audio = await decodeWav(await Deno.readFile(path));
    const rows = await auditTexture(audio);
    console.log(path);
    if (!rows.length) console.log("No high-frequency texture processing available");
    else console.table(rows.map(({ method, available, targetDb, estimatedDb, measuredDb, errorDb, targetGapDb }) => ({
      method, available, targetDb: targetDb.toFixed(3), estimatedDb: estimatedDb.toFixed(3),
      measuredDb: measuredDb.toFixed(3), errorDb: errorDb.toFixed(3), targetGapDb: targetGapDb.toFixed(3),
    })));
  }
}
