import { useLayoutEffect, useMemo, useState } from "react";
import type {
  Operation,
  ReplayPeerProgress,
} from "@serial-workbench/contracts";

import type { HostContextValue } from "@/providers/host-context";
import { matchesOperationUpdate } from "@/lib/host-target";
import { isOperationTerminal } from "@/lib/operation-state";

type WatchOperation = HostContextValue["watchOperation"];

// 仅随当前工作区的视图、连接和会话代次保留。响应正文始终按当前权限重新读取。
export type PeerDraft = { input: string; submitted?: ReplayPeerProgress };

type SendSnapshot = {
  waitFailed?: boolean;
  pending?: AbortController;
  receipt?: Operation;
  receiptDevice?: string;
  previousReceipt?: boolean;
  error?: string;
  errorCode?: string;
  errorEventKey?: string;
};

export function createViewSend(scope: string | null, watch?: WatchOperation) {
  let snapshot: SendSnapshot = {};
  const peerDraft: PeerDraft = { input: "" };
  const listeners = new Set<() => void>();
  let stop: (() => void) | undefined;
  function observe(value: Operation) {
    const current = snapshot.receipt;
    if (
      !current ||
      current === value ||
      !matchesOperationUpdate(value, current)
    )
      return;
    if (isOperationTerminal(current.state) && !isOperationTerminal(value.state))
      return;
    // 只有这一笔的等待失败能被迟到终态取代，保留下一笔的接纳错误。
    update(
      snapshot.waitFailed && isOperationTerminal(value.state)
        ? { receipt: value }
        : { ...snapshot, receipt: value },
    );
  }
  function update(next: SendSnapshot) {
    const id = next.receipt?.operationId;
    const changed = id !== snapshot.receipt?.operationId;
    // 同一笔回执沿用提交时的设备名，直到被撤销或替换。
    const device = changed ? next.receiptDevice : snapshot.receiptDevice;
    snapshot = { ...next, receiptDevice: id ? device : undefined };
    if (changed) {
      stop?.();
      stop =
        id && watch
          ? watch(id, (value) => {
              if (snapshot.receipt?.operationId !== id) return;
              if (value) observe(value);
              else update({ ...snapshot, receipt: undefined });
            })
          : undefined;
    }
    for (const listener of listeners) listener();
  }
  return {
    scope,
    peerDraft,
    snapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    update,
    observe,
    dispose() {
      snapshot.pending?.abort();
      stop?.();
      stop = undefined;
      snapshot = {};
      peerDraft.input = "";
      peerDraft.submitted = undefined;
    },
    stopWaiting() {
      const { pending, receipt, previousReceipt } = snapshot;
      if (!pending) return;
      pending.abort();
      update({ receipt, previousReceipt });
    },
  };
}

export type ViewSend = ReturnType<typeof createViewSend>;

/** 标签切换只更换订阅者。关闭视图或替换连接、会话时才结束原目标的等待。 */
export function useViewSend(
  owner: string,
  selected: string | undefined,
  tabs: ReadonlyMap<{ id: string }, { sessionKey?: string }>,
  watch?: WatchOperation,
) {
  const [sends] = useState(() => new Map<string, ViewSend>());
  const scopes = useMemo(() => {
    const keys = new Map<string, string>();
    for (const [tab, { sessionKey }] of tabs)
      if (sessionKey)
        keys.set(tab.id, JSON.stringify([owner, tab.id, sessionKey]));
    return keys;
  }, [owner, tabs]);
  const scope = selected && scopes.get(selected);
  const current = useMemo(
    () =>
      scope ? (sends.get(scope) ?? createViewSend(scope, watch)) : undefined,
    [scope, sends, watch],
  );
  useLayoutEffect(() => {
    if (current?.scope) sends.set(current.scope, current);
    const retained = new Set(scopes.values());
    for (const [key, send] of sends) {
      if (retained.has(key)) continue;
      sends.delete(key);
      send.dispose();
    }
  }, [scopes, sends, current]);
  useLayoutEffect(
    () => () => {
      for (const send of sends.values()) send.dispose();
      sends.clear();
    },
    [sends],
  );
  return current;
}
