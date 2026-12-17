import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { build } from "esbuild";

assert.ok(
  process.env.SWB_NODE_RUNTIME_TEST_ROOT,
  "Prepare the verified Node runtime first",
);
await build({
  entryPoints: ["packages/plugin-sdk/examples/reference-rule-sqlite/main.ts"],
  platform: "node",
  target: "node26",
  format: "esm",
  bundle: true,
  outfile: ".cache/plugin-sdk/examples/reference-rule-sqlite/main.mjs",
});

const directory = await mkdtemp(join(tmpdir(), "swb-rule-journal-"));
try {
  const child = spawn(
    "cargo",
    [
      "test",
      "--locked",
      "-p",
      "serial-workbench-host",
      "--test",
      "client_parity",
      "node_plugins::rule_sqlite::rule_sqlite_journal",
      "--",
      "--ignored",
      "--exact",
      "--nocapture",
    ],
    {
      env: { ...process.env, SWB_RULE_SQLITE_DIR: directory },
      stdio: "inherit",
      windowsHide: true,
    },
  );
  const [code] = await once(child, "close");
  assert.equal(code, 0);
  const db = new DatabaseSync(join(directory, "rule-events.sqlite"), {
    readOnly: true,
  });
  try {
    const rows = db.prepare("SELECT * FROM rule_events").all();
    assert.equal(rows.length, 1);
    const [row] = rows;
    assert.equal(row.label, "ALARM");
    assert.equal(row.value, 72);
    for (const key of ["host_id", "session_id", "actor_id", "request_id"])
      assert.ok(row[key]);
    for (const key of ["instance_epoch", "session_epoch"])
      assert.match(row[key], /^[1-9][0-9]*$/);
    console.log(
      "SQLite journal verified one committed row after permission revocation",
    );
  } finally {
    db.close();
  }
} finally {
  await rm(directory, { recursive: true, force: true });
}
