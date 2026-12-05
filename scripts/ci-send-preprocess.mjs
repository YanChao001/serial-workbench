import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { prepareSendPreprocessFixture } from "./send-preprocess-fixture.mjs";

const root = resolve(import.meta.dirname, "..");
const testName =
  "install::preprocess::market_https_installs_preprocessing_and_delivers_authenticated_serial_bytes";
const runtime = process.env.SWB_NODE_RUNTIME_TEST_ROOT;
const target = process.env.SWB_SEND_PREPROCESS_TARGET;
assert.ok(
  runtime && isAbsolute(runtime),
  "Set SWB_NODE_RUNTIME_TEST_ROOT to the installed runtime directory",
);
assert.ok(target, "Set SWB_SEND_PREPROCESS_TARGET to the Rust target triple");
const descriptorName =
  process.platform === "darwin" ? "node-image.json" : "node-release.json";
const descriptor = readFileSync(join(runtime, "runtime", descriptorName));
const git = (...args) =>
  execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
const candidate = git("rev-parse", "HEAD");
const cleanTrackedTree = git("status", "--porcelain", "-uno") === "";
if (process.env.GITHUB_ACTIONS === "true") {
  assert.equal(candidate, process.env.GITHUB_SHA);
  assert.ok(cleanTrackedTree, "The candidate must have a clean tracked tree");
}

const directories = join(root, "artifacts", "send-preprocess");
mkdirSync(directories, { recursive: true });
const output = mkdtempSync(join(directories, "host-"));
console.log(`Send preprocessing Host evidence directory: ${output}`);
const fixture = await prepareSendPreprocessFixture(output, {
  withStager: true,
});
const result = spawnSync(
  "cargo",
  [
    "test",
    "--locked",
    "-p",
    "serial-workbench-host",
    "--test",
    "marketplace_https",
    "--",
    testName,
    "--exact",
    "--ignored",
    "--nocapture",
  ],
  {
    cwd: root,
    env: {
      ...process.env,
      SWB_TEST_SEND_PREPROCESS_ARCHIVE: fixture.archive,
      SWB_TEST_MARKET_STAGE_TOOL: fixture.stageTool,
    },
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  },
);
const log = `${result.stdout ?? ""}${result.stderr ?? ""}`;
writeFileSync(join(output, "market-https.log"), log);
process.stdout.write(log);
assert.equal(
  result.status,
  0,
  result.error?.message ?? "The Host acceptance test failed",
);
assert.match(log, /^test result: ok\. 1 passed;/m);
const observed = log.match(
  /^market_preprocess package_sha256=([a-f0-9]{64}) compressed_hex=789c6370fc0f0001840141 invalid_key_tx=0 query_only_tx=0 tx=450 rx=450 peer_restored=0041ff\s*$/m,
);
assert.equal(
  observed?.[1],
  fixture.archiveSha256,
  "The installed archive and authenticated byte evidence must match the fixture",
);
const sha256 = (data) => createHash("sha256").update(data).digest("hex");
writeFileSync(
  join(output, "receipt.json"),
  `${JSON.stringify(
    {
      candidate,
      target,
      cleanTrackedTree,
      runtimeDescriptor: descriptorName,
      runtimeDescriptorSha256: sha256(descriptor),
      archiveSha256: fixture.archiveSha256,
      logSha256: sha256(log),
      invalidKeyTx: 0,
      queryOnlyTx: 0,
      tx: 450,
      rx: 450,
      restoredHex: "0041FF",
    },
    null,
    2,
  )}\n`,
);
