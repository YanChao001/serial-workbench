import type { DatabaseSync, StatementSync } from "node:sqlite";
import type {
  CaptureEntry,
  CaptureMode,
  CaptureRecord,
  RawEvent,
  TxReceipt,
} from "@serial-workbench/contracts";

export interface SqliteCaptureSource {
  fingerprint: string;
  format: string;
  mode: CaptureMode;
  sourceContinuous: boolean;
  recordCount: string;
}

export interface SqliteCaptureRecord {
  record: CaptureRecord;
  volume: string;
  offset: string;
  length: string;
  recorderMonoNs?: string;
}

const schema = `
  CREATE TABLE capture (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    fingerprint TEXT NOT NULL,
    source_format TEXT NOT NULL,
    mode TEXT NOT NULL CHECK (mode IN ('raw', 'redacted')),
    source_continuous INTEGER NOT NULL CHECK (source_continuous IN (0, 1)),
    record_count INTEGER NOT NULL CHECK (record_count >= 0)
  ) STRICT;

  CREATE TABLE records (
    ordinal INTEGER PRIMARY KEY,
    entry_kind TEXT NOT NULL,
    event_kind TEXT,
    volume TEXT NOT NULL,
    record_offset TEXT NOT NULL,
    record_length TEXT NOT NULL,
    recorder_mono_ns TEXT,
    host_id TEXT NOT NULL,
    instance_epoch TEXT NOT NULL,
    session_id TEXT NOT NULL,
    session_epoch TEXT NOT NULL,
    configuration_revision TEXT,
    event_seq TEXT,
    range_event_start TEXT,
    range_event_end TEXT,
    clock_id TEXT,
    source_mono_ns TEXT,
    source_wall_time TEXT,
    received_wall_time TEXT,
    direction TEXT,
    byte_start TEXT,
    byte_end TEXT,
    operation_id TEXT,
    payload BLOB,
    detail_json TEXT NOT NULL CHECK (json_valid(detail_json))
  ) STRICT;
`;

interface EventColumns {
  hostId: string;
  instanceEpoch: string;
  sessionId: string;
  sessionEpoch: string;
  eventKind?: string;
  configurationRevision?: string;
  eventSeq?: string;
  rangeEventStart?: string;
  rangeEventEnd?: string;
  clockId?: string;
  sourceMonoNs?: string;
  sourceWallTime?: string;
  receivedWallTime?: string;
  direction?: "rx" | "tx";
  byteStart?: string;
  byteEnd?: string;
  operationId?: string;
  payload?: Buffer;
  detail: object;
}

function txColumns(receipt: TxReceipt) {
  const { bytesBase64, operationId, byteStart, byteEnd, ...detail } = receipt;
  return {
    direction: "tx" as const,
    byteStart,
    byteEnd,
    operationId,
    payload: decodePayload(bytesBase64),
    detail,
  };
}

function decodePayload(encoded: string) {
  const payload = Buffer.from(encoded, "base64");
  if (payload.toString("base64") !== encoded) {
    throw new Error("Invalid capture payload encoding");
  }
  return payload;
}

function eventColumns(event: RawEvent): EventColumns {
  const {
    kind,
    hostId,
    instanceEpoch,
    sessionId,
    sessionEpoch,
    configurationRevision,
    eventSeq,
    time,
  } = event;
  const common = {
    hostId,
    instanceEpoch,
    sessionId,
    sessionEpoch,
    eventKind: kind,
    configurationRevision,
    eventSeq,
    clockId: time.clockId,
    sourceMonoNs: time.sourceMonoNs,
    sourceWallTime: time.sourceWallTime,
    receivedWallTime: time.receivedWallTime,
  };
  if (event.kind === "tx") {
    const { detail, ...receipt } = txColumns(event.payload);
    return {
      ...common,
      ...receipt,
      detail: { precision: time.precision, payload: detail },
    };
  }
  if (event.kind === "rx" || event.kind === "tx_intent") {
    const { bytesBase64, byteStart, byteEnd, ...detail } = event.payload;
    const payload = decodePayload(bytesBase64);
    if (BigInt(byteEnd) - BigInt(byteStart) !== BigInt(payload.length)) {
      throw new Error("Capture payload does not match its byte range");
    }
    return {
      ...common,
      direction: event.kind === "rx" ? "rx" : "tx",
      byteStart,
      byteEnd,
      operationId:
        event.kind === "tx_intent" ? event.payload.operationId : undefined,
      payload,
      detail: { precision: time.precision, payload: detail },
    };
  }
  if (event.kind === "gap") {
    const { missingEventRange, missingByteRange, direction } = event.payload;
    return {
      ...common,
      direction: direction ?? missingByteRange?.direction,
      byteStart: missingByteRange?.start,
      byteEnd: missingByteRange?.end,
      rangeEventStart: missingEventRange?.start,
      rangeEventEnd: missingEventRange?.end,
      detail: { precision: time.precision, payload: event.payload },
    };
  }
  return {
    ...common,
    detail: { precision: time.precision, payload: event.payload },
  };
}

