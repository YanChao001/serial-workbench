import { afterEach, expect, it, vi } from "vitest";
import type {
  Cursor,
  RawBatch,
  RawEvent,
  Target,
} from "@serial-workbench/contracts";
import {
  bindHostConnection,
  type WorkbenchHostTransport,
} from "@/lib/host-client";
import { streamSourceKey } from "@/lib/stream-source";
import {
  createLiveChart,
  type LiveChartInput,
  type LiveChartPreview,
  type LiveChartView,
} from "./live-field-chart-model";
import { readLiveChart } from "./live-field-chart-reader";
import type {
  LiveChartWorkerReply,
  LiveChartWorkerRequest,
} from "./live-field-chart.worker";

const identity = {
  hostId: "host",
  instanceEpoch: "1",
  sessionId: "serial",
  sessionEpoch: "3",
};
const target: Target = {
  hostId: identity.hostId,
  kind: "session",
  id: identity.sessionId,
  sessionId: identity.sessionId,
  sessionEpoch: identity.sessionEpoch,
};
const origin = 9007199254740993n;
const input: LiveChartInput = {
  sourceKey: streamSourceKey(identity),
  configurationRevision: "1",
  clockId: "clock",
  anchor: String(origin),
  width: 2,
  fields: ["value"],
  format: "json",
  definition: JSON.stringify({
    version: "1",
    byteLength: 2,
    fields: [
      { id: "value", kind: "integer", byteOffset: 0, width: 2, order: "big" },
    ],
  }),
};

function cursor(position: string): Cursor {
  return {
    hostId: identity.hostId,
    instanceEpoch: identity.instanceEpoch,
    scopeId: "raw",
    position,
  };
}

function batch(
  previous: string,
  position: string,
  offset: bigint,
  bytes: number[],
  configurationRevision: string,
): RawBatch {
  const event: RawEvent = {
    ...identity,
    kind: "rx",
    configurationRevision,
    eventSeq: position,
    time: {
      clockId: input.clockId,
      sourceMonoNs: position,
      receivedWallTime: "2026-12-01T00:00:00Z",
      precision: { source: "host_read", resolutionNs: "1", syncMethod: "none" },
    },
    payload: {
      bytesBase64: Buffer.from(bytes).toString("base64"),
      byteStart: String(origin + offset),
      byteEnd: String(origin + offset + BigInt(bytes.length)),
    },
  };
  return {
    subscriptionId: "reader",
    previousCursor: cursor(previous),
    cursor: cursor(position),
    items: [{ kind: "source", event }],
  };
}

afterEach(() => vi.unstubAllGlobals());

