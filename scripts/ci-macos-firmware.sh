#!/usr/bin/env bash
set -euo pipefail

if [[ ${GITHUB_ACTIONS:-} != true || ${RUNNER_ENVIRONMENT:-} != github-hosted || ${RUNNER_OS:-} != macOS || $EUID == 0 ]]; then
  echo 'Use the ordinary-user isolated macOS workbench runner.' >&2
  exit 2
fi
case "${SWB_E2E_FIXTURE_TARGET:-}" in
  aarch64-apple-darwin|x86_64-apple-darwin) ;;
  *) echo 'A native macOS target is required.' >&2; exit 2 ;;
esac
export RUNTIME_TARGET="$SWB_E2E_FIXTURE_TARGET"
CARGO_TARGET_DIR="$PWD/src-tauri/target/e2e" cargo clippy --locked -p serial-workbench-host --features firmware-e2e --target "$RUNTIME_TARGET" --example macos_firmware_peer -- -D warnings
CARGO_TARGET_DIR="$PWD/src-tauri/target/e2e" cargo test --locked -p serial-workbench-host --features firmware-e2e --target "$RUNTIME_TARGET" --example macos_firmware_peer -- --nocapture
bash scripts/ci-macos-avrdude.sh --desktop
bash scripts/ci-macos-bossac.sh --desktop
bash scripts/ci-macos-esptool-extension.sh --desktop
readonly esp_report="$PWD/artifacts/e2e/macos-esptool"
emulator=$(mktemp -d "${RUNNER_TEMP:?}/swb-esp32-qemu.XXXXXX")
DEVELOPER_DIR="/Applications/Xcode_16.4.app/Contents/Developer" \
  bash scripts/ci-prepare-macos-esp32-qemu.sh "$emulator" "$esp_report"
export SWB_ESP32_QEMU_STUB="$emulator/qemu/bin/qemu-system-xtensa"
export SWB_SIGNED_ESPTOOL_ARCHIVE="$esp_report/signed-esptool.zip"
export SWB_SIGNED_ESPTOOL_RECEIPT="$esp_report/signing.json"
export SWB_SIGNED_AVRDUDE_ARCHIVE="$PWD/artifacts/e2e/macos-avrdude/signed-avrdude.zip"
export SWB_SIGNED_AVRDUDE_RECEIPT="$PWD/artifacts/e2e/macos-avrdude/signing.json"
export SWB_SIGNED_BOSSAC_ARCHIVE="$PWD/artifacts/e2e/macos-bossac/signed-bossac.zip"
export SWB_SIGNED_BOSSAC_RECEIPT="$PWD/artifacts/e2e/macos-bossac/signing.json"
export SWB_E2E_MACOS_NATIVE_PICKERS=1 LC_ALL=en_US.UTF-8
pnpm test:e2e --interactive --skip-build --firmware

