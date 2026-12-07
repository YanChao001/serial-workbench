import assert from "node:assert/strict";
import { mkdtempSync, rmdirSync, statSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { SqliteLogWriter } from "../packages/plugin-sdk/examples/reference-sqlite-log/database.ts";

const { signal } = new AbortController();
const source = {
  fingerprint: "42".repeat(32),
  format: "0.4",
  mode: "raw",
  sourceContinuous: false,
  recoveredFrom: "73".repeat(32),
};
const identity = {
  hostId: "loopback-host",
  instanceEpoch: "5",
  sessionId: "usb-session",
  sessionEpoch: "2",
};
const time = {
  clockId: "clock-2",
  sourceMonoNs: "18446744073709549000",
  receivedWallTime: "2026-12-07T00:00:00.000Z",
  sourceWallTime: "2026-12-06T23:59:59.999Z",
  precision: { source: "host_read", resolutionNs: "100", syncMethod: "none" },
};

function locatedRecord(ordinal, entry) {
  return {
    record: { recordOrdinal: String(ordinal), entry },
    volume: "3",
    offset: String(256 * ordinal),
    length: "256",
    recorderMonoNs: String(125n + BigInt(ordinal)),
  };
}

function event(ordinal, kind, payload, eventSeq = String(ordinal)) {
  return locatedRecord(ordinal, {
    kind: "event",
    value: {
      ...identity,
      eventSeq,
      configurationRevision: "6",
      time,
      kind,
      payload,
    },
  });
}

function rx(ordinal, bytes = Buffer.from([0, 3, 255]), first = 0n) {
  return event(ordinal, "rx", {
    bytesBase64: bytes.toString("base64"),
    byteStart: first.toString(),
    byteEnd: (first + BigInt(bytes.length)).toString(),
  });
}

test("SQLite export keeps raw bytes, source positions, exact clocks and explicit gaps", () => {
  const db = new DatabaseSync(":memory:");
  try {
    const writer = new SqliteLogWriter(db, { ...source, recordCount: "5" });
    const sample = rx(1, Buffer.from([0, 3, 255]), 9223372036854775808n);
    sample.record.entry.value.eventSeq = "18446744073709551610";
    writer.append(
      [
        sample,
        event(2, "gap", {
          reason: "network_loss",
          knownExtent: true,
          missingEventRange: { start: "11", end: "13" },
          missingByteRange: { direction: "rx", start: "850", end: "870" },
        }),
      ],
      signal,
    );
    const intent = {
      operationId: "tx-operation",
      bytesBase64: "AP8=",
      byteStart: "120",
      byteEnd: "122",
    };
    writer.append(
      [
        event(3, "tx_intent", intent),
        locatedRecord(4, {
          kind: "tx_settlement",
          value: {
            ...identity,
            receipt: {
              ...intent,
              sessionId: identity.sessionId,
              sessionEpoch: identity.sessionEpoch,
              outcome: "partial",
              acceptedRanges: [{ start: "120", end: "121" }],
              unknownRanges: [{ start: "121", end: "122" }],
              peerAcknowledged: false,
            },
          },
        }),
        locatedRecord(5, {
          kind: "reader_gap",
          value: {
            ...identity,
            reason: "capture_paused",
            missingEventRange: { start: "85", end: "90" },
            missingByteRanges: [
              { direction: "rx", start: "200", end: "220" },
              { direction: "tx", start: "122", end: "123" },
            ],
          },
        }),
      ],
      signal,
    );
    writer.finish(signal);
    assert.equal(db.prepare("PRAGMA user_version").get().user_version, 1);
    assert.equal(
      db.prepare("PRAGMA integrity_check").get().integrity_check,
      "ok",
    );
    const metadata = db.prepare("SELECT * FROM capture").get();
    assert.equal(metadata.fingerprint, source.fingerprint);
    assert.equal(metadata.record_count, 5);
    assert.equal(metadata.source_continuous, 0);
    assert.equal(metadata.recovered_from, source.recoveredFrom);
    const rows = db
      .prepare(
        `
      SELECT *, hex(payload) AS raw_hex FROM records ORDER BY ordinal
    `,
      )
      .all();
    assert.deepEqual(
      rows.map((row) => row.entry_kind),
      ["event", "event", "event", "tx_settlement", "reader_gap"],
    );
    assert.equal(rows[0].raw_hex, "0003FF");
    assert.equal(rows[0].host_id, identity.hostId);
    assert.equal(rows[0].instance_epoch, "5");
    assert.equal(rows[0].session_id, identity.sessionId);
    assert.equal(rows[0].session_epoch, "2");
    assert.equal(rows[0].configuration_revision, "6");
    assert.equal(rows[0].volume, "3");
    assert.equal(rows[0].record_offset, "256");
    assert.equal(rows[0].record_length, "256");
    assert.equal(rows[0].recorder_mono_ns, "126");
    assert.equal(rows[0].event_seq, "18446744073709551610");
    assert.equal(rows[0].byte_start, "9223372036854775808");
    assert.equal(rows[0].byte_end, "9223372036854775811");
    assert.equal(rows[0].source_mono_ns, time.sourceMonoNs);
    assert.equal(rows[0].source_wall_time, time.sourceWallTime);
    assert.equal(rows[0].received_wall_time, time.receivedWallTime);
    assert.deepEqual(JSON.parse(rows[0].detail_json).precision, time.precision);
    assert.equal(rows[1].event_kind, "gap");
    assert.equal(rows[1].payload, null);
    assert.equal(rows[1].range_event_end, "13");
    assert.equal(rows[1].direction, "rx");
    assert.equal(rows[3].operation_id, rows[2].operation_id);
    assert.equal(rows[3].raw_hex, "00FF");
    const settlement = JSON.parse(rows[3].detail_json);
    assert.deepEqual(settlement.acceptedRanges, [{ start: "120", end: "121" }]);
    assert.deepEqual(settlement.unknownRanges, [{ start: "121", end: "122" }]);
    assert.equal(rows[4].range_event_start, "85");
    assert.equal(rows[4].range_event_end, "90");
    assert.equal(JSON.parse(rows[4].detail_json).missingByteRanges.length, 2);
  } finally {
    db.close();
  }
});

test("a failed batch has no prefix and an incomplete or cancelled database stays unfinished", () => {
  const db = new DatabaseSync(":memory:");
  try {
    const writer = new SqliteLogWriter(db, { ...source, recordCount: "2" });
    assert.throws(() => writer.append([rx(1), rx(3)], signal), /ordinal/);
    assert.equal(
      db.prepare("SELECT count(*) AS count FROM records").get().count,
      0,
    );
    writer.append([rx(1)], signal);
    assert.throws(() => writer.finish(signal), /complete verified snapshot/);
    assert.equal(
      db.prepare("SELECT count(*) AS count FROM capture").get().count,
      0,
    );
    assert.throws(() => writer.append([rx(2)], AbortSignal.abort()), {
      name: "AbortError",
    });
    assert.equal(
      db.prepare("SELECT count(*) AS count FROM records").get().count,
      1,
    );
    writer.append([rx(2)], signal);
    assert.throws(() => writer.finish(AbortSignal.abort()), {
      name: "AbortError",
    });
    writer.finish(signal);
    assert.throws(() => writer.append([rx(3)], signal), /exceeds/);
    assert.equal(
      db.prepare("SELECT record_count FROM capture").get().record_count,
      2,
    );
  } finally {
    db.close();
  }
});

test("redacted records never acquire a raw payload and a mixed raw batch rolls back", () => {
  const db = new DatabaseSync(":memory:");
  try {
    const writer = new SqliteLogWriter(db, {
      ...source,
      mode: "redacted",
      recordCount: "1",
    });
    assert.throws(() => writer.append([rx(1)], signal), /recorded mode/);
    writer.append(
      [
        locatedRecord(1, {
          kind: "redacted",
          value: {
            ...identity,
            eventStart: "3",
            eventEnd: "5",
            timestamp: time.receivedWallTime,
            byteRange: { direction: "rx", start: "0", end: "15" },
            result: { kind: "text", text: "[filtered]", replacements: "1" },
          },
        }),
      ],
      signal,
    );
    writer.finish(signal);
    const row = db.prepare("SELECT * FROM records").get();
    assert.equal(row.entry_kind, "redacted");
    assert.equal(row.payload, null);
    assert.equal(row.range_event_end, "5");
    assert.deepEqual(JSON.parse(row.detail_json), {
      kind: "text",
      text: "[filtered]",
      replacements: "1",
    });
  } finally {
    db.close();
  }
});

test("a file-backed database exceeds one IPC frame and opens read-only after many batches", () => {
  const folder = mkdtempSync(join(tmpdir(), "swb-sqlite-log-"));
  const path = join(folder, "stage.sqlite");
  try {
    const db = new DatabaseSync(path);
    try {
      const count = 2048;
      const writer = new SqliteLogWriter(db, {
        ...source,
        recordCount: String(count),
      });
      for (let offset = 0; offset < count; offset += 128) {
        writer.append(
          Array.from({ length: 128 }, (_, index) => {
            const ordinal = offset + index + 1;
            return rx(
              ordinal,
              Buffer.alloc(1100, ordinal % 251),
              BigInt((ordinal - 1) * 1100),
            );
          }),
          signal,
        );
      }
      writer.finish(signal);
    } finally {
      db.close();
    }
    assert.ok(statSync(path).size > 1024 * 1024);
    const read = new DatabaseSync(path, { readOnly: true });
    try {
      assert.equal(
        read.prepare("PRAGMA integrity_check").get().integrity_check,
        "ok",
      );
      assert.equal(
        read.prepare("SELECT count(*) AS count FROM records").get().count,
        2048,
      );
      assert.equal(
        read.prepare("SELECT sum(length(payload)) AS bytes FROM records").get()
          .bytes,
        2048 * 1100,
      );
      assert.equal(
        read
          .prepare(
            "SELECT hex(substr(payload, 1, 2)) AS head FROM records WHERE ordinal = 2048",
          )
          .get().head,
        "2828",
      );
    } finally {
      read.close();
    }
  } finally {
    unlinkSync(path);
    rmdirSync(folder);
  }
});
