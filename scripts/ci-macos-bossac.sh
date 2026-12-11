#!/usr/bin/env bash
set -euo pipefail

if [[ ${GITHUB_ACTIONS:-} != true || ${RUNNER_ENVIRONMENT:-} != github-hosted || ${RUNNER_OS:-} != macOS || $EUID == 0 ]]; then
  echo 'BOSSA requires an ordinary account on a disposable macOS GitHub-hosted runner.' >&2
  exit 2
fi

readonly mode="${1:-host}"
if (( $# > 1 )) || [[ $mode != host && $mode != --desktop ]]; then
  echo 'Usage: bash scripts/ci-macos-bossac.sh [--desktop]' >&2
  exit 2
fi
receipt_dir="$PWD/artifacts/runtime-preflight/macos-bossac"
if [[ $mode == --desktop ]]; then receipt_dir="$PWD/artifacts/e2e/macos-bossac"; fi
readonly receipt_dir
readonly example_dir=packages/plugin-sdk/examples/reference-bossac
fixture_dir=$(mktemp -d "$RUNNER_TEMP/bossac.XXXXXX")
source_url=$(node -p 'require("./packages/plugin-sdk/examples/reference-bossac/build-inputs.json").sourceUrl')
readonly fixture_dir source_url
export DEVELOPER_DIR="/Applications/Xcode_$(node -p 'require("./packages/plugin-sdk/examples/reference-bossac/build-inputs.json").xcodeVersion').app/Contents/Developer"
mkdir -p "$receipt_dir"
printf 'source=%s\ntarget=%s\nsource_url=%s\n' "$GITHUB_SHA" "$RUNTIME_TARGET" "$source_url" > "$receipt_dir/source.txt"
sw_vers >> "$receipt_dir/source.txt"
{
  /usr/bin/xcodebuild -version
  /usr/bin/clang++ --version
} > "$receipt_dir/toolchain.txt"
curl --fail --location --silent --show-error --retry 2 --max-time 90 "$source_url" --output "$fixture_dir/source.zip"
for name in first second; do
  node "$example_dir/build.mjs" "$fixture_dir/source.zip" "$fixture_dir/$name" \
    2>&1 | tee "$receipt_dir/$name.log"
done
for name in bossac LICENSE build-evidence.json; do
  cmp "$fixture_dir/first/$name" "$fixture_dir/second/$name"
  cp "$fixture_dir/first/$name" "$receipt_dir/$name"
done
for name in dependencies.txt load-commands.txt signature.txt version.txt; do
  cp "$fixture_dir/first/$name" "$receipt_dir/$name"
done
echo 'macos_bossac=reproducible builds=2'

export SWB_BOSSAC_MACOS_MACHO="$fixture_dir/first/bossac"
export SWB_BOSSAC_LICENSE="$fixture_dir/first/LICENSE"
export SWB_SIGNED_BOSSAC_ARCHIVE="$receipt_dir/signed-bossac.zip"
export SWB_SIGNED_BOSSAC_RECEIPT="$receipt_dir/signing.json"
pnpm exec esbuild "$example_dir/main.ts" \
  --bundle --platform=node --format=esm --target=node26 --outfile="$fixture_dir/main.mjs"
(
  umask 077
  trap 'rm -f -- "$fixture_dir/test-seed"' EXIT
  head -c 32 /dev/urandom > "$fixture_dir/test-seed"
  signer=(cargo run --locked --quiet -p serial-workbench-host --example sign_reference_bossac --)
  if [[ $mode == --desktop ]]; then
    signer=("$PWD/src-tauri/target/e2e/$RUNTIME_TARGET/debug/examples/sign_reference_bossac")
  fi
  "${signer[@]}" \
    "$fixture_dir/main.mjs" "$fixture_dir/test-seed" "$SWB_SIGNED_BOSSAC_ARCHIVE" \
    acceptance-bossac test-key > "$SWB_SIGNED_BOSSAC_RECEIPT"
)
if [[ $mode == --desktop ]]; then exit 0; fi
cargo clippy --locked -p serial-workbench-host --tests --examples --features firmware-e2e -- -D warnings \
  2>&1 | tee "$receipt_dir/clippy.log"
cargo test --locked -p serial-workbench-host --features firmware-e2e --lib macos_test_provider::tests \
  -- --test-threads=1 --nocapture 2>&1 | tee "$receipt_dir/fixture-paths.log"
grep -Eq '^test result: ok\. 1 passed; 0 failed; 0 ignored;' "$receipt_dir/fixture-paths.log"
cargo test --locked -p serial-workbench-host --features firmware-e2e --test tool_handoff official_macos_bossac_ \
  -- --ignored --test-threads=1 --nocapture 2>&1 | tee "$receipt_dir/result.log"

grep -Eq '^test result: ok\. 3 passed; 0 failed; 0 ignored;' "$receipt_dir/result.log"
for scenario in write corrupt cancel; do
  grep -Fq "macos_bossac=$scenario" "$receipt_dir/result.log"
done
