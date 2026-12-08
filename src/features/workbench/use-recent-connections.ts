import { useEffect, useEffectEvent, useState } from "react";
import type { RecentList } from "@serial-workbench/contracts";
import { nativeErrorCode } from "@/lib/native-error";
import type { HostContextValue } from "@/providers/host-context";

export function useRecentConnections(
  host: Pick<HostContextValue, "state"> &
    Partial<Pick<HostContextValue, "recentConnections">>,
  scope: string,
  visible: boolean,
) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{
    scope: string;
    value?: RecentList;
    error?: string;
    loading: boolean;
  }>();
  const read = useEffectEvent((signal: AbortSignal) =>
    host.recentConnections?.(signal),
  );
  const ready = host.state.status === "ready";
  const available =
    !!host.recentConnections &&
    host.state.catalog.some((action) => action.actionId === "recent.list");
  useEffect(() => {
    if (!visible || !ready || !available) return;
    const controller = new AbortController();
    const { signal } = controller;
    setResult((current) => ({
      scope,
      value: current?.scope === scope ? current.value : undefined,
      loading: true,
    }));
    void read(signal)?.then(
      (value) => {
        if (!signal.aborted) setResult({ scope, value, loading: false });
      },
      (reason: unknown) => {
        if (!signal.aborted)
          setResult({
            scope,
            error: nativeErrorCode(reason) ?? "HOST_UNAVAILABLE",
            loading: false,
          });
      },
    );
    return () => controller.abort();
  }, [scope, visible, ready, available, attempt]);

  const current = available && result?.scope === scope ? result : undefined;
  return {
    value: current?.value,
    loading: visible && ready && available && (current?.loading ?? true),
    error: current?.error,
    attempt,
    retry: () => setAttempt((previous) => previous + 1),
  };
}
