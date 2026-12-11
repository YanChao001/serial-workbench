#!/usr/bin/env bash
set -euo pipefail

if [[ ${GITHUB_ACTIONS:-} != true || ${RUNNER_ENVIRONMENT:-} != github-hosted || ${RUNNER_OS:-} != macOS || $EUID == 0 ]]; then
  echo 'BOSSA requires an ordinary account on a disposable macOS GitHub-hosted runner.' >&2
  exit 2
fi

readonly receipt_dir="$PWD/artifacts/runtime-preflight/macos-bossac"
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
