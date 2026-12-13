import { useLayoutEffect, useMemo, useState } from "react";
import type { Operation } from "@serial-workbench/contracts";

type SendSnapshot = {
  pending?: AbortController;
  receipt?: Operation;
  error?: string;
  errorCode?: string;
  errorEventKey?: string;
};

export function createViewSend(scope: string | null) {
  let snapshot: SendSnapshot = {};
  const listeners = new Set<() => void>();
  function update(next: SendSnapshot) {
    snapshot = next;
    for (const listener of listeners) listener();
  }
  return {
    scope,
    snapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    update,
    stopWaiting() {
      const { pending, receipt } = snapshot;
      if (!pending) return;
      pending.abort();
      update({ receipt });
    },
  };
}

export type ViewSend = ReturnType<typeof createViewSend>;

/** 标签切换只更换订阅者。关闭视图或替换连接、会话时才结束原目标的等待。 */
export function useViewSend(
  owner: string,
  selected: string | undefined,
  tabs: ReadonlyMap<{ id: string }, { sessionKey?: string }>,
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
    () => (scope ? (sends.get(scope) ?? createViewSend(scope)) : undefined),
    [scope, sends],
  );
  useLayoutEffect(() => {
    if (current?.scope) sends.set(current.scope, current);
    const retained = new Set(scopes.values());
    for (const [key, send] of sends) {
      if (retained.has(key)) continue;
      sends.delete(key);
      send.stopWaiting();
    }
  }, [scopes, sends, current]);
  useLayoutEffect(
    () => () => {
      for (const send of sends.values()) send.stopWaiting();
      sends.clear();
    },
    [sends],
  );
  return current;
}
