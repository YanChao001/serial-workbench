#!/usr/bin/env bash
set -euo pipefail

source scripts/ci-linux-deps.sh
source scripts/ci-linux-usb-fixture.sh
require_usb_fixture_runner
readonly kernel="$(uname -r)"
fixture_dir=$(mktemp -d "$RUNNER_TEMP/usb-dfu.XXXXXX")
readonly fixture_dir
readonly receipt_dir="$PWD/artifacts/runtime-preflight/usb-dfu"
mkdir -p "$receipt_dir"
printf 'source=%s\nkernel=%s\n' "$GITHUB_SHA" "$kernel" > "$receipt_dir/source.txt"
prepare_usb_fixture "$fixture_dir" "$receipt_dir"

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
export SWB_SIGNED_DFU_UTIL_ARCHIVE="$fixture_dir/signed-dfu-util.zip"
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
  cargo run --locked --quiet -p serial-workbench-host --example sign_reference_dfu_util -- \
    "$fixture_dir/main.mjs" "$fixture_dir/test-seed" "$SWB_SIGNED_DFU_UTIL_ARCHIVE" \
    acceptance-dfu-util test-key > "$SWB_SIGNED_DFU_UTIL_RECEIPT"
)
cargo test --locked -p serial-workbench-host --test tool_handoff --no-run
cargo test --locked -p serial-workbench-host --test linux_tool_owner -- --test-threads=1 \
  | tee "$receipt_dir/linux-tool-owner.log"
grep -F 'test result: ok. 4 passed; 0 failed' "$receipt_dir/linux-tool-owner.log"
cc -std=c11 -O2 -Wall -Wextra -Werror crates/host/tests/support/dummy_usb_dfu.c -o "$fixture_dir/dfu-peer"

for mode in write corrupt cancel; do
  export SWB_DFU_ACCEPTANCE_MODE="$mode"
  export SWB_DFU_ACCEPTANCE_FLASH="$fixture_dir/$mode.flash"
  export SWB_DFU_ACCEPTANCE_TRACE="$receipt_dir/$mode-usb-requests.log"
  start_usb_peer "$fixture_dir/dfu-peer" SWBDFUTEST001 "$SWB_DFU_ACCEPTANCE_FLASH" "$mode" \
    "$SWB_DFU_ACCEPTANCE_TRACE" "$receipt_dir/$mode-peer.log"
  export SWB_DFU_ACCEPTANCE_PATH="$usb_fixture_path"
  "$SWB_DFU_UTIL_LINUX_ELF" --list --device ,0483:df11 | tee "$receipt_dir/$mode-initial-list.log"
  grep -F 'serial="SWBDFUTEST001"' "$receipt_dir/$mode-initial-list.log"
  timeout 90s cargo test --locked -p serial-workbench-host --test tool_handoff \
    usb_dfu_peer::signed_dfu_util_uses_the_linux_usb_device -- --ignored --exact --nocapture --test-threads=1 \
    2>&1 | tee "$receipt_dir/$mode-host.log"
  grep -F 'test result: ok. 1 passed; 0 failed' "$receipt_dir/$mode-host.log"
  stop_usb_peer
  udevadm settle --timeout=10
done
