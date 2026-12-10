#!/usr/bin/env bash

usb_fixture_dummy_loaded=0
usb_fixture_raw_loaded=0
usb_fixture_peer_pid=
usb_fixture_path=

require_usb_fixture_runner() {
  if [[ ${GITHUB_ACTIONS:-} != true || ${RUNNER_ENVIRONMENT:-} != github-hosted || ${RUNNER_OS:-} != Linux || $EUID == 0 ]]; then
    echo 'USB fixture acceptance requires an unprivileged job on a disposable GitHub-hosted Linux VM.' >&2
    return 2
  fi
}

prepare_usb_fixture() {
  require_usb_fixture_runner || return
  local usb_dir=$1 usb_receipt_dir=$2 running_kernel
  running_kernel=$(uname -r)
  echo "Runner kernel: $running_kernel"
  if [[ -r /boot/config-$running_kernel ]]; then
    grep -E 'USB_(GADGET|DUMMY_HCD|RAW_GADGET)([= ]| is)' "/boot/config-$running_kernel" || true
  fi
  if [[ -d /sys/module/dummy_hcd || -d /sys/module/raw_gadget ]]; then
    echo 'The runner must start without an active USB fixture.' >&2
    return 2
  fi

  local -a kernel_packages=()
  if ! modinfo raw_gadget >/dev/null 2>&1; then kernel_packages+=("linux-modules-extra-$running_kernel"); fi
  if ! modinfo dummy_hcd >/dev/null 2>&1 && [[ ! -f /lib/modules/$running_kernel/build/Makefile ]]; then
    kernel_packages+=("linux-headers-$running_kernel")
  fi
  if (( ${#kernel_packages[@]} )); then
    prepare_linux_index
    timeout 600s "${ci_apt_command[@]}" install -y --no-install-recommends "${kernel_packages[@]}"
  fi

  trap 'cleanup_usb_fixture "$?"' EXIT
  if modinfo dummy_hcd >/dev/null 2>&1; then
    sudo modprobe dummy_hcd
    usb_fixture_dummy_loaded=1
  else
    case "$running_kernel" in
      6.8.*) ;;
      *) echo "No pinned Dummy HCD source for $running_kernel" >&2; return 2 ;;
    esac
    curl --fail --location --silent --show-error --retry 2 --max-time 45 \
      'https://cdn.jsdelivr.net/gh/torvalds/linux@v6.8/drivers/usb/gadget/udc/dummy_hcd.c' \
      --output "$usb_dir/dummy_hcd.c"
    printf '%s  %s\n' 6892efeaca7d13e0f8ba172fac6b9607f9ac5c60de1a5f1812a57eb7998fd993 \
      "$usb_dir/dummy_hcd.c" | sha256sum --check --strict
    printf 'obj-m := dummy_hcd.o\n' > "$usb_dir/Makefile"
    make -C "/lib/modules/$running_kernel/build" M="$usb_dir" modules
    sudo modprobe udc_core
    sudo insmod "$usb_dir/dummy_hcd.ko"
    usb_fixture_dummy_loaded=1
    sha256sum "$usb_dir/dummy_hcd.ko" | tee "$usb_receipt_dir/dummy-hcd-build.txt"
  fi
  sudo modprobe raw_gadget
  usb_fixture_raw_loaded=1
  test -c /dev/raw-gadget
  test -d /sys/class/udc/dummy_udc.0
  modinfo -F filename raw_gadget
  sudo chown "$EUID:$(id -g)" /dev/raw-gadget
}

find_usb_peer() {
  local expected_serial=$1 directory
  for directory in /sys/bus/usb/devices/*; do
    if [[ -r $directory/serial && $(cat "$directory/serial" 2>/dev/null) == "$expected_serial" ]]; then
      printf '%s\n' "$directory"
      return
    fi
  done
  return 1
}

# Both fixtures accept the UDC, flash file, and scenario as positional arguments.
start_usb_peer() {
  if (( ! usb_fixture_raw_loaded )) || [[ -n $usb_fixture_peer_pid ]]; then
    echo 'Prepare a USB fixture and stop any previous peer before starting another.' >&2
    return 2
  fi
  local executable=$1 expected_serial=$2 flash=$3 scenario=$4 trace=$5 peer_log=$6
  local usb= attempt bus address node
  "$executable" dummy_udc.0 "$flash" "$scenario" > "$trace" 2> "$peer_log" &
  usb_fixture_peer_pid=$!
  for (( attempt=0; attempt<100; attempt++ )); do
    if usb=$(find_usb_peer "$expected_serial"); then break; fi
    if ! kill -0 "$usb_fixture_peer_pid" 2>/dev/null; then break; fi
    sleep 0.1
  done
  if [[ -z $usb ]]; then
    cat "$peer_log" >&2 || true
    echo "The independent USB peer $expected_serial did not enumerate." >&2
    return 1
  fi
  bus=$(cat "$usb/busnum")
  address=$(cat "$usb/devnum")
  printf -v node '/dev/bus/usb/%03d/%03d' "$((10#$bus))" "$((10#$address))"
  udevadm settle --timeout=10
  sudo chown "$EUID:$(id -g)" "$node"
  usb_fixture_path=${usb##*/}
}

stop_usb_peer() {
  if [[ -n $usb_fixture_peer_pid ]]; then
    kill "$usb_fixture_peer_pid" 2>/dev/null || true
    wait "$usb_fixture_peer_pid" || true
    usb_fixture_peer_pid=
    usb_fixture_path=
  fi
}

run_usb_firmware_desktop() (
  local log=$1
  export SWB_E2E_GTK_NATIVE_PICKERS=1 GDK_BACKEND=x11 GTK_USE_PORTAL=0 NO_AT_BRIDGE=0 GTK_MODULES=atk-bridge LANG=C.UTF-8 WEBKIT_DMABUF_RENDERER_FORCE_SHM=1
  dbus-run-session -- xvfb-run -a sh -c 'openbox >"$1" 2>&1 & exec pnpm test:e2e --interactive --skip-build --firmware' sh "$log"
)

cleanup_usb_fixture() {
  local status=$1
  stop_usb_peer
  if (( usb_fixture_raw_loaded )); then sudo rmmod raw_gadget || status=1; fi
  if (( usb_fixture_dummy_loaded )); then sudo rmmod dummy_hcd || status=1; fi
  exit "$status"
}
