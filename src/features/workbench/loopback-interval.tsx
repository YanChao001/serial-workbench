import { useEffect, useState } from "react";
import { useI18n } from "@/providers/i18n";
import { formatElapsedTime } from "./metric-format";

export type RoundWait = {
  round: number;
  paused: boolean;
  remainingMs: number;
  startedAt: number;
  toggle: () => void;
};

// Pausing only affects this interval. The caller still owns cancellation,
// session validation and submission of the next round.
export function waitForRound(
  round: number,
  seconds: number,
  signal: AbortSignal,
  show: (wait: RoundWait) => void,
) {
  return new Promise<void>((resolve) => {
    let remainingMs = seconds * 1000;
    let timer: ReturnType<typeof setTimeout> | undefined;
    function finish() {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    }
    function resume() {
      const startedAt = performance.now();
      timer = setTimeout(finish, Math.ceil(remainingMs));
      function pause() {
        clearTimeout(timer);
        remainingMs = Math.max(
          0,
          remainingMs - (performance.now() - startedAt),
        );
        show({ round, paused: true, remainingMs, startedAt, toggle: resume });
      }
      show({ round, paused: false, remainingMs, startedAt, toggle: pause });
    }
    if (signal.aborted) return finish();
    signal.addEventListener("abort", finish, { once: true });
    resume();
  });
}

// Keep display ticks local so the full report does not rerender every second.
export function RoundCountdown({ wait }: { wait: RoundWait }) {
  const { t } = useI18n();
  const [now, setNow] = useState(wait.startedAt);
  const deadline = wait.startedAt + wait.remainingMs;
  const remaining = Math.max(0, Math.ceil((deadline - now) / 1000));
  useEffect(() => {
    if (wait.paused || !remaining) return;
    const next = deadline - (remaining - 1) * 1000;
    const timer = setTimeout(
      () => setNow(performance.now()),
      Math.max(1, Math.ceil(next - performance.now())),
    );
    return () => clearTimeout(timer);
  }, [remaining, wait, now, deadline]);

  return (
    <p>
      <span role="status">
        {t(wait.paused ? "loopback.paused" : "loopback.waiting", {
          round: wait.round,
        })}
      </span>{" "}
      <span role="timer" className="tabular-nums">
        {formatElapsedTime(String(remaining * 1000))}
      </span>
    </p>
  );
}
