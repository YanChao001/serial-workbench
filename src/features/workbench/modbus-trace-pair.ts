import type { RawEvent } from "@serial-workbench/contracts";
import {
  compareModbusExchange,
  type ModbusUnitRouting,
} from "../../../packages/plugin-sdk/examples/reference-protocol-fields/modbus-exchange";
import { decodeModbusFrame } from "../../../packages/plugin-sdk/examples/reference-protocol-fields/modbus-frame";

export type TraceRow = {
  id: number;
  unit: number;
  fc: number;
  tx?: RawEvent;
  request?: Uint8Array;
  rx?: RawEvent;
  rxStart?: RawEvent;
  state:
    | "matched"
    | "exception"
    | "pending"
    | "timeout"
    | "late"
    | "ambiguous"
    | "mismatch"
    | "orphan";
  elapsed?: bigint;
  exceptionCode?: number;
};

function time(event: RawEvent) {
  return BigInt(event.time.sourceMonoNs);
}

// One continuous source segment. Record rows in request order, even when
// the peer answers several outstanding transactions in reverse order.
export function createTracePairs(
  timeoutNs: bigint,
  routing: ModbusUnitRouting,
) {
  const rows: TraceRow[] = [];
  const open = new Map<
    number,
    { row: TraceRow; bytes: Uint8Array; tx: RawEvent }
  >();
  const conflicts = new Set<number>();

  function frame(
    direction: "tx" | "rx",
    bytes: Uint8Array,
    start: RawEvent,
    end: RawEvent,
  ) {
    const { packet } = decodeModbusFrame(
      "tcp",
      direction === "tx" ? "request" : "response",
      bytes,
    );
    if (!("transactionId" in packet))
      throw new Error("Missing TCP transaction ID");
    const id = packet.transactionId;
    const fields = { id, unit: packet.unitId, fc: packet.pdu.functionCode };
    const request = open.get(id);
    if (direction === "tx") {
      // Even a timed-out request can still receive a late reply. Reusing
      // its ID before a reply makes attribution unsafe for this segment.
      if (request) {
        request.row.state = "ambiguous";
        open.delete(id);
        conflicts.add(id);
      }
      const row: TraceRow = {
        ...fields,
        tx: end,
        request: bytes,
        state: conflicts.has(id) ? "ambiguous" : "pending",
      };
      rows.push(row);
      if (row.state === "pending") open.set(id, { row, bytes, tx: end });
      return;
    }

    const response = { rxStart: start, rx: end };
    if (
      !request ||
      BigInt(start.eventSeq) <= BigInt(request.tx.eventSeq) ||
      time(start) < time(request.tx)
    ) {
      rows.push({
        ...fields,
        ...response,
        state: conflicts.has(id) ? "ambiguous" : "orphan",
      });
      return;
    }
    const result = compareModbusExchange("tcp", request.bytes, bytes, routing);
    if (result.status !== "matched" && result.status !== "device-exception") {
      rows.push({ ...fields, ...response, state: "mismatch" });
      return;
    }
    open.delete(id);
    const row = request.row;
    row.rxStart = start;
    row.rx = end;
    row.elapsed = time(end) - time(request.tx);
    row.state = result.status === "matched" ? "matched" : "exception";
    if (result.status === "device-exception")
      row.exceptionCode = result.exceptionCode;
    if (row.elapsed > timeoutNs) row.state = "late";
  }

  function finish(last: RawEvent) {
    const through = time(last);
    for (const { row, tx } of open.values()) {
      if (through - time(tx) >= timeoutNs) row.state = "timeout";
    }
    return rows;
  }

  return { frame, finish };
}
