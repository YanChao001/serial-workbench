#!/usr/bin/env bash
# 每种桌面使用独立的会话总线，不与 IBus、Orca 共享按键或用户配置。
set -euo pipefail
[[ ${RUNNER_ENVIRONMENT:-} == github-hosted && ${GITHUB_ACTIONS:-} == true ]]
module=fcitx
launcher=()
if [[ ${GDK_BACKEND:-} == wayland ]]; then
  [[ ${SWB_E2E_COMPOSITOR_WINDOW:-} =~ ^[1-9][0-9]*$ && -S ${XDG_RUNTIME_DIR:?}/${WAYLAND_DISPLAY:?} ]]
  launcher=(env -u DISPLAY)
  if [[ -S ${SWAYSOCK:-} ]]; then
    # 直接经合成器收发原生输入协议。
    module=wayland
  else
    [[ $WAYLAND_DISPLAY == swb-pinyin ]]
    # Weston 已占用输入法接口。Fcitx 只经本次会话总线服务 GTK。
    launcher+=(-u WAYLAND_DISPLAY)
  fi
else
  [[ ${GDK_BACKEND:-} == x11 ]]
fi
: "${DISPLAY:?}" "${DBUS_SESSION_BUS_ADDRESS:?}" "${RUNNER_TEMP:?}"
export XDG_CONFIG_HOME
XDG_CONFIG_HOME=$(mktemp -d "$RUNNER_TEMP/fcitx.XXXXXXXX")
export XDG_DATA_HOME="$XDG_CONFIG_HOME/data"
mkdir "$XDG_CONFIG_HOME/fcitx5" "$XDG_DATA_HOME"
cat > "$XDG_CONFIG_HOME/fcitx5/profile" <<'EOF'
[Groups/0]
Name=Default
Default Layout=us
DefaultIM=pinyin

[Groups/0/Items/0]
Name=keyboard-us

[Groups/0/Items/1]
Name=pinyin

[GroupOrder]
0=Default
EOF
dpkg-query -W fcitx5 fcitx5-frontend-gtk3 fcitx5-pinyin
"${launcher[@]}" fcitx5 -D --disable=ibus &
input_method=$!
cleanup() {
  kill "$input_method" 2>/dev/null || true
  wait "$input_method" || true
}
trap cleanup EXIT
for _ in {1..100}; do
  kill -0 "$input_method"
  # 直接查询总线。提前调用 fcitx5-remote 会激活另一个实例，抢占本次进程的服务名。
  owner=$(gdbus call --session --timeout 5 --dest org.freedesktop.DBus \
    --object-path /org/freedesktop/DBus --method org.freedesktop.DBus.GetConnectionUnixProcessID \
    org.fcitx.Fcitx5 2>/dev/null || true)
  if [[ $owner == "(uint32 $input_method,)" ]]; then
    SWB_E2E_FCITX_PID=$input_method GTK_IM_MODULE=$module pnpm test:e2e --interactive --skip-build --virtual-only
    exit 0
  fi
  sleep 0.2
done
echo "Fcitx bus owner: $owner, expected PID $input_method" >&2
exit 1
