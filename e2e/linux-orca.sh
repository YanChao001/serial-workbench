#!/usr/bin/env bash
# 仅在 linux-virtual 的私有 X11 和 D-Bus 会话内启动读屏器。
set -euo pipefail
[[ ${RUNNER_ENVIRONMENT:-} == github-hosted && ${SWB_E2E_ATSPI:-} == 1 ]]
: "${DISPLAY:?}" "${DBUS_SESSION_BUS_ADDRESS:?}" "${RUNNER_TEMP:?}"

# Orca 的诊断文件通常按块缓冲。用终端逐行读取，避免上一按键的输出延迟到下一次检查。
SWB_E2E_ORCA_LOG=$(mktemp "$RUNNER_TEMP/orca.XXXXXXXX")
export SWB_E2E_ORCA_LOG
script -qefc 'echo $$ > "$SWB_E2E_ORCA_LOG.pid"; exec orca --debug-file=/dev/tty' /dev/null >"$SWB_E2E_ORCA_LOG" 2>&1 &
reader=$!
input_method=
cleanup() {
  if [[ -n ${input_method:-} ]]; then
    kill "$input_method" 2>/dev/null || true
    wait "$input_method" || true
  fi
  kill "$reader" 2>/dev/null || true
  wait "$reader" || true
  rm -f -- "$SWB_E2E_ORCA_LOG" "$SWB_E2E_ORCA_LOG.pid"
}
trap cleanup EXIT

for _ in {1..150}; do
  if grep -qF 'ORCA: Starting ATSPI registry' "$SWB_E2E_ORCA_LOG"; then
    dpkg-query -W orca
    # 在私有桌面先保持英文布局，前两项结束后由测试切换拼音。
    dpkg-query -W ibus ibus-gtk3 ibus-libpinyin
    # libpinyin 启动时要求 IBus 配置服务可用。
    ibus-daemon --panel disable &
    input_method=$!
    for _ in {1..100}; do
      kill -0 "$input_method"
      if ibus list-engine 2>/dev/null | grep 'libpinyin' >/dev/null; then
        ibus engine xkb:us::eng
        GTK_IM_MODULE=ibus pnpm test:e2e --interactive --skip-build --virtual-only
        exit 0
      fi
      sleep 0.2
    done
    echo "IBus did not register libpinyin" >&2
    exit 1
  fi
  kill -0 "$reader" 2>/dev/null || break
  sleep 0.2
done
echo "Orca did not start its AT-SPI event loop" >&2
tail -n 12 "$SWB_E2E_ORCA_LOG" >&2
exit 1
