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

readonly example=packages/plugin-sdk/examples/reference-esptool
readonly report="$PWD/artifacts/runtime-preflight/macos-esptool-extension"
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
export SWB_SIGNED_ESPTOOL_RECEIPT="$report/signing.json"
pnpm exec esbuild "$example/main.ts" --bundle --platform=node --format=esm --target=node26 --outfile="$fixture/main.mjs"
(
  umask 077
  trap 'rm -f -- "$fixture/test-seed"' EXIT
  head -c 32 /dev/urandom > "$fixture/test-seed"
  cargo run --locked --quiet -p serial-workbench-host --example sign_reference_esptool -- \
    "$fixture/main.mjs" "$fixture/test-seed" "$SWB_SIGNED_ESPTOOL_ARCHIVE" \
    acceptance-esptool test-key > "$SWB_SIGNED_ESPTOOL_RECEIPT"
)
cargo test --locked -p serial-workbench-host --features firmware-e2e --test tool_handoff \
  macos_serial_peer::macos_esptool_extension_ -- --ignored --test-threads=1 --nocapture \
  2>&1 | tee "$report/result.log"
grep -Eq '^test result: ok\. 2 passed; 0 failed; 0 ignored;' "$report/result.log"
for scenario in reject-hex cancel-sync; do
  grep -Fq "macos_esptool_extension=$scenario" "$report/result.log"
done
