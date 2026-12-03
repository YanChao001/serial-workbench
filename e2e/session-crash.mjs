import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

export function readCrashObservations(profile, seed) {
  // 只读检查本次隔离 Host 的持久账本，覆盖打开后立即关闭的情况。
  const db = new DatabaseSync(join(profile, "host-v0", "state.sqlite3"), {
    readOnly: true,
  });
  try {
    db.exec("PRAGMA busy_timeout = 1000");
    const row = db
      .prepare("SELECT operation_json FROM operations WHERE operation_id = ?")
      .get(seed.oldOperation);
    assert.ok(row, "The armed calendar task is missing from the Host journal");
    const old = JSON.parse(row.operation_json);
    const effects = db
      .prepare(
        `
      SELECT operation_id AS id, json_extract(operation_json,'$.actionId') AS action
      FROM operations
      WHERE json_extract(operation_json,'$.actionId') IN (
        'device.open', 'session.reconnect', 'session.tx', 'session.txCredential', 'capture.recover'
      )
      ORDER BY operation_id
    `,
      )
      .all()
      .map(({ id, action }) => ({ id, action }));
    const original = join(profile, seed.capture.recordingDirectory);
    const files = Object.fromEntries(
      Object.keys(seed.capture.originalFiles).map((name) => [
        name,
        createHash("sha256")
          .update(readFileSync(join(original, name)))
          .digest("hex"),
      ]),
    );
    return {
      oldState: old.state,
      oldChildren: old.childHighWatermark,
      effects,
      files,
    };
  } finally {
    db.close();
  }
}