it("publishes the current chart view before closing at a source boundary", async () => {
  let finishBoundaryPage: (() => void) | undefined;
  let finishTerminalPreview: (() => void) | undefined;
  const terminate = vi.fn();
  class TestWorker extends EventTarget {
    private chart?: ReturnType<typeof createLiveChart>;

    postMessage(request: LiveChartWorkerRequest) {
      const reply = (data: LiveChartWorkerReply) =>
        this.dispatchEvent(new MessageEvent("message", { data }));
      if (request.kind === "start") {
        this.chart = createLiveChart(request.input);
        queueMicrotask(() => reply({ kind: "ready" }));
        return;
      }
      const chart = this.chart!;
      if (request.kind === "preview") {
        const value = chart.preview(request.view);
        const finish = () => reply({ kind: "preview", value });
        if (request.view.version === 1) finishTerminalPreview = finish;
        else queueMicrotask(finish);
        return;
      }
      const progress = chart.push(request.events, request.watermark);
      const preview = request.view && chart.preview(request.view);
      const finish = () => reply({ kind: "progress", ...progress, preview });
      if (progress.stopped) finishBoundaryPage = finish;
      else queueMicrotask(finish);
    }

    terminate() {
      terminate();
    }
  }
  vi.stubGlobal("Worker", TestWorker);

  const acknowledged: unknown[] = [];
  const unsubscribe = vi.fn();
  let deliver: ((value: RawBatch) => void) | undefined;
  const transport: WorkbenchHostTransport = {
    getAttachment: () => ({
      hostId: identity.hostId,
      instanceEpoch: identity.instanceEpoch,
      protocolVersion: "1.0",
      catalogVersion: "1",
      actorId: "actor",
      clientId: "client",
      requestContext: "signed-context",
      requestContextAcceptUntil: "2026-12-01T00:00:00Z",
      limits: {
        maxRequestBytes: "1048576",
        maxReaderQueueBytes: "1048576",
        maxBatchBytes: "262144",
        maxPageItems: "100",
        maxLeaseTtlMs: "1000",
        resultRetentionMs: "1000",
      },
    }),
    resolveScope: () => target,
    setScopes: vi.fn(),
    request: vi.fn(),
    openChannel: vi.fn(),
    dispose: vi.fn(),
    async openRawChannel(_query, onBatch) {
      deliver = onBatch;
      return { subscriptionId: "reader", unsubscribe };
    },
    async rawRequest(request) {
      if (request.method !== "action.query")
        throw new Error("Expected a query");
      const { actionId, params } = request.params;
      if (actionId === "stream.cursor") {
        return {
          ok: true,
          result: {
            kind: "stream_cursor",
            value: { target, cursor: cursor("1") },
          },
        };
      }
      if (actionId === "stream.credit") {
        const { grantedBytesTotal } = params;
        if (typeof grantedBytesTotal !== "string")
          throw new Error("Expected the granted Raw credit as a string");
        const ackCursor = cursor("1");
        expect(params.ackCursor).toEqual(ackCursor);
        acknowledged.push(params.ackCursor);
        return {
          ok: true,
          result: {
            kind: "stream_credit",
            value: {
              ackCursor,
              grantedBytesTotal,
              acknowledgedBytesTotal: "64",
              sentBytesTotal: "64",
            },
          },
        };
      }
      throw new Error("Unexpected request: " + actionId);
    },
  };
  const connection = bindHostConnection(transport, () => "1", vi.fn());
  const changes = new EventTarget();
  let current: LiveChartView = { version: 0 };
  function show(version: number, index: number) {
    current = { version, start: 0, cursor: index };
    changes.dispatchEvent(new Event("change"));
  }
  const committed: { version: number; sample: LiveChartPreview["sample"] }[] =
    [];
  const owner = new AbortController();
  const onAlarm = vi.fn();
  const reading = readLiveChart(
    connection,
    target,
    "1",
    {
      ...input,
      alarm: { field: "value", high: 10, hysteresis: 2, consecutive: 1 },
    },
    owner.signal,
    () => current,
    changes,
    (preview, version) => {
      // The workbench ignores replies for a superseded selection.
      if (version === current.version)
        committed.push({ version, sample: preview.sample });
    },
    onAlarm,
  );
  void reading.catch(() => undefined);

  try {
    await vi.waitFor(() => expect(deliver).toBeDefined());
    deliver!(batch("0", "1", 0n, [0, 1, 0, 2], "1"));
    await vi.waitFor(() => expect(acknowledged).toEqual([cursor("1")]));

    // 同批先触发再恢复。新配置下的 99 不能计入原规则。
    const prefix = batch("1", "2", 4n, [0, 11, 0, 8], "1");
    const boundary = batch("2", "3", 8n, [0, 99], "2");
    deliver!({
      ...prefix,
      cursor: boundary.cursor,
      items: [...prefix.items, ...boundary.items],
    });
    await vi.waitFor(() => expect(finishBoundaryPage).toBeDefined());
    show(1, 1);
    finishBoundaryPage!();

    await vi.waitFor(() => expect(finishTerminalPreview).toBeDefined());
    show(2, 0);
    finishTerminalPreview!();
    await reading;

    expect(onAlarm).toHaveBeenCalledOnce();
    expect(onAlarm.mock.calls[0]![0]).toMatchObject({
      total: 2,
      active: false,
      events: [
        {
          index: 3,
          active: false,
          value: 8,
          source: { configurationRevision: "1", eventSeq: "2" },
        },
        {
          index: 2,
          active: true,
          value: 11,
          source: { configurationRevision: "1", eventSeq: "2" },
        },
      ],
    });
    const sampled = committed.filter(({ sample }) => sample !== undefined);
    expect(sampled.map(({ version }) => version)).toEqual([0, 2]);
    expect(committed.at(-1)?.sample).toEqual({
      index: 0,
      values: [1],
      byteStart: String(origin),
      byteEnd: String(origin + 2n),
      eventStart: "1",
      eventEnd: "2",
    });
    expect(acknowledged).toEqual([cursor("1")]);
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    expect(terminate).toHaveBeenCalledTimes(1);
  } finally {
    owner.abort();
    await reading.catch(() => undefined);
    connection.dispose();
  }
});
