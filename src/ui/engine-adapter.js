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
  let pending, next = 0;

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
          ? new DOMException("취소됨", "AbortError")
          : null,
        data,
      );
    } else finish(new DOMException(data.message, data.name));
  });
  worker.addEventListener(
    "error",
    (event) => finish(new Error(event.message || "오디오 Worker 실행 실패")),
  );
  return {
    request(type, payload, { signal, progress } = {}) {
      if (pending) {
        return Promise.reject(new Error("오디오 작업이 이미 진행 중이야."));
      }
      return new Promise((resolve, reject) => {
        const id = ++next;
        const cancel = () => worker.postMessage({ id, type: "cancel" });
        pending = { id, resolve, reject, signal, progress, cancel };
        if (signal?.aborted) {
          return finish(new DOMException("취소됨", "AbortError"));
        }
        signal?.addEventListener("abort", cancel, { once: true });
        try {
          worker.postMessage({ id, type, payload });
        } catch (error) {
          finish(error);
        }
      });
    },
    close() {
      worker.terminate();
      if (blobUrl) URL.revokeObjectURL(blobUrl);
      finish(new DOMException("취소됨", "AbortError"));
    },
  };
}
