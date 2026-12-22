#!/usr/bin/env bash
# X11 读屏和 Wayland 组字各自运行在独立的会话总线上。
set -euo pipefail
[[ ${RUNNER_ENVIRONMENT:-} == github-hosted && ${GITHUB_ACTIONS:-} == true && ${SWB_E2E_ATSPI:-} == 1 ]]
: "${DBUS_SESSION_BUS_ADDRESS:?}"
dpkg-query -W ibus ibus-gtk3 ibus-libpinyin
# libpinyin 启动时要求 IBus 配置服务可用。
ibus-daemon --panel disable &
input_method=$!
trap 'kill "$input_method" 2>/dev/null || true; wait "$input_method" || true' EXIT
for _ in {1..100}; do
  kill -0 "$input_method"
  if ibus list-engine 2>/dev/null | grep 'libpinyin' >/dev/null; then
    ibus engine xkb:us::eng
    # 工作台不继承外层 X11 DISPLAY，显式传入同一私有 IBus 地址。
    export IBUS_ADDRESS
    IBUS_ADDRESS=$(ibus address)
    [[ -n $IBUS_ADDRESS ]]
    GTK_IM_MODULE=ibus pnpm test:e2e --interactive --skip-build --virtual-only
    exit 0
  fi
  sleep 0.2
done
echo "IBus did not register libpinyin" >&2
exit 1
