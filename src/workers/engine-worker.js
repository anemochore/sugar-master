import { analyze, assessFeasibility, decodeWav, proposeMastering, renderMastering, runMastering } from "../index.js";

let active = null;
globalThis.addEventListener("message", async ({ data }) => {
  const { id, type, payload, options = {} } = data;
  if (type === "cancel") {
    if (active?.id === id) active.controller.abort();
    return;
  }
  if (active) {
    globalThis.postMessage({ id, type: "error", error: { name: "InvalidStateError", message: "Worker is busy" } });
    return;
  }
  const controller = new AbortController();
  active = { id, controller };
  const ctx = { signal: controller.signal, onProgress: progress => globalThis.postMessage({ id, type: "progress", progress }) };
  try {
    const input = payload.audio ?? payload;
    const audio = input.channels ? input : await decodeWav(input, ctx);
    let result;
    if (type === "analyze") result = await analyze(audio, { ...options, ...ctx });
    else if (type === "master") result = await runMastering(audio, { ...options, executionOptions: ctx });
    else if (type === "propose") {
      const assessment = assessFeasibility(payload.before, options);
      const proposal = await proposeMastering(audio, payload.before, assessment, options);
      result = { assessment, proposal };
    } else if (type === "render") {
      result = await renderMastering(audio, payload.before, payload.assessment, payload.proposal,
        payload.selections ?? [], { outputOptions: options.outputOptions, executionOptions: ctx });
    }
    else throw new TypeError("Unknown worker operation");
    globalThis.postMessage({ id, type: "result", result });
  } catch (error) {
    globalThis.postMessage({ id, type: "error", error: { name: error.name, message: error.message } });
  } finally {
    active = null;
  }
});
