#!/usr/bin/env bash
set -euo pipefail

if [[ ${GITHUB_ACTIONS:-} != true || ${RUNNER_ENVIRONMENT:-} != github-hosted || ${RUNNER_OS:-} != Linux || $EUID == 0 || $(uname -m) != x86_64 ]] || ! grep -Fxq 'VERSION_ID="22.04"' /etc/os-release; then
  echo 'OpenOCD reproducibility requires an unprivileged job on a disposable Ubuntu 22.04 x64 GitHub-hosted VM.' >&2
  exit 2
fi

source scripts/ci-linux-deps.sh
readonly -a packages=(gcc-11 binutils make bzip2 pkg-config libusb-1.0-0-dev)
fixture_dir=$(mktemp -d "$RUNNER_TEMP/openocd.XXXXXX")
readonly receipt_dir="$PWD/artifacts/runtime-preflight/openocd"
readonly example_dir=packages/plugin-sdk/examples/reference-openocd
source_url=$(node -p 'require("./packages/plugin-sdk/examples/reference-openocd/build-inputs.json").sourceUrl')
source_sha=$(node -p 'require("./packages/plugin-sdk/examples/reference-openocd/build-inputs.json").sourceSha256')
readonly fixture_dir source_url source_sha
readonly archive="$fixture_dir/openocd.tar.bz2"
mkdir -p "$receipt_dir"
printf 'source=%s\nscope=signed-host-usb-stlink\narchive=%s\narchive_sha256=%s\n' "$GITHUB_SHA" "$source_url" "$source_sha" > "$receipt_dir/source.txt"

prepare_linux_index
timeout 300s "${ci_apt_command[@]}" install -y --no-install-recommends "${packages[@]}"
dpkg-query -W -f='${Package}\t${Version}\n' "${packages[@]}" libc6 libusb-1.0-0 > "$receipt_dir/toolchain-packages.txt"
gcc-11 -std=c11 -O2 -Wall -Wextra -Werror -pthread crates/host/tests/support/dummy_usb_stlink.c -o "$fixture_dir/stlink-peer"
curl --fail --location --silent --show-error --retry 2 --max-time 45 "$source_url" --output "$archive"
printf '%s  %s\n' "$source_sha" "$archive" | sha256sum --check --strict

for build in first second; do
  node "$example_dir/build.mjs" "$archive" "$fixture_dir/$build" 2>&1 | tee "$receipt_dir/$build.log"
  cp "$fixture_dir/$build/build-evidence.json" "$receipt_dir/$build.json"
done

if ! cmp -s "$fixture_dir/first/openocd" "$fixture_dir/second/openocd"; then
  echo 'The two native OpenOCD binaries differ.' >&2
  exit 1
fi
cmp "$receipt_dir/first.json" "$receipt_dir/second.json"
(cd "$fixture_dir/first" && sha256sum openocd) | tee "$receipt_dir/openocd-sha256.txt"

export SWB_OPENOCD_LINUX_BUILD="$fixture_dir/first"
export SWB_SIGNED_OPENOCD_ARCHIVE="$fixture_dir/signed-openocd.zip"
export SWB_SIGNED_OPENOCD_RECEIPT="$receipt_dir/reference-package.json"
pnpm exec esbuild "$example_dir/main.ts" \
  --bundle --platform=node --format=esm --target=node26 --outfile="$fixture_dir/main.mjs"
(
  umask 077
  trap 'rm -f -- "$fixture_dir/test-seed"' EXIT
  head -c 32 /dev/urandom > "$fixture_dir/test-seed"
  cargo run --locked --quiet -p serial-workbench-host --example sign_reference_openocd -- \
    "$fixture_dir/main.mjs" "$fixture_dir/test-seed" "$SWB_SIGNED_OPENOCD_ARCHIVE" \
    acceptance-openocd test-key > "$SWB_SIGNED_OPENOCD_RECEIPT"
)
cargo test --locked -p serial-workbench-host --lib transmission::openocd -- --test-threads=1 \
  2>&1 | tee "$receipt_dir/inventory.log"
grep -F 'test result: ok. 5 passed; 0 failed' "$receipt_dir/inventory.log"
cargo test --locked -p serial-workbench-host --test tool_handoff --no-run

source scripts/ci-linux-usb-fixture.sh
prepare_usb_fixture "$fixture_dir" "$receipt_dir"
for mode in write corrupt cancel; do
  export SWB_STLINK_ACCEPTANCE_MODE="$mode"
  export SWB_STLINK_ACCEPTANCE_FLASH="$fixture_dir/$mode.flash"
  export SWB_STLINK_ACCEPTANCE_TRACE="$receipt_dir/$mode-usb-requests.log"
  start_usb_peer "$fixture_dir/stlink-peer" SWBSTLINK01 "$SWB_STLINK_ACCEPTANCE_FLASH" "$mode" \
    "$SWB_STLINK_ACCEPTANCE_TRACE" "$receipt_dir/$mode-peer.log"
  export SWB_STLINK_ACCEPTANCE_PATH="$usb_fixture_path"
  if ! timeout 120s cargo test --locked -p serial-workbench-host --test tool_handoff \
    openocd_peer::signed_openocd_uses_the_linux_stlink_device -- --ignored --exact --nocapture --test-threads=1 \
    2>&1 | tee "$receipt_dir/$mode-host.log"; then
    tail -n 30 "$receipt_dir/$mode-peer.log" "$SWB_STLINK_ACCEPTANCE_TRACE" >&2
    exit 1
  fi
  grep -F 'test result: ok. 1 passed; 0 failed' "$receipt_dir/$mode-host.log"
  stop_usb_peer
  udevadm settle --timeout=10
done
