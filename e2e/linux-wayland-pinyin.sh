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
  if [[ -f $XDG_RUNTIME_DIR/weston.log ]]; then cat "$XDG_RUNTIME_DIR/weston.log"; fi
  rm -rf -- "$XDG_RUNTIME_DIR"
}
compositor=
trap cleanup EXIT
export XDG_CONFIG_HOME="$XDG_RUNTIME_DIR/config"
mkdir -p "$XDG_CONFIG_HOME"
case ${1:-ibus} in
  ibus) debug=() ;;
  fcitx) debug=(--debug) ;; # 仅在本次私有显示中读取窗口位置。
  *) exit 2 ;;
esac
dpkg-query -W weston
xset r off
log="$XDG_RUNTIME_DIR/weston.log"
weston "${debug[@]}" --backend=x11-backend.so --renderer=pixman --idle-time=0 \
  --width=1440 --height=1000 --socket=swb-pinyin 2>"$log" &
compositor=$!
# Weston 不保证设置 X11 窗口标题。只取本次进程报告的输出窗口。
export SWB_E2E_WESTON_WINDOW
export XDG_SESSION_TYPE=wayland GDK_BACKEND=wayland WAYLAND_DISPLAY=swb-pinyin
for _ in {1..100}; do
  kill -0 "$compositor"
  if [[ -S $XDG_RUNTIME_DIR/$WAYLAND_DISPLAY ]]; then
    SWB_E2E_WESTON_WINDOW=$(awk '/x11 output [0-9]+x[0-9]+, window id [0-9]+$/ {print $NF}' "$log")
    [[ $SWB_E2E_WESTON_WINDOW =~ ^[1-9][0-9]*$ ]] && break
  fi
  sleep 0.1
done
[[ ${SWB_E2E_WESTON_WINDOW:-} =~ ^[1-9][0-9]*$ ]]
timeout 10 xdotool windowfocus --sync "$SWB_E2E_WESTON_WINDOW"
[[ $(xdotool getwindowfocus -f) == "$SWB_E2E_WESTON_WINDOW" ]]
if [[ ${1:-ibus} == fcitx ]]; then
  bash e2e/linux-fcitx.sh
else
  bash e2e/linux-ibus.sh
fi
