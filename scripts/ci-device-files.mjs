import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  hostEvidenceRunner,
  prepareHostEvidence,
  writeHostEvidenceReceipt,
} from "./ci-host-evidence.mjs";
import { prepareDeviceFilesFixture } from "./signed-market-fixture.mjs";

const { output, runtimeDescriptor, provenance } = prepareHostEvidence(
  "device-files",
  "SWB_DEVICE_FILES_TARGET",
);
const sha256 = (data) => createHash("sha256").update(data).digest("hex");
const signed = await prepareDeviceFilesFixture(output);
const paired = join(output, "paired");
const env = {
  ...process.env,
  SWB_TEST_SIGNED_MARKET_DEVICE_FILES: signed.archive,
  SWB_TEST_DEVICE_FILES_BROWSER_OUTPUT: paired,
};

const runSuite = hostEvidenceRunner(output, env);

const market = runSuite(
  "market-https",
  "marketplace_https",
  "market_https_installs_signed_device_files_by_catalog_digest",
);
assert.equal(
  market.match(
    /^market_device_files package_sha256=([a-f0-9]{64}) downloads=1 unsigned_source_downloads=0\s*$/m,
  )?.[1],
  signed.archiveSha256,
);
const host = runSuite("client-parity", "client_parity", "micropython", {
  passed: 2,
});
assert.equal(
  host.match(/micropython_device_files archive=([a-f0-9]{64})/)?.[1],
  signed.archiveSha256,
);
assert.match(
  host,
  /bytes=0004ff0a historical_banner_ignored=true idle_required=true created_bytes=4 create_conflict=true delete_confirmed=true absent_before_retry=true sole_writer_required=true different_confirmation_no_tx=true unknown_ack_did_not_retry=true/,
);

const hostReceipt = readFileSync(join(paired, "host-receipt.json"));
const browserReceipt = readFileSync(join(paired, "browser-receipt.json"));
const hostResult = JSON.parse(hostReceipt);
const browserResult = JSON.parse(browserReceipt);
const actions = ["list", "read", "create", "list", "delete", "list"];
assert.equal(hostResult.archive, signed.archiveSha256);
assert.equal(hostResult.confirmedCommands, actions.length);
assert.equal(hostResult.writeBlocks, 32);
assert.deepEqual(
  browserResult.actions.map(({ action }) => action),
  actions,
);
assert.deepEqual(
  hostResult.operations.map(({ action }) => action),
  actions.map((action) => `swb.reference.device-files.micropython.${action}`),
);
for (const [index, operation] of hostResult.operations.entries()) {
  const browser = browserResult.actions[index];
  assert.equal(operation.operationId, browser.operationId);
  assert.equal(operation.fingerprint, browser.fingerprint);
}
writeHostEvidenceReceipt(output, {
  ...provenance,
  runtimeDescriptor,
  archiveSha256: signed.archiveSha256,
  hostLogSha256: sha256(host),
  marketLogSha256: sha256(market),
  pairedHostSha256: sha256(hostReceipt),
  pairedBrowserSha256: sha256(browserReceipt),
  confirmedCommands: hostResult.confirmedCommands,
  writeBlocks: hostResult.writeBlocks,
});
