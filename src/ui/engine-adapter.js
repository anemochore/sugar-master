import { ui } from "../i18n/index.js";
export function openEngine() {
  const embedded = globalThis.SUGAR_WORKER_SOURCE;
  const blobUrl = embedded &&
    URL.createObjectURL(new Blob([embedded], { type: "text/javascript" }));
  let worker;
  if (blobUrl) {
    worker = new Worker(blobUrl);
  } else {
    const workerUrl = new URL("./engine-bridge.js", import.meta.url);
    workerUrl.searchParams.set("page", String(performance.timeOrigin));
    worker = new Worker(workerUrl, { type: "module" });
  }
  let pending, next = 0, closed = false;

  function finish(error, data) {
    if (!pending) return;
    const job = pending;
    pending = null;
    job.signal?.removeEventListener("abort", job.cancel);
    if (error) job.reject(error);
    else job.resolve(data);
  }

  worker.addEventListener("message", ({ data: { id, kind, data } }) => {
    if (id !== pending?.id) return;
    if (kind === "progress") pending.progress?.(data);
    else if (kind === "result") {
      finish(
        pending.signal?.aborted
          ? new DOMException(ui.aborted, "AbortError")
          : null,
        data,
      );
    } else finish(new DOMException(data.message, data.name));
  });
  function close(error = new DOMException(ui.aborted, "AbortError")) {
    if (closed) return;
    closed = true;
    worker.terminate();
    if (blobUrl) URL.revokeObjectURL(blobUrl);
    finish(error);
  }
  function failed(event) {
    close(new Error(event.message || ui.workerFailed));
  }
  worker.addEventListener("error", failed);
  worker.addEventListener("messageerror", failed);
  return {
    close,
    get closed() {
      return closed;
    },
    request(type, payload, { signal, progress } = {}) {
      if (closed) return Promise.reject(new Error(ui.workerFailed));
      if (pending) {
        return Promise.reject(new Error(ui.busy));
      }
      return new Promise((resolve, reject) => {
        const id = ++next;
        const cancel = () => worker.postMessage({ id, type: "cancel" });
        pending = { id, resolve, reject, signal, progress, cancel };
        if (signal?.aborted) {
          return finish(new DOMException(ui.aborted, "AbortError"));
        }
        signal?.addEventListener("abort", cancel, { once: true });
        try {
          worker.postMessage({ id, type, payload });
        } catch (error) {
          finish(error);
        }
      });
    },
  };
}
