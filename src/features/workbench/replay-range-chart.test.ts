import { afterEach, expect, it, vi } from "vitest";
import type {
  CaptureRecord,
  ReplayReadParams,
  ReplayReadResult,
} from "@serial-workbench/contracts";
import { streamSourceKey } from "@/lib/stream-source";
import {
  loadReplayChart,
  type ReplayChartAccess,
} from "./replay-range-chart-reader";
import {
  createReplayChartScan,
  replayChartFrameCapacity,
  replayChartSegments,
  type ReplayChartInput,
} from "./replay-range-chart-model";
import type {
  ReplayChartWorkerReply,
  ReplayChartWorkerRequest,
} from "./replay-range-chart.worker";

const origin = 9007199254740993n;
const source = {
  hostId: "host",
  instanceEpoch: "3",
  sessionId: "serial",
  sessionEpoch: "5",
};
const input: ReplayChartInput = {
  sourceKey: streamSourceKey(source),
  anchor: String(origin),
  width: 2,
  count: 3,
  format: "json",
  field: "value",
  definition: JSON.stringify({
    version: "1",
    byteLength: 2,
    fields: [
      { id: "value", kind: "integer", byteOffset: 0, width: 2, order: "big" },
    ],
  }),
};

function capture(
  ordinal: number,
  offset: number,
  bytes: number[],
  revision = "1",
): CaptureRecord {
  return {
    recordOrdinal: String(ordinal),
    entry: {
      kind: "event",
      value: {
        ...source,
        configurationRevision: revision,
        eventSeq: String(ordinal),
        time: {
          clockId: "test-clock",
          sourceMonoNs: String(ordinal),
          receivedWallTime: "2026-12-01T00:00:00Z",
          precision: {
            source: "host_read",
            resolutionNs: "1",
            syncMethod: "none",
          },
        },
        kind: "rx",
        payload: {
          byteStart: String(origin + BigInt(offset)),
          byteEnd: String(origin + BigInt(offset + bytes.length)),
          bytesBase64: Buffer.from(bytes).toString("base64"),
        },
      },
    },
  };
}

const started = capture(1, 0, [0, 7, 1]);
const continued = capture(2, 3, [2, 0, 9]);

it("keeps calibration and splits the replay trace at a failed checksum", () => {
  const scan = createReplayChartScan({
    ...input,
    definition: JSON.stringify({
      version: "1",
      byteLength: 2,
      fields: [
        {
          id: "value",
          kind: "integer",
          byteOffset: 0,
          width: 1,
          order: "big",
          scale: "0.5",
        },
        {
          id: "check",
          kind: "checksum",
          byteOffset: 1,
          algorithm: "sum",
          coverageStart: 0,
          coverageEnd: 1,
          order: "big",
        },
      ],
    }),
  });
  scan.push([capture(1, 0, [6, 6, 8, 7, 10, 10])]);
  const result = scan.result();
  expect([...result.values]).toEqual([3, NaN, 5]);
  expect(result).toMatchObject({
    length: 3,
    completeFrames: 3,
    valid: 2,
    checksumFailures: 1,
    decodeFailures: 0,
  });
  expect(result.firstMissing).toBeUndefined();
  expect(replayChartSegments(result, 0).segments).toEqual([
    [{ index: 0, value: 3 }],
    [{ index: 2, value: 5 }],
  ]);
});

it("bounds the displayed range by both the archive offset and the byte budget", () => {
  const last = 18446744073709551615n;
  expect(replayChartFrameCapacity(2, last - 5n)).toBe(2);
  expect(replayChartFrameCapacity(2, last - 1n)).toBe(0);
  expect(replayChartFrameCapacity(4096, origin)).toBe(16384);
  expect(() =>
    createReplayChartScan({ ...input, anchor: String(last - 5n), count: 3 }),
  ).toThrow();
});
it("counts a missing slot separately from a failed float decode and a partial tail across pages", () => {
  const scan = createReplayChartScan({
    ...input,
    count: 5,
    width: 4,
    definition: JSON.stringify({
      version: "1",
      byteLength: 4,
      fields: [
        { id: "value", kind: "float", byteOffset: 0, width: 4, order: "big" },
      ],
    }),
  });
  scan.push([capture(1, 0, [0x3f, 0x80, 0, 0, 0x7f, 0xc0])]);
  scan.push([capture(2, 6, [0, 0])]);
  scan.push([capture(3, 12, [0x40, 0, 0, 0, 0x41])]);
  const columns = scan.result();
  expect(columns).toMatchObject({
    length: 4,
    completeFrames: 3,
    valid: 2,
    checksumFailures: 0,
    decodeFailures: 1,
    boundary: false,
  });
  expect(columns.firstMissing).toBe(2);
  expect([...columns.values]).toEqual([1, NaN, NaN, 2, NaN]);
  expect([...columns.firstRecords]).toEqual([1n, 1n, 0n, 3n, 0n]);
  expect([...columns.lastRecords]).toEqual([1n, 2n, 0n, 3n, 0n]);
});

