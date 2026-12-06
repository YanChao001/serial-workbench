import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { prepareDeviceFilesFixture } from "./signed-market-fixture.mjs";

const root = resolve(import.meta.dirname, "..");
const target = process.env.SWB_DEVICE_FILES_TARGET;
const runtime = process.env.SWB_NODE_RUNTIME_TEST_ROOT;
assert.ok(target, "Set SWB_DEVICE_FILES_TARGET to the Rust target triple");
assert.ok(isAbsolute(runtime ?? ""), "Set SWB_NODE_RUNTIME_TEST_ROOT");
const git = (...args) =>
  execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
const candidate = git("rev-parse", "HEAD");
const cleanTrackedTree = git("status", "--porcelain", "-uno") === "";
if (process.env.GITHUB_ACTIONS === "true") {
  assert.equal(candidate, process.env.GITHUB_SHA);
  assert.ok(cleanTrackedTree, "The candidate must have a clean tracked tree");
}
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const runtimeDescriptor =
  process.platform === "darwin" ? "node-image.json" : "node-release.json";
const runtimeDescriptorSha256 = sha256(
  readFileSync(join(runtime, "runtime", runtimeDescriptor)),
);
const artifacts = join(root, "artifacts", "device-files");
mkdirSync(artifacts, { recursive: true });
const output = mkdtempSync(join(artifacts, "host-"));
const signed = await prepareDeviceFilesFixture(output);
const paired = join(output, "paired");
const env = {
  ...process.env,
  SWB_TEST_SIGNED_MARKET_DEVICE_FILES: signed.archive,
  SWB_TEST_DEVICE_FILES_BROWSER_OUTPUT: paired,
};

function runSuite(name, binary, selector) {
  const child = spawnSync(
    "cargo",
    [
      "test",
      "--locked",
      "-p",
      "serial-workbench-host",
      "--test",
      binary,
      selector,
      "--",
      "--ignored",
      "--test-threads=1",
      "--nocapture",
    ],
    { cwd: root, env, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
  );
  const log = `${child.stdout ?? ""}\n${child.stderr ?? ""}`;
  writeFileSync(join(output, `${name}.log`), log);
  process.stdout.write(log);
  assert.equal(child.status, 0, child.error?.message ?? `${name} failed`);
  return log;
}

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
const host = runSuite("client-parity", "client_parity", "micropython");
assert.match(host, /^test result: ok\. 2 passed;/m);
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
writeFileSync(
  join(output, "receipt.json"),
  JSON.stringify(
    {
      candidate,
      target,
      cleanTrackedTree,
      runtimeDescriptor,
      runtimeDescriptorSha256,
      archiveSha256: signed.archiveSha256,
      hostLogSha256: sha256(host),
      marketLogSha256: sha256(market),
      pairedHostSha256: sha256(hostReceipt),
      pairedBrowserSha256: sha256(browserReceipt),
      confirmedCommands: hostResult.confirmedCommands,
      writeBlocks: hostResult.writeBlocks,
    },
    null,
    2,
  ) + "\n",
);