function projectEntry(entry: CaptureEntry): EventColumns {
  const value = entry.value;
  const common = { hostId: value.hostId, instanceEpoch: value.instanceEpoch };
  switch (entry.kind) {
    case "event":
      return eventColumns(entry.value);
    case "tx_settlement":
      return {
        ...common,
        sessionId: entry.value.receipt.sessionId,
        sessionEpoch: entry.value.receipt.sessionEpoch,
        ...txColumns(entry.value.receipt),
      };
    case "redacted": {
      const {
        sessionId,
        sessionEpoch,
        eventStart,
        eventEnd,
        timestamp,
        byteRange,
        result,
      } = entry.value;
      return {
        ...common,
        sessionId,
        sessionEpoch,
        rangeEventStart: eventStart,
        rangeEventEnd: eventEnd,
        receivedWallTime: timestamp,
        direction: byteRange?.direction,
        byteStart: byteRange?.start,
        byteEnd: byteRange?.end,
        detail: result,
      };
    }
    case "reader_gap": {
      const {
        sessionId,
        sessionEpoch,
        missingEventRange,
        missingByteRanges,
        reason,
      } = entry.value;
      return {
        ...common,
        sessionId,
        sessionEpoch,
        rangeEventStart: missingEventRange.start,
        rangeEventEnd: missingEventRange.end,
        detail: { reason, missingByteRanges },
      };
    }
  }
}

/** Writes a Host-owned staging database. The caller owns its connection and publication. */
export class SqliteLogWriter {
  private readonly database: DatabaseSync;
  private readonly insert: StatementSync;
  private readonly source: SqliteCaptureSource;
  private readonly recordCount: bigint;
  private written = 0n;
  private finished = false;

  constructor(database: DatabaseSync, source: SqliteCaptureSource) {
    if (!/^(?:0|[1-9][0-9]{0,18})$/u.test(source.recordCount)) {
      throw new Error("Invalid capture record count");
    }
    this.recordCount = BigInt(source.recordCount);
    if (this.recordCount > 0x7fffffffffffffffn) {
      throw new Error("Capture record count exceeds SQLite INTEGER");
    }
    this.database = database;
    this.source = { ...source };
    this.transaction(() => database.exec(schema));
    this.insert = database.prepare(`
      INSERT INTO records (
        ordinal, entry_kind, event_kind, volume, record_offset, record_length,
        recorder_mono_ns, host_id, instance_epoch, session_id, session_epoch,
        configuration_revision, event_seq, range_event_start, range_event_end,
        clock_id, source_mono_ns, source_wall_time, received_wall_time, direction,
        byte_start, byte_end, operation_id, payload, detail_json
      ) VALUES (
        :ordinal, :entryKind, :eventKind, :volume, :recordOffset, :recordLength,
        :recorderMonoNs, :hostId, :instanceEpoch, :sessionId, :sessionEpoch,
        :configurationRevision, :eventSeq, :rangeEventStart, :rangeEventEnd,
        :clockId, :sourceMonoNs, :sourceWallTime, :receivedWallTime, :direction,
        :byteStart, :byteEnd, :operationId, :payload, :detailJson
      )
    `);
  }

  append(batch: readonly SqliteCaptureRecord[], signal: AbortSignal): void {
    if (
      this.finished ||
      this.written + BigInt(batch.length) > this.recordCount
    ) {
      throw new Error("Capture batch exceeds the verified snapshot");
    }
    signal.throwIfAborted();
    if (batch.length === 0) return;
    let ordinal = this.written;
    this.transaction(() => {
      for (const { record, volume, offset, length, recorderMonoNs } of batch) {
        signal.throwIfAborted();
        ordinal += 1n;
        if (record.recordOrdinal !== ordinal.toString()) {
          throw new Error(
            "Capture record ordinal does not follow the verified snapshot",
          );
        }
        if (
          this.source.mode === "redacted"
            ? record.entry.kind !== "redacted" &&
              record.entry.kind !== "reader_gap"
            : record.entry.kind === "redacted"
        ) {
          throw new Error("Capture entry does not match the recorded mode");
        }
        const row = projectEntry(record.entry);
        this.insert.run({
          ordinal,
          entryKind: record.entry.kind,
          eventKind: row.eventKind ?? null,
          volume,
          recordOffset: offset,
          recordLength: length,
          recorderMonoNs: recorderMonoNs ?? null,
          hostId: row.hostId,
          instanceEpoch: row.instanceEpoch,
          sessionId: row.sessionId,
          sessionEpoch: row.sessionEpoch,
          configurationRevision: row.configurationRevision ?? null,
          eventSeq: row.eventSeq ?? null,
          rangeEventStart: row.rangeEventStart ?? null,
          rangeEventEnd: row.rangeEventEnd ?? null,
          clockId: row.clockId ?? null,
          sourceMonoNs: row.sourceMonoNs ?? null,
          sourceWallTime: row.sourceWallTime ?? null,
          receivedWallTime: row.receivedWallTime ?? null,
          direction: row.direction ?? null,
          byteStart: row.byteStart ?? null,
          byteEnd: row.byteEnd ?? null,
          operationId: row.operationId ?? null,
          payload: row.payload ?? null,
          detailJson: JSON.stringify(row.detail),
        });
      }
      signal.throwIfAborted();
    });
    this.written = ordinal;
  }

  finish(signal: AbortSignal): void {
    if (this.finished || this.written !== this.recordCount) {
      throw new Error(
        "SQLite export does not contain the complete verified snapshot",
      );
    }
    signal.throwIfAborted();
    this.transaction(() => {
      this.database
        .prepare("INSERT INTO capture VALUES (1, ?, ?, ?, ?, ?)")
        .run(
          this.source.fingerprint,
          this.source.format,
          this.source.mode,
          this.source.sourceContinuous ? 1 : 0,
          this.written,
        );
      this.database.exec("PRAGMA user_version = 1");
      signal.throwIfAborted();
    });
    this.finished = true;
  }

  private transaction(write: () => void): void {
    this.database.exec("BEGIN IMMEDIATE");
    try {
      write();
      this.database.exec("COMMIT");
    } catch (error) {
      if (this.database.isTransaction) this.database.exec("ROLLBACK");
      throw error;
    }
  }
}
