import { useEffect, useState, useSyncExternalStore } from "react";
import type { Operation, Target } from "@serial-workbench/contracts";
import type { HostConnection } from "@/lib/host-client";
import { sameTarget } from "@/lib/host-target";
import { sha256Hex } from "@/lib/sha256";
import {
  httpPushAction,
  validEndpoint,
} from "../../../packages/plugin-sdk/examples/reference-http-push/endpoint.ts";
import {
  receiptLimit,
  type PushReceipt,
  type SavedBatch,
} from "./http-push-receipts";

export type RecentReceipt = PushReceipt & {
  task?: { operation: Operation; retries: number };
};
type Pending = {
  scope: string;
  receiver: Promise<string | undefined>;
  receipt: RecentReceipt;
};

export function receiverDigest(url: string) {
  return sha256Hex(new TextEncoder().encode(url));
}

// 只在本次 Host 连接内保留待核对的提交。接纳可以晚于表单卸载。
function createPendingStore() {
  let entries: Pending[] = [];
  const listeners = new Set<() => void>();
  function publish(next: Pending[]) {
    entries = next;
    for (const notify of listeners) notify();
  }
  return {
    snapshot: () => entries,
    subscribe(notify: () => void) {
      listeners.add(notify);
      return () => {
        listeners.delete(notify);
      };
    },
    add(entry: Pending) {
      publish([entry, ...entries].slice(0, receiptLimit));
    },
    remove(operation: Operation) {
      const next = entries.filter(
        (item) => item.receipt.task?.operation !== operation,
      );
      if (next.length !== entries.length) publish(next);
    },
  };
}
const stores = new WeakMap<
  HostConnection,
  ReturnType<typeof createPendingStore>
>();
const empty = createPendingStore();
const noRows: readonly RecentReceipt[] = [];
function storeFor(connection: HostConnection | null | undefined) {
  if (!connection) return empty;
  let store = stores.get(connection);
  if (!store) {
    store = createPendingStore();
    stores.set(connection, store);
  }
  return store;
}

export function usePushRecovery(
  connection: HostConnection | null | undefined,
  scope: string,
  target: Target,
  url: string,
) {
  const store = storeFor(connection);
  const entries = useSyncExternalStore(store.subscribe, store.snapshot);
  const [matching, setMatching] = useState<{
    url: string;
    entries: Pending[];
    rows: RecentReceipt[];
  }>();
  const hasPending = entries.some((entry) => entry.scope === scope);
  useEffect(() => {
    if (!hasPending || !validEndpoint(url)) return;
    let active = true;
    const candidates = entries.filter((entry) => entry.scope === scope);
    void Promise.all([
      receiverDigest(url),
      Promise.all(candidates.map((entry) => entry.receiver)),
    ])
      .then(([digest, receivers]) => {
        if (active && digest)
          setMatching({
            url,
            entries,
            rows: candidates
              .filter((_, i) => receivers[i] === digest)
              .map((entry) => entry.receipt),
          });
      })
      .catch(() => {
        /* 地址摘要不可用时不关联任何回执。 */
      });
    return () => {
      active = false;
    };
  }, [entries, hasPending, scope, url]);

  function track(operation: Operation, original: SavedBatch, retries: number) {
    if (
      !connection ||
      operation.actionId !== httpPushAction ||
      !sameTarget(operation.target, target) ||
      operation.executionHostId !== target.hostId
    )
      return;
    store.add({
      scope,
      receiver: receiverDigest(url).catch(() => undefined),
      receipt: {
        ...original,
        outcome: "unknown",
        status: 0,
        attempts: 0,
        task: { operation, retries },
      },
    });
  }
  return {
    track,
    forget: store.remove,
    hasPending,
    rows:
      matching?.url === url &&
      matching.entries === entries &&
      matching.rows.length
        ? matching.rows
        : noRows,
  };
}