it("keeps an unmapped reading out of frame failures and missing slots", () => {
  const scan = createReplayChartScan({
    ...input,
    definition: JSON.stringify({
      version: "1",
      byteLength: 2,
      fields: [
        {
          id: "value",
          kind: "integer",
          byteOffset: 0,
          width: 2,
          order: "big",
          calibration: {
            kind: "table",
            revision: "probe-1",
            points: [{ raw: "7", value: "1" }],
          },
        },
      ],
    }),
  });
  scan.push([capture(1, 0, [0, 7, 0, 8])]);
  const columns = scan.result();
  expect(columns).toMatchObject({
    length: 2,
    completeFrames: 2,
    valid: 1,
    checksumFailures: 0,
    decodeFailures: 0,
  });
  expect([...columns.values]).toEqual([1, NaN, NaN]);
});

function archivePage(record?: CaptureRecord): ReplayReadResult {
  const next = record?.recordOrdinal === "1" ? "2" : "3";
  return {
    records: record ? [{ kind: "inline", record }] : [],
    nextRecord: next,
    atEnd: next === "3",
    archiveTotalRecords: "2",
    readerGeneration: "8",
  };
}

class TestWorker extends EventTarget {
  static current: TestWorker | undefined;
  scan: ReturnType<typeof createReplayChartScan> | undefined;
  terminated = false;

  constructor() {
    super();
    TestWorker.current = this;
  }

  postMessage(message: ReplayChartWorkerRequest) {
    let reply: ReplayChartWorkerReply;
    if (message.kind === "start") {
      this.scan = createReplayChartScan(message.input);
      reply = { kind: "ready" };
    } else if (message.kind === "page") {
      reply = { kind: "progress", ...this.scan!.push(message.records) };
    } else {
      reply = { kind: "result", columns: this.scan!.result() };
    }
    queueMicrotask(() =>
      this.dispatchEvent(new MessageEvent("message", { data: reply })),
    );
  }

  terminate() {
    this.terminated = true;
  }
}

function access(read: ReplayChartAccess["read"]): ReplayChartAccess {
  return {
    session: { sessionId: "replay", sessionEpoch: "1" },
    archive: {
      first: 1n,
      total: 2n,
      request: 1,
      range: { kind: "from", record: "1" },
      result: archivePage(started),
    },
    read,
    readRecord: vi.fn(),
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  TestWorker.current = undefined;
});

it("retains the exact first and last source record of a frame spanning two pages", async () => {
  vi.stubGlobal("Worker", TestWorker);
  const read = vi.fn(async ({ archive }: ReplayReadParams) =>
    archive?.record === "1"
      ? archivePage(started)
      : archive?.record === "2"
        ? archivePage(continued)
        : archivePage(),
  );

  const result = await loadReplayChart(
    access(read),
    input,
    new AbortController().signal,
    vi.fn(),
  );

  expect([...result.values]).toEqual([7, 258, 9]);
  expect([...result.firstRecords]).toEqual([1n, 1n, 2n]);
  expect([...result.lastRecords]).toEqual([1n, 2n, 2n]);
  expect(result.length).toBe(3);
  expect(result).toMatchObject({
    completeFrames: 3,
    valid: 3,
    checksumFailures: 0,
    decodeFailures: 0,
  });
  expect(read.mock.calls.map(([params]) => params.archive?.record)).toEqual([
    "1",
    "2",
    "3",
  ]);
  expect(TestWorker.current?.terminated).toBe(true);
});

it("aborting retires the worker before a slow archive read returns", async () => {
  vi.stubGlobal("Worker", TestWorker);
  let release!: (result: ReplayReadResult) => void;
  const read = vi.fn(
    () =>
      new Promise<ReplayReadResult>((resolve) => {
        release = resolve;
      }),
  );
  const controller = new AbortController();
  const loading = loadReplayChart(
    access(read),
    input,
    controller.signal,
    vi.fn(),
  );
  const rejection = expect(loading).rejects.toHaveProperty(
    "name",
    "AbortError",
  );

  await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));
  controller.abort();
  expect(TestWorker.current?.terminated).toBe(true);
  release(archivePage(started));
  await rejection;
  expect(read).toHaveBeenCalledTimes(1);
});

it("rejects an archive page from a different replay reader generation", async () => {
  vi.stubGlobal("Worker", TestWorker);
  const read = vi.fn(async () => ({
    ...archivePage(started),
    readerGeneration: "9",
  }));
  await expect(
    loadReplayChart(access(read), input, new AbortController().signal, vi.fn()),
  ).rejects.toThrow("Replay chart archive changed");
  expect(TestWorker.current?.terminated).toBe(true);
});

it("discards a buffered partial frame when configuration changes across pages", () => {
  const scan = createReplayChartScan(input);
  scan.push([started]);
  scan.push([capture(2, 3, [2, 0, 9], "2")]);
  const result = scan.result();
  expect(result.length).toBe(1);
  expect(result).toMatchObject({
    completeFrames: 1,
    valid: 1,
    checksumFailures: 0,
    decodeFailures: 0,
  });
  expect(result.boundary).toBe(true);
  expect([...result.values]).toEqual([7, NaN, NaN]);
});
