import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { fileSha256 } from "./artifact-lib.mjs";

const root = resolve(import.meta.dirname, "..");
const target = process.env.SWB_FILE_TRANSFER_TARGET;
const runtime = process.env.SWB_NODE_RUNTIME_TEST_ROOT;
assert.ok(target, "Set SWB_FILE_TRANSFER_TARGET to the Rust target triple");
assert.ok(isAbsolute(runtime ?? ""), "Set SWB_NODE_RUNTIME_TEST_ROOT");
const git = (...args) =>
  execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
const candidate = git("rev-parse", "HEAD");
const cleanTrackedTree = git("status", "--porcelain", "-uno") === "";
if (process.env.GITHUB_ACTIONS === "true") {
  assert.equal(candidate, process.env.GITHUB_SHA);
  assert.ok(cleanTrackedTree, "The candidate must have a clean tracked tree");
}
const artifacts = join(root, "artifacts", "file-transfer");
mkdirSync(artifacts, { recursive: true });
const output = mkdtempSync(join(artifacts, "host-"));
const runtimeDescriptor =
  process.platform === "darwin" ? "node-image.json" : "node-release.json";
const runtimeDescriptorSha256 = fileSha256(
  join(runtime, "runtime", runtimeDescriptor),
);

function run(name, selector, ...receipts) {
  const child = spawnSync(
    "cargo",
    [
      "test",
      "--locked",
      "-p",
      "serial-workbench-host",
      "--test",
      "client_parity",
      selector,
      "--",
      "--ignored",
      "--test-threads=1",
      "--nocapture",
    ],
    { cwd: root, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
  );
  const log = (child.stdout ?? "") + "\n" + (child.stderr ?? "");
  const path = join(output, name + ".log");
  writeFileSync(path, log);
  process.stdout.write(log);
  assert.equal(child.status, 0, child.error?.message ?? name + " failed");
  assert.match(log, /^test result: ok\. 1 passed;/m);
  const evidence = { logSha256: fileSha256(path) };
  for (const receipt of receipts) {
    const match = log.match(receipt);
    assert.ok(match, "Missing " + name + " peer evidence");
    Object.assign(evidence, match.groups);
  }
  return evidence;
}

const ascii = run(
  "ascii",
  "native_node_builtin_ascii_normalizes_and_paces_writes_and_cancels_at_line_boundary",
  /ascii_file archive=(?<archive>[a-f0-9]{64}) peer_bytes=7 spacing_ms=(?<spacingMs>\d+) rejected_source_offset=3 cancelled_prefix_bytes=2/,
);
assert.ok(Number(ascii.spacingMs) >= 500);
const kermit = run(
  "kermit",
  "native_node_builtin_kermit_confirms_peer_bytes_and_publishes_only_the_selected_target",
  /kermit_native archive=(?<archive>[a-f0-9]{64}) sent=1025 received=6 peer_confirmed=true retried_same_packet=true duplicate_not_saved=true published_before_ack=true local_cancelled=true/,
);
assert.equal(kermit.archive, ascii.archive);
const readbackEvidence =
  /kermit_readback archive=(?<archive>[a-f0-9]{64}) matched=6 mismatched=6 retry_bytes=6 fresh_readback_bytes=6 source_revision_checked=true denied_file_scope=true wrong_name_denied=true stale_retry_blocked=true/;
const readback = run(
  "readback",
  "native_node_builtin_readback_compares_and_retries_only_the_current_named_file",
  readbackEvidence,
);
const marketReadback = run(
  "market-readback",
  "native_node_market_readback_uses_signed_child_actions_for_the_original_caller",
  /sdk_readback signed_archive=(?<referenceArchive>[a-f0-9]{64}) same_actor_child=true denied_file_scope=true settled_report_revoked=true reversed_evidence_denied=true retry_bytes=6/,
  readbackEvidence,
);
assert.equal(readback.archive, ascii.archive);
assert.equal(marketReadback.archive, ascii.archive);
assert.notEqual(marketReadback.referenceArchive, ascii.archive);
const receipt = {
  candidate,
  target,
  cleanTrackedTree,
  runtimeDescriptorSha256,
  archiveSha256: ascii.archive,
  ascii: {
    sentBytes: 7,
    lineSpacingMs: Number(ascii.spacingMs),
    rejectedSourceOffset: 3,
    cancelledPrefixBytes: 2,
    logSha256: ascii.logSha256,
  },
  kermit: {
    sentBytes: 1025,
    receivedBytes: 6,
    peerConfirmed: true,
    identicalRetry: true,
    duplicateNotSaved: true,
    publishedBeforeAck: true,
    cancelled: true,
    logSha256: kermit.logSha256,
  },
  readback: {
    matchedBytes: 6,
    mismatchedBytes: 6,
    retryBytes: 6,
    freshReadbackBytes: 6,
    sourceRevisionChecked: true,
    deniedFileScope: true,
    wrongNameDenied: true,
    staleRetryBlocked: true,
    logSha256: readback.logSha256,
  },
  marketReadback: {
    archiveSha256: marketReadback.referenceArchive,
    sameActorChild: true,
    deniedFileScope: true,
    settledReportRevoked: true,
    reversedEvidenceDenied: true,
    retryBytes: 6,
    logSha256: marketReadback.logSha256,
  },
};
writeFileSync(
  join(output, "receipt.json"),
  JSON.stringify(receipt, null, 2) + "\n",
);
