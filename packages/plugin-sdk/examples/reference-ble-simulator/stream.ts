import type { TransportConnection } from "@serial-workbench/plugin-sdk/node";

// 每条通知最多 512 字节，单连接最多保留 64 KiB 未读数据。
const notificationLimit = 128;

export function simulatedStream(
  payloadBytes: number,
  writeMode: "request" | "command",
  onClose: () => void,
): TransportConnection {
  if (!Number.isInteger(payloadBytes) || payloadBytes < 1 || payloadBytes > 512)
    throw new RangeError("Invalid BLE notification payload size");

  const notifications: Uint8Array[] = [];
  let closed = false;
  const wake: { read?: () => void; write?: () => void } = {};

  function wait(
    direction: "read" | "write",
    waitMs: number,
    signal: AbortSignal,
  ) {
    if (wake[direction]) throw new Error("BLE operation already pending");
    return new Promise<void>((resolve) => {
      function ready() {
        clearTimeout(timer);
        signal.removeEventListener("abort", ready);
        delete wake[direction];
        resolve();
      }
      const timer = setTimeout(ready, waitMs);
      signal.addEventListener("abort", ready, { once: true });
      wake[direction] = ready;
    });
  }

  return {
    async read({ maxBytes, waitMs, signal }) {
      signal.throwIfAborted();
      if (!closed && !notifications.length && waitMs > 0)
        await wait("read", waitMs, signal);
      signal.throwIfAborted();
      if (closed) return null;
      const first = notifications[0];
      if (!first) return new Uint8Array();
      if (first.length > maxBytes) {
        notifications[0] = first.subarray(maxBytes);
        return first.slice(0, maxBytes);
      }
      notifications.shift();
      wake.write?.();
      return first;
    },
    async write({ bytes, waitMs, signal }) {
      signal.throwIfAborted();
      if (closed || !bytes.length) return 0;
      if (notifications.length === notificationLimit && waitMs > 0)
        await wait("write", waitMs, signal);
      signal.throwIfAborted();
      if (closed) return 0;

      // Host 将短写作为终态。请求写在同一次调用内逐片确认，取消时保留已接纳前缀。
      let accepted = 0;
      while (
        accepted < bytes.length &&
        notifications.length < notificationLimit
      ) {
        const end = Math.min(accepted + payloadBytes, bytes.length);
        notifications.push(Uint8Array.from(bytes.subarray(accepted, end)));
        accepted = end;
        if (writeMode === "request" && accepted < bytes.length) {
          wake.read?.();
          await Promise.resolve();
          if (closed || signal.aborted) break;
        }
      }
      if (accepted) wake.read?.();
      return accepted;
    },
    close() {
      if (closed) return;
      closed = true;
      notifications.length = 0;
      wake.read?.();
      wake.write?.();
      onClose();
    },
  };
}
