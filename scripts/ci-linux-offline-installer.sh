#!/usr/bin/env bash
set -euo pipefail

if [[ "${GITHUB_ACTIONS:-}" != true || "${RUNNER_OS:-}" != Linux || "$(id -u)" == 0 ]]; then
  echo 'Offline installation requires an independent Linux runner and its unprivileged user' >&2
  exit 2
fi

suite=${1-linux-offline-installer}
case "$suite" in
  linux-offline-installer|linux-pairing-offline-installer) ;;
  *) echo 'Unknown Debian acceptance suite' >&2; exit 2 ;;
esac
target=x86_64-unknown-linux-gnu
output="$PWD/artifacts/offline-installer"
fixtures="$PWD/scripts/ci-offline-references.sh"
mkdir -p "$output"
printf '%s\n' "$suite" > "$output/suite.txt"
printf 'source=%s\ntarget=%s\n' "$GITHUB_SHA" "$target" > "$output/source.txt"
pnpm app:build --target "$target" --bundles deb --optimize speed --no-sign
version=$(node -p 'require("./package.json").version')
name=$(node -p 'require("./app.config.json").name')
dist="$PWD/artifacts/$version/$target/installers"
shopt -s nullglob
packages=("$dist/deb"/*.deb)
if [[ ${#packages[@]} != 1 ]]; then
  printf 'Expected one Debian package in %s/deb, found %s\n' "$dist" "${#packages[@]}" >&2
  exit 1
fi
deb=${packages[0]}
cp -- "$dist/components.json" "$output/components.json"
sha256sum -- "$deb" > "$output/installer.sha256.txt"

test_bin=
if [[ "$suite" == linux-offline-installer ]]; then
  source "$fixtures"
  test_bin=$(prepare_offline_references "$output")
  [[ -x "$test_bin" ]]
fi

scratch=$(mktemp -d /tmp/swb-installer.XXXXXX)
sudo -n unshare --net /bin/bash -s -- "$(readlink /proc/self/ns/net)" "$(id -u)" "$(id -g)" "$deb" "$output" "$test_bin" "$name" "$scratch" "$fixtures" 2>&1 <<'OFFLINE' | tee "$output/installed-reference.log"
set -euo pipefail
parent_ns=$1
runner_uid=$2
runner_gid=$3
deb=$4
output=$5
test_bin=$6
name=$7
scratch=$8
fixtures=$9

child_ns=$(readlink /proc/self/ns/net)
printf 'parent=%s\nchild=%s\n' "$parent_ns" "$child_ns"
[[ "$child_ns" != "$parent_ns" ]]
ip -brief link show
[[ $(ip -brief link show) == lo*DOWN* && $(ip -o link show | wc -l) == 1 ]]
[[ -z $(ip -o address show) && -z $(ip -4 route show table all) && -z $(ip -6 route show table all) ]]

dpkg --install "$deb"
package=$(dpkg-deb --field "$deb" Package)
dpkg-query -W -f='${Status} ${Version}\n' "$package"
dpkg-query -L "$package"
sha256sum /usr/bin/serial-workbench{,-host,-cli,-mcp} "/usr/lib/$name/runtime/node-release.json"
find "/usr/lib/$name/runtime" -type l -printf '%P -> %l\n'

# 配对专项仅安装并核对产物。完整专项已在安装前验证参考测试程序可执行。
if [[ -z "$test_bin" ]]; then
  echo 'Installed pairing suite only. Reference plugins were not tested.'
  exit 0
fi

# 去掉管理员身份与环境。测试使用安装版的程序和资源，工作目录与 PATH 不提供 Node 后备。
cd "$scratch"
run_group() {
  setpriv --reuid="$runner_uid" --regid="$runner_gid" --init-groups --inh-caps=-all --ambient-caps=-all \
    env -i LANG=C.UTF-8 TMPDIR="$scratch" \
    /bin/bash -c 'set -euo pipefail; source "$1"; run_offline_references "$2" "$3" /usr/bin "$4" "" "$0"' \
    "$1" "$fixtures" "$output" "$test_bin" "/usr/lib/$name"
}
run_group offline 2>&1 | tee "$output/installed-core.log"
grep -F 'test result: ok. 7 passed; 0 failed' "$output/installed-core.log"

# 保持独立网络命名空间，仅打开本机回环，仍无外部接口或默认路由。
ip link set lo up
ip -brief address show
[[ $(ip -o link show | wc -l) == 1 && -z $(ip -4 route show default) && -z $(ip -6 route show default) ]]
run_group loopback 2>&1 | tee "$output/installed-transport.log"
grep -F 'test result: ok. 1 passed; 0 failed' "$output/installed-transport.log"
grep -F 'ble_installed archive=' "$output/installed-transport.log"
OFFLINE
node scripts/ci-desktop-notices.mjs "/usr/lib/$name" "$deb" "$output/components.json" deb-installed > "$output/desktop-notices.json"
if [[ "$suite" == linux-offline-installer ]]; then
  check_installed_references "$output"
fi

# 配对在新的网络命名空间内运行，只给普通用户开放回环。
sudo -n unshare --net /bin/bash -s -- "$(id -u)" "$(id -g)" \
  LANG=C.UTF-8 HOME="$HOME" PATH="$PATH" GITHUB_ACTIONS=true GITHUB_SHA="$GITHUB_SHA" \
  node e2e/paired-workbench-acceptance.mjs "$target" "$output/installed-pairing" \
    --installed "/usr/lib/$name" "$deb" "$output/desktop-notices.json" 2>&1 <<'PAIR' | tee "$output/installed-pairing.log"
set -euo pipefail
runner_uid=$1
runner_gid=$2
shift 2
ip link set lo up
ip -brief address show
[[ $(ip -o link show | wc -l) == 1 && -z $(ip -4 route show default) && -z $(ip -6 route show default) ]]
exec setpriv --reuid="$runner_uid" --regid="$runner_gid" --init-groups --inh-caps=-all --ambient-caps=-all \
  --no-new-privs env -i "$@"
PAIR
