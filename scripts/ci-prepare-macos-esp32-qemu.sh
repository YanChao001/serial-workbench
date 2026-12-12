#!/usr/bin/env bash
set -euo pipefail
umask 077

if [[ ${GITHUB_ACTIONS:-} != true || ${RUNNER_ENVIRONMENT:-} != github-hosted || $(uname -s) != Darwin || $EUID == 0 ]]; then
  echo 'Prepare ESP32 QEMU on an unprivileged GitHub-hosted macOS runner.' >&2
  exit 2
fi
if [[ $# != 2 ]]; then
  echo 'Usage: bash scripts/ci-prepare-macos-esp32-qemu.sh <fixture-directory> <report-directory>' >&2
  exit 2
fi

readonly target=${RUNTIME_TARGET:?expected a native Darwin target}
arch=$(uname -m)
readonly arch
case "$target:$arch" in
  aarch64-apple-darwin:arm64)
    readonly archive_sha=35d0b68908c90697f997543e0c604d4462b46abff7c4bcb07ba513dcc300c792
    ;;
  x86_64-apple-darwin:x86_64)
    readonly archive_sha=f0d0e055fb4e190cc2c652f0591f74ea00e543acd7b88cde7e34d24f51f87d11
    ;;
  *)
    echo 'The QEMU target must match the native macOS runner.' >&2
    exit 2
    ;;
esac

mkdir -p -- "$1" "$2"
fixture=$(cd -- "$1" && pwd -P)
report=$(cd -- "$2" && pwd -P)
fixture_scripts=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/fixtures" && pwd -P)
readonly fixture report fixture_scripts
readonly tag=esp-develop-9.2.2-20261109
readonly revision=7411393a2f61e6f0b05af00276d30780769e0839
readonly qemu_repository=https://github.com/espressif/qemu
readonly patch="$fixture_scripts/esp32-qemu-uart-tx-done.patch"
readonly slirp_patch="$fixture_scripts/esp32-qemu-optional-slirp.patch"
readonly qtest="$fixture_scripts/check-esp32-qemu-uart.py"
readonly binary="$fixture/qemu/bin/qemu-system-xtensa"

prepare_dependencies() {
  local formula
  local -a dependencies=(glib libgcrypt ninja pixman pkgconf)
  command -v brew
  for formula in "${dependencies[@]}"; do
    if [[ -z $(brew list --versions "$formula") ]]; then
      set -- "$@" "$formula"
    fi
  done
  if (( $# )); then
    HOMEBREW_NO_AUTO_UPDATE=1 brew install "$@"
  fi
  command -v ninja pkg-config python3
  xcrun clang --version
  python3 --version
  brew list --versions "${dependencies[@]}"
}

prepare_release_roms() {
  local version=${tag#esp-develop-}
  local asset="qemu-xtensa-softmmu-esp_develop_${version/-/_}-$target.tar.xz"
  local archive="$fixture/$asset"
  local url="$qemu_repository/releases/download/$tag/$asset"
  printf 'runtime_target=%s\nrelease=%s\narchive_sha256=%s\n' "$target" "$url" "$archive_sha"
  curl --fail --location --silent --show-error --proto '=https' --proto-redir '=https' \
    --retry 2 --max-time 90 --retry-max-time 180 "$url" --output "$archive"
  printf '%s  %s\n' "$archive_sha" "$archive" | shasum -a 256 -c -
  tar -xf "$archive" -C "$fixture" qemu/share/qemu
  shasum -a 256 "$patch" "$slirp_patch" "$qtest"
}

build_stub() (
  local source="$fixture/source" tools="$fixture/tools"
  GIT_TERMINAL_PROMPT=0 git clone --quiet --depth 1 --branch "$tag" "$qemu_repository.git" "$source"
  local actual_revision
  actual_revision=$(git -C "$source" rev-parse HEAD)
  if [[ $actual_revision != "$revision" ]]; then
    printf 'Unexpected QEMU source revision %s (expected %s).\n' "$actual_revision" "$revision" >&2
    exit 1
  fi
  printf 'source=%s/tree/%s\n' "$qemu_repository" "$actual_revision"
  git -C "$source" apply --check "$patch" "$slirp_patch"
  git -C "$source" apply "$patch" "$slirp_patch"

  python3 -m venv "$tools"
  "$tools/bin/python" -m pip install --no-index --find-links="$source/python/wheels" meson==1.5.0 pycotap==1.3.1
  cd "$source"
  GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0='url.https://github.com/qemu/.insteadOf' \
    GIT_CONFIG_VALUE_0='https://gitlab.com/qemu-project/' \
    "$tools/bin/meson" subprojects download \
    dtc keycodemapdb berkeley-softfloat-3 berkeley-testfloat-3

  # Use the Darwin Meson changes from this revision's configure-macos.sh.
  sed -i '' \
    -e "s/project('qemu', \['c'\],/project('qemu', ['c', 'objc'],/" \
    -e "s/common_user_inc = \[\]/common_user_inc = ['include', 'build']/" meson.build
  local configure_status=0
  ./configure --target-list=xtensa-softmmu --without-default-features \
    --disable-docs --disable-download --enable-fdt=internal --enable-pixman --disable-slirp --enable-gcrypt \
    --enable-stack-protector --python="$tools/bin/python" || configure_status=$?
  if (( configure_status )); then
    if [[ -f build/meson-logs/meson-log.txt ]]; then
      cat build/meson-logs/meson-log.txt >&2
    fi
    exit "$configure_status"
  fi
  test -s build/config-host.h
  if grep -Eq '^#define CONFIG_SLIRP([[:space:]]|$)' build/config-host.h; then
    echo 'The no-network ESP32 fixture unexpectedly enabled libslirp.' >&2
    exit 1
  fi
  ninja -C build qemu-system-xtensa
  mkdir -p -- "$fixture/qemu/bin"
  install -m 0755 build/qemu-system-xtensa "$binary"
  local binary_arch
  binary_arch=$(xcrun lipo -archs "$binary")
  if [[ $binary_arch != "$arch" ]]; then
    printf 'Unexpected QEMU architecture %s (expected %s).\n' "$binary_arch" "$arch" >&2
    exit 1
  fi
  xcrun otool -L "$binary"
  shasum -a 256 "$binary"
  "$binary" --version
)

prepare_dependencies 2>&1 | tee "$report/qemu-dependencies.log"
prepare_release_roms 2>&1 | tee "$report/qemu-inputs.log"
build_stub 2>&1 | tee "$report/qemu-build.log"
python3 "$qtest" "$binary" 2>&1 | tee "$report/qemu-uart-qtest.log"
