import { useLayoutEffect, useMemo, useRef } from "react";
import type { Target } from "@serial-workbench/contracts";
import { sessionWriteProbe } from "@/lib/host-target";
import { nativeErrorCode } from "@/lib/native-error";
import type { HostContextValue } from "@/providers/host-context";
import { useObservedActions } from "./use-tool-action-availability";

// 只取消界面等待，已接纳的传输仍由 Host 跟踪并结算。
export function useFileHandoff(
  target: Target | undefined,
  watch: HostContextValue["watchActions"],
  owner: string,
  blocked = false,
) {
  const inputs = useMemo(
    () => (target && !blocked ? [sessionWriteProbe(target)] : []),
    [target, blocked],
  );
  const [access] = useObservedActions(inputs, watch, owner);
  const denied =
    blocked ||
    access?.result?.allowed === false ||
    nativeErrorCode(access?.error) === "PERMISSION_DENIED";
  const allowed = !denied && access?.result?.allowed === true;
  const pending = useRef<AbortController | null>(null);
  const scope = target && JSON.stringify([owner, target]);
  useLayoutEffect(() => () => pending.current?.abort(), [scope, denied]);
  async function select(
    signal: AbortSignal,
    action: (waiting: AbortSignal) => Promise<void>,
  ) {
    if (!allowed || signal.aborted) return;
    const controller = new AbortController();
    pending.current = controller;
    try {
      await action(AbortSignal.any([controller.signal, signal]));
    } catch (error) {
      if (!controller.signal.aborted) throw error;
    } finally {
      if (pending.current === controller) pending.current = null;
    }
  }
  return { allowed, denied, select };
}
