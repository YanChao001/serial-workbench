#!/usr/bin/env bash
set -euo pipefail

if [[ ${GITHUB_ACTIONS:-} != true || ${RUNNER_ENVIRONMENT:-} != github-hosted || ${RUNNER_OS:-} != Linux || $EUID == 0 ]]; then
  echo 'USB DFU acceptance requires an unprivileged job on a disposable GitHub-hosted Linux VM.' >&2
  exit 2
fi

source scripts/ci-linux-deps.sh
readonly kernel="$(uname -r)"
readonly fixture_dir="$(mktemp -d "$RUNNER_TEMP/usb-dfu.XXXXXX")"
readonly receipt_dir="$PWD/artifacts/runtime-preflight/usb-dfu"
mkdir -p "$receipt_dir"
printf 'source=%s\nkernel=%s\n' "$GITHUB_SHA" "$kernel" > "$receipt_dir/source.txt"
echo "Runner kernel: $kernel"
if [[ -r /boot/config-$kernel ]]; then
  grep -E 'USB_(GADGET|DUMMY_HCD|RAW_GADGET)([= ]| is)' "/boot/config-$kernel" || true
fi

kernel_packages=()
if ! modinfo raw_gadget >/dev/null 2>&1; then kernel_packages+=("linux-modules-extra-$kernel"); fi
if ! modinfo dummy_hcd >/dev/null 2>&1 && [[ ! -f /lib/modules/$kernel/build/Makefile ]]; then
  kernel_packages+=("linux-headers-$kernel")
fi
if (( ${#kernel_packages[@]} )); then
  prepare_linux_index
  timeout 600s "${ci_apt_command[@]}" install -y --no-install-recommends "${kernel_packages[@]}"
fi

dummy_loaded=0
raw_loaded=0
peer_pid=
stop_peer() {
  if [[ -n $peer_pid ]]; then
    kill "$peer_pid" 2>/dev/null || true
    wait "$peer_pid" || true
    peer_pid=
  fi
}
cleanup() {
  local status=$?
  stop_peer
  if (( raw_loaded )); then sudo rmmod raw_gadget || status=1; fi
  if (( dummy_loaded )); then sudo rmmod dummy_hcd || status=1; fi
  exit "$status"
}
trap cleanup EXIT

if [[ -d /sys/module/dummy_hcd || -d /sys/module/raw_gadget ]]; then
  echo 'The runner must start without an active USB fixture.' >&2
  exit 2
fi
if modinfo dummy_hcd >/dev/null 2>&1; then
  sudo modprobe dummy_hcd
else
  case "$kernel" in
    6.8.*) ;;
    *) echo "No pinned Dummy HCD source for $kernel" >&2; exit 2 ;;
  esac
  curl --fail --location --silent --show-error --retry 2 --max-time 45 \
    'https://cdn.jsdelivr.net/gh/torvalds/linux@v6.8/drivers/usb/gadget/udc/dummy_hcd.c' \
    --output "$fixture_dir/dummy_hcd.c"
  printf '%s  %s\n' 6892efeaca7d13e0f8ba172fac6b9607f9ac5c60de1a5f1812a57eb7998fd993 \
    "$fixture_dir/dummy_hcd.c" | sha256sum --check --strict
  printf 'obj-m := dummy_hcd.o\n' > "$fixture_dir/Makefile"
  make -C "/lib/modules/$kernel/build" M="$fixture_dir" modules
  sudo modprobe udc_core
  sudo insmod "$fixture_dir/dummy_hcd.ko"
  sha256sum "$fixture_dir/dummy_hcd.ko" | tee "$receipt_dir/dummy-hcd-build.txt"
fi
dummy_loaded=1
sudo modprobe raw_gadget
raw_loaded=1
test -c /dev/raw-gadget
test -d /sys/class/udc/dummy_udc.0
modinfo -F filename raw_gadget
sudo chown "$EUID:$(id -g)" /dev/raw-gadget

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

fixture_path() {
  local directory
  for directory in /sys/bus/usb/devices/*; do
    if [[ -r $directory/serial && $(cat "$directory/serial" 2>/dev/null) == SWBDFUTEST001 ]]; then
      printf '%s\n' "$directory"
      return
    fi
  done
  return 1
}

for mode in write corrupt cancel; do
  export SWB_DFU_ACCEPTANCE_MODE="$mode"
  export SWB_DFU_ACCEPTANCE_FLASH="$fixture_dir/$mode.flash"
  export SWB_DFU_ACCEPTANCE_TRACE="$receipt_dir/$mode-usb-requests.log"
  "$fixture_dir/dfu-peer" dummy_udc.0 "$SWB_DFU_ACCEPTANCE_FLASH" "$mode" \
    > "$SWB_DFU_ACCEPTANCE_TRACE" 2> "$receipt_dir/$mode-peer.log" &
  peer_pid=$!
  usb=
  for (( attempt=0; attempt<100; attempt++ )); do
    if usb=$(fixture_path); then break; fi
    if ! kill -0 "$peer_pid" 2>/dev/null; then break; fi
    sleep 0.1
  done
  if [[ -z $usb ]]; then
    cat "$receipt_dir/$mode-peer.log" >&2
    echo 'The independent DFU peer did not enumerate.' >&2
    exit 1
  fi
  bus=$(cat "$usb/busnum")
  address=$(cat "$usb/devnum")
  printf -v node '/dev/bus/usb/%03d/%03d' "$((10#$bus))" "$((10#$address))"
  udevadm settle --timeout=10
  sudo chown "$EUID:$(id -g)" "$node"
  export SWB_DFU_ACCEPTANCE_PATH="${usb##*/}"
  "$SWB_DFU_UTIL_LINUX_ELF" --list --device ,0483:df11 | tee "$receipt_dir/$mode-initial-list.log"
  grep -F 'serial="SWBDFUTEST001"' "$receipt_dir/$mode-initial-list.log"
  timeout 90s cargo test --locked -p serial-workbench-host --test tool_handoff \
    usb_dfu_peer::signed_dfu_util_uses_the_linux_usb_device -- --ignored --exact --nocapture --test-threads=1 \
    2>&1 | tee "$receipt_dir/$mode-host.log"
  grep -F 'test result: ok. 1 passed; 0 failed' "$receipt_dir/$mode-host.log"
  stop_peer
  udevadm settle --timeout=10
done
