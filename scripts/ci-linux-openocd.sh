#!/usr/bin/env bash
set -euo pipefail

if [[ ${GITHUB_ACTIONS:-} != true || ${RUNNER_ENVIRONMENT:-} != github-hosted || ${RUNNER_OS:-} != Linux || $EUID == 0 || $(uname -m) != x86_64 ]] || ! grep -Fxq 'VERSION_ID="22.04"' /etc/os-release; then
  echo 'OpenOCD reproducibility requires an unprivileged job on a disposable Ubuntu 22.04 x64 GitHub-hosted VM.' >&2
  exit 2
fi

readonly mode=${1:-host}
if (( $# > 1 )) || [[ $mode != host && $mode != --desktop ]]; then
  echo 'Usage: bash scripts/ci-linux-openocd.sh [--desktop]' >&2
  exit 2
fi

source scripts/ci-linux-deps.sh
readonly -a packages=(gcc-11 binutils make bzip2 pkg-config libusb-1.0-0-dev)
fixture_dir=$(mktemp -d "$RUNNER_TEMP/openocd.XXXXXX")
if [[ $mode == --desktop ]]; then
  readonly receipt_dir="$PWD/artifacts/e2e/openocd"
  readonly scope=native-desktop-usb-stlink
  readonly -a build_names=(first)
  readonly -a signer=("$PWD/src-tauri/target/e2e/x86_64-unknown-linux-gnu/debug/examples/sign_reference_openocd")
  export SWB_SIGNED_OPENOCD_ARCHIVE="$receipt_dir/signed-openocd.zip"
else
  readonly receipt_dir="$PWD/artifacts/runtime-preflight/openocd"
  readonly scope=signed-host-usb-stlink
  readonly -a build_names=(first second)
  readonly -a signer=(cargo run --locked --quiet -p serial-workbench-host --example sign_reference_openocd --)
  export SWB_SIGNED_OPENOCD_ARCHIVE="$fixture_dir/signed-openocd.zip"
fi
readonly example_dir=packages/plugin-sdk/examples/reference-openocd
source_url=$(node -p 'require("./packages/plugin-sdk/examples/reference-openocd/build-inputs.json").sourceUrl')
source_sha=$(node -p 'require("./packages/plugin-sdk/examples/reference-openocd/build-inputs.json").sourceSha256')
readonly fixture_dir source_url source_sha
readonly archive="$fixture_dir/openocd.tar.bz2"
mkdir -p "$receipt_dir"
printf 'source=%s\nscope=%s\narchive=%s\narchive_sha256=%s\n' "$GITHUB_SHA" "$scope" "$source_url" "$source_sha" > "$receipt_dir/source.txt"

prepare_linux_index
timeout 300s "${ci_apt_command[@]}" install -y --no-install-recommends "${packages[@]}"
dpkg-query -W -f='${Package}\t${Version}\n' "${packages[@]}" libc6 libusb-1.0-0 > "$receipt_dir/toolchain-packages.txt"
gcc-11 -std=c11 -O2 -Wall -Wextra -Werror -pthread crates/host/tests/support/dummy_usb_stlink.c -o "$fixture_dir/stlink-peer"
curl --fail --location --silent --show-error --retry 2 --max-time 45 "$source_url" --output "$archive"
printf '%s  %s\n' "$source_sha" "$archive" | sha256sum --check --strict

for build in "${build_names[@]}"; do
  node "$example_dir/build.mjs" "$archive" "$fixture_dir/$build" 2>&1 | tee "$receipt_dir/$build.log"
  cp "$fixture_dir/$build/build-evidence.json" "$receipt_dir/$build.json"
done

if [[ $mode == host ]]; then
  if ! cmp -s "$fixture_dir/first/openocd" "$fixture_dir/second/openocd"; then
    echo 'The two native OpenOCD binaries differ.' >&2
    exit 1
  fi
  cmp "$receipt_dir/first.json" "$receipt_dir/second.json"
fi
(cd "$fixture_dir/first" && sha256sum openocd) | tee "$receipt_dir/openocd-sha256.txt"

export SWB_OPENOCD_LINUX_BUILD="$fixture_dir/first"
export SWB_SIGNED_OPENOCD_RECEIPT="$receipt_dir/reference-package.json"
pnpm exec esbuild "$example_dir/main.ts" \
  --bundle --platform=node --format=esm --target=node26 --outfile="$fixture_dir/main.mjs"
(
  umask 077
  trap 'rm -f -- "$fixture_dir/test-seed"' EXIT
  head -c 32 /dev/urandom > "$fixture_dir/test-seed"
  "${signer[@]}" \
    "$fixture_dir/main.mjs" "$fixture_dir/test-seed" "$SWB_SIGNED_OPENOCD_ARCHIVE" \
    acceptance-openocd test-key > "$SWB_SIGNED_OPENOCD_RECEIPT"
)
source scripts/ci-linux-usb-fixture.sh

start_stlink_peer() {
  local scenario=$1 flash=$2
  export SWB_STLINK_ACCEPTANCE_MODE="$scenario"
  export SWB_STLINK_ACCEPTANCE_FLASH="$flash"
  export SWB_STLINK_ACCEPTANCE_TRACE="$receipt_dir/$scenario-usb-requests.log"
  start_usb_peer "$fixture_dir/stlink-peer" SWBSTLINK01 "$flash" "$scenario" \
    "$SWB_STLINK_ACCEPTANCE_TRACE" "$receipt_dir/$scenario-peer.log"
  export SWB_STLINK_ACCEPTANCE_PATH="$usb_fixture_path"
}

if [[ $mode == --desktop ]]; then
  prepare_usb_fixture "$fixture_dir" "$receipt_dir"
  start_stlink_peer write "$receipt_dir/stlink-flash.bin"
  export SWB_E2E_GTK_NATIVE_PICKERS=1 GDK_BACKEND=x11 GTK_USE_PORTAL=0 NO_AT_BRIDGE=0 GTK_MODULES=atk-bridge LANG=C.UTF-8 WEBKIT_DMABUF_RENDERER_FORCE_SHM=1
  dbus-run-session -- xvfb-run -a sh -c 'openbox >"$1" 2>&1 & exec pnpm test:e2e --interactive --skip-build --firmware' sh "$receipt_dir/openbox.log"
  stop_usb_peer
  udevadm settle --timeout=10

  shopt -s nullglob
  receipts=(artifacts/e2e/signed-firmware-*/native-openocd-workbench.json)
  if (( ${#receipts[@]} != 1 )); then
    echo 'Expected one native Linux OpenOCD workbench receipt.' >&2
    exit 1
  fi
  node --input-type=module - "${receipts[0]}" <<'NODE'
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const receipt = JSON.parse(readFileSync(process.argv[2], "utf8"));
const signing = JSON.parse(readFileSync(process.env.SWB_SIGNED_OPENOCD_RECEIPT, "utf8"));
const image = Buffer.from(Array.from({ length: 257 }, (_, index) => index % 251));
const digest = createHash("sha256").update(image).digest("hex");
const sectorBytes = 16 * 1024;
const flash = readFileSync(process.env.SWB_STLINK_ACCEPTANCE_FLASH);
assert.equal(flash.length, 1024 * 1024);
assert.deepEqual(flash.subarray(0, image.length), image);
assert.ok(flash.subarray(image.length, sectorBytes).every((byte) => byte === 0xff));
assert.ok(flash.subarray(sectorBytes).every((byte) => byte === 0x5a));

const trace = readFileSync(process.env.SWB_STLINK_ACCEPTANCE_TRACE, "utf8").trim().split("\n");
const erase = "erase 0 16384";
assert.deepEqual(trace.filter((line) => line.startsWith("erase ")), [erase]);
function checkCoverage(lines, operation) {
  let bytes = 0;
  for (const line of lines) {
    const [, address, length] = line.split(" ");
    assert.equal(Number(address), bytes, operation);
    assert.ok(Number(length) > 0, operation);
    bytes += Number(length);
  }
  assert.equal(bytes, image.length, operation);
}

const firstWrite = trace.findIndex((line) => line.startsWith("write "));
assert.ok(firstWrite > trace.indexOf(erase));
checkCoverage(trace.filter((line) => line.startsWith("write ")), "USB writes");
const lastWrite = trace.findLastIndex((line) => line.startsWith("write "));
checkCoverage(trace.slice(lastWrite + 1).filter((line) => line.startsWith("read ")), "independent USB readback");

assert.equal(receipt.platform, "linux");
assert.equal(receipt.mode, "write");
assert.equal(receipt.archiveSha256, signing.archiveSha256);
assert.equal(receipt.adapterSerial, "SWBSTLINK01");
assert.equal(receipt.position, process.env.SWB_STLINK_ACCEPTANCE_PATH);
assert.equal(receipt.installation.installed.picker.returnedFocus, true);
assert.equal(receipt.verifiedPicker.returnedFocus, true);
assert.equal(receipt.firmwareBytes, image.length);
assert.equal(receipt.operation.state, "succeeded");
assert.equal(receipt.operation.actionId, "debug.openOcdFlash");
assert.equal(receipt.peer.usbReadbackObserved, true);
assert.equal(receipt.firmwareSha256, digest);
console.log(`Linux OpenOCD workbench verified ${image.length} bytes against the independent Flash and USB trace.`);
NODE
  exit 0
fi

cargo test --locked -p serial-workbench-host --lib transmission::openocd -- --test-threads=1 \
  2>&1 | tee "$receipt_dir/inventory.log"
grep -F 'test result: ok. 5 passed; 0 failed' "$receipt_dir/inventory.log"
cargo test --locked -p serial-workbench-host --test tool_handoff --no-run

prepare_usb_fixture "$fixture_dir" "$receipt_dir"
for scenario in write corrupt cancel; do
  start_stlink_peer "$scenario" "$fixture_dir/$scenario.flash"
  if ! timeout 120s cargo test --locked -p serial-workbench-host --test tool_handoff \
    openocd_peer::signed_openocd_uses_the_linux_stlink_device -- --ignored --exact --nocapture --test-threads=1 \
    2>&1 | tee "$receipt_dir/$scenario-host.log"; then
    tail -n 30 "$receipt_dir/$scenario-peer.log" "$SWB_STLINK_ACCEPTANCE_TRACE" >&2
    exit 1
  fi
  grep -F 'test result: ok. 1 passed; 0 failed' "$receipt_dir/$scenario-host.log"
  stop_usb_peer
  udevadm settle --timeout=10
done
