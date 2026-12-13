#!/usr/bin/env bash
set -euo pipefail

if [[ ${GITHUB_ACTIONS:-} != true || ${RUNNER_ENVIRONMENT:-} != github-hosted || $EUID == 0 || $(uname -s) != Darwin ]]; then
  echo 'Build and test the extension on an unprivileged isolated macOS runner.' >&2
  exit 2
fi

readonly target=${RUNTIME_TARGET:?expected a Darwin target}
case "$target:$(uname -m)" in
  aarch64-apple-darwin:arm64 | x86_64-apple-darwin:x86_64) ;;
  *) echo "Wrong native runner for $target" >&2; exit 2 ;;
esac

readonly mode="${1:-host}"
if (( $# > 1 )) || [[ $mode != host && $mode != --desktop ]]; then
  echo 'Usage: bash scripts/ci-macos-esptool-extension.sh [--desktop]' >&2
  exit 2
fi
readonly example=packages/plugin-sdk/examples/reference-esptool
report="$PWD/artifacts/runtime-preflight/macos-esptool-extension"
if [[ $mode == --desktop ]]; then report="$PWD/artifacts/e2e/macos-esptool"; fi
readonly report
fixture=$(mktemp -d "${RUNNER_TEMP:?}/swb-esptool.XXXXXX")
readonly fixture
export DEVELOPER_DIR="/Applications/Xcode_16.4.app/Contents/Developer"
mkdir -p "$report"
{
  printf 'source=%s\ntarget=%s\n' "$(git rev-parse HEAD)" "$target"
  sw_vers
  xcodebuild -version
} > "$report/source.txt"

node "$example/macos/build.mjs" "$fixture/build" 2>&1 | tee "$report/build.log"
for name in build-evidence.json dependencies.txt load-commands.txt signature.txt version.txt; do
  cp "$fixture/build/$name" "$report/$name"
done

export SWB_ESPTOOL_MACOS_BUILD="$fixture/build/esptool"
export SWB_ESPTOOL_MACOS_LICENSE="$fixture/build/LICENSE.esptool"
export SWB_SIGNED_ESPTOOL_ARCHIVE="$fixture/signed-esptool.zip"
if [[ $mode == --desktop ]]; then SWB_SIGNED_ESPTOOL_ARCHIVE="$report/signed-esptool.zip"; fi
export SWB_SIGNED_ESPTOOL_RECEIPT="$report/signing.json"
pnpm exec esbuild "$example/main.ts" --bundle --platform=node --format=esm --target=node26 --outfile="$fixture/main.mjs"
(
  umask 077
  trap 'rm -f -- "$fixture/test-seed"' EXIT
  head -c 32 /dev/urandom > "$fixture/test-seed"
  signer=(cargo run --locked --quiet -p serial-workbench-host --example sign_reference_esptool --)
  if [[ $mode == --desktop ]]; then
    signer=("$PWD/src-tauri/target/e2e/$target/debug/examples/sign_reference_esptool")
  fi
  "${signer[@]}" \
    "$fixture/main.mjs" "$fixture/test-seed" "$SWB_SIGNED_ESPTOOL_ARCHIVE" \
    acceptance-esptool test-key > "$SWB_SIGNED_ESPTOOL_RECEIPT"
)
if [[ $mode == --desktop ]]; then exit 0; fi
cargo test --locked -p serial-workbench-host --features firmware-e2e --test tool_handoff \
  macos_serial_peer::macos_esptool_extension_ -- --ignored --test-threads=1 --nocapture \
  2>&1 | tee "$report/result.log"
grep -Eq '^test result: ok\. 2 passed; 0 failed; 0 ignored;' "$report/result.log"
for scenario in reject-hex cancel-sync; do
  grep -Fq "macos_esptool_extension=$scenario" "$report/result.log"
done

readonly emulator="$fixture/esp32-qemu"
bash scripts/ci-prepare-macos-esp32-qemu.sh "$emulator" "$report"
export SWB_ESP32_QEMU_STUB="$emulator/qemu/bin/qemu-system-xtensa"
export SWB_ESP32_EVIDENCE="$report/esptool-esp32"
cargo test --locked -p serial-workbench-host --features firmware-e2e --test tool_handoff \
  macos_serial_peer::macos_esptool_stub_writes_and_reads_back_flash \
  -- --ignored --exact --test-threads=1 --nocapture 2>&1 | tee "$report/stub-result.log"
grep -Eq '^test result: ok\. 1 passed; 0 failed; 0 ignored;' "$report/stub-result.log"
grep -Fq 'macos_esptool_extension=stub-write' "$report/stub-result.log"
readonly flash="$SWB_ESP32_EVIDENCE/stub/flash.bin"
readonly uart="$SWB_ESP32_EVIDENCE/stub/qemu-uart.log"
[[ $(stat -f '%z' "$flash") == 4194304 && -s "$uart" ]]
(cd "$SWB_ESP32_EVIDENCE/stub" && shasum -a 256 flash.bin qemu-uart.log) > "$report/readback.sha256"
