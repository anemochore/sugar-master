export const canCacheAnalysis = ["localhost", "127.0.0.1", "[::1]"].includes(
  location.hostname,
);

async function withCache(mode, operation) {
  const database = await new Promise((resolve, reject) => {
    const request = indexedDB.open("sugar-master-dev", 1);
    request.onupgradeneeded = () =>
      request.result.createObjectStore("analysis");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction("analysis", mode);
      const request = operation(transaction.objectStore("analysis"));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
}

export const readCachedAnalysis = () =>
  withCache("readonly", (store) => store.get("latest"));

export async function cacheAnalysis(record) {
  await withCache("readwrite", (store) => store.put(record, "latest"));
  const { file, ...analysis } = record;
  return file.size + new Blob([JSON.stringify(analysis)]).size;
}
