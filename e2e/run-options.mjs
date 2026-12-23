export const virtualTargets = {
  "win32-x64": "x86_64-pc-windows-msvc",
  "linux-x64": "x86_64-unknown-linux-gnu",
  "darwin-x64": "x86_64-apple-darwin",
  "darwin-arm64": "aarch64-apple-darwin",
};

export const waylandLaunchScenarios = [
  "approve",
  "cancel",
  "deny",
  "reload",
  "replace",
  "unavailable",
];

function nestedInputPhase(env) {
  const pid = env.SWB_E2E_FCITX_PID;
  if (pid && !/^[1-9]\d*$/.test(pid)) return;
  if (env.SWAYSOCK) {
    if (
      pid &&
      env.GTK_IM_MODULE === "wayland" &&
      /^wayland-\d+$/.test(env.WAYLAND_DISPLAY ?? "")
    )
      return "sway-fcitx";
    return;
  }
  if (env.WAYLAND_DISPLAY !== "swb-pinyin") return;
  if (pid && env.GTK_IM_MODULE === "fcitx") return "wayland-fcitx";
  if (!pid && env.GTK_IM_MODULE === "ibus") return "wayland-pinyin";
}

/** 原生窗口测试会主动激活窗口，必须在启动构建或进程前明确选择前台运行。 */
export function parseE2EOptions(args, { platform, arch, env = {} } = process) {
  const basic = ["fresh", "persisted", "centered"];
  const nested = platform === "linux" && env.SWB_E2E_COMPOSITOR_WINDOW;
  const screens = platform === "linux" && env.SWB_E2E_DISPLAYS;
  const fcitxPid = env.SWB_E2E_FCITX_PID;
  const nestedPhase = nested && nestedInputPhase(env);
  const pluginWindows = env.SWB_E2E_PLUGIN_WINDOWS === "1";
  const hosted =
    env.GITHUB_ACTIONS === "true" && env.RUNNER_ENVIRONMENT === "github-hosted";
  const modes = {
    "virtual-only": pluginWindows
      ? ["plugin-windows"]
      : platform === "linux"
        ? [
            screens
              ? "wayland-displays"
              : nested
                ? nestedPhase
                : fcitxPid
                  ? "fcitx"
                  : "atspi-focus",
          ]
        : platform === "darwin"
          ? ["macos-restore"]
          : basic,
    "terminal-manual": ["terminal-manual"],
    "terminal-automated": ["terminal-automated"],
    "chart-automated": ["chart-automated"],
    firmware: ["firmware"],
    "offline-fixture": ["offline-fixture"],
    "unix-pty": ["unix-pty"],
    "recorded-peer": ["recorded-peer"],
    "replay-transmit": ["replay-transmit"],
    "replay-readonly": ["replay-readonly"],
    "session-crash": ["session-crash"],
    "script-codec": ["script-codec"],
    "file-transfer": ["file-transfer"],
    "device-tls": ["device-tls"],
    marketplace: ["marketplace"],
    "send-preprocess": ["send-preprocess"],
    "protocol-learning": ["protocol-learning"],
    "device-files": ["device-files"],
    "browser-takeover": ["browser-takeover"],
    "wayland-global-send": ["wayland-global-send"],
    lan: ["lan-owner", "lan-caller"],
  };
  const specialized = Object.keys(modes).filter((mode) =>
    args.includes(`--${mode}`),
  );
  if (
    specialized.length > 1 ||
    args.some(
      (arg) =>
        ![
          "--interactive",
          "--skip-build",
          "--with-node-runtime",
          ...Object.keys(modes).map((mode) => `--${mode}`),
        ].includes(arg),
    )
  )
    throw new Error(
      "Usage: pnpm test:e2e --interactive [--skip-build] [--with-node-runtime] [--virtual-only | --terminal-manual | --terminal-automated | --chart-automated | --browser-takeover | --wayland-global-send | --firmware | --offline-fixture | --unix-pty | --recorded-peer | --replay-transmit | --replay-readonly | --session-crash | --script-codec | --file-transfer | --device-tls | --marketplace | --send-preprocess | --protocol-learning | --device-files | --lan].",
    );
  if (!args.includes("--interactive"))
    throw new Error(
      "真实桌面 E2E 会显示、激活和切换窗口，可能打断当前输入；默认不启动。\n" +
        "日常界面检查请运行 pnpm test:ui。需要前台验收时，显式运行 pnpm test:e2e --interactive。",
    );
  if (env.SWB_E2E_WINDOWS_NOTIFICATION === "1") {
    if (
      specialized[0] !== "virtual-only" ||
      !hosted ||
      platform !== "win32" ||
      arch !== "x64" ||
      pluginWindows
    )
      throw new Error(
        "Windows notifications require a separate virtual-only run on a GitHub-hosted Windows x64 desktop.",
      );
    modes["virtual-only"] = ["windows-notification"];
  }
  if (specialized[0] === "virtual-only") {
    if (pluginWindows && (!hosted || nested || screens || fcitxPid))
      throw new Error(
        "Plugin windows require an isolated hosted desktop without an input fixture.",
      );
    if (!virtualTargets[`${platform}-${arch}`])
      throw new Error(
        "Virtual-only desktop preflight requires Windows or Linux x64, or macOS x64/arm64.",
      );
    if (platform === "darwin" && !hosted)
      throw new Error(
        "Reopen acceptance requires an isolated hosted macOS desktop.",
      );
    if (
      platform === "linux" &&
      (!hosted ||
        (screens
          ? screens !== "1" ||
            !!nested ||
            !!fcitxPid ||
            !!env.DISPLAY ||
            !env.SWAYSOCK ||
            env.GDK_BACKEND !== "wayland" ||
            env.XDG_SESSION_TYPE !== "wayland" ||
            !/^wayland-\d+$/.test(env.WAYLAND_DISPLAY ?? "")
          : !env.DISPLAY ||
            (nested
              ? !/^[1-9]\d*$/.test(nested) ||
                env.GDK_BACKEND !== "wayland" ||
                env.XDG_SESSION_TYPE !== "wayland" ||
                !nestedPhase ||
                env.SWB_E2E_ATSPI !== "1"
              : env.GDK_BACKEND !== "x11" ||
                !!env.SWAYSOCK ||
                env.GTK_IM_MODULE === "wayland")) ||
        !env.DBUS_SESSION_BUS_ADDRESS)
    )
      throw new Error(
        "Virtual input requires an isolated hosted Linux desktop with X11, nested Weston or Sway, or headless Sway.",
      );
  }
  return {
    skipBuild: args.includes("--skip-build"),
    ...(specialized[0] === "virtual-only" && { virtualOnly: true }),
    withNodeRuntime:
      specialized.some(
        (mode) =>
          mode === "virtual-only" ||
          /^(terminal|chart)-/.test(mode) ||
          mode === "firmware" ||
          mode === "offline-fixture" ||
          mode === "unix-pty" ||
          mode === "recorded-peer" ||
          mode === "replay-transmit" ||
          mode === "replay-readonly" ||
          mode === "session-crash" ||
          mode === "script-codec" ||
          mode === "file-transfer" ||
          mode === "device-tls" ||
          mode === "marketplace" ||
          mode === "send-preprocess" ||
          mode === "protocol-learning" ||
          mode === "device-files",
      ) || args.includes("--with-node-runtime"),
    phases: modes[specialized[0]] ?? basic,
  };
}
