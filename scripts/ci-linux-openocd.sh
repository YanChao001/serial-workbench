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
printf 'source=%s\nscope=build-reproducibility\narchive=%s\narchive_sha256=%s\n' "$GITHUB_SHA" "$source_url" "$source_sha" > "$receipt_dir/source.txt"

prepare_linux_index
timeout 300s "${ci_apt_command[@]}" install -y --no-install-recommends "${packages[@]}"
dpkg-query -W -f='${Package}\t${Version}\n' "${packages[@]}" libc6 libusb-1.0-0 > "$receipt_dir/toolchain-packages.txt"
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
