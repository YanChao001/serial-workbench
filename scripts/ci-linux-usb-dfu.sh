#!/usr/bin/env bash
set -euo pipefail

source scripts/ci-linux-deps.sh
source scripts/ci-linux-usb-fixture.sh
require_usb_fixture_runner
readonly mode=${1:-host}
if (( $# > 1 )) || [[ $mode != host && $mode != --desktop ]]; then
  echo 'Usage: bash scripts/ci-linux-usb-dfu.sh [--desktop]' >&2
  exit 2
fi

readonly kernel="$(uname -r)"
fixture_dir=$(mktemp -d "$RUNNER_TEMP/usb-dfu.XXXXXX")
readonly fixture_dir
if [[ $mode == --desktop ]]; then
  readonly receipt_dir="$PWD/artifacts/e2e/usb-dfu"
  readonly scope=native-desktop-usb-dfu
  readonly -a signer=("$PWD/src-tauri/target/e2e/x86_64-unknown-linux-gnu/debug/examples/sign_reference_dfu_util")
  export SWB_SIGNED_DFU_UTIL_ARCHIVE="$receipt_dir/signed-dfu-util.zip"
else
  readonly receipt_dir="$PWD/artifacts/runtime-preflight/usb-dfu"
  readonly scope=signed-host-usb-dfu
  readonly -a signer=(cargo run --locked --quiet -p serial-workbench-host --example sign_reference_dfu_util --)
  export SWB_SIGNED_DFU_UTIL_ARCHIVE="$fixture_dir/signed-dfu-util.zip"
fi
mkdir -p "$receipt_dir"
printf 'source=%s\nkernel=%s\nscope=%s\n' "$GITHUB_SHA" "$kernel" "$scope" > "$receipt_dir/source.txt"

readonly package=dfu-util_0.11-1_amd64.deb
readonly source_archive=dfu-util-0.11.tar.gz
curl --fail --location --silent --show-error --retry 2 --max-time 45 \
  "https://deb.debian.org/debian/pool/main/d/dfu-util/$package" --output "$fixture_dir/$package"
curl --fail --location --silent --show-error --retry 2 --max-time 45 \
  "https://dfu-util.sourceforge.net/releases/$source_archive" --output "$fixture_dir/$source_archive"
(
  cd "$fixture_dir"
  printf '%s  %s\n' \
    534bd27914f4b957f8533e4b8921736d81844de927822f4327e3a9c615bd3ee8 "$package" \
    b4b53ba21a82ef7e3d4c47df2952adf5fa494f499b6b0b57c58c5d04ae8ff19e "$source_archive" \
    | sha256sum --check --strict
  dpkg-deb --fsys-tarfile "$package" | tar -x ./usr/bin/dfu-util
  tar -xf "$source_archive" dfu-util-0.11/COPYING
)
export SWB_DFU_UTIL_LINUX_ELF="$fixture_dir/usr/bin/dfu-util"
export SWB_DFU_UTIL_COPYING="$fixture_dir/dfu-util-0.11/COPYING"
export SWB_SIGNED_DFU_UTIL_RECEIPT="$receipt_dir/reference-package.json"
if ldd "$SWB_DFU_UTIL_LINUX_ELF" | grep -F 'not found'; then
  prepare_linux_index
  timeout 300s "${ci_apt_command[@]}" install -y --no-install-recommends libusb-1.0-0
fi
"$SWB_DFU_UTIL_LINUX_ELF" --version | tee "$receipt_dir/dfu-util-version.txt"
pnpm exec esbuild packages/plugin-sdk/examples/reference-dfu-util/main.ts \
  --bundle --platform=node --format=esm --target=node26 --outfile="$fixture_dir/main.mjs"
(
  umask 077
  trap 'rm -f -- "$fixture_dir/test-seed"' EXIT
  head -c 32 /dev/urandom > "$fixture_dir/test-seed"
  "${signer[@]}" \
    "$fixture_dir/main.mjs" "$fixture_dir/test-seed" "$SWB_SIGNED_DFU_UTIL_ARCHIVE" \
    acceptance-dfu-util test-key > "$SWB_SIGNED_DFU_UTIL_RECEIPT"
)
cc -std=c11 -O2 -Wall -Wextra -Werror crates/host/tests/support/dummy_usb_dfu.c -o "$fixture_dir/dfu-peer"

start_dfu_peer() {
  local scenario=$1 flash=$2
  export SWB_DFU_ACCEPTANCE_MODE="$scenario"
  export SWB_DFU_ACCEPTANCE_FLASH="$flash"
  export SWB_DFU_ACCEPTANCE_TRACE="$receipt_dir/$scenario-usb-requests.log"
  start_usb_peer "$fixture_dir/dfu-peer" SWBDFUTEST001 "$flash" "$scenario" \
    "$SWB_DFU_ACCEPTANCE_TRACE" "$receipt_dir/$scenario-peer.log"
  export SWB_DFU_ACCEPTANCE_PATH="$usb_fixture_path"
  "$SWB_DFU_UTIL_LINUX_ELF" --list --device ,0483:df11 | tee "$receipt_dir/$scenario-initial-list.log"
  grep -F 'serial="SWBDFUTEST001"' "$receipt_dir/$scenario-initial-list.log"
}

prepare_usb_fixture "$fixture_dir" "$receipt_dir"
if [[ $mode == --desktop ]]; then
  start_dfu_peer write "$receipt_dir/dfu-flash.bin"
  run_usb_firmware_desktop "$receipt_dir/openbox.log"
  stop_usb_peer
  udevadm settle --timeout=10

  shopt -s nullglob
  receipts=(artifacts/e2e/signed-firmware-*/native-usb-dfu-workbench.json)
  if (( ${#receipts[@]} != 1 )); then
    echo 'Expected one native Linux USB DFU workbench receipt.' >&2
    exit 1
  fi
  node --input-type=module - "${receipts[0]}" "$receipt_dir/peer-evidence.json" <<'NODE'
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

const receipt = JSON.parse(readFileSync(process.argv[2], "utf8"));
const signing = JSON.parse(readFileSync(process.env.SWB_SIGNED_DFU_UTIL_RECEIPT, "utf8"));
const sha256 = (data) => createHash("sha256").update(data).digest("hex");
const sectorBytes = 16 * 1024;
const eraseEnd = 2 * sectorBytes;
const image = Buffer.from(Array.from({ length: sectorBytes + 3 }, (_, index) => index % 251));
const flash = readFileSync(process.env.SWB_DFU_ACCEPTANCE_FLASH);
assert.equal(flash.length, 1024 * 1024);
assert.deepEqual(flash.subarray(0, image.length), image);
assert.ok(flash.subarray(image.length, eraseEnd).every((byte) => byte === 0xff));
assert.ok(flash.subarray(eraseEnd).every((byte) => byte === 0x5a));

const transferBytes = 1024;
const frames = (operation) =>
  Array.from({ length: Math.ceil(image.length / transferBytes) }, (_, index) => {
    const offset = index * transferBytes;
    return `${operation} ${offset} ${Math.min(transferBytes, image.length - offset)}`;
  });
const writes = frames("write");
const reads = frames("read");
const trace = readFileSync(process.env.SWB_DFU_ACCEPTANCE_TRACE);
assert.deepEqual(trace.toString("utf8").trimEnd().split("\n"), [
  `erase 0 ${sectorBytes}`,
  `erase ${sectorBytes} ${sectorBytes}`,
  ...writes,
  ...reads,
]);

const firmwareSha256 = sha256(image);
assert.equal(receipt.platform, "linux");
assert.equal(receipt.mode, "write");
assert.equal(receipt.archiveSha256, signing.archiveSha256);
assert.equal(receipt.archiveSha256, sha256(readFileSync(process.env.SWB_SIGNED_DFU_UTIL_ARCHIVE)));
assert.equal(receipt.usbSerial, "SWBDFUTEST001");
assert.equal(receipt.position, process.env.SWB_DFU_ACCEPTANCE_PATH);
assert.equal(receipt.range, "[0x08000000, 0x08008000)");
for (const picker of [receipt.installation.installed.picker, receipt.verifiedPicker]) {
  assert.equal(picker.input, "gtk-file-list");
  assert.equal(picker.confirmation, "open-button");
  assert.equal(picker.returnedFocus, true);
}
assert.equal(receipt.firmwareBytes, image.length);
assert.equal(receipt.firmwareSha256, firmwareSha256);
assert.equal(receipt.operation.actionId, "usb.dfuFlash");
assert.equal(receipt.operation.state, "succeeded");
assert.equal(receipt.operation.executionMode, "independent");
assert.equal(receipt.peer.usbReadbackObserved, true);

writeFileSync(process.argv[3], JSON.stringify({
  position: receipt.position,
  usbSerial: receipt.usbSerial,
  archiveSha256: receipt.archiveSha256,
  firmwareBytes: image.length,
  firmwareSha256,
  flashSha256: sha256(flash),
  traceSha256: sha256(trace),
  erasedSectors: 2,
  sectorBytes,
  writeFrames: writes.length,
  readbackFrames: reads.length,
  erasedTailVerified: true,
  unchangedFlashVerified: true,
}, null, 2) + "\n", { flag: "wx" });
console.log(`Linux USB DFU workbench verified ${image.length} bytes against the independent Flash and USB trace.`);
NODE
  exit 0
fi

cargo test --locked -p serial-workbench-host --test tool_handoff --no-run
cargo test --locked -p serial-workbench-host --test linux_tool_owner -- --test-threads=1 \
  | tee "$receipt_dir/linux-tool-owner.log"
grep -F 'test result: ok. 10 passed; 0 failed' "$receipt_dir/linux-tool-owner.log"

for scenario in write corrupt cancel; do
  start_dfu_peer "$scenario" "$fixture_dir/$scenario.flash"
  timeout 90s cargo test --locked -p serial-workbench-host --test tool_handoff \
    usb_dfu_peer::signed_dfu_util_uses_the_linux_usb_device -- --ignored --exact --nocapture --test-threads=1 \
    2>&1 | tee "$receipt_dir/$scenario-host.log"
  grep -F 'test result: ok. 1 passed; 0 failed' "$receipt_dir/$scenario-host.log"
  stop_usb_peer
  udevadm settle --timeout=10
done
