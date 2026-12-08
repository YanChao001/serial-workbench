import assert from "node:assert/strict";
import {
  hostEvidenceRunner,
  prepareHostEvidence,
  writeHostEvidenceReceipt,
} from "./ci-host-evidence.mjs";
import { prepareSqliteLogFixture } from "./signed-market-fixture.mjs";

const { output, provenance } = prepareHostEvidence(
  "sqlite-log",
  "SWB_SQLITE_LOG_TARGET",
);
const fixture = await prepareSqliteLogFixture(output);
const runTest = hostEvidenceRunner(output, {
  ...process.env,
  SWB_TEST_SIGNED_MARKET_SQLITE_LOG: fixture.archive,
});
const log = runTest(
  "client-parity",
  "client_parity",
  "signed_sqlite_export_keeps_full_recording_and_replays_the_file_receipt",
);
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
writeHostEvidenceReceipt(output, { ...provenance, ...report });
