import { useEffect, useState } from "react";
import { nativeErrorCode } from "@/lib/native-error";

const samplingInterval = 1000;
type MetricsReader<T> = (signal?: AbortSignal) => Promise<T>;

/** 指标仅在页面可见时顺序采样，切换来源后不呈现旧观测值。 */
export function useMetricsReader<T>(
  read: MetricsReader<T>,
  contextKey?: string,
) {
  const [snapshot, setSnapshot] = useState<{
    read: MetricsReader<T>;
    contextKey?: string;
    value?: T;
    error?: { code?: string };
    loading: boolean;
    delayed?: boolean;
  }>({ read, contextKey, loading: true });
  useEffect(() => {
    const controller = new AbortController();
    setSnapshot({ read, contextKey, loading: true });
    let timer: ReturnType<typeof setTimeout> | undefined;
    let warning: ReturnType<typeof setTimeout> | undefined;
    let reading = false;
    let sampled = false;
    async function poll() {
      if (controller.signal.aborted || reading || document.hidden) return;
      reading = true;
      // 请求超过一个采样间隔后标记上次读数，不并发重试或中断慢设备。
      if (sampled)
        warning = setTimeout(() => {
          if (!controller.signal.aborted)
            setSnapshot((previous) =>
              previous.read === read &&
              previous.contextKey === contextKey &&
              previous.value
                ? { ...previous, delayed: true }
                : previous,
            );
        }, samplingInterval);
      try {
        const value = await read(controller.signal);
        sampled = true;
        if (!controller.signal.aborted)
          setSnapshot({ read, contextKey, value, loading: false });
      } catch (reason: unknown) {
        sampled = false;
        if (!controller.signal.aborted)
          setSnapshot({
            read,
            contextKey,
            error: { code: nativeErrorCode(reason) },
            loading: false,
          });
      } finally {
        clearTimeout(warning);
        reading = false;
        if (!controller.signal.aborted && !document.hidden)
          timer = setTimeout(() => void poll(), samplingInterval);
      }
    }
    const visibility = () => {
      clearTimeout(timer);
      if (!document.hidden) void poll();
    };
    document.addEventListener("visibilitychange", visibility);
    void poll();
    return () => {
      controller.abort();
      clearTimeout(warning);
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [read, contextKey]);
  return snapshot.read === read && snapshot.contextKey === contextKey
    ? snapshot
    : { value: undefined, error: undefined, loading: true };
}
