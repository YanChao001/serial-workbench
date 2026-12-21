import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileSha256 } from "../scripts/artifact-lib.mjs";
import {
  readInstalledPairing,
  programDigests,
} from "../scripts/installed-pairing.mjs";
import { installedNotices } from "../scripts/license-inventory.mjs";
import { readHostCandidate } from "../scripts/ci-host-evidence.mjs";
import { readE2EBuildReceipt, root } from "./build.mjs";
import { spawnOwned, stopOwned, waitOwned } from "./process.mjs";

const [target, outputArg, mode, ...extra] = process.argv.slice(2);
const installed = mode === "--installed";
assert.ok(
  target &&
    outputArg &&
    (installed
      ? extra.length === 3
      : (mode === undefined || mode === "--verify-native") &&
        extra.length === 0),
  "Usage: node e2e/paired-workbench-acceptance.mjs <native Rust target> <evidence directory> [--verify-native | --installed <resources> <installer> <desktop-notices.json>]",
);
const source = readHostCandidate({ root });
const [resources, installer, notices] = extra;
const readInstallation = () =>
  readInstalledPairing({
    resources,
    installer,
    notices,
    target,
    source,
    // 跨机配对没有构建机的 dist。用当前安装副本复算，再与原构建收据逐项核对。
    checkedFiles: installedNotices(
      root,
      resources,
      target,
      join(resources, "browser-workbench"),
    ),
  });
const build = installed
  ? readInstallation()
  : readE2EBuildReceipt(root, { withNodeRuntime: true });
const nativeTarget = execFileSync("rustc", ["-vV"], { encoding: "utf8" }).match(
  /^host: ([\w-]+)\r?$/m,
)?.[1];
assert.equal(nativeTarget, target, "Run this acceptance on the native target");
assert.equal(build.target, nativeTarget);
assert.equal(process.arch, target.startsWith("aarch64-") ? "arm64" : "x64");

const components = Object.fromEntries(
  build.components.map((component) => [component.name, component]),
);
const assets = installed ? build.assets : join(root, "dist");
const output = resolve(outputArg);
const paired = join(output, "paired");
const pairedReceiptPath = join(paired, "receipt.json");

function writeEvidence(name, value) {
  writeFileSync(join(output, name), `${JSON.stringify(value, null, 2)}\n`, {
    flag: "wx",
  });
}

const componentDigests = programDigests(build.components);

function verifyColors(colors) {
  assert.equal(BigInt(colors.revision), BigInt(colors.previous) + 1n);
  assert.deepEqual(colors.exported, {
    format: "serial-workbench.colors",
    version: 1,
    theme: "dark",
    accent: "#33AADD",
  });
}

function verifyNativeReceipt() {
  assert.equal(
    process.platform,
    "win32",
    "This native check covers Windows desktop",
  );
  const pairedCandidate = JSON.parse(
    readFileSync(join(output, "candidate.json"), "utf8"),
  );
  assert.equal(
    pairedCandidate.installation,
    undefined,
    "native verification requires an E2E build",
  );
  assert.equal(pairedCandidate.candidate, source.candidate);
  assert.equal(pairedCandidate.buildSource, build.source);
  assert.equal(pairedCandidate.desktopSha256, build.sha256);
  assert.equal(pairedCandidate.target, target);
  assert.deepEqual(pairedCandidate.components, componentDigests);
  assert.equal(
    pairedCandidate.pairedReceiptSha256,
    fileSha256(pairedReceiptPath),
  );

  const artifacts = join(root, "artifacts/e2e");
  const candidates = readdirSync(artifacts)
    .filter((name) => name.startsWith("browser-takeover-"))
    .map((name) => join(artifacts, name))
    .filter(
      (directory) =>
        existsSync(join(directory, "candidate.json")) &&
        existsSync(join(directory, "browser-takeover", "receipt.json")),
    );
  assert.equal(
    candidates.length,
    1,
    "Expected one completed native pairing run",
  );
  const [directory] = candidates;
  const nativeBuild = JSON.parse(
    readFileSync(join(directory, "candidate.json"), "utf8"),
  );
  assert.equal(nativeBuild.target, target);
  assert.equal(nativeBuild.source, build.source);
  assert.equal(nativeBuild.sha256, build.sha256);
  assert.deepEqual(nativeBuild.components, build.components);

  const path = join(directory, "browser-takeover", "receipt.json");
  const native = JSON.parse(readFileSync(path, "utf8"));
  for (const check of [
    "pairedFromNativeSettings",
    "nativeApprovalRevokedSelectedMcpOnly",
    "browserObservedTakeoverTerminal",
    "browserRevokedWhileSerialSessionRemainedOpen",
  ]) {
    assert.equal(native[check], true, check);
  }
  verifyColors(native.colorScheme);
  assert.equal(native.desktopAccent, "rose");
  assert.equal(
    BigInt(native.desktopRevision),
    BigInt(native.colorScheme.revision) + 1n,
  );
  writeEvidence("native.json", {
    ...source,
    target,
    buildSource: build.source,
    desktopSha256: build.sha256,
    nativeReceiptSha256: fileSha256(path),
    receipt: native,
  });
  console.log(
    `Verified Windows desktop pairing receipt at ${source.candidate}`,
  );
}

if (mode === "--verify-native") {
  verifyNativeReceipt();
  process.exit(0);
}

