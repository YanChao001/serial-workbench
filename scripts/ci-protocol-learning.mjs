import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  hostEvidenceRunner,
  prepareHostEvidence,
  writeHostEvidenceReceipt,
} from "./ci-host-evidence.mjs";
import { prepareProtocolLearningFixture } from "./signed-market-fixture.mjs";

const { output, runtimeDescriptor, provenance } = prepareHostEvidence(
  "protocol-learning",
  "SWB_PROTOCOL_LEARNING_TARGET",
);
const sha256 = (data) => createHash("sha256").update(data).digest("hex");
const fixture = await prepareProtocolLearningFixture(output);
const env = {
  ...process.env,
  SWB_TEST_SIGNED_MARKET_PROTOCOL_LEARNING: fixture.archive,
  SWB_TEST_PROTOCOL_LEARNING_OUTPUT: join(output, "paired"),
};

const runSuite = hostEvidenceRunner(output, env);

const market = runSuite(
  "market-https",
  "marketplace_https",
  "market_https_installs_signed_protocol_learning_by_catalog_digest",
);
assert.equal(
  market.match(
    /^market_protocol_learning package_sha256=([a-f0-9]{64}) downloads=1 unsigned_source_downloads=0\s*$/m,
  )?.[1],
  fixture.archiveSha256,
);
const host = runSuite(
  "client-parity",
  "client_parity",
  "native_node_dynamic_protocol_learning",
  { passed: 4 },
);
assert.match(
  host,
  /native_node_dynamic_protocol_learning_does_not_provision_an_empty_profile \.\.\. ok/,
);
assert.match(
  host,
  /native_node_dynamic_protocol_learning_restarts_an_existing_profile \.\.\. ok/,
);
assert.equal(
  host.match(
    /^protocol_learning action=swb\.market\.protocol-learning\.infer archive=([a-f0-9]{64}) distinct=6 length_adjustment=6 checksum_tail_offset=1 drafts=6\s*$/m,
  )?.[1],
  fixture.archiveSha256,
);

let paired;
if (process.platform === "win32") {
  runSuite(
    "paired",
    "capture_api_host",
    "paired_browser_learns_from_a_sealed_replay_with_the_signed_host",
  );
  const browserReceipt = readFileSync(
    join(env.SWB_TEST_PROTOCOL_LEARNING_OUTPUT, "browser-receipt.json"),
  );
  const hostReceipt = readFileSync(
    join(env.SWB_TEST_PROTOCOL_LEARNING_OUTPUT, "host-receipt.json"),
  );
  const browserResult = JSON.parse(browserReceipt);
  const hostResult = JSON.parse(hostReceipt);
  assert.equal(hostResult.archiveSha256, fixture.archiveSha256);
  assert.equal(browserResult.sourceRevoked, true);
  assert.equal(browserResult.selectedSourceByte, "01");
  paired = {
    hostSha256: sha256(hostReceipt),
    browserSha256: sha256(browserReceipt),
  };
}
writeHostEvidenceReceipt(output, {
  ...provenance,
  runtimeDescriptor,
  archiveSha256: fixture.archiveSha256,
  hostLogSha256: sha256(host),
  marketLogSha256: sha256(market),
  freshWithoutPreset: true,
  oldInstallationRetained: true,
  paired,
});
