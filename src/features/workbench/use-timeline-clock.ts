import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { calibrate, validityMs, type ClockAlignment } from "./timeline-clock";
import type { TimelineLane } from "./device-timeline-model";

type Status = "idle" | "loading" | "failed" | "expired" | ClockAlignment;

export function useTimelineClock(lanes: TimelineLane[]) {
  // 固定记录只归属一条读流，校准则归属本次可见的全部来源。
  const scope = JSON.stringify(
    lanes.map((lane) => [lane.identity, !!lane.metrics]),
  );
  const [previousScope, setPreviousScope] = useState(scope);
  const [status, setStatus] = useState<Status>("idle");
  if (previousScope !== scope) {
    setPreviousScope(scope);
    setStatus("idle");
  }
  const request = useRef<AbortController | undefined>(undefined);
  const local = lanes.find(
    (lane) => lane.local && lane.metrics && !lane.unavailable,
  );
  const peer = lanes.find(
    (lane) => !lane.local && lane.metrics && !lane.unavailable,
  );
  const available = Boolean(local && peer);
  useLayoutEffect(() => () => request.current?.abort(), [scope]);
  useEffect(() => {
    if (typeof status === "string") return;
    const timeout = setTimeout(() => setStatus("expired"), validityMs);
    return () => clearTimeout(timeout);
  }, [status]);
  async function measure() {
    if (!local || !peer) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setStatus("loading");
    const timer = setTimeout(() => {
      if (!controller.signal.aborted) {
        controller.abort();
        setStatus("failed");
      }
    }, 3000);
    try {
      const result = await calibrate(local, peer, controller.signal);
      if (!controller.signal.aborted) setStatus(result);
    } catch {
      if (!controller.signal.aborted) setStatus("failed");
    } finally {
      clearTimeout(timer);
    }
  }
  return {
    available,
    status,
    alignment: typeof status === "object" && available ? status : undefined,
    measure,
    clear: () => {
      request.current?.abort();
      setStatus("idle");
    },
  };
}
