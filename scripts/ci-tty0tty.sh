#!/usr/bin/env bash
set -euo pipefail

if [[ ${GITHUB_ACTIONS:-} != true || ${RUNNER_ENVIRONMENT:-} != github-hosted || ${RUNNER_OS:-} != Linux || $EUID == 0 ]]; then
  echo 'tty0tty acceptance requires an unprivileged job on a disposable GitHub-hosted Linux VM.' >&2
  exit 2
fi

source scripts/ci-linux-deps.sh
readonly driver_revision=e2ab36ea251ab24f91925d3dfe7bf8798d29468c
readonly kernel="$(uname -r)"
readonly headers="/lib/modules/$kernel/build"
readonly driver_tree="$(mktemp -d "$RUNNER_TEMP/tty0tty.XXXXXX")"
readonly -a ports=(/dev/tnt0 /dev/tnt1)

if [[ -d /sys/module/tty0tty || -e ${ports[0]} || -e ${ports[1]} ]]; then
  echo 'The runner must start without a preinstalled tty0tty fixture.' >&2
  exit 2
fi

run_test() {
  timeout 90s cargo test --locked -p serial-workbench-host --test tty0tty_native "$1" -- --ignored --exact --nocapture --test-threads=1
}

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
cargo test --locked -p serial-workbench-host --test tty0tty_native --no-run
cargo test --locked -p serial-workbench-host --features firmware-e2e --test tool_handoff --no-run

echo 'Check directory before loading the driver'
run_test tty0tty_absent_from_directory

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

echo 'Check ordinary process access with the device restricted'
sudo chmod 000 -- "${ports[0]}"
run_test tty0tty_obeys_native_permissions

echo 'Check actual data, control lines, configuration, and release through the serial backend'
sudo chgrp "$(id -gn)" -- "${ports[@]}"
sudo chmod 660 -- "${ports[@]}"
stat -c '%n %a %U:%G %t:%T' "${ports[@]}"
run_test tty0tty_transfers_and_releases_native_endpoints
timeout 90s cargo test --locked -p serial-workbench-host --features firmware-e2e --test tool_handoff linux_signed_recipe_writes_and_returns_the_real_serial_pair -- --ignored --exact --nocapture

echo 'Check directory after unloading the driver'
sudo rmmod tty0tty
loaded=0
udevadm settle --timeout=10
[[ ! -d /sys/module/tty0tty && ! -e /sys/class/tty/tnt0 && ! -e /sys/class/tty/tnt1 ]]
run_test tty0tty_absent_from_directory
