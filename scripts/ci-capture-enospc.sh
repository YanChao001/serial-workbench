#!/usr/bin/env bash
# Cargo 只把本次编译的 Host 单测和用例参数交给这个 runner。
set -euo pipefail
if [[ ${GITHUB_ACTIONS:-} != true || ${GITHUB_EVENT_NAME:-} != workflow_dispatch ||
      ${RUNNER_ENVIRONMENT:-} != github-hosted || ${RUNNER_OS:-} != Linux || $EUID == 0 ]]; then
  echo 'This test needs an unprivileged user on a disposable GitHub Linux runner' >&2
  exit 2
fi

runner_temp=$(realpath -e "$RUNNER_TEMP")
root=$(mktemp -d "$runner_temp/swb-capture-enospc.XXXXXXXX")
trap 'rmdir -- "$root"' EXIT

# 只有挂载和卸载需要特权。测试二进制、构建缓存、恢复副本和日志全部留在挂载外。
sudo -n unshare --mount --propagation private -- /bin/bash -seu -- \
  "$root" "$EUID" "$(id -g)" "$@" <<'NAMESPACE'
root=$1
uid=$2
gid=$3
shift 3
mount -t tmpfs -o "size=4M,uid=$uid,gid=$gid,mode=0700,nodev,nosuid,noexec" swb-capture-enospc "$root"
cleanup() {
  umount "$root" || exit 1
  if mountpoint -q "$root"; then exit 1; fi
  echo 'unmounted=true'
}
trap cleanup EXIT
[[ $(findmnt -rn -M "$root" -o FSTYPE,PROPAGATION) == 'tmpfs private' ]]
setpriv --reuid="$uid" --regid="$gid" --clear-groups --no-new-privs \
  env -i GITHUB_ACTIONS=true GITHUB_EVENT_NAME=workflow_dispatch RUNNER_ENVIRONMENT=github-hosted \
  RUNNER_TEMP="${root%/*}" SWB_TEST_ENOSPC_TMPFS="$root" "$@"
NAMESPACE

if mountpoint -q "$root"; then exit 1; fi
