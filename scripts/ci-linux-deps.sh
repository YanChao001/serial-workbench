#!/usr/bin/env bash
set -euo pipefail

readonly -a ci_apt_get=(apt-get -o Acquire::Retries=1 -o Acquire::http::Timeout=15 -o Acquire::https::Timeout=15)
readonly -a ci_apt_command=(sudo env DEBIAN_FRONTEND=noninteractive "${ci_apt_get[@]}")

prefer_ubuntu_archive() {
  local apt_directory="${1:-/etc/apt}"
  local config filtered
  local configs=("$apt_directory/apt-mirrors.txt" "$apt_directory/sources.list")
  shopt -s nullglob
  configs+=("$apt_directory"/sources.list.d/*.list "$apt_directory"/sources.list.d/*.sources)
  for config in "${configs[@]}"; do
    [[ -f "$config" ]] || continue
    # runner 通过 mirror+file 选源；只替换完整 Azure URI，保留安全源、组件及签名。
    sudo sed -i -E 's#https?://azure\.archive\.ubuntu\.com/ubuntu/?([[:space:]]|$)#https://archive.ubuntu.com/ubuntu/\1#g' "$config"
    if [[ "$config" == "$apt_directory/apt-mirrors.txt" ]]; then
      # 当前 runner 的镜像按优先级排列；替换后保留第一个 URI，避免重复 fallback。
      filtered=$(mktemp)
      awk '/^[[:space:]]*(#|$)/ || !seen[$1]++' "$config" > "$filtered"
      sudo cp "$filtered" "$config"
      rm -- "$filtered"
    fi
  done
}

prepare_linux_index() {
  # 原生桌面依赖较大。首轮保留托管机的镜像顺序，重跑再切换到主站。
  if [[ "${2:-}" == native* && "${RUNNER_ENVIRONMENT:-}" == github-hosted && "${GITHUB_RUN_ATTEMPT:-}" == 1 ]]; then
    echo "APT source: runner defaults"
  else
    prefer_ubuntu_archive "${1:-/etc/apt}"
    echo "APT source: prefer Ubuntu archive"
  fi
  echo "APT index started: $(date -u +%FT%TZ)"
  # apt update 默认可在索引下载失败时返回成功，不能据此进入旧索引的下载阶段。
  "${ci_apt_command[@]}" update --error-on=any
}

install_linux_dependencies() {
  local mode="${1:-}"
  local apt_directory="${2:-/etc/apt}"
  local packages=(build-essential libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev libssl-dev libxdo-dev patchelf)
  case "$mode" in
    rust) ;;
    native|native-fixture|native-orca|native-wss)
      packages+=(xvfb xauth dbus-x11 openbox xdotool x11-utils libx11-dev gdb libc6-dbg fonts-noto-cjk gstreamer1.0-plugins-good gstreamer1.0-plugins-bad gstreamer1.0-libav)
      if [[ "$mode" != native ]]; then
        packages+=(at-spi2-core gir1.2-atspi-2.0 python3-gi)
      fi
      if [[ "$mode" == native-orca ]]; then
        packages+=(orca util-linux speech-dispatcher python3-dbus ibus ibus-gtk3 ibus-libpinyin
          fcitx5 fcitx5-frontend-gtk3 fcitx5-pinyin scrot weston x11-xserver-utils sway)
      fi
      if [[ "$mode" == native-wss ]]; then
        packages+=(dbus gnome-keyring libglib2.0-bin libsecret-tools opensc p11-kit softhsm2)
      fi
      ;;
    wayland)
      packages+=(xvfb xauth xdotool x11-xserver-utils dbus at-spi2-core libglib2.0-bin wayland-utils
        kwin-wayland xdg-desktop-portal xdg-desktop-portal-kde qt6-wayland
        systemsettings plasma-desktop plasma-workspace
        qml6-module-org-kde-kcmutils qml6-module-org-kde-kquickcontrols
        qml6-module-qt5compat-graphicaleffects
        gir1.2-gtk-3.0 python3-gi python3-pyatspi
        meson ninja-build gettext bubblewrap libfuse3-dev libjson-glib-dev
        libgstreamer-plugins-base1.0-dev libpipewire-0.3-dev)
      ;;
    *) echo "Usage: bash scripts/ci-linux-deps.sh rust|native|native-fixture|native-orca|native-wss|wayland" >&2; return 2 ;;
  esac
  # 显式升级已有的 libatomic1 会连带下载同版本 GCC 工具链。缺包时仍由 APT 解析依赖。
  if [[ "$(dpkg-query -W -f='${Status}' libatomic1 2>/dev/null)" != "install ok installed" ]]; then
    packages+=(libatomic1)
  fi
  prepare_linux_index "$apt_directory" "$mode"
  echo "APT download started: $(date -u +%FT%TZ)"
  # 只限下载墙钟；失败不进入 dpkg，安装复用已验证归档且不再访问网络。
  sudo env DEBIAN_FRONTEND=noninteractive timeout --signal=TERM --kill-after=10s 480s "${ci_apt_get[@]}" install -y --no-install-recommends --download-only "${packages[@]}"
  echo "APT install started: $(date -u +%FT%TZ)"
  "${ci_apt_command[@]}" install -y --no-install-recommends --no-download "${packages[@]}"
  echo "APT preparation completed: $(date -u +%FT%TZ)"
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
  install_linux_dependencies "$@"
fi
