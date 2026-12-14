import { expect, it } from "vitest";
import { parseModbusSlaveReport } from "./modbus-slave-model";

const target = {
  kind: "session",
  id: "session",
  hostId: "host",
  sessionId: "session",
  sessionEpoch: "1",
} as const;
const model = {
  unitId: 1,
  tables: { holdingRegisters: [{ start: 0, values: [7] }] },
  faults: [],
};
function frame(index: number, status: string, path?: string) {
  const start = 9007199254740993n + 8n * BigInt(index);
  return {
    status,
    path,
    source: {
      ...target,
      direction: "rx",
      byteStart: String(start),
      byteEnd: String(start + 8n),
      eventStart: "5",
      eventEnd: "6",
    },
  };
}
it("counts each reported discard once, including only explicit checksum failures in the subset", () => {
  const report = parseModbusSlaveReport(
    {
      reason: "invalid_stream",
      model,
      pendingFrame: true,
      processed: [
        frame(0, "discarded", "frame.crc"),
        frame(1, "discarded", "frame.lrc"),
        frame(2, "discarded", "packet.unitId"),
        frame(3, "discarded", "unknown.detail"),
        ...["ignored", "broadcast", "silent", "exception", "replied"].map(
          (status, index) => frame(index + 4, status, "frame.crc"),
        ),
      ],
    },
    target,
  );
  expect(report).toMatchObject({
    discarded: 4,
    checksumFailures: 2,
    pendingFrame: true,
  });
  expect(report.processed.map((frame) => frame.checksum)).toEqual([
    "CRC",
    "LRC",
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
  ]);
  expect(report.processed[0]?.byteStart).toBe(9007199254740993n);
  expect(report.processed[3]).not.toHaveProperty("path");
});
it("never infers a discard from a stop reason or an incomplete frame", () => {
  expect(
    parseModbusSlaveReport(
      { reason: "source_changed", model, pendingFrame: true, processed: [] },
      target,
    ),
  ).toMatchObject({ discarded: 0, checksumFailures: 0, pendingFrame: true });
});
it("rejects overlapping frame bytes and a report from an old session generation", () => {
  const entry = frame(0, "discarded", "frame.crc");
  for (const processed of [
    [entry, entry],
    [{ ...entry, source: { ...entry.source, sessionEpoch: "2" } }],
  ]) {
    expect(() =>
      parseModbusSlaveReport(
        { reason: "request_limit", model, pendingFrame: false, processed },
        target,
      ),
    ).toThrow();
  }
});
