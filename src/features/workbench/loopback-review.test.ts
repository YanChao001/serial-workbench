import { describe, expect, it } from "vitest";
import type {
  RawEvent,
  SourceRange,
  StreamItem,
} from "@serial-workbench/contracts";
import { bytesToBase64 } from "@/lib/base64";
import { txItem } from "./test-fixtures";
import { reviewLoopback } from "./loopback-review";

const origin = 9_007_199_254_740_993n;
const identity = { hostId: "host", sessionId: "session", sessionEpoch: "1" };
const probe = {
  target: { ...identity, kind: "session", id: "session" } as const,
  frameBytes: 24,
  seed: 42,
  runTag: "ab".repeat(8),
};
const time = txItem("tx").event!.time;

function sample(sequence = 1, flip = false, echoed = sequence) {
  const operationId = "tx-" + sequence;
  const start = origin + BigInt(sequence - 1) * 4n;
  const event = (index: number) => String(start + BigInt(index));
  const tx = new Uint8Array(probe.frameBytes);
  tx[0] = probe.seed;
  tx[4] = sequence;
  tx.fill(0xab, 8, 16);
  const rx = tx.slice();
  rx[4] = echoed;
  if (flip) rx[23] = 1;
  const common = {
    ...identity,
    instanceEpoch: "1",
    time,
    configurationRevision: "1",
  };
  const payload = {
    operationId,
    byteStart: "32",
    byteEnd: "56",
    bytesBase64: bytesToBase64(tx),
  };
  const source: SourceRange = {
    ...identity,
    eventStart: event(1),
    eventEnd: event(4),
    direction: "rx",
    byteStart: "12",
    byteEnd: "36",
  };
  const frame = {
    sequence,
    operationId,
    state: sequence === echoed ? "compared" : "marker_mismatch",
    receivedBytes: 24,
    source,
  };
  const events: RawEvent[] = [
    { ...common, eventSeq: event(0), kind: "tx_intent", payload },
    {
      ...common,
      eventSeq: event(1),
      kind: "rx",
      payload: {
        byteStart: "12",
        byteEnd: "17",
        bytesBase64: bytesToBase64(rx.subarray(0, 5)),
      },
    },
    {
      ...common,
      eventSeq: event(2),
      kind: "tx",
      payload: {
        ...payload,
        sessionId: identity.sessionId,
        sessionEpoch: identity.sessionEpoch,
        outcome: "accepted",
        acceptedRanges: [{ start: "0", end: "24" }],
        unknownRanges: [],
        peerAcknowledged: false,
      },
    },
    {
      ...common,
      eventSeq: event(3),
      kind: "rx",
      payload: {
        byteStart: "17",
        byteEnd: "36",
        bytesBase64: bytesToBase64(rx.subarray(5)),
      },
    },
  ];
  const items: StreamItem[] = events.map((entry) => ({
    kind: "source",
    event: entry,
  }));
  const report = { ...probe, frames: [frame] };
  return { frame, items, report };
}

describe("loopback raw review", () => {
  it("checks both full frames with CRC-32/ISO-HDLC across a split echo and TX receipt", () => {
    const { items, report } = sample(1, true);
    expect(reviewLoopback(items, "1", report)).toEqual([
      { received: 1, repeated: false, tx: "236A97D9", rx: "546DA74F" },
    ]);
  });

  it("counts a repeated full echo only when the earlier matching frame is retained", () => {
    const first = sample();
    const second = sample(2, false, 1);
    const report = { ...probe, frames: [first.frame, second.frame] };
    expect(
      reviewLoopback([...first.items, ...second.items], "1", report)[1],
    ).toMatchObject({ received: 1, repeated: true });
    expect(reviewLoopback(second.items, "1", report)[1]?.repeated).toBe(false);
    const noisy = sample(2, true, 1);
    expect(
      reviewLoopback([...first.items, ...noisy.items], "1", report)[1]
        ?.repeated,
    ).toBe(false);
  });

  it("accepts a receipt before RX but refuses disjoint offsets and skipped events", () => {
    const { items, report, frame } = sample();
    const firstRx = items[1]!;
    items[1] = items[2]!;
    items[2] = firstRx;
    items[1]!.event!.eventSeq = String(origin + 1n);
    frame.source.eventStart = String(origin + 2n);
    firstRx.event!.eventSeq = frame.source.eventStart;
    expect(reviewLoopback(items, "1", report)[0]).toMatchObject({
      received: 1,
      tx: "236A97D9",
      rx: "236A97D9",
    });
    const end = items[3]!.event!;
    if (end.kind !== "rx") throw new Error("Expected RX");
    end.payload.byteStart = "16";
    expect(reviewLoopback(items, "1", report)).toEqual([undefined]);
    end.payload.byteStart = "17";
    end.eventSeq = String(origin + 4n);
    expect(reviewLoopback(items, "1", report)).toEqual([undefined]);
  });

  it("waits for the exact TX receipt and ignores traffic after the retained source range", () => {
    const { items, report, frame } = sample();
    const receipt = items[2]!;
    items[2] = items[3]!;
    items[2]!.event!.eventSeq = String(origin + 2n);
    receipt.event!.eventSeq = String(origin + 3n);
    frame.source.eventEnd = String(origin + 3n);
    expect(reviewLoopback(items.slice(0, 3), "1", report)).toEqual([undefined]);
    expect(
      reviewLoopback(
        [...items.slice(0, 3), receipt, ...sample(2).items],
        "1",
        report,
      )[0],
    ).toMatchObject({ received: 1, repeated: false });
  });

  it("leaves an incomplete, gapped or unrelated interval unverified", () => {
    const { items, report, frame } = sample();
    const check = () =>
      expect(reviewLoopback(items, "1", report)).toEqual([undefined]);
    expect(reviewLoopback(items, "2", report)).toEqual([undefined]);
    expect(reviewLoopback(items.slice(1), "1", report)).toEqual([undefined]);
    expect(
      reviewLoopback(items, "1", { ...report, runTag: "00".repeat(8) }),
    ).toEqual([undefined]);
    frame.state = "response_timeout";
    check();
    frame.state = "compared";
    frame.source.byteStart = "11";
    check();
    frame.source.byteStart = "12";
    const receipt = items[2]!.event!;
    if (receipt.kind !== "tx") throw new Error("Expected TX");
    receipt.payload.outcome = "partial";
    check();
    receipt.payload.outcome = "accepted";
    receipt.payload.acceptedRanges[0]!.end = "23";
    check();
    receipt.payload.acceptedRanges[0]!.end = "24";
    receipt.configurationRevision = "3";
    check();
    receipt.configurationRevision = "1";
    receipt.sessionEpoch = "2";
    check();
    items[2] = {
      kind: "reader_gap",
      gap: {
        ...identity,
        instanceEpoch: "1",
        reason: "reader_overflow",
        missingEventRange: {
          start: receipt.eventSeq,
          end: String(origin + 3n),
        },
      },
    };
    check();
  });
});
