import { useLayoutEffect, useRef, useState } from "react";
import type { QueueStatus, Target } from "@serial-workbench/contracts";
import { Button } from "@/components/ui/button";
import { nativeErrorCode } from "@/lib/native-error";
import type { HostContextValue } from "@/providers/host-context";
import type { SessionControlsLabels } from "./session-controls";
import { WorkbenchNotice } from "./workbench-notice";

export type ReadQueue = (
  target: Target,
  signal: AbortSignal,
) => Promise<QueueStatus>;

type Observation = {
  phase?:
    "osQueueWatching" | "osQueueEmpty" | "osQueueTimeout" | "osQueueStopped";
  sample?: QueueStatus;
  error?: string;
};

const WAIT_MS = 5000;
const SAMPLE_INTERVAL_MS = 250;

export function SessionQueueWait({
  target,
  read,
  watchActions,
  labels,
}: {
  target: Target;
  read: ReadQueue;
  watchActions: HostContextValue["watchActions"];
  labels: SessionControlsLabels;
}) {
  const [allowed, setAllowed] = useState(false);
  const [observation, setObservation] = useState<Observation>({});
  const pending = useRef<AbortController | null>(null);

  useLayoutEffect(() => {
    let active = true;
    setAllowed(false);
    setObservation({});
    const stop = watchActions(
      [{ actionId: "tx.queueStatus", target, params: {} }],
      ([check]) => {
        if (!active) return;
        const granted = check?.result?.allowed === true && !check.error;
        setAllowed(granted);
        if (granted || (check?.renewing && !check.result && !check.error))
          return;
        pending.current?.abort();
        setObservation({});
      },
    );
    return () => {
      active = false;
      stop();
      pending.current?.abort();
    };
  }, [read, target, watchActions]);

  function toggleWait() {
    if (pending.current) {
      pending.current.abort();
      setObservation(({ sample }) => ({ phase: "osQueueStopped", sample }));
      return;
    }
    if (!allowed) return;

    const controller = new AbortController();
    const { signal } = controller;
    pending.current = controller;
    const deadline = performance.now() + WAIT_MS;
    let sample: QueueStatus | undefined;
    let next: ReturnType<typeof setTimeout> | undefined;
    function timeout() {
      controller.abort();
      setObservation({ phase: "osQueueTimeout", sample });
    }
    const limit = setTimeout(timeout, WAIT_MS);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(limit);
        clearTimeout(next);
        pending.current = null;
      },
      { once: true },
    );

    async function poll() {
      if (performance.now() >= deadline) return timeout();
      try {
        const value = await read(target, signal);
        if (signal.aborted) return;
        if (performance.now() >= deadline) return timeout();
        sample = value;
        if (sample.pendingBytes === "0") {
          controller.abort();
          setObservation({ phase: "osQueueEmpty", sample });
          return;
        }
        setObservation({ phase: "osQueueWatching", sample });
        next = setTimeout(() => void poll(), SAMPLE_INTERVAL_MS);
      } catch (reason: unknown) {
        if (signal.aborted) return;
        controller.abort();
        setObservation({ error: nativeErrorCode(reason) ?? "INTERNAL" });
      }
    }

    setObservation({ phase: "osQueueWatching" });
    void poll();
  }

  const { phase, sample, error } = observation;
  const waiting = phase === "osQueueWatching";
  const message = error ? labels.failure(error) : "";
  return (
    <section aria-label={labels.osQueue} className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3>{labels.osQueue}</h3>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={toggleWait}
          disabled={!allowed && !waiting}
        >
          {waiting ? labels.osQueueStop : labels.osQueueWait}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">{labels.osQueueHint}</p>
      {phase && <p role="status">{labels[phase]}</p>}
      {sample && (
        <div className="flex flex-wrap gap-2 text-xs tabular-nums">
          <span>{sample.pendingBytes} B</span>
          <span>{labels.sampledAt}</span>
          <time dateTime={sample.observedAt}>
            {new Date(sample.observedAt).toLocaleTimeString(undefined, {
              hourCycle: "h23",
            })}
          </time>
        </div>
      )}
      {error && (
        <WorkbenchNotice
          inline
          noticeKey={`session-queue:${error}`}
          log={{ module: "serial", level: "error", code: error, message }}
        >
          <span role="alert">{message}</span>
        </WorkbenchNotice>
      )}
    </section>
  );
}
