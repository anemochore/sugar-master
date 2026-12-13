export function createEngineWorker() {
  const worker = new Worker(new URL("./engine-worker.js", import.meta.url), { type: "module" });
  let pending = null, nextId = 0, closed = false;

  function finish(error, result) {
    const task = pending;
    pending = null;
    if (!task) return;
    task.signal?.removeEventListener("abort", task.cancel);
    if (error) task.reject(error);
    else task.resolve(result);
  }
  worker.addEventListener("message", ({ data }) => {
    if (data.id !== pending?.id) return;
    if (data.type === "progress") pending.onProgress?.(data.progress);
    if (data.type === "result") finish(null, data.result);
    if (data.type === "error") finish(new DOMException(data.error.message, data.error.name));
  });
  worker.addEventListener("error", event => finish(new Error(event.message || "Engine worker failed")));

  function run(type, audioOrFile, options = {}, { signal, onProgress } = {}) {
    if (closed || pending) return Promise.reject(new DOMException(closed ? "Worker closed" : "Worker busy", "InvalidStateError"));
    if (signal?.aborted) return Promise.reject(new DOMException("Operation cancelled", "AbortError"));
    return new Promise((resolve, reject) => {
      const id = ++nextId;
      const cancel = () => worker.postMessage({ id, type: "cancel" });
      pending = { id, signal, onProgress, resolve, reject, cancel };
      signal?.addEventListener("abort", cancel, { once: true });
      try {
        // Structured clone keeps all source PCM buffers attached in the caller.
        worker.postMessage({ type, id, options, payload: audioOrFile });
      } catch (error) {
        finish(error);
      }
    });
  }

  return { run, close() {
    closed = true;
    worker.terminate();
    finish(new DOMException("Worker closed", "AbortError"));
  } };
}
