#!/usr/bin/env bash
set -euo pipefail

if [[ ${GITHUB_ACTIONS:-} != true || ${RUNNER_ENVIRONMENT:-} != github-hosted || ${RUNNER_OS:-} != Linux || $EUID == 0 ]]; then
  echo 'USB DFU acceptance requires an unprivileged job on a disposable GitHub-hosted Linux VM.' >&2
  exit 2
fi

source scripts/ci-linux-deps.sh
readonly kernel="$(uname -r)"
echo "Runner kernel: $kernel"
if [[ -r /boot/config-$kernel ]]; then
  grep -E 'USB_(GADGET|DUMMY_HCD|RAW_GADGET)([= ]| is)' "/boot/config-$kernel" || true
fi

if ! modinfo dummy_hcd >/dev/null 2>&1 || ! modinfo raw_gadget >/dev/null 2>&1; then
  prepare_linux_index
  timeout 300s "${ci_apt_command[@]}" install -y --no-install-recommends "linux-modules-extra-$kernel"
fi

dummy_loaded=0
raw_loaded=0
cleanup() {
  local status=$?
  if (( raw_loaded )); then sudo rmmod raw_gadget || status=1; fi
  if (( dummy_loaded )); then sudo rmmod dummy_hcd || status=1; fi
  exit "$status"
}
trap cleanup EXIT

if [[ -d /sys/module/dummy_hcd || -d /sys/module/raw_gadget ]]; then
  echo 'The runner must start without an active USB fixture.' >&2
  exit 2
fi
sudo modprobe dummy_hcd
dummy_loaded=1
sudo modprobe raw_gadget
raw_loaded=1
test -c /dev/raw-gadget
test -d /sys/class/udc/dummy_udc.0
modinfo -F filename dummy_hcd
modinfo -F filename raw_gadget
