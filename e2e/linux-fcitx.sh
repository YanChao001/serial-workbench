#!/usr/bin/env bash
# 单独使用托管 X11 和会话总线，不与 IBus、Orca 共享按键或用户配置。
set -euo pipefail
[[ ${RUNNER_ENVIRONMENT:-} == github-hosted && ${GITHUB_ACTIONS:-} == true && ${GDK_BACKEND:-} == x11 ]]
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
fcitx5 -D --disable=ibus &
input_method=$!
cleanup() {
  kill "$input_method" 2>/dev/null || true
  wait "$input_method" || true
}
trap cleanup EXIT
for _ in {1..100}; do
  kill -0 "$input_method"
  if fcitx5-remote 2>/dev/null | grep -qx '1'; then
    SWB_E2E_FCITX_PID=$input_method GTK_IM_MODULE=fcitx pnpm test:e2e --interactive --skip-build --virtual-only
    exit 0
  fi
  sleep 0.2
done
echo "Fcitx did not start with the US keyboard" >&2
fcitx5-remote -n
exit 1
