import { test, expect } from "vitest";
import type { RawEvent, StreamItem } from "@serial-workbench/contracts";
import { bytesToBase64 } from "@/lib/base64";
import { txItem } from "./test-fixtures";
import { readModbusTrace, type TraceSource } from "./modbus-trace-model";

const request = [0, 1, 0, 0, 0, 6, 1, 3, 0, 0, 0, 1];
const response = [0, 1, 0, 0, 0, 5, 1, 3, 2, 0, 7];
function chunk(
  seq: number,
  direction: "tx" | "rx",
  data: number[],
  offset = 0,
): RawEvent {
  const item = txItem("tx");
  if (item.kind !== "source" || item.event.kind !== "tx")
    throw Error("Missing TX");
  const e = item.event;
  const source = {
    ...e,
    eventSeq: String(seq),
    time: {
      ...e.time,
      sourceMonoNs: String(9007199254740993n + BigInt(seq) * 1000000n),
    },
  };
  const payload = {
    bytesBase64: bytesToBase64(new Uint8Array(data)),
    byteStart: String(offset),
    byteEnd: String(offset + data.length),
  };
  return direction === "rx"
    ? { ...source, kind: "rx", payload }
    : {
        ...source,
        kind: "tx",
        payload: {
          ...e.payload,
          ...payload,
          acceptedRanges: [{ start: payload.byteStart, end: payload.byteEnd }],
        },
      };
}
function scan(events: RawEvent[], from?: bigint) {
  const items = events.map((event): StreamItem => ({ kind: "source", event }));
  const source: TraceSource = {
    target: {
      hostId: "host",
      id: "session",
      sessionId: "session",
      sessionEpoch: "1",
      kind: "session",
    },
    items,
    configurationRevision: "1",
    instanceEpoch: "1",
  };
  return readModbusTrace(source, { timeoutMs: 10, routing: "gateway", from });
}
test("assembles both directions across headers and coalesced replies", () => {
  const tx = [...request, ...request];
  tx[13] = 2;
  const rx = [...response, ...response];
  rx[1] = 2;
  expect(
    scan([
      chunk(1, "tx", tx.slice(0, 4)),
      chunk(2, "tx", tx.slice(4, 14), 4),
      chunk(3, "tx", tx.slice(14), 14),
      chunk(4, "rx", rx.slice(0, 5)),
      chunk(5, "rx", rx.slice(5), 5),
    ]),
  ).toMatchObject({
    rows: [
      { id: 1, state: "matched", elapsed: 3000000n },
      { id: 2, state: "matched", elapsed: 2000000n },
    ],
    spreads: [{ firstId: 1, count: 2, min: 2000000n, max: 3000000n }],
    partial: false,
  });
});
test("never pools different register addresses into one jitter sample", () => {
  const second = request.slice();
  second[1] = 2;
  second[9] = 1;
  const reply = response.slice();
  reply[1] = 2;
  const report = scan([
    chunk(1, "tx", request),
    chunk(2, "tx", second, request.length),
    chunk(3, "rx", [...reply, ...response]),
  ]);
  expect(report).toMatchObject({
    rows: [{ state: "matched" }, { state: "matched" }],
    spreads: [],
  });
});
test("does not pair across a discontinuity or backdate an unavailable start", () => {
  const first = chunk(1, "tx", request);
  const last = chunk(2, "rx", response);
  for (const prior of [
    { ...first, instanceEpoch: "2" },
    { ...first, sessionEpoch: "3" },
    { ...first, configurationRevision: "2" },
    { ...first, eventSeq: "0" },
    { ...first, time: { ...first.time, clockId: "other" } },
    { ...first, time: { ...first.time, sourceMonoNs: "99999999999999999" } },
  ]) {
    expect(scan([prior, last])).toMatchObject({
      cut: true,
      rows: [{ state: "orphan" }],
    });
    expect(scan([prior, last], 1n)).toBe("range");
  }
  expect(scan([first, last], 2n)).toMatchObject({
    rows: [{ state: "orphan" }],
  });
});
test("rejects unconfirmed writes, broken offsets and false frame boundaries", () => {
  const tx = chunk(1, "tx", request);
  if (tx.kind !== "tx") throw Error();
  expect(
    scan([{ ...tx, payload: { ...tx.payload, outcome: "partial" } }]),
  ).toBe("unconfirmed");
  expect(
    scan([{ ...tx, payload: { ...tx.payload, acceptedRanges: [] } }]),
  ).toBe("unconfirmed");
  expect(
    scan([
      tx,
      chunk(2, "rx", response.slice(0, 4)),
      chunk(3, "rx", response.slice(4), 5),
    ]),
  ).toBe("range");
  expect(scan([chunk(1, "rx", [0, 0, 0, 1, 0, 6, ...response])])).toBe(
    "invalid",
  );
  expect(scan([tx, chunk(2, "rx", response.slice(0, 6))])).toMatchObject({
    partial: true,
    rows: [{ state: "pending" }],
  });
});
test("limits retained data, decoded frames and event count independently", () => {
  expect(scan([chunk(1, "tx", Array(65537).fill(0))])).toBe("limit");
  expect(
    scan([chunk(1, "tx", Array.from({ length: 257 }, () => request).flat())]),
  ).toBe("limit");
  const events = Array.from({ length: 513 }, (_, i) => ({
    ...chunk(i + 1, "tx", request),
    kind: "control" as const,
    payload: {},
  }));
  expect(scan(events, 1n)).toBe("range");
  expect(scan(events)).toMatchObject({ cut: true, first: { eventSeq: "2" } });
});
