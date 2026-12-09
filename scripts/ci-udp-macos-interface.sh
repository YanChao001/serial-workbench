#!/usr/bin/env bash
set -euo pipefail

[[ "${RUNNER_ENVIRONMENT:-}" == "github-hosted" && "$(uname -s)" == "Darwin" ]]
left=
right=
group4=0
limited=0
group6=0
cleanup() {
  local result=$?
  if (( group6 )); then sudo -n /sbin/route -n delete -inet6 -host "ff02::114%$left" || result=1; fi
  if (( limited )); then sudo -n /sbin/route -n delete -host 255.255.255.255 || result=1; fi
  if (( group4 )); then sudo -n /sbin/route -n delete -host 239.255.15.42 || result=1; fi
  if [[ "$right" =~ ^feth[0-9]+$ ]]; then sudo -n /sbin/ifconfig "$right" destroy || result=1; fi
  if [[ "$left" =~ ^feth[0-9]+$ ]]; then sudo -n /sbin/ifconfig "$left" destroy || result=1; fi
  exit "$result"
}
trap cleanup EXIT

left="$(sudo -n /sbin/ifconfig feth create)"
[[ "$left" =~ ^feth[0-9]+$ ]]
right="$(sudo -n /sbin/ifconfig feth create)"
[[ "$right" =~ ^feth[0-9]+$ && "$right" != "$left" ]]
sudo -n /sbin/ifconfig "$left" peer "$right"
sudo -n /sbin/ifconfig "$left" inet 198.18.250.1 netmask 255.255.255.0 up
sudo -n /sbin/ifconfig "$right" inet 198.18.250.2 netmask 255.255.255.0 up
sudo -n /sbin/ifconfig "$left" inet6 fe80::6b:1 prefixlen 64 alias
sudo -n /sbin/ifconfig "$right" inet6 fe80::6b:2 prefixlen 64 alias

sudo -n /sbin/route -n add -host 239.255.15.42 -interface "$left"
group4=1
sudo -n /sbin/route -n add -host 255.255.255.255 -interface "$left"
limited=1
sudo -n /sbin/route -n add -inet6 -host "ff02::114%$left" -interface "$left"
group6=1
for _ in {1..10}; do
  if /sbin/ifconfig "$left" | grep -F 'inet6 fe80::6b:1%' | grep -vq tentative; then break; fi
  sleep 1
done
/sbin/ifconfig "$left"
export SWB_UDP_TEST_INTERFACE="$left"
# Limited broadcasts can re-enter through both sides of the virtual Ethernet link.
export SWB_UDP_DUPLICATE_LIMITED_BROADCAST=1
bash scripts/ci-udp-interfaces.sh
