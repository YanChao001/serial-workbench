import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { prepareSqliteLogFixture } from "./signed-market-fixture.mjs";

const root = resolve(import.meta.dirname, "..");
const runtime = process.env.SWB_NODE_RUNTIME_TEST_ROOT;
const target = process.env.SWB_SQLITE_LOG_TARGET;
assert.ok(
  isAbsolute(runtime ?? ""),
  "Set SWB_NODE_RUNTIME_TEST_ROOT to the directory containing runtime/",
);
assert.ok(target, "Set SWB_SQLITE_LOG_TARGET to the Rust target triple");
const git = (...args) =>
  execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
const candidate = git("rev-parse", "HEAD");
const cleanTrackedTree = !git("status", "--porcelain", "-uno");
if (process.env.GITHUB_ACTIONS === "true") {
  assert.equal(candidate, process.env.GITHUB_SHA);
  assert.ok(cleanTrackedTree, "The candidate must have a clean tracked tree");
}

const descriptor =
  process.platform === "darwin" ? "node-image.json" : "node-release.json";
const runtimeDescriptorSha256 = createHash("sha256")
  .update(readFileSync(join(runtime, "runtime", descriptor)))
  .digest("hex");
const artifacts = join(root, "artifacts", "sqlite-log");
mkdirSync(artifacts, { recursive: true });
const output = mkdtempSync(join(artifacts, "host-"));
const fixture = await prepareSqliteLogFixture(output);
const result = spawnSync(
  "cargo",
  [
    "test",
    "--locked",
    "-p",
    "serial-workbench-host",
    "--test",
    "client_parity",
    "signed_sqlite_export_keeps_full_recording_and_replays_the_file_receipt",
    "--",
    "--ignored",
    "--nocapture",
  ],
  {
    cwd: root,
    env: { ...process.env, SWB_TEST_SIGNED_MARKET_SQLITE_LOG: fixture.archive },
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  },
);
const log = `${result.stdout ?? ""}\n${result.stderr ?? ""}`;
writeFileSync(join(output, "client-parity.log"), log);
process.stdout.write(log);
assert.equal(
  result.status,
  0,
  result.error?.message ?? "Signed SQLite Host test failed",
);
assert.match(log, /^test result: ok\. 1 passed;/m);
const report = JSON.parse(
  log.match(/^sqlite_log_receipt=(\{.+\})\s*$/m)?.[1] ?? "null",
);
assert.ok(report, "Signed SQLite Host test did not return its file receipt");
assert.equal(report.archiveSha256, fixture.archiveSha256);
assert.equal(report.records, 1200);
assert.ok(report.databaseBytes > 1_048_576);
assert.equal(report.receiptReplayed, true);
assert.equal(report.existingOutputPreserved, true);
assert.equal(report.privateStagingEmpty, true);
writeFileSync(
  join(output, "receipt.json"),
  `${JSON.stringify({ candidate, cleanTrackedTree, target, runtimeDescriptorSha256, ...report }, null, 2)}\n`,
);
