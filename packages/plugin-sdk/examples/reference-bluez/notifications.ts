import type { TransportConnection } from "@serial-workbench/plugin-sdk/node";

// BlueZ 通知不会等待 Host 消费。溢出时中断连接，不能把缺口后的字节拼接成连续数据。
export function notificationQueue(overflow: () => void) {
  const queue: Uint8Array[] = [];
  let closed = false;
  let failed = false;
  let wake: (() => void) | undefined;
  const read: TransportConnection["read"] = async ({
    maxBytes,
    waitMs,
    signal,
  }) => {
    signal.throwIfAborted();
    if (!closed && !queue.length && waitMs > 0) {
      if (wake) throw new Error("BLE read already pending");
      await new Promise<void>((resolve) => {
        function finish() {
          clearTimeout(timer);
          signal.removeEventListener("abort", finish);
          wake = undefined;
          resolve();
        }
        const timer = setTimeout(finish, waitMs);
        wake = finish;
        signal.addEventListener("abort", finish, { once: true });
      });
    }
    signal.throwIfAborted();
    if (failed) throw new Error("BLE notification overflow");
    if (closed) return null;
    const bytes = queue[0];
    if (!bytes) return new Uint8Array();
    if (bytes.length <= maxBytes) return queue.shift()!;
    queue[0] = bytes.subarray(maxBytes);
    return bytes.slice(0, maxBytes);
  };
  return {
    read,
    push(bytes: unknown) {
      if (closed) return;
      if (
        !(bytes instanceof Uint8Array) ||
        bytes.length > 512 ||
        queue.length >= 128
      ) {
        failed = true;
        overflow();
        return;
      }
      if (bytes.length) queue.push(Uint8Array.from(bytes));
      wake?.();
    },
    close() {
      closed = true;
      queue.length = 0;
      wake?.();
    },
  };
}