node --input-type=module <<'NODE'
import assert from "node:assert/strict";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { e2eSourceIdentity } from "./e2e/build.mjs";
import { readFirmwarePeerEvent, readFirmwarePeerStopped } from "./e2e/firmware-peer.mjs";
import { fileSha256 } from "./scripts/artifact-lib.mjs";
const read = (path) => JSON.parse(readFileSync(path, "utf8"));
const base = "artifacts/e2e";
const directories = readdirSync(base).filter((name) => name.startsWith("signed-firmware-"));
assert.equal(directories.length, 1);
const directory = join(base, directories[0]);
const candidate = read(join(directory, "candidate.json"));
const inputs = read(join(directory, "firmware-inputs.json"));
const receipt = read(join(directory, "native-firmware-lifecycle.json"));
assert.equal(candidate.target, process.env.RUNTIME_TARGET);
assert.equal(candidate.source, e2eSourceIdentity());
assert.equal(receipt.desktop, candidate.sha256);
assert.equal(receipt.host, candidate.components.find((item) => item.name === "serial-workbench-host").sha256);
assert.equal(receipt.peer, fileSha256(inputs.peer));
const modes = ["success", "failure", "cancel"];
const cases = { avrdude: modes, bossac: modes, esptool: ["success"] };
const tools = Object.keys(cases);
assert.equal(new Set(tools.map((tool) => inputs[tool].approval.publicKeySha256)).size, tools.length);
const keys = tools.flatMap((tool) => cases[tool].map((mode) => `${tool}-${mode}`));
assert.deepEqual(Object.keys(receipt.receipts).sort(), keys.sort());
let owner;
for (const tool of tools) {
  const image = readFileSync(join(directory, `firmware-${tool}.bin`));
  assert.equal(fileSha256(join(directory, `firmware-${tool}.bin`)), inputs[tool].inputSha256);
  assert.equal(fileSha256(process.env[`SWB_SIGNED_${tool.toUpperCase()}_ARCHIVE`]), inputs[tool].archiveSha256);
  for (const mode of cases[tool]) {
    const job = `${tool}-${mode}`;
    const observed = receipt.receipts[job];
    const written = readFirmwarePeerEvent(inputs.peerDirectory, job, "written");
    const returned = readFirmwarePeerEvent(inputs.peerDirectory, job, "returned");
    const expected = image.subarray(0, mode === "cancel" ? inputs[tool].pageSize : image.length).toString("hex");
    assert.equal(written.hex, expected);
    assert.equal(written.eraseEnd, inputs[tool].eraseEnd);
    assert.equal(observed.bytes, expected);
    assert.equal(observed.archiveSha256, inputs[tool].archiveSha256);
    assert.equal(observed.portReturned, true);
    if (tool === "esptool") {
      assert.equal(written.eraseStart, inputs[tool].eraseStart);
      assert.equal(observed.eraseStart, written.eraseStart);
      assert.equal(observed.eraseEnd, written.eraseEnd);
      assert.equal(observed.payload, returned.payload);
      assert.equal(observed.response, returned.response);
      assert.equal(observed.resumed.sent.acceptedTxRows, 1);
      assert.equal(observed.resumed.sent.rxRows, 0);
      assert.equal(observed.resumed.received.txRows, 0);
      assert.equal(observed.resumed.received.rxRows, 1);
      const flash = Buffer.alloc(4 * 1024 * 1024, 0x5a);
      flash.fill(0xff, written.eraseStart, written.eraseEnd);
      image.copy(flash, written.eraseStart);
      assert.ok(readFileSync(join(inputs.peerDirectory, job, "flash.bin")).equals(flash), "Unexpected ESP32 Flash readback");
    } else {
      assert.equal(observed.resumed.acceptedTxRows, 1);
      assert.equal(observed.resumed.rxRows, 1);
    }
    assert.equal(observed.after.sessionId, observed.before.sessionId);
    assert.equal(BigInt(observed.after.sessionEpoch), BigInt(observed.before.sessionEpoch) + 1n);
    const operation = observed.operation;
    assert.equal(operation.state, mode === "cancel" ? "cancelled" : mode === "failure" ? "failed" : "succeeded");
    assert.equal(operation.executionMode, "independent");
    assert.equal(operation.result.kind, "tool_handoff");
    const handoff = operation.result.value;
    assert.equal(handoff.ownershipUnconfirmed, false);
    assert.equal(handoff.recipe.archiveSha256, inputs[tool].archiveSha256);
    assert.equal(handoff.recipe.packageId, inputs[tool].packageId);
    assert.equal(handoff.recipe.processStarted, true);
    assert.equal(handoff.recipe.firmwareSha256, inputs[tool].inputSha256);
    assert.equal(handoff.recipe.byteLength, image.length);
    assert.equal(handoff.recipe.offset, inputs[tool].eraseStart ?? 0);
    assert.equal(handoff.recipe.eraseStart, inputs[tool].eraseStart ?? 0);
    assert.equal(handoff.recipe.eraseEnd, inputs[tool].eraseEnd);
    assert.equal(handoff.recipe.writeVerified, mode === "success");
    assert.equal(handoff.recipe.reopenErrorCode, undefined);
    assert.equal(handoff.reopened.sessionId, observed.after.sessionId);
    assert.equal(handoff.reopened.sessionEpoch, observed.after.sessionEpoch);
    assert.equal(observed.picker.action, "Open");
    assert.equal(observed.picker.returnedFocus, true);
    assert.equal(observed.picker.owner, observed.picker.applicationPid);
    assert.ok(observed.picker.owner > 1);
    owner ??= observed.picker.owner;
    assert.equal(observed.picker.owner, owner);
  }
}
readFirmwarePeerStopped(inputs.peerDirectory, inputs.peerPid);
writeFileSync(join(directory, "native-firmware-summary.json"), JSON.stringify({
  candidate: process.env.GITHUB_SHA, source: candidate.source, target: candidate.target,
  desktop: receipt.desktop, host: receipt.host, peer: receipt.peer,
  cases: keys, nativeChooserOwner: owner, controlClosed: true,
}, null, 2) + "\n", { flag: "wx" });
console.log(`macos_firmware_workbench=passed cases=${keys.length} native_chooser=true control_closed=true`);
NODE