function hashAssetTree(path, hash) {
  for (const name of readdirSync(join(assets, path)).sort()) {
    const relative = path ? `${path}/${name}` : name;
    const entry = lstatSync(join(assets, relative));
    if (entry.isDirectory()) hashAssetTree(relative, hash);
    else {
      assert.ok(entry.isFile(), `Unexpected browser asset: ${relative}`);
      hash.update(`${relative}\0${fileSha256(join(assets, relative))}\n`);
    }
  }
  return hash;
}

const workbenchAssetsSha256 = hashAssetTree("", createHash("sha256")).digest(
  "hex",
);
mkdirSync(dirname(output), { recursive: true });
mkdirSync(output);
const controller = new AbortController();
const interrupt = () =>
  controller.abort(new Error("Paired workbench acceptance interrupted"));
process.once("SIGINT", interrupt);
process.once("SIGTERM", interrupt);
const suite = spawnOwned(
  process.execPath,
  [
    "e2e/paired-browser.mjs",
    components["serial-workbench-host"].path,
    components["serial-workbench-cli"].path,
    assets,
    paired,
    components["serial-workbench-mcp"].path,
    "--manual-recording",
  ],
  { cwd: root, logPath: join(output, "paired-browser.log") },
);
try {
  await waitOwned(
    suite,
    AbortSignal.any([controller.signal, AbortSignal.timeout(8 * 60 * 1000)]),
  );
} finally {
  try {
    await stopOwned(suite);
  } finally {
    process.removeListener("SIGINT", interrupt);
    process.removeListener("SIGTERM", interrupt);
  }
}

const receipt = JSON.parse(readFileSync(pairedReceiptPath, "utf8"));
assert.equal(receipt.hostExit, 0);
const recording = receipt.manualRecording;
assert.equal(recording?.cancelledPreviewTxCount, 0);
assert.equal(recording.originalWrites, 2);
assert.equal(recording.replayedWrites, 2);
assert.equal(recording.unexpectedRetryWrites, 0);
assert.equal(recording.savedContainsOnlyReferences, true);
assert.equal(recording.reboundAsExpected, true);
const range = recording.recordedFileRange;
assert.equal(range.previewTxCount, 0);
assert.equal(range.previewUploadFrameCount, 0);
assert.equal(range.reopenedDownloadedDefinition, true);
assert.deepEqual(range.replayedChunkBytes, [1, 256, 256, 256, 256, 256, 1]);
verifyColors(receipt.colorScheme);
assert.equal(typeof receipt.temporaryDirectoryHadAlias, "boolean");
for (const check of [
  "rejectedInvalidTicket",
  "consumedTicketRejectedInAnotherBrowser",
  "browserAttachedToCliHost",
  "cliObservedWorkspaceSavedByBrowser",
  "cliObservedSettingsSavedByBrowser",
  "virtualEchoRxBeforeAndAfterReload",
  "sessionEpochPreserved",
]) {
  assert.equal(receipt[check], true, check);
}
for (const check of ["observedBeforeDisconnect", "observedAfterReconnect"]) {
  assert.equal(receipt.liveSharedSettings?.[check], true, check);
}
const { connectedRevision, missedRevision, observedAfterRecoveryRevision } =
  receipt.liveSharedSettings;
assert.ok(BigInt(missedRevision) > BigInt(connectedRevision));
assert.equal(observedAfterRecoveryRevision, missedRevision);
for (const check of [
  "sameHost",
  "sameActor",
  "sameSession",
  "restoredRawEcho",
  "retainedDocument",
]) {
  assert.equal(receipt.transportRecovery?.[check], true, check);
}
const { closedSockets } = receipt.transportRecovery;
assert.ok(Number.isInteger(closedSockets) && closedSockets >= 2);
for (const check of [
  "boundWindowOnly",
  "repeatedQueryDidNotNavigate",
  "otherClientDidNotNavigate",
  "manualDraftPreserved",
  "selectedWindowOpenedDeclaredToolAfterEditing",
  "pendingActivitiesRevealedInStartOrder",
  "repeatedQueryDidNotReopenTool",
  "pausedMcpStillEchoed",
  "requesterDisconnectClearedPendingWithoutRevokingMcp",
  "remainingWindowReadSameSession",
]) {
  assert.equal(receipt.mcpFollow?.[check], true, check);
}
const { rawParity, mcpFollow } = receipt;
assert.equal(mcpFollow.target.hostId, rawParity.hostId);
assert.equal(mcpFollow.target.id, rawParity.sessionId);
assert.equal(mcpFollow.target.sessionEpoch, rawParity.sessionEpoch);
assert.ok(
  rawParity.events.some(({ kind, bytes }) => kind === "rx" && bytes > 0),
);
assert.ok(
  rawParity.events.some(({ kind, bytes }) => kind === "tx" && bytes > 0),
);
assert.deepEqual(readHostCandidate({ root }), source);
assert.equal(
  hashAssetTree("", createHash("sha256")).digest("hex"),
  workbenchAssetsSha256,
);

if (installed)
  assert.deepEqual(
    readInstallation(),
    build,
    "installation changed during pairing",
  );

writeEvidence("candidate.json", {
  ...source,
  target,
  architecture: process.arch,
  components: componentDigests,
  ...(installed
    ? { installation: build.installation }
    : {
        buildSource: build.source,
        desktopSha256: build.sha256,
        nodeRuntimeSha256: createHash("sha256")
          .update(JSON.stringify(build.nodeRuntime))
          .digest("hex"),
      }),
  workbenchAssetsSha256,
  pairedReceiptSha256: fileSha256(pairedReceiptPath),
});
console.log(`Verified paired workbench on ${target} at ${source.candidate}`);
