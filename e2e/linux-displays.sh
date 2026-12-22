#!/usr/bin/env bash
# 只在托管运行器创建两个内存输出，不连接宿主显示或输入设备。
set -euo pipefail
[[ ${RUNNER_ENVIRONMENT:-} == github-hosted && ${GITHUB_ACTIONS:-} == true ]]
: "${DBUS_SESSION_BUS_ADDRESS:?}" "${RUNNER_TEMP:?}"
unset DISPLAY WAYLAND_DISPLAY SWAYSOCK
export XDG_RUNTIME_DIR
XDG_RUNTIME_DIR=$(mktemp -d "$RUNNER_TEMP/swb-displays.XXXXXXXX")
cleanup() {
  if [[ -n ${compositor:-} ]]; then
    kill "$compositor" 2>/dev/null || true
    wait "$compositor" || true
  fi
  if [[ -f $XDG_RUNTIME_DIR/sway.log ]]; then cat "$XDG_RUNTIME_DIR/sway.log"; fi
  rm -rf -- "$XDG_RUNTIME_DIR"
}
trap cleanup EXIT
export XDG_SESSION_TYPE=wayland GDK_BACKEND=wayland
cat >"$XDG_RUNTIME_DIR/config" <<'EOF'
xwayland disable
default_border none
default_floating_border none
focus_follows_mouse no
output HEADLESS-1 mode 1440x960 pos 0 0 scale 1
output HEADLESS-2 mode 2880x1920 pos 1440 0 scale 2
for_window [shell="xdg_shell"] floating enable, move to output HEADLESS-1, move position center
EOF
WLR_BACKENDS=headless WLR_HEADLESS_OUTPUTS=2 WLR_RENDERER=pixman \
  sway -c "$XDG_RUNTIME_DIR/config" >"$XDG_RUNTIME_DIR/sway.log" 2>&1 &
compositor=$!
export SWAYSOCK="$XDG_RUNTIME_DIR/sway-ipc.$UID.$compositor.sock"
for _ in {1..100}; do
  kill -0 "$compositor"
  if [[ -S $SWAYSOCK ]]; then
    for socket in "$XDG_RUNTIME_DIR"/wayland-*; do
      if [[ -S $socket ]]; then
        export WAYLAND_DISPLAY=${socket##*/}
        break 2
      fi
    done
  fi
  sleep 0.1
done
: "${WAYLAND_DISPLAY:?}"
swaymsg -r -t get_outputs
SWB_E2E_DISPLAYS=1 pnpm test:e2e --interactive --skip-build --virtual-only
