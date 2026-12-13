import { coreCases } from "./core-cases.js";
import { analysisCases } from "./analysis-cases.js";
import { masteringCases } from "./mastering-cases.js";
import { dspCases } from "./dsp-cases.js";
import { ok, rejects, tone } from "./fixtures.js";
import { createEngineWorker, decodeWav } from "../src/index.js";

const workerCases = {
  async workerProgressSourceOwnershipAndCancel() {
    const service = createEngineWorker();
    try {
      const input = tone({ seconds: 1, stereo: true });
      const progress = [];
      const result = await service.run("analyze", input, { noise: false }, { onProgress: event => progress.push(event) });
      ok(result.info.sampleCountPerChannel === 48000 && input.channels[0].length === 48000);
      ok(progress.some(event => event.stage === "spectrum"));
      const master = await service.run("master", input, {
        analysisOptions: { noise: false }, policyOptions: { targetLufs: -17 }, selections: ["normalize"],
      });
      ok(master.wav && (await decodeWav(master.wav)).length === input.length);
      const controller = new AbortController();
      await rejects(() => service.run("analyze", tone({ seconds: 4 }), { noise: false }, {
        signal: controller.signal, onProgress: event => { if (event.stage === "spectrum") controller.abort(); },
      }), /AbortError/);
    } finally { service.close(); }
  },
};

const result = [], output = document.querySelector("#output");
for (const [name, run] of Object.entries({ ...coreCases, ...analysisCases, ...masteringCases, ...dspCases, ...workerCases })) {
  try { await run(); result.push("PASS " + name); }
  catch (error) { result.push("FAIL " + name + " " + error.stack); }
  output.textContent = result.join("\n");
}
if (new URL(location.href).searchParams.has("recording")) {
  const service = createEngineWorker();
  let heartbeat;
  try {
    const response = await fetch("/_fixture.wav");
    if (!response.ok) throw new Error("Recording fixture unavailable");
    const wav = await response.blob();
    let ticks = 0, last = performance.now(), maxGapMs = 0, mainHeapBytes = 0;
    heartbeat = setInterval(() => {
      const now = performance.now();
      maxGapMs = Math.max(maxGapMs, now - last);
      last = now;
      mainHeapBytes = Math.max(mainHeapBytes, performance.memory?.usedJSHeapSize ?? 0);
      ticks++;
    }, 100);
    const start = performance.now();
    const recording = await service.run("master", wav, {
      analysisOptions: { noise: true }, policyOptions: { sourceType: "suno_original" }, selections: ["normalize"],
    });
    ok(recording.report.before.info.durationSec >= 240 && recording.wav, "Expected the 4-minute source and valid WAV");
    result.push("BENCH " + JSON.stringify({
      durationSec: recording.report.before.info.durationSec,
      elapsedSec: (performance.now() - start) / 1000,
      mainThreadTicks: ticks, largestMainThreadTickGapMs: maxGapMs,
      sampledMainThreadHeapBytes: mainHeapBytes || null,
      verification: recording.report.verification.status,
    }));
  } catch (error) {
    result.push("FAIL recording benchmark " + error.stack);
  } finally { clearInterval(heartbeat); service.close(); }
  output.textContent = result.join("\n");
}
document.documentElement.dataset.status = result.some(x => x.startsWith("FAIL")) ? "failed" : "passed";
