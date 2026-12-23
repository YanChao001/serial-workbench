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
xset r off
unset SWAYSOCK WAYLAND_DISPLAY
export SWB_E2E_COMPOSITOR_WINDOW
if [[ ${1:-ibus} == sway ]]; then
  dpkg-query -W sway
  cat >"$XDG_RUNTIME_DIR/sway.conf" <<'EOF'
xwayland disable
default_border none
focus_follows_mouse no
output * mode 1440x1000
EOF
  # 私有总线上只留协议动作和插入点矩形，不记录按键、输入正文或窗口内容。
  export SWB_E2E_TEXT_INPUT="$XDG_RUNTIME_DIR/text-input"
  : >"$SWB_E2E_TEXT_INPUT"
  WAYLAND_DEBUG=server WLR_BACKENDS=x11 WLR_X11_OUTPUTS=1 WLR_RENDERER=pixman \
    sway -c "$XDG_RUNTIME_DIR/sway.conf" 2> >(sed -nuE '
      s/^.*zwp_text_input_v3[@#][0-9]+\.set_cursor_rectangle\(([-0-9, ]+)\).*/cursor \1/p
      s/^.*zwp_(input_method_v2|text_input_v3)[@#][0-9]+\.(set_preedit_string|preedit_string|commit_string)\("[^"].*/\1 \2/p
      /^00:.*\[ERROR\]/w /dev/stderr
    ' >"$SWB_E2E_TEXT_INPUT") &
  compositor=$!
  export SWAYSOCK="$XDG_RUNTIME_DIR/sway-ipc.$UID.$compositor.sock"
  for _ in {1..100}; do
    kill -0 "$compositor"
    if [[ -S $SWAYSOCK ]]; then
      for socket in "$XDG_RUNTIME_DIR"/wayland-*; do
        [[ -S $socket ]] && export WAYLAND_DISPLAY=${socket##*/}
      done
      # 独立 Xvfb 中只有合成器的一个输出窗口。
      id=$(xwininfo -root -tree | awk '/1440x1000[+]/ {print $1}')
      if [[ -n ${WAYLAND_DISPLAY:-} && $id =~ ^0x[0-9a-fA-F]+$ ]]; then
        SWB_E2E_COMPOSITOR_WINDOW=$((id))
        break
      fi
    fi
    sleep 0.1
  done
  xwininfo -root -tree
  swaymsg -r -t get_outputs
else
  case ${1:-ibus} in
    ibus) debug=() ;;
    fcitx) debug=(--debug) ;; # 仅在本次私有显示中读取窗口位置。
    *) exit 2 ;;
  esac
  dpkg-query -W weston
  log="$XDG_RUNTIME_DIR/weston.log"
  weston "${debug[@]}" --backend=x11-backend.so --renderer=pixman --idle-time=0 \
    --width=1440 --height=1000 --socket=swb-pinyin 2>"$log" &
  compositor=$!
  # Weston 不保证设置 X11 窗口标题。只取本次进程报告的输出窗口。
  export WAYLAND_DISPLAY=swb-pinyin
  for _ in {1..100}; do
    kill -0 "$compositor"
    if [[ -S $XDG_RUNTIME_DIR/$WAYLAND_DISPLAY ]]; then
      SWB_E2E_COMPOSITOR_WINDOW=$(awk '/x11 output [0-9]+x[0-9]+, window id [0-9]+$/ {print $NF}' "$log")
      [[ $SWB_E2E_COMPOSITOR_WINDOW =~ ^[1-9][0-9]*$ ]] && break
    fi
    sleep 0.1
  done
fi
export XDG_SESSION_TYPE=wayland GDK_BACKEND=wayland
[[ ${SWB_E2E_COMPOSITOR_WINDOW:-} =~ ^[1-9][0-9]*$ ]]
timeout 10 xdotool windowfocus --sync "$SWB_E2E_COMPOSITOR_WINDOW"
[[ $(xdotool getwindowfocus -f) == "$SWB_E2E_COMPOSITOR_WINDOW" ]]
if [[ ${1:-ibus} != ibus ]]; then
  bash e2e/linux-fcitx.sh
else
  bash e2e/linux-ibus.sh
fi
