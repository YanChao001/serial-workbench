import assert from "node:assert/strict";
import {
  hostEvidenceRunner,
  prepareHostEvidence,
  writeHostEvidenceReceipt,
} from "./ci-host-evidence.mjs";
import { prepareCalibrationFixture } from "./signed-market-fixture.mjs";

const { output, provenance } = prepareHostEvidence(
  "calibration",
  "SWB_CALIBRATION_TARGET",
);
const fixture = await prepareCalibrationFixture(output);
const env = {
  ...process.env,
  SWB_TEST_SIGNED_MARKET_CALIBRATION: fixture.archive,
};

const runTest = hostEvidenceRunner(output, env);

const market = runTest(
  "market-https",
  "marketplace_https",
  "market_https_installs_signed_calibration_by_catalog_digest",
);
assert.equal(
  market.match(
    /^market_calibration package_sha256=([a-f0-9]{64}) downloads=1 unapproved_downloads=0\s*$/m,
  )?.[1],
  fixture.archiveSha256,
);
const host = runTest(
  "client-parity",
  "client_parity",
  "native_node_market_calibration_preserves_codes_revision_and_residuals",
);
assert.equal(
  host.match(
    /^market_calibration_host package_sha256=([a-f0-9]{64}) revision=probe-reference-3 result_preserves_raw_and_residual=true\s*$/m,
  )?.[1],
  fixture.archiveSha256,
);
runTest(
  "bundled-fields",
  "capture_api_host",
  "bundled_polynomial_calibration_uses_exact_codes_and_reports_the_signed_revision",
);

writeHostEvidenceReceipt(output, {
  ...provenance,
  archiveSha256: fixture.archiveSha256,
  checks: ["market-https", "client-parity", "bundled-fields"],
});
