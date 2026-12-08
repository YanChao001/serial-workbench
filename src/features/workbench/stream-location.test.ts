import { expect, it } from "vitest";
import {
  ReceiveHistoryBuffer,
  type HistoryStreamItem,
} from "@/lib/receive-history";
import { indexStreamSourceEvents } from "./stream-record-source";
import { projectStreamItems } from "./stream-model";
import {
  findStreamLocation,
  numberStreamRows,
  streamLocationReference,
} from "./stream-location";
import { txItem } from "./test-fixtures";

const aboveSafe = 9_007_199_254_741_005n;

function rx(
  seq: string,
  offset: bigint,
  session = "session",
  displayRecord?: string,
): HistoryStreamItem {
  const fixture = txItem("tx");
  if (fixture.kind !== "source") throw new Error("Expected event fixture");
  return {
    kind: "source",
    displayRecord,
    event: {
      ...fixture.event,
      sessionId: session,
      eventSeq: seq,
      kind: "rx",
      payload: {
        byteStart: offset.toString(),
        byteEnd: (offset + 1n).toString(),
        bytesBase64: "QQ==",
      },
    },
  };
}

it("keeps line, display packet and full-width event sequence distinct", () => {
  const original = [
    rx("7", aboveSafe, "session", "one"),
    rx("8", aboveSafe + 1n, "session", "one"),
    rx(aboveSafe.toString(), aboveSafe + 2n),
  ];
  const rows = [
    { itemIndex: 0, itemIndexes: [0, 1] },
    { itemIndex: 2, itemIndexes: [2] },
  ];
  const numbers = numberStreamRows(
    rows,
    projectStreamItems(original),
    original,
  );
  const locatedEvent = findStreamLocation(
    numbers,
    "event",
    aboveSafe.toString(),
  );
  expect(locatedEvent).toMatchObject({
    kind: "found",
    row: { line: 2 },
    event: { packet: 2 },
  });
  expect(findStreamLocation(numbers, "event", "8")).toMatchObject({
    kind: "found",
    row: { line: 1 },
    event: { packet: 1 },
  });
  expect(findStreamLocation(numbers, "packet", "1")).toMatchObject({
    kind: "found",
    row: { line: 1 },
  });
  expect(findStreamLocation(numbers, "line", "2")).toMatchObject({
    kind: "found",
    row: { line: 2 },
  });
});

it("copies an exact event reference and rejects duplicate event numbers across sources and stale offsets", () => {
  const original = [rx("7", aboveSafe, "left"), rx("7", aboveSafe, "right")];
  const rows = [
    { itemIndex: 0, itemIndexes: [0] },
    { itemIndex: 1, itemIndexes: [1] },
  ];
  const numbers = numberStreamRows(
    rows,
    projectStreamItems(original),
    original,
  );
  const location = numbers.get(1)?.events[0];
  if (!location) throw new Error("Missing event");
  const token = streamLocationReference(location.locator);
  expect(findStreamLocation(numbers, "event", "7")).toEqual({
    kind: "ambiguous",
  });
  expect(findStreamLocation(numbers, "reference", token)).toMatchObject({
    kind: "found",
    row: { line: 2 },
  });
  const later = [original[0]!, rx("7", aboveSafe + 1n, "right")];
  const trimmed = numberStreamRows(rows, projectStreamItems(later), later);
  expect(findStreamLocation(trimmed, "reference", token)).toEqual({
    kind: "unavailable",
  });
  expect(
    findStreamLocation(numbers, "reference", 'SWB1 ["host","bad"]'),
  ).toEqual({ kind: "invalid" });
  expect(findStreamLocation(numbers, "event", "18446744073709551616")).toEqual({
    kind: "invalid",
  });
});

it("uses original event ranges for compacted receive records and keeps packet lookup after source metadata ages out", () => {
  const history = new ReceiveHistoryBuffer(undefined, { preserveSource: true });
  history.append([rx("7", aboveSafe), rx("8", aboveSafe + 1n)]);
  const displayed = history.items();
  expect(displayed).toHaveLength(1);
  const rows = [{ itemIndex: 0, itemIndexes: [0] }];
  const projected = projectStreamItems(displayed);
  const index = (retainSources: boolean) =>
    numberStreamRows(
      rows,
      projected,
      displayed,
      indexStreamSourceEvents(retainSources ? history.sourceItems() : []),
    );
  const retained = index(true);
  expect(findStreamLocation(retained, "event", "7")).toMatchObject({
    kind: "found",
    row: { line: 1, packets: [1] },
    event: { locator: expect.arrayContaining(["7", aboveSafe.toString()]) },
  });
  const second = retained.get(0)?.events[1];
  if (!second) throw new Error("Missing second physical event");
  expect(second.locator.slice(-2)).toEqual(["8", (aboveSafe + 1n).toString()]);
  const reference = streamLocationReference(second.locator);
  expect(findStreamLocation(retained, "reference", reference)).toMatchObject({
    kind: "found",
    event: second,
  });
  const expired = index(false);
  expect(findStreamLocation(expired, "reference", reference)).toEqual({
    kind: "unavailable",
  });
  expect(findStreamLocation(expired, "packet", "1")).toMatchObject({
    kind: "found",
    row: { line: 1 },
    event: undefined,
  });
});

it("retains the reference copied before a live transmit receipt replaces its intent", () => {
  const history = new ReceiveHistoryBuffer(undefined, { preserveSource: true });
  const rows = [{ itemIndex: 0, itemIndexes: [0] }];
  const locate = () => {
    const displayed = history.items();
    return numberStreamRows(
      rows,
      projectStreamItems(displayed),
      displayed,
      indexStreamSourceEvents(history.sourceItems()),
    );
  };
  history.append([txItem("tx_intent")]);
  const intent = locate().get(0)?.events[0];
  if (!intent) throw new Error("Missing live intent");
  history.append([txItem("tx")]);
  const settled = locate();
  expect(history.items()).toHaveLength(1);
  expect(
    findStreamLocation(
      settled,
      "reference",
      streamLocationReference(intent.locator),
    ),
  ).toMatchObject({
    kind: "found",
    row: { line: 1, packets: [1] },
    event: intent,
  });
  expect(findStreamLocation(settled, "event", "2")).toMatchObject({
    kind: "found",
    row: { line: 1, packets: [1] },
  });
});

it("continues to locate the original transmit intent after its receipt updates the line", () => {
  const intent = txItem("tx_intent");
  const receipt = txItem("tx");
  const rows = [{ itemIndex: 0, itemIndexes: [0] }];
  const before = numberStreamRows(rows, projectStreamItems([intent]), [intent]);
  const event = before.get(0)?.events[0];
  if (!event) throw new Error("Missing intent");
  const reference = streamLocationReference(event.locator);
  const after = numberStreamRows(rows, projectStreamItems([intent, receipt]), [
    intent,
    receipt,
  ]);
  expect(findStreamLocation(after, "reference", reference)).toMatchObject({
    kind: "found",
    row: { line: 1 },
  });
  expect(findStreamLocation(after, "event", "2")).toMatchObject({
    kind: "found",
    row: { line: 1 },
    event: { packet: 1 },
  });
});
