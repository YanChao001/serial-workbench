import { expect, it } from "vitest";
import {
  excludeDelivered,
  receiptReport,
  savedBatches,
  type PushReceipt,
} from "./http-push-receipts";

const origin = {
  hostId: "host",
  instanceEpoch: "3",
  sessionId: "session",
  sessionEpoch: "2",
  archiveSha256: "a".repeat(64),
  receiverSha256: "b".repeat(64),
};
const range = {
  start: "9007199254740993",
  count: 2,
  batch: {
    endEventSeq: "9007199254740995",
    byteCount: 3,
    sha256: "c".repeat(64),
  },
};
const failed: PushReceipt = {
  ...range,
  outcome: "failed",
  attempts: 2,
  status: 503,
};
const report = receiptReport(origin, [failed]);

it("keeps exact sequence numbers, collapses retries and excludes any key with a delivery", () => {
  const unknown: PushReceipt = {
    ...range,
    outcome: "unknown",
    attempts: 0,
    status: 0,
  };
  const delivered: PushReceipt = {
    ...range,
    outcome: "delivered",
    attempts: 1,
    status: 204,
  };
  const gap: PushReceipt = { ...failed, outcome: "gap" };
  expect(
    savedBatches(receiptReport(origin, [unknown, gap, failed]), origin),
  ).toEqual([range]);
  for (const rows of [
    [failed, delivered],
    [delivered, unknown],
  ]) {
    expect(savedBatches(receiptReport(origin, rows), origin)).toEqual([]);
  }
});

it("removes a delivered range even after its receipt leaves recent history", () => {
  const other = { ...range, batch: { ...range.batch, sha256: "d".repeat(64) } };
  const saved = excludeDelivered(
    [range, other],
    [{ ...failed, outcome: "delivered", status: 204 }],
  );
  expect(saved).toEqual([other]);
  expect(excludeDelivered(saved, Array(8).fill(failed))).toEqual([other]);
});

it.each(Object.keys(origin))("rejects a mismatched %s", (key) => {
  expect(
    savedBatches({ ...report, origin: { ...origin, [key]: "other" } }, origin),
  ).toBeUndefined();
});

it("rejects unbound, future, empty and oversized histories", () => {
  for (const input of [
    null,
    { ...report, schemaVersion: 1 },
    { ...report, schemaVersion: 3 },
    { ...report, submissions: [] },
    { ...report, submissions: Array(9).fill(report.submissions[0]) },
  ]) {
    expect(savedBatches(input, origin)).toBeUndefined();
  }
});

it.each([
  { startEventSeq: "0" },
  { startEventSeq: "01" },
  { endEventSeq: range.start },
  { endEventSeq: "18446744073709551616" },
  { endEventSeq: "9007199254741010" },
  { byteCount: 1 },
  { rxCount: 3 },
  { idempotencyKey: "bad" },
  { outcome: "failed", httpStatus: 204 },
  { outcome: "delivered" },
  { outcome: "unknown" },
  { attempts: null },
  { attempts: 5 },
  { outcome: "preview" },
])("rejects the whole history if one row is invalid (%j)", (patch) => {
  const row = { ...report.submissions[0], ...patch };
  expect(
    savedBatches(
      { ...report, submissions: [...report.submissions, row] },
      origin,
    ),
  ).toBeUndefined();
});
