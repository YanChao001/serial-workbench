import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { prepareProtocolLearningFixture } from "./signed-market-fixture.mjs";

const root = resolve(import.meta.dirname, "..");
const runtime = process.env.SWB_NODE_RUNTIME_TEST_ROOT;
const target = process.env.SWB_PROTOCOL_LEARNING_TARGET;
assert.ok(
  isAbsolute(runtime ?? ""),
  "Set SWB_NODE_RUNTIME_TEST_ROOT to the installed runtime directory",
);
assert.ok(target, "Set SWB_PROTOCOL_LEARNING_TARGET to the Rust target triple");
const git = (...args) =>
  execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
const candidate = git("rev-parse", "HEAD");
const cleanTrackedTree = git("status", "--porcelain", "-uno") === "";
if (process.env.GITHUB_ACTIONS === "true") {
  assert.equal(candidate, process.env.GITHUB_SHA);
  assert.ok(cleanTrackedTree, "The candidate must have a clean tracked tree");
}
const sha256 = (data) => createHash("sha256").update(data).digest("hex");
const runtimeFile =
  process.platform === "darwin" ? "node-image.json" : "node-release.json";
const runtimeDescriptorSha256 = sha256(
  readFileSync(join(runtime, "runtime", runtimeFile)),
);
const artifacts = join(root, "artifacts", "protocol-learning");
mkdirSync(artifacts, { recursive: true });
const output = mkdtempSync(join(artifacts, "host-"));
const fixture = await prepareProtocolLearningFixture(output);
const env = {
  ...process.env,
  SWB_TEST_SIGNED_MARKET_PROTOCOL_LEARNING: fixture.archive,
  SWB_TEST_PROTOCOL_LEARNING_OUTPUT: join(output, "paired"),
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
);
assert.match(host, /^test result: ok\. 4 passed;/m);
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
  const log = runSuite(
    "paired",
    "capture_api_host",
    "paired_browser_learns_from_a_sealed_replay_with_the_signed_host",
  );
  assert.match(log, /^test result: ok\. 1 passed;/m);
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
writeFileSync(
  join(output, "receipt.json"),
  JSON.stringify(
    {
      candidate,
      target,
      cleanTrackedTree,
      runtimeDescriptor: runtimeFile,
      runtimeDescriptorSha256,
      archiveSha256: fixture.archiveSha256,
      hostLogSha256: sha256(host),
      marketLogSha256: sha256(market),
      freshWithoutPreset: true,
      oldInstallationRetained: true,
      paired,
    },
    null,
    2,
  ) + "\n",
);
