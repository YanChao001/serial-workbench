import {
  ContractValidationError,
  parseReply,
  type Target,
} from "@serial-workbench/contracts";
import { HostRequestError } from "@serial-workbench/host-client";
import type { HostConnection } from "@/lib/host-client";
import { streamSourceKey } from "@/lib/stream-source";
import { parseU64 } from "@/lib/u64";
import type {
  LiveChartInput,
  LiveChartPreview,
  LiveChartView,
} from "./live-field-chart-model";
import type {
  LiveChartWorkerRequest,
  LiveChartWorkerReply,
} from "./live-field-chart.worker";
import { requestChartWorker } from "./chart-worker-request";

export async function readLiveChart(
  connection: HostConnection,
  target: Target,
  firstEvent: string,
  input: LiveChartInput,
  signal: AbortSignal,
  view: () => LiveChartView,
  onPreview: (value: LiveChartPreview, version: number) => void,
) {
  signal.throwIfAborted();
  if (
    !target.sessionId ||
    !target.sessionEpoch ||
    connection.attachment.hostId !== target.hostId
  )
    throw new ContractValidationError("Live chart source is unavailable");
  const worker = new Worker(
    new URL("./live-field-chart.worker.ts", import.meta.url),
    {
      type: "module",
    },
  );
  const retireWorker = () => worker.terminate();
  signal.addEventListener("abort", retireWorker, { once: true });
  const request = (message: LiveChartWorkerRequest) =>
    requestChartWorker<LiveChartWorkerReply>(worker, message, signal);
  const maxBytes = String(
    Math.min(Number(connection.attachment.limits.maxBatchBytes), 262144),
  );

  try {
    const ready = await request({ kind: "start", input });
    if (ready.kind !== "ready")
      throw new Error("Live chart initialization failed");

    let cursor = firstEvent;
    let total = 0;
    let lastTotal = 0;
    let lastView = -1;
    let lastPaint = 0;
    while (true) {
      signal.throwIfAborted();
      const query = connection.buildQuery("stream.read", target, {
        sessionId: target.sessionId,
        sessionEpoch: target.sessionEpoch,
        startEventSeq: cursor,
        maxEvents: "100",
        maxBytes,
      });
      const reply = parseReply(
        await connection.transport.rawRequest(
          { method: "action.query", params: query },
          signal,
        ),
      );
      signal.throwIfAborted();
      if (!reply.ok) throw new HostRequestError(reply.error);
      if (!("kind" in reply.result) || reply.result.kind !== "stream_read")
        throw new ContractValidationError("Live chart Raw result changed");
      const page = reply.result.value;
      const start = parseU64(cursor);
      if (
        start === undefined ||
        page.events.length > 100 ||
        (page.hasMore && !page.events.length) ||
        parseU64(page.nextEventSeq) !== start + BigInt(page.events.length) ||
        page.events.some(
          (event, index) =>
            streamSourceKey(event) !== input.sourceKey ||
            parseU64(event.eventSeq) !== start + BigInt(index),
        )
      )
        throw new ContractValidationError("Live chart Raw cursor changed");

      let stopped = false;
      if (page.events.length) {
        const next = await request({ kind: "page", events: page.events });
        if (next.kind !== "progress")
          throw new Error("Live chart decoding failed");
        total = next.total;
        stopped = next.stopped;
      }

      const selectedView = view();
      const now = performance.now();
      if (
        (lastTotal !== total || lastView !== selectedView.version) &&
        (stopped || now - lastPaint >= 1000 / 60)
      ) {
        const preview = await request({ kind: "preview", view: selectedView });
        if (preview.kind !== "preview")
          throw new Error("Live chart window is unavailable");
        signal.throwIfAborted();
        onPreview(preview.value, selectedView.version);
        lastPaint = now;
        lastTotal = total;
        lastView = selectedView.version;
      }
      if (stopped) return;
      cursor = page.nextEventSeq;
      if (!page.hasMore)
        await new Promise((resolve) => window.setTimeout(resolve, 24));
    }
  } finally {
    signal.removeEventListener("abort", retireWorker);
    retireWorker();
  }
}
