#!/usr/bin/env bash
set -euo pipefail

if [[ ${GITHUB_ACTIONS:-} != true || ${RUNNER_ENVIRONMENT:-} != github-hosted || ${RUNNER_OS:-} != Linux || $EUID == 0 ]]; then
  echo 'tty0tty acceptance requires an unprivileged job on a disposable GitHub-hosted Linux VM.' >&2
  exit 2
fi

readonly mode="${1:-host}"
if (( $# > 1 )) || [[ $mode != host && $mode != --desktop ]]; then
  echo 'Usage: bash scripts/ci-tty0tty.sh [--desktop]' >&2
  exit 2
fi

source scripts/ci-linux-deps.sh
readonly driver_revision=e2ab36ea251ab24f91925d3dfe7bf8798d29468c
readonly kernel="$(uname -r)"
readonly headers="/lib/modules/$kernel/build"
readonly driver_tree="$(mktemp -d "$RUNNER_TEMP/tty0tty.XXXXXX")"
readonly avrdude_root="$(mktemp -d "$RUNNER_TEMP/signed-avrdude.XXXXXX")"
readonly avrdude_asset=avrdude_v8.2_Linux_64bit.tar.gz
readonly avrdude_sha=1523274dfb4bfe535896b484853595ccecb22205525759586d81c56ff80635a9
readonly -a ports=(/dev/tnt0 /dev/tnt1)

if [[ -d /sys/module/tty0tty || -e ${ports[0]} || -e ${ports[1]} ]]; then
  echo 'The runner must start without a preinstalled tty0tty fixture.' >&2
  exit 2
fi

run_test() {
  timeout 90s cargo test --locked -p serial-workbench-host --test tty0tty_native "$1" -- --ignored --exact --nocapture --test-threads=1
}

build_reference_module() {
  pnpm exec esbuild "packages/plugin-sdk/examples/reference-$1/main.ts" \
    --bundle --platform=node --format=esm --target=node26 --outfile="$2/main.mjs"
}

sign_reference() (
  local tool=$1 source=$2 directory=$3 archive=$4 receipt=$5
  local -a signer=(cargo run --locked --quiet -p serial-workbench-host --example "sign_reference_$tool" --)
  if [[ $mode == --desktop ]]; then
    signer=("$PWD/src-tauri/target/e2e/x86_64-unknown-linux-gnu/debug/examples/sign_reference_$tool")
  fi
  umask 077
  trap 'rm -f -- "$directory/test-seed"' EXIT
  head -c 32 /dev/urandom > "$directory/test-seed"
  "${signer[@]}" "$directory/main.mjs" "$directory/test-seed" "$archive" "$source" test-key > "$receipt"
)

prepare_avrdude() (
  curl --fail --location --silent --show-error --retry 2 --max-time 90 \
    "https://github.com/avrdudes/avrdude/releases/download/v8.2/$avrdude_asset" \
    --output "$avrdude_root/$avrdude_asset"
  printf '%s  %s\n' "$avrdude_sha" "$avrdude_root/$avrdude_asset" | sha256sum --check --strict
  tar -xzf "$avrdude_root/$avrdude_asset" -C "$avrdude_root" \
    avrdude_Linux_64bit/bin/avrdude avrdude_Linux_64bit/etc/avrdude.conf avrdude_Linux_64bit/LICENSE.txt
  export SWB_AVRDUDE_OFFICIAL_LINUX_ELF="$avrdude_root/avrdude_Linux_64bit/bin/avrdude"
  export SWB_AVRDUDE_OFFICIAL_LINUX_CONFIG="$avrdude_root/avrdude_Linux_64bit/etc/avrdude.conf"
  export SWB_AVRDUDE_COPYING="$avrdude_root/avrdude_Linux_64bit/LICENSE.txt"
  build_reference_module avrdude "$avrdude_root"
  sign_reference avrdude acceptance-avrdude "$avrdude_root" "$SWB_SIGNED_AVRDUDE_ARCHIVE" "$SWB_SIGNED_AVRDUDE_RECEIPT"
)

prepare_esp32_qemu() (
  local directory=$1 tag=$2 asset=$3 sha=$4
  mkdir -p "$directory"
  curl --fail --location --silent --show-error --retry 2 --max-time 90 \
    "https://github.com/espressif/qemu/releases/download/$tag/$asset" --output "$directory/$asset"
  printf '%s  %s\n' "$sha" "$directory/$asset" | sha256sum --check --strict
  tar -xf "$directory/$asset" -C "$directory" qemu/bin/qemu-system-xtensa qemu/share/qemu
  local binary="$directory/qemu/bin/qemu-system-xtensa"
  if ldd "$binary" | grep -F 'not found'; then
    prepare_linux_index
    timeout 300s "${ci_apt_command[@]}" install -y --no-install-recommends libgcrypt20 libpixman-1-0 libsdl2-2.0-0 libslirp0 zlib1g
  fi
  "$binary" --version
)

build_esp32_stub_qemu() (
  local directory=$1
  local source="$directory/source" build="$directory/build" tools="$directory/tools"
  local revision=7411393a2f61e6f0b05af00276d30780769e0839
  local patch="$PWD/scripts/fixtures/esp32-qemu-uart-tx-done.patch"
  prepare_linux_index
  timeout 300s "${ci_apt_command[@]}" install -y --no-install-recommends \
    build-essential git pkg-config ninja-build python3-venv python3-tomli \
    libglib2.0-dev zlib1g-dev libpixman-1-dev libfdt-dev libslirp-dev libgcrypt20-dev
  git clone --quiet --depth 1 --branch esp-develop-9.2.2-20261109 https://github.com/espressif/qemu.git "$source"
  [[ $(git -C "$source" rev-parse HEAD) == "$revision" ]]
  git -C "$source" apply --check "$patch"
  git -C "$source" apply "$patch"

  python3 -m venv --system-site-packages "$tools"
  "$tools/bin/python" -m pip install --no-index --find-links="$source/python/wheels" meson==1.5.0 pycotap==1.3.1
  (
    cd "$source"
    GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0='url.https://github.com/qemu/.insteadOf' \
      GIT_CONFIG_VALUE_0='https://gitlab.com/qemu-project/' \
      timeout 180s "$tools/bin/meson" subprojects download keycodemapdb berkeley-softfloat-3 berkeley-testfloat-3
  )
  mkdir -p "$build"
  (
    cd "$build"
    "$source/configure" --target-list=xtensa-softmmu --without-default-features \
      --disable-docs --disable-download --enable-fdt=system --enable-pixman --enable-slirp --enable-gcrypt \
      --python="$tools/bin/python"
  )
  timeout 600s ninja -C "$build" qemu-system-xtensa
  printf 'QEMU source: %s\n' "$revision"
  sha256sum "$patch" "$build/qemu-system-xtensa"
  # Keep the verified upstream firmware data from the release archive.
  install -m 0755 "$build/qemu-system-xtensa" "$directory/qemu/bin/qemu-system-xtensa"
  "$directory/qemu/bin/qemu-system-xtensa" --version
  timeout --kill-after=5s 20s python3 scripts/fixtures/check-esp32-qemu-uart.py "$directory/qemu/bin/qemu-system-xtensa"
)

receipt_dir=artifacts/runtime-preflight
if [[ $mode == --desktop ]]; then receipt_dir=artifacts/e2e; fi
mkdir -p "$receipt_dir"
export SWB_SIGNED_AVRDUDE_ARCHIVE="$avrdude_root/avrdude.zip"
export SWB_SIGNED_AVRDUDE_RECEIPT="$PWD/$receipt_dir/avrdude-signing.json"
prepare_avrdude

if [[ $mode == host ]]; then
  bossac_root="$(mktemp -d "$RUNNER_TEMP/signed-bossac.XXXXXX")"
  bossac_commit="$(node -p 'require("./packages/plugin-sdk/examples/reference-bossac/build-inputs.json").commit')"
  export SWB_SIGNED_BOSSAC_ARCHIVE="$bossac_root/bossac.zip"
  export SWB_SIGNED_BOSSAC_RECEIPT="$PWD/$receipt_dir/bossac-signing.json"
  (
    curl --fail --location --silent --show-error --retry 2 --max-time 90 \
      "https://codeload.github.com/shumatech/BOSSA/zip/$bossac_commit" --output "$bossac_root/source.zip"
    node packages/plugin-sdk/examples/reference-bossac/build.mjs "$bossac_root/source.zip" "$bossac_root/build" \
      | tee "$receipt_dir/bossac-build.log"
    export SWB_BOSSAC_LINUX_ELF="$bossac_root/build/bossac"
    export SWB_BOSSAC_LICENSE="$bossac_root/build/BOSSA-$bossac_commit/LICENSE"
    build_reference_module bossac "$bossac_root"
    sign_reference bossac acceptance-bossac "$bossac_root" "$SWB_SIGNED_BOSSAC_ARCHIVE" "$SWB_SIGNED_BOSSAC_RECEIPT"
  )
  esptool_root="$(mktemp -d "$RUNNER_TEMP/signed-esptool.XXXXXX")"
  esptool_asset=esptool-v5.7.0-linux-amd64.tar.gz
  esptool_sha=f35ac7ab299b1fcdcf2a583ef447705dcc2409c48ecf34178bb30587253b042b
  export SWB_SIGNED_ESPTOOL_ARCHIVE="$esptool_root/esptool.zip"
  export SWB_SIGNED_ESPTOOL_RECEIPT="$PWD/$receipt_dir/esptool-signing.json"
  export SWB_SIGNED_ESPTOOL_ROM_ARCHIVE="$esptool_root/esptool-rom.zip"
  export SWB_SIGNED_ESPTOOL_ROM_RECEIPT="$PWD/$receipt_dir/esptool-rom-signing.json"
  (
    curl --fail --location --silent --show-error --retry 2 --max-time 90 \
      "https://github.com/espressif/esptool/releases/download/v5.7.0/$esptool_asset" \
      --output "$esptool_root/$esptool_asset"
    printf '%s  %s\n' "$esptool_sha" "$esptool_root/$esptool_asset" | sha256sum --check --strict
    tar -xzf "$esptool_root/$esptool_asset" -C "$esptool_root" esptool-linux-amd64/esptool esptool-linux-amd64/LICENSE
    export SWB_ESPTOOL_OFFICIAL_LINUX_ELF="$esptool_root/esptool-linux-amd64/esptool"
    export SWB_ESPTOOL_OFFICIAL_LINUX_LICENSE="$esptool_root/esptool-linux-amd64/LICENSE"
    build_reference_module esptool "$esptool_root"
    sign_reference esptool acceptance-esptool "$esptool_root" "$SWB_SIGNED_ESPTOOL_ARCHIVE" "$SWB_SIGNED_ESPTOOL_RECEIPT"
    SWB_ESPTOOL_QEMU_ROM=1 sign_reference esptool acceptance-esptool-rom "$esptool_root" "$SWB_SIGNED_ESPTOOL_ROM_ARCHIVE" "$SWB_SIGNED_ESPTOOL_ROM_RECEIPT"
  )
  prepare_esp32_qemu "$esptool_root/rom" esp-develop-9.2.2-20260417 \
    qemu-xtensa-softmmu-esp_develop_9.2.2_20260417-x86_64-linux-gnu.tar.xz \
    0eecb2a34a5586c0e59110f77b9343b7b336e82fdb0e1a30e1dc1bab8a547e35
  prepare_esp32_qemu "$esptool_root/stub" esp-develop-9.2.2-20261109 \
    qemu-xtensa-softmmu-esp_develop_9.2.2_20261109-x86_64-linux-gnu.tar.xz \
    fbc3bffa9fa71192847969a627a584aabe2e86d85bed4902a096ff06c2b8a815
  build_esp32_stub_qemu "$esptool_root/stub" | tee "$receipt_dir/esptool-qemu-build.log"
  export SWB_ESP32_QEMU="$esptool_root/rom/qemu/bin/qemu-system-xtensa"
  export SWB_ESP32_QEMU_STUB="$esptool_root/stub/qemu/bin/qemu-system-xtensa"
  export SWB_ESP32_EVIDENCE="$PWD/$receipt_dir/esptool-esp32"
fi

echo "runner kernel: $kernel"
echo "tty0tty source: $driver_revision"
if [[ ! -f $headers/Makefile ]]; then
  prepare_linux_index
  timeout 300s "${ci_apt_command[@]}" install -y --no-install-recommends "linux-headers-$kernel"
fi
git -C "$driver_tree" init --quiet
git -C "$driver_tree" fetch --quiet --depth 1 --no-tags https://github.com/lcgamboa/tty0tty.git "$driver_revision"
[[ $(git -C "$driver_tree" rev-parse FETCH_HEAD) == "$driver_revision" ]]
git -C "$driver_tree" checkout --quiet --detach FETCH_HEAD
make -C "$headers" M="$driver_tree/module" modules
sha256sum "$driver_tree/module/tty0tty.ko"
if [[ $mode == host ]]; then
  # 先以私有 PTY 验证内核流控和挂断换代，再装入驱动核对独立设备节点。
  cargo test --locked -p serial-workbench-host --test pty_roundtrip -- --nocapture --test-threads=1
  cargo test --locked -p serial-workbench-host --test device_runtime_host \
    native_pty_hangup_reopens_the_bound_session_and_rejects_old_tx -- --exact --nocapture --test-threads=1
  cargo test --locked -p serial-workbench-host --test tty0tty_native --no-run
  cargo test --locked -p serial-workbench-host --features firmware-e2e --test tool_handoff --no-run
  cargo test --locked -p serial-workbench-host --features firmware-e2e --lib \
    transmission::serial_tool_recipe::linux::tests::named_configuration_is_canonical_and_rejects_modified_or_replaced_bytes -- --exact
  echo 'Check directory before loading the driver'
  run_test tty0tty_absent_from_directory
fi

loaded=0
cleanup() {
  local status=$?
  if (( loaded )); then
    sudo rmmod tty0tty || status=1
  fi
  exit "$status"
}
trap cleanup EXIT
sudo insmod "$driver_tree/module/tty0tty.ko"
loaded=1
udevadm settle --timeout=10
[[ -c ${ports[0]} && -c ${ports[1]} ]]
grep -E '^tty0tty[[:space:]]' /proc/tty/drivers
stat -c '%n %a %U:%G %t:%T' "${ports[@]}"

if [[ $mode == host ]]; then
  echo 'Check ordinary process access with the device restricted'
  sudo chmod 000 -- "${ports[0]}"
  run_test tty0tty_obeys_native_permissions
fi

echo 'Check actual data, control lines, configuration, and release through the serial backend'
sudo chgrp "$(id -gn)" -- "${ports[@]}"
sudo chmod 660 -- "${ports[@]}"
stat -c '%n %a %U:%G %t:%T' "${ports[@]}"
if [[ $mode == --desktop ]]; then
  export SWB_E2E_GTK_NATIVE_PICKERS=1 GDK_BACKEND=x11 GTK_USE_PORTAL=0 NO_AT_BRIDGE=0 GTK_MODULES=atk-bridge LANG=C.UTF-8 WEBKIT_DMABUF_RENDERER_FORCE_SHM=1
  dbus-run-session -- xvfb-run -a sh -c 'openbox >artifacts/e2e/firmware-openbox.log 2>&1 & exec pnpm test:e2e --interactive --skip-build --firmware'
  shopt -s nullglob
  receipts=(artifacts/e2e/signed-firmware-*/native-firmware-lifecycle.json)
  [[ ${#receipts[@]} -eq 1 ]]
  node - "${receipts[0]}" <<'NODE'
  const assert = require("node:assert/strict");
  const receipt = require(require("node:path").resolve(process.argv[2]));
  assert.equal(receipt.packages.length, 2);
  assert.equal(receipt.installed.installed.picker.returnedFocus, true);
  assert.equal(receipt.secondaryInstalled.installed.picker.returnedFocus, true);
  for (const mode of ["raw", "success", "failure", "cancel"]) {
    assert.equal(receipt.receipts[mode]?.portReturned, true, mode);
    assert.equal(receipt.receipts[mode]?.picker?.returnedFocus, true, mode);
  }
NODE
else
  run_test tty0tty_transfers_and_releases_native_endpoints
  timeout 90s cargo test --locked -p serial-workbench-host --features firmware-e2e --test tool_handoff \
    linux_signed_recipe_writes_and_returns_the_real_serial_pair -- --ignored --exact --nocapture --test-threads=1
  timeout 90s cargo test --locked -p serial-workbench-host --features firmware-e2e --test tool_handoff \
    linux_named_signed_recipe_writes_and_returns_the_real_serial_pair -- --ignored --exact --nocapture --test-threads=1
  [[ -c /dev/tnt2 && -c /dev/tnt3 ]]
  sudo chgrp "$(id -gn)" -- /dev/tnt2 /dev/tnt3
  sudo chmod 660 -- /dev/tnt2 /dev/tnt3
  timeout 90s cargo test --locked -p serial-workbench-host --features firmware-e2e --test tool_handoff \
    linux_signed_recipe_quarantines_the_port_after_host_and_owner_crash -- --ignored --exact --nocapture --test-threads=1
  timeout 90s cargo test --locked -p serial-workbench-host --features firmware-e2e --test tool_handoff official_linux_avrdude_ -- --ignored --nocapture --test-threads=1
  timeout 150s cargo test --locked -p serial-workbench-host --features firmware-e2e --test tool_handoff official_linux_esptool_ -- --ignored --nocapture --test-threads=1
  timeout 90s cargo test --locked -p serial-workbench-host --features firmware-e2e --test tool_handoff official_linux_bossac_ -- --ignored --nocapture --test-threads=1
fi

echo 'Check directory after unloading the driver'
sudo rmmod tty0tty
loaded=0
udevadm settle --timeout=10
[[ ! -d /sys/module/tty0tty && ! -e /sys/class/tty/tnt0 && ! -e /sys/class/tty/tnt1 ]]
if [[ $mode == host ]]; then
  run_test tty0tty_absent_from_directory

  # PTY 不经过 UART 接收水位控制。在无网络、无硬件直通的客体中运行同一个 Rust 测试程序。
  prepare_linux_index
  timeout 240s "${ci_apt_command[@]}" install -y --no-install-recommends qemu-system-x86 busybox-static cpio
  uart=$(mktemp -d "$RUNNER_TEMP/uart.XXXXXX")
  root=$uart/root
  mkdir -p "$root"/{dev,proc,tmp,sys}
  sudo cat "/boot/vmlinuz-$kernel" > "$uart/kernel"
  install -m 755 "$(command -v busybox)" "$root/busybox"
  test_bin=$(cargo test --locked -p serial-workbench-host --test pty_roundtrip --no-run --message-format=json |
    jq -r 'select(.target.name == "pty_roundtrip" and .executable != null) | .executable')
  strip -o "$root/probe" "$test_bin"
  chmod 755 "$root/probe"
  ldd "$test_bin" | awk '{for (i=1;i<=NF;i++) if ($i ~ /^\//) print $i}' |
    xargs -r cp -L --parents -t "$root"
  cat > "$root/init" <<'INIT'
#!/busybox sh
set -eu
/busybox mount -t devtmpfs devtmpfs /dev
exec </dev/ttyS0 >/dev/ttyS0 2>&1
/busybox mount -t proc proc /proc
/busybox mount -t sysfs sysfs /sys
/probe --ignored --exact linux_qemu_uart_sends_xoff_and_xon --nocapture --test-threads=1
/busybox reboot -f
INIT
  chmod 755 "$root/init"
  (cd "$root" && find . -print0 | cpio --null -o -H newc) > "$uart/initramfs"
  timeout 130s python3 scripts/fixtures/check-linux-uart.py "$uart"
fi
