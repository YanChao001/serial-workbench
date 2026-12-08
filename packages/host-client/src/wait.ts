export function hostAbortError(): DOMException {
  return new DOMException("Waiting was aborted", "AbortError");
}

/** 停止等待后仍接收已派发请求的拒绝，实际工作由发起者继续负责。 */
export function waitForHost<T>(
  pending: Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  if (!signal) return pending;
  if (signal.aborted) {
    void pending.catch(() => {});
    return Promise.reject(hostAbortError());
  }
  return new Promise((resolve, reject) => {
    const abort = () => reject(hostAbortError());
    const detach = () => signal.removeEventListener("abort", abort);
    signal.addEventListener("abort", abort, { once: true });
    void pending.then(
      (value) => {
        detach();
        resolve(value);
      },
      (error: unknown) => {
        detach();
        reject(error);
      },
    );
  });
}

/** 轮询与退避共用定时器清理，调用方可沿用自己的取消事实。 */
export function delayWithSignal(
  milliseconds: number,
  signal?: AbortSignal,
  abortReason: () => unknown = () => signal?.reason,
): Promise<void> {
  if (signal?.aborted) return Promise.reject(abortReason());
  return new Promise((resolve, reject) => {
    const abort = () => {
      clearTimeout(timer);
      reject(abortReason());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", abort);
      resolve();
    }, milliseconds);
    signal?.addEventListener("abort", abort, { once: true });
  });
}
