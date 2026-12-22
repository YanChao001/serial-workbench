import {
  ContractValidationError,
  parseReply,
  type Cursor,
  type Query,
  type RawEvent,
  type Target,
} from "@serial-workbench/contracts";
import { HostRequestError } from "@serial-workbench/host-client";
import type { HostConnection } from "@/lib/host-client";
import { createRawCredit } from "@/lib/host-raw-credit";
import { sameCursorScope, streamSourceKey } from "@/lib/stream-source";
import { parseU64 } from "@/lib/u64";
import type {
  AlarmSnapshot,
  LiveChartInput,
  LiveChartPreview,
  LiveChartView,
} from "./live-field-chart-model";
import type {
  LiveChartWorkerRequest,
  LiveChartWorkerReply,
} from "./live-field-chart.worker";
import { requestChartWorker } from "./chart-worker-request";

const frameInterval = 1000 / 60;

export async function readLiveChart(
  connection: HostConnection,
  target: Target,
  firstEvent: string,
  input: LiveChartInput,
  owner: AbortSignal,
  view: () => LiveChartView,
  viewChanges: EventTarget,
  onPreview: (value: LiveChartPreview, version: number) => void,
  onAlarm?: (alarm: AlarmSnapshot) => void,
) {
  owner.throwIfAborted();
  const first = parseU64(firstEvent);
  if (
    !target.sessionId ||
    !target.sessionEpoch ||
    first === undefined ||
    first === 0n ||
    connection.attachment.hostId !== target.hostId
  )
    throw new ContractValidationError("Live chart source is unavailable");

  const worker = new Worker(
    new URL("./live-field-chart.worker.ts", import.meta.url),
    { type: "module" },
  );
  const controller = new AbortController();
  const { signal } = controller;
  const cancel = () => controller.abort(owner.reason);
  const fail = (reason: unknown) => controller.abort(reason);
  let wake: (() => void) | undefined;
  const notify = () => wake?.();
  owner.addEventListener("abort", cancel, { once: true });
  signal.addEventListener("abort", notify, { once: true });
  viewChanges.addEventListener("change", notify);

  function wait(delay?: number) {
    signal.throwIfAborted();
    return new Promise<void>((resolve) => {
      const timeout =
        delay === undefined ? undefined : setTimeout(finish, delay);
      function finish() {
        clearTimeout(timeout);
        wake = undefined;
        resolve();
      }
      wake = finish;
    });
  }

  async function rawQuery(query: Query) {
    const reply = parseReply(
      await connection.transport.rawRequest(
        { method: "action.query", params: query },
        signal,
      ),
    );
    signal.throwIfAborted();
    if (!reply.ok) throw new HostRequestError(reply.error);
    if (!("kind" in reply.result))
      throw new ContractValidationError("Malformed live chart response");
    return reply.result;
  }

  const request = (message: LiveChartWorkerRequest) =>
    requestChartWorker<LiveChartWorkerReply>(worker, message, signal);
  let total = 0;
  let stopped = false;
  let watermark: bigint | undefined;
  let lastTotal = 0;
  let lastView = -1;
  let lastPaint = -Infinity;
  function needsPreview(selectedView: LiveChartView) {
    return lastView !== selectedView.version || lastTotal !== total;
  }
  function publishPreview(
    preview: LiveChartPreview,
    selectedView: LiveChartView,
  ) {
    signal.throwIfAborted();
    onPreview(preview, selectedView.version);
    lastTotal = total;
    lastView = selectedView.version;
  }
  async function consume(events: RawEvent[], selectedView?: LiveChartView) {
    if (selectedView) lastPaint = performance.now();
    const reply = await request({
      kind: "page",
      events,
      watermark,
      view: selectedView,
    });
    signal.throwIfAborted();
    if (reply.kind !== "progress")
      throw new Error("Live chart decoding failed");
    total = reply.total;
    stopped = reply.stopped;
    // 同批边界前的有效帧仍归本轮。Worker 已在首个边界处停止解码。
    if (reply.alarm) onAlarm?.(reply.alarm);
    if (!selectedView) return;
    if (!reply.preview) throw new Error("Live chart window is unavailable");
    if (needsPreview(selectedView)) publishPreview(reply.preview, selectedView);
  }
  async function paint(selectedView: LiveChartView) {
    lastPaint = performance.now();
    const reply = await request({ kind: "preview", view: selectedView });
    if (reply.kind !== "preview")
      throw new Error("Live chart window is unavailable");
    publishPreview(reply.value, selectedView);
  }

  async function publishFinalView() {
    let selectedView = view();
    while (needsPreview(selectedView)) {
      await paint(selectedView);
      selectedView = view();
    }
  }

  function verifyEvent(event: RawEvent, sequence: bigint) {
    if (
      streamSourceKey(event) !== input.sourceKey ||
      parseU64(event.eventSeq) !== sequence
    )
      throw new ContractValidationError("Live chart Raw cursor changed");
  }

  let unsubscribe: (() => void) | undefined;
  try {
    const ready = await request({ kind: "start", input });
    if (ready.kind !== "ready")
      throw new Error("Live chart initialization failed");

    const reference = await rawQuery(
      connection.buildQuery("stream.cursor", target),
    );
    if (reference.kind !== "stream_cursor")
      throw new ContractValidationError("Live chart Raw cursor is unavailable");
    const { cursor, target: source } = reference.value;
    const head = parseU64(cursor.position);
    if (
      head === undefined ||
      first > head ||
      source.sessionId !== target.sessionId ||
      source.sessionEpoch !== target.sessionEpoch ||
      cursor.hostId !== target.hostId ||
      cursor.instanceEpoch !== connection.attachment.instanceEpoch
    )
      throw new ContractValidationError("Live chart Raw source changed");

    // 补页可能读到启动后的新事件。以已核验的订阅水位区分历史和实时帧。
    if (input.alarm) watermark = head;
    let nextEvent = first;
    if (first < head) {
      const maxBytes = String(
        Math.min(Number(connection.attachment.limits.maxBatchBytes), 262144),
      );
      // 补页先跟上已核验的提交水位，避免一次把整段历史塞入订阅队列。
      while (nextEvent <= head && !stopped) {
        const reply = await rawQuery(
          connection.buildQuery("stream.read", target, {
            sessionId: target.sessionId,
            sessionEpoch: target.sessionEpoch,
            startEventSeq: String(nextEvent),
            maxEvents: "100",
            maxBytes,
          }),
        );
        if (reply.kind !== "stream_read")
          throw new ContractValidationError("Live chart Raw result changed");
        const page = reply.value;
        const after = nextEvent + BigInt(page.events.length);
        if (
          !page.events.length ||
          page.events.length > 100 ||
          parseU64(page.nextEventSeq) !== after
        )
          throw new ContractValidationError("Live chart Raw page changed");
        for (const event of page.events) verifyEvent(event, nextEvent++);
        const due = performance.now() - lastPaint >= frameInterval;
        await consume(page.events, due ? view() : undefined);
        const current = view();
        if (
          needsPreview(current) &&
          !stopped &&
          performance.now() - lastPaint >= frameInterval
        ) {
          await paint(current);
        }
      }
    }
    if (stopped) {
      await publishFinalView();
      return;
    }

    const credit = createRawCredit(
      connection.attachment.limits,
      async (params) => {
        const result = await rawQuery(
          connection.buildQuery("stream.credit", target, params),
        );
        if (result.kind !== "stream_credit")
          throw new ContractValidationError("Live chart Raw credit changed");
        return result.value;
      },
      () => !signal.aborted,
    );
    const queue: { cursor: Cursor; events: RawEvent[] }[] = [];
    let received = { ...cursor, position: String(nextEvent - 1n) };
    let id: string | undefined;
    const subscribe = connection.buildQuery("stream.subscribe", target, {
      scopeId: cursor.scopeId,
      after: received,
      queueBytes: credit.queueBytes,
      initialCreditBytes: credit.initialCreditBytes,
      overflowPolicy: "stop",
    });
    const channel = await connection.transport.openRawChannel(
      subscribe,
      (batch) => {
        if (signal.aborted) return;
        if (
          (id !== undefined && id !== batch.subscriptionId) ||
          !sameCursorScope(batch.cursor, received) ||
          !sameCursorScope(batch.previousCursor, received) ||
          batch.previousCursor.position !== received.position
        )
          throw new ContractValidationError(
            "Live chart Raw subscription changed",
          );
        id = batch.subscriptionId;
        const events = batch.items.map((item) => {
          if (item.kind !== "source")
            throw new HostRequestError({
              code: "CURSOR_EXPIRED",
              message: "Live chart reader missed source events",
              retryable: false,
            });
          verifyEvent(item.event, nextEvent++);
          return item.event;
        });
        if (parseU64(batch.cursor.position) !== nextEvent - 1n)
          throw new ContractValidationError("Live chart Raw batch changed");
        received = batch.cursor;
        queue.push({ cursor: received, events });
        notify();
      },
      (frame) => {
        if (signal.aborted) return;
        if (frame.requestId !== subscribe.requestId || frame.channel !== "raw")
          throw new ContractValidationError("Live chart Raw lifecycle changed");
        if (frame.body.type === "error")
          fail(new HostRequestError(frame.body.error));
        else if (
          frame.body.type === "subscriptionEnded" &&
          (id === undefined || id === frame.body.subscriptionId)
        )
          fail(new HostRequestError(frame.body.error));
        else
          throw new ContractValidationError(
            "Unexpected live chart Raw lifecycle",
          );
      },
      signal,
      fail,
    );
    unsubscribe = channel.unsubscribe;
    signal.throwIfAborted();
    if (id !== undefined && id !== channel.subscriptionId)
      throw new ContractValidationError("Live chart Raw identity changed");
    id = channel.subscriptionId;

    for (;;) {
      signal.throwIfAborted();
      if (stopped) {
        await publishFinalView();
        return;
      }
      const selectedView = view();
      const dirty = needsPreview(selectedView);

      const remaining = frameInterval - (performance.now() - lastPaint);
      const batch = queue.shift();
      if (batch) {
        await consume(batch.events, remaining <= 0 ? selectedView : undefined);
        if (!stopped) {
          credit.consumed(batch.cursor);
          void credit.flush(id).catch(fail);
        }
      } else if (dirty && remaining <= 0) {
        await paint(selectedView);
      } else {
        await wait(dirty ? remaining : undefined);
      }
    }
  } catch (error) {
    signal.throwIfAborted();
    throw error;
  } finally {
    controller.abort();
    unsubscribe?.();
    worker.terminate();
    owner.removeEventListener("abort", cancel);
    signal.removeEventListener("abort", notify);
    viewChanges.removeEventListener("change", notify);
  }
}
