import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { restorePickerFocus } from "./file-picker-focus";
import type { useToolAction } from "./transfer-capture-actions";
import { useBeforeWorkbenchLeave } from "./workbench-dialog-exit";

type SourceKind = "choose" | "drop";

// 只撤回尚在选取的源文件。发送与回执也使用同一个 action，不能一起取消。
export function useTransferSelection(
  { run, cancelWait }: ReturnType<typeof useToolAction>,
  blocked: boolean,
  revision?: string,
) {
  const trigger = useRef<HTMLButtonElement>(null);
  const pending = useRef<AbortSignal | null>(null);
  const [phase, setPhase] = useState<SourceKind | "stopped" | "dropStopped">();
  const stop = useCallback(() => {
    const signal = pending.current;
    if (!signal) return;
    pending.current = null;
    cancelWait(signal);
    setPhase((kind) => (kind === "drop" ? "dropStopped" : "stopped"));
  }, [cancelWait]);
  useBeforeWorkbenchLeave(stop);
  // 会话、设备和连接代次由外层 contextKey 隔离。
  useLayoutEffect(() => stop, [stop, blocked, revision]);

  function select(
    kind: SourceKind,
    load: (signal: AbortSignal) => Promise<void>,
  ) {
    if (blocked) return;
    void run(async (signal) => {
      const button = trigger.current;
      const returnFocus =
        kind === "choose" &&
        button &&
        button.ownerDocument.activeElement === button;
      pending.current = signal;
      setPhase(kind);
      try {
        await load(signal);
      } finally {
        if (pending.current === signal) {
          pending.current = null;
          setPhase(undefined);
          if (returnFocus) restorePickerFocus(button);
        }
      }
    });
  }

  return {
    phase,
    trigger,
    select,
    stop,
    waiting: phase === "choose" || phase === "drop",
    clear: () => setPhase(undefined),
  };
}
