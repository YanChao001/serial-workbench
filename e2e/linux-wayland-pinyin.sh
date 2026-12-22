#!/usr/bin/env bash
# 外层 Xvfb 只向嵌套合成器投递按键，工作台只能连接私有 Wayland 显示。
set -euo pipefail
[[ ${RUNNER_ENVIRONMENT:-} == github-hosted && ${GITHUB_ACTIONS:-} == true && ${SWB_E2E_ATSPI:-} == 1 ]]
: "${DISPLAY:?}" "${DBUS_SESSION_BUS_ADDRESS:?}" "${RUNNER_TEMP:?}"
export XDG_RUNTIME_DIR
XDG_RUNTIME_DIR=$(mktemp -d "$RUNNER_TEMP/wayland-pinyin.XXXXXXXX")
cleanup() {
  if [[ -n ${compositor:-} ]]; then
    kill "$compositor" 2>/dev/null || true
    wait "$compositor" || true
  fi
  rm -rf -- "$XDG_RUNTIME_DIR"
}
compositor=
trap cleanup EXIT
export XDG_CONFIG_HOME="$XDG_RUNTIME_DIR/config"
mkdir -p "$XDG_CONFIG_HOME"
dpkg-query -W weston
xset r off
weston --backend=x11-backend.so --renderer=pixman --idle-time=0 \
  --width=1440 --height=1000 --socket=swb-pinyin &
compositor=$!
export SWB_E2E_WESTON_WINDOW
SWB_E2E_WESTON_WINDOW=$(timeout 20 xdotool search --sync --onlyvisible --name '[Ww]eston')
[[ $SWB_E2E_WESTON_WINDOW =~ ^[1-9][0-9]*$ ]]
xdotool windowfocus --sync "$SWB_E2E_WESTON_WINDOW"
[[ $(xdotool getwindowfocus) == "$SWB_E2E_WESTON_WINDOW" ]]
export XDG_SESSION_TYPE=wayland GDK_BACKEND=wayland WAYLAND_DISPLAY=swb-pinyin
for _ in {1..100}; do
  kill -0 "$compositor"
  [[ -S $XDG_RUNTIME_DIR/$WAYLAND_DISPLAY ]] && break
  sleep 0.1
done
[[ -S $XDG_RUNTIME_DIR/$WAYLAND_DISPLAY ]]
bash e2e/linux-ibus.sh
