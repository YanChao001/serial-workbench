import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { restorePickerFocus } from "./file-picker-focus";
import type { useToolAction } from "./transfer-capture-actions";
import { useBeforeWorkbenchLeave } from "./workbench-dialog-exit";

// 已提交的任务与回执也使用同一 action，只撤回当前准备请求。
export function useToolPreparation<Kind extends string>(
  { run, cancelWait }: ReturnType<typeof useToolAction>,
  blocked: boolean,
  scope?: string,
) {
  const trigger = useRef<HTMLButtonElement>(null);
  const pending = useRef<AbortSignal | null>(null);
  const [state, setState] = useState<{ kind: Kind; waiting: boolean }>();
  const stop = useCallback(() => {
    const signal = pending.current;
    if (!signal) return;
    pending.current = null;
    cancelWait(signal);
    setState((current) => current && { ...current, waiting: false });
  }, [cancelWait]);
  useBeforeWorkbenchLeave(stop);
  // 目标或操作条件变化时，先撤回只属于旧范围的等待。
  useLayoutEffect(() => stop, [stop, blocked, scope]);

  function select(kind: Kind, load: (signal: AbortSignal) => Promise<void>) {
    if (blocked) return;
    void run(async (signal) => {
      const button = trigger.current;
      const returnFocus =
        kind === "choose" &&
        button &&
        button.ownerDocument.activeElement === button;
      pending.current = signal;
      setState({ kind, waiting: true });
      try {
        await load(signal);
      } finally {
        if (pending.current === signal) {
          pending.current = null;
          setState(undefined);
          if (returnFocus) restorePickerFocus(button);
        }
      }
    });
  }

  return {
    kind: state?.kind,
    trigger,
    select,
    stop,
    waiting: !!state?.waiting,
    clear: () => setState(undefined),
  };
}

export function useTransferSelection(
  action: ReturnType<typeof useToolAction>,
  blocked: boolean,
  scope?: string,
) {
  const preparation = useToolPreparation<"choose" | "drop">(
    action,
    blocked,
    scope,
  );
  const { kind, waiting } = preparation;
  const phase =
    !kind || waiting
      ? kind
      : kind === "drop"
        ? ("dropStopped" as const)
        : ("stopped" as const);
  return { ...preparation, phase };
}
