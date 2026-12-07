export function requestChartWorker<Reply>(
  worker: Worker,
  message: unknown,
  signal: AbortSignal,
): Promise<Reply> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    function clear() {
      worker.removeEventListener("message", reply);
      worker.removeEventListener("error", failure);
      signal.removeEventListener("abort", abort);
    }
    function reply(event: MessageEvent<Reply>) {
      clear();
      resolve(event.data);
    }
    function failure() {
      clear();
      reject(new Error("Chart worker failed"));
    }
    function abort() {
      clear();
      reject(signal.reason);
    }
    worker.addEventListener("message", reply);
    worker.addEventListener("error", failure);
    signal.addEventListener("abort", abort, { once: true });
    try {
      worker.postMessage(message);
    } catch (error) {
      clear();
      reject(error);
    }
  });
}
