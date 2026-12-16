import type { RawEvent } from "@serial-workbench/contracts";
import { expect, test } from "vitest";
import { createTracePairs } from "./modbus-trace-pair";
import { txItem } from "./test-fixtures";

function event(seq: number, ns = seq): RawEvent {
  const item = txItem("tx");
  if (item.kind !== "source") throw new Error("Missing source event");
  return {
    ...item.event,
    eventSeq: String(seq),
    time: {
      ...item.event.time,
      sourceMonoNs: String(9007199254740993n + BigInt(ns)),
    },
  };
}

const read = (id: number) => Uint8Array.of(0, id, 0, 0, 0, 6, 1, 3, 0, 0, 0, 1);
const reply = (id: number, unit = 1) =>
  Uint8Array.of(0, id, 0, 0, 0, 5, unit, 3, 2, 0, 7);
const exception = Uint8Array.of(0, 1, 0, 0, 0, 3, 1, 0x83, 2);

test("pairs reverse replies by ID and uses the final chunk for latency", () => {
  const pairs = createTracePairs(4n, "gateway");
  pairs.frame("tx", read(1), event(1), event(2));
  pairs.frame("tx", read(2), event(3), event(3));
  pairs.frame("rx", reply(2), event(4), event(4));
  pairs.frame("rx", exception, event(5), event(6));
  expect(pairs.finish(event(6))).toMatchObject([
    {
      id: 1,
      unit: 1,
      fc: 3,
      state: "exception",
      exceptionCode: 2,
      tx: event(2),
      rxStart: event(5),
      rx: event(6),
      elapsed: 4n,
    },
    { id: 2, state: "matched", elapsed: 1n },
  ]);
});

test("distinguishes late exceptions, deadline expiry and incomplete observations", () => {
  const pairs = createTracePairs(5n, "gateway");
  for (const id of [1, 2, 3]) pairs.frame("tx", read(id), event(id), event(id));
  pairs.frame("rx", exception, event(4), event(7));
  expect(pairs.finish(event(7))).toMatchObject([
    { state: "late", exceptionCode: 2, elapsed: 6n },
    { state: "timeout" },
    { state: "pending" },
  ]);
});

test("isolates collisions without blocking other IDs or reuse after settlement", () => {
  const pairs = createTracePairs(1n, "gateway");
  pairs.frame("tx", read(1), event(1), event(1));
  pairs.frame("tx", read(1), event(3), event(3));
  pairs.frame("rx", reply(1), event(4), event(4));
  for (const seq of [5, 7]) {
    pairs.frame("tx", read(2), event(seq), event(seq));
    pairs.frame("rx", reply(2), event(seq + 1), event(seq + 1));
  }
  expect(pairs.finish(event(8)).map((row) => row.state)).toEqual([
    "ambiguous",
    "ambiguous",
    "ambiguous",
    "matched",
    "matched",
  ]);
});

test("an early split reply or wrong unit cannot consume a later valid match", () => {
  const pairs = createTracePairs(10n, "gateway");
  pairs.frame("tx", read(1), event(2), event(2));
  pairs.frame("rx", reply(1), event(1, 2), event(3));
  pairs.frame("rx", reply(1, 2), event(4), event(4));
  pairs.frame("rx", reply(1), event(5), event(5));
  expect(pairs.finish(event(5))).toMatchObject([
    { state: "matched", elapsed: 3n },
    { state: "orphan", rx: event(3) },
    { state: "mismatch", unit: 2 },
  ]);
});

test("direct routing ignores the unit but still requires a valid MBAP length", () => {
  const pairs = createTracePairs(10n, "direct");
  pairs.frame("tx", read(1), event(1), event(1));
  expect(() =>
    pairs.frame("rx", reply(1).slice(0, -1), event(2), event(2)),
  ).toThrow();
  pairs.frame("rx", reply(1, 2), event(3), event(3));
  expect(pairs.finish(event(3))).toMatchObject([{ state: "matched" }]);
});
