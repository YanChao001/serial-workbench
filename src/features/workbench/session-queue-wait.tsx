import { useId, useLayoutEffect, useRef, useState } from "react";
import type { QueueStatus, Target } from "@serial-workbench/contracts";
import { Button } from "@/components/ui/button";
import { nativeErrorCode } from "@/lib/native-error";
import type { HostContextValue } from "@/providers/host-context";
import { formatSampleTime } from "./metric-format";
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
  const hintId = useId();
  const [allowed, setAllowed] = useState<boolean>();
  const [observation, setObservation] = useState<Observation>({});
  const pending = useRef<AbortController | null>(null);

  useLayoutEffect(() => {
    let active = true;
    setAllowed(undefined);
    setObservation({});
    const stop = watchActions(
      [{ actionId: "tx.queueStatus", target, params: {} }],
      ([check]) => {
        if (!active) return;
        const checking = !check?.result && !check?.error;
        const granted = check?.result?.allowed === true && !check.error;
        setAllowed(checking ? undefined : granted);
        if (granted || (checking && check?.renewing)) return;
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
          className="w-28 max-w-full"
          aria-describedby={hintId}
          onClick={toggleWait}
          disabled={!allowed && !waiting}
        >
          {waiting ? labels.osQueueStop : labels.osQueueWait}
        </Button>
      </div>
      <p id={hintId} className="text-xs text-muted-foreground">
        {labels.osQueueHint}
      </p>
      <div className="grid gap-1 text-xs tabular-nums">
        <div className="flex flex-wrap items-baseline justify-between gap-x-2">
          {error ? (
            <p
              role="alert"
              className="text-destructive [overflow-wrap:anywhere]"
            >
              {message}
            </p>
          ) : (
            <p role="status">
              {phase
                ? labels[phase]
                : allowed === false
                  ? labels.osQueueUnavailable
                  : labels.noQueueSample}
            </p>
          )}
          <span className="font-medium">
            {sample ? sample.pendingBytes + " B" : "—"}
          </span>
        </div>
        <div className="flex flex-wrap items-baseline justify-between gap-x-2 text-muted-foreground">
          <span>{labels.sampledAt}</span>
          <time
            dateTime={sample?.observedAt}
            title={sample?.observedAt}
            aria-label={labels.sampledAt}
          >
            {formatSampleTime(sample?.observedAt)}
          </time>
        </div>
      </div>
      {error && (
        <WorkbenchNotice
          inline
          noticeKey={`session-queue:${error}`}
          log={{ module: "serial", level: "error", code: error, message }}
        >
          {message}
        </WorkbenchNotice>
      )}
    </section>
  );
}
