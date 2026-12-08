import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  hostEvidenceRunner,
  prepareHostEvidence,
  writeHostEvidenceReceipt,
} from "./ci-host-evidence.mjs";
import { prepareSendPreprocessFixture } from "./signed-market-fixture.mjs";

const testName =
  "install::preprocess::market_https_installs_preprocessing_and_delivers_authenticated_serial_bytes";
const { output, runtimeDescriptor, provenance } = prepareHostEvidence(
  "send-preprocess",
  "SWB_SEND_PREPROCESS_TARGET",
);
console.log(`Send preprocessing Host evidence directory: ${output}`);
const fixture = await prepareSendPreprocessFixture(output, {
  withStager: true,
});
const runTest = hostEvidenceRunner(output, {
  ...process.env,
  SWB_TEST_SEND_PREPROCESS_ARCHIVE: fixture.archive,
  SWB_TEST_MARKET_STAGE_TOOL: fixture.stageTool,
});
const log = runTest("market-https", "marketplace_https", testName, {
  exact: true,
});
const observed = log.match(
  /^market_preprocess package_sha256=([a-f0-9]{64}) compressed_hex=789c6370fc0f0001840141 invalid_key_tx=0 query_only_tx=0 tx=450 rx=450 peer_restored=0041ff\s*$/m,
);
assert.equal(
  observed?.[1],
  fixture.archiveSha256,
  "The installed archive and authenticated byte evidence must match the fixture",
);
const sha256 = (data) => createHash("sha256").update(data).digest("hex");
writeHostEvidenceReceipt(output, {
  ...provenance,
  runtimeDescriptor,
  archiveSha256: fixture.archiveSha256,
  logSha256: sha256(log),
  invalidKeyTx: 0,
  queryOnlyTx: 0,
  tx: 450,
  rx: 450,
  restoredHex: "0041FF",
});
