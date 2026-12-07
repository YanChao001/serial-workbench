import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { prepareCalibrationFixture } from "./signed-market-fixture.mjs";

const root = resolve(import.meta.dirname, "..");
const runtime = process.env.SWB_NODE_RUNTIME_TEST_ROOT;
const target = process.env.SWB_CALIBRATION_TARGET;
assert.ok(
  isAbsolute(runtime ?? ""),
  "Set SWB_NODE_RUNTIME_TEST_ROOT to the installed runtime directory",
);
assert.ok(target, "Set SWB_CALIBRATION_TARGET to the Rust target triple");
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

const artifacts = join(root, "artifacts", "calibration");
mkdirSync(artifacts, { recursive: true });
const output = mkdtempSync(join(artifacts, "host-"));
const fixture = await prepareCalibrationFixture(output);
const env = {
  ...process.env,
  SWB_TEST_SIGNED_MARKET_CALIBRATION: fixture.archive,
};

function runTest(name, testBinary, selector) {
  const result = spawnSync(
    "cargo",
    [
      "test",
      "--locked",
      "-p",
      "serial-workbench-host",
      "--test",
      testBinary,
      selector,
      "--",
      "--ignored",
      "--test-threads=1",
      "--nocapture",
    ],
    { cwd: root, env, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
  );
  const log = `${result.stdout ?? ""}\n${result.stderr ?? ""}`;
  writeFileSync(join(output, `${name}.log`), log);
  process.stdout.write(log);
  assert.equal(result.status, 0, result.error?.message ?? `${name} failed`);
  assert.match(log, /^test result: ok\. 1 passed;/m);
  return log;
}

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

writeFileSync(
  join(output, "receipt.json"),
  `${JSON.stringify(
    {
      candidate,
      cleanTrackedTree,
      target,
      runtimeDescriptorSha256,
      archiveSha256: fixture.archiveSha256,
      checks: ["market-https", "client-parity", "bundled-fields"],
    },
    null,
    2,
  )}\n`,
);
