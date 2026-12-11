#!/usr/bin/env bash
set -euo pipefail

if [[ ${GITHUB_ACTIONS:-} != true || ${RUNNER_ENVIRONMENT:-} != github-hosted || ${RUNNER_OS:-} != macOS || $EUID == 0 ]]; then
  echo 'AVRDUDE requires an ordinary account on a disposable macOS GitHub-hosted runner.' >&2
  exit 2
fi

readonly mode="${1:-host}"
if (( $# > 1 )) || [[ $mode != host && $mode != --desktop ]]; then
  echo 'Usage: bash scripts/ci-macos-avrdude.sh [--desktop]' >&2
  exit 2
fi
receipt_dir="$PWD/artifacts/runtime-preflight/macos-avrdude"
if [[ $mode == --desktop ]]; then receipt_dir="$PWD/artifacts/e2e/macos-avrdude"; fi
readonly receipt_dir
readonly example_dir=packages/plugin-sdk/examples/reference-avrdude
fixture_dir=$(mktemp -d "$RUNNER_TEMP/avrdude.XXXXXX")
source_url=$(node -p 'require("./packages/plugin-sdk/examples/reference-avrdude/build-inputs.json").sourceUrl')
readonly fixture_dir source_url
export DEVELOPER_DIR="/Applications/Xcode_$(node -p 'require("./packages/plugin-sdk/examples/reference-avrdude/build-inputs.json").xcodeVersion').app/Contents/Developer"
mkdir -p "$receipt_dir"
printf 'source=%s\ntarget=%s\nsource_url=%s\n' "$GITHUB_SHA" "$RUNTIME_TARGET" "$source_url" > "$receipt_dir/source.txt"
sw_vers >> "$receipt_dir/source.txt"
{
  /usr/bin/xcodebuild -version
  /usr/bin/clang --version
  cmake --version
  /usr/bin/flex --version
  /usr/bin/bison --version
} > "$receipt_dir/toolchain.txt"
curl --fail --location --silent --show-error --retry 2 --max-time 90 "$source_url" --output "$fixture_dir/source.tar.gz"
for name in first second; do
  node "$example_dir/build-macos.mjs" "$fixture_dir/source.tar.gz" "$fixture_dir/$name" \
    2>&1 | tee "$receipt_dir/$name.log"
done
for name in avrdude avrdude.conf COPYING build-evidence.json; do
  cmp "$fixture_dir/first/$name" "$fixture_dir/second/$name"
  cp "$fixture_dir/first/$name" "$receipt_dir/$name"
done
for name in dependencies.txt load-commands.txt signature.txt version.txt; do
  cp "$fixture_dir/first/$name" "$receipt_dir/$name"
done
echo 'macos_avrdude=reproducible builds=2'

export SWB_AVRDUDE_MACOS_BUILD="$fixture_dir/first"
export SWB_AVRDUDE_COPYING="$SWB_AVRDUDE_MACOS_BUILD/COPYING"
export SWB_SIGNED_AVRDUDE_ARCHIVE="$receipt_dir/signed-avrdude.zip"
export SWB_SIGNED_AVRDUDE_RECEIPT="$receipt_dir/signing.json"
pnpm exec esbuild "$example_dir/main.ts" \
  --bundle --platform=node --format=esm --target=node26 --outfile="$fixture_dir/main.mjs"
(
  umask 077
  trap 'rm -f -- "$fixture_dir/test-seed"' EXIT
  head -c 32 /dev/urandom > "$fixture_dir/test-seed"
  signer=(cargo run --locked --quiet -p serial-workbench-host --example sign_reference_avrdude --)
  if [[ $mode == --desktop ]]; then
    signer=("$PWD/src-tauri/target/e2e/$RUNTIME_TARGET/debug/examples/sign_reference_avrdude")
  fi
  "${signer[@]}" \
    "$fixture_dir/main.mjs" "$fixture_dir/test-seed" "$SWB_SIGNED_AVRDUDE_ARCHIVE" \
    acceptance-avrdude test-key > "$SWB_SIGNED_AVRDUDE_RECEIPT"
)
if [[ $mode == --desktop ]]; then exit 0; fi
cargo test --locked -p serial-workbench-host --features firmware-e2e --test tool_handoff official_macos_avrdude_ \
  -- --ignored --test-threads=1 --nocapture 2>&1 | tee "$receipt_dir/result.log"
grep -Eq '^test result: ok\. 3 passed; 0 failed; 0 ignored;' "$receipt_dir/result.log"
for scenario in write corrupt cancel; do
  grep -Fq "macos_avrdude=$scenario" "$receipt_dir/result.log"
done
