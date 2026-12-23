import { mkdirSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { hidePairingCodes } from "./e2e/browser-takeover-locators.ts";

const phase = process.env.STARTER_E2E_PHASE;
const directoriesByPhase = {
  "unix-pty": process.env.STARTER_E2E_UNIX_PTY_DIR,
  "recorded-peer": process.env.STARTER_E2E_RECORDED_PEER_DIR,
  "replay-transmit": process.env.STARTER_E2E_REPLAY_TRANSMIT_DIR,
  "replay-readonly": process.env.STARTER_E2E_REPLAY_READONLY_DIR,
  "session-crash": process.env.STARTER_E2E_SESSION_CRASH_DIR,
  "script-codec": process.env.STARTER_E2E_SCRIPT_CODEC_DIR,
  "file-transfer": process.env.STARTER_E2E_FILE_TRANSFER_DIR,
  "device-tls": process.env.STARTER_E2E_DEVICE_TLS_DIR,
  marketplace: process.env.STARTER_E2E_MARKETPLACE_DIR,
  "send-preprocess": process.env.STARTER_E2E_MARKETPLACE_DIR,
  "protocol-learning": process.env.STARTER_E2E_MARKETPLACE_DIR,
  "device-files": process.env.STARTER_E2E_MARKETPLACE_DIR,
  "offline-fixture": process.env.STARTER_E2E_OFFLINE_FIXTURE_DIR,
  "terminal-automated": process.env.STARTER_E2E_TERMINAL_DIR,
  firmware: process.env.STARTER_E2E_FIRMWARE_DIR,
  "chart-automated": process.env.STARTER_E2E_CHART_DIR,
  "browser-takeover": process.env.STARTER_E2E_BROWSER_DIR,
  "wayland-global-send": process.env.SWB_E2E_WAYLAND_ARTIFACTS,
  "lan-owner": process.env.STARTER_E2E_LAN_DIR,
  "lan-caller": process.env.STARTER_E2E_LAN_DIR,
};
const phaseDirectory = Object.hasOwn(directoriesByPhase, phase)
  ? directoriesByPhase[phase]
  : null;

if (
  !process.env.STARTER_E2E_BINARY ||
  !process.env.STARTER_E2E_DATA_ROOT ||
  !/^\d+$/.test(process.env.STARTER_E2E_PORT ?? "") ||
  Number(process.env.STARTER_E2E_PORT) < 1 ||
  Number(process.env.STARTER_E2E_PORT) > 65535 ||
  ![
    "fresh",
    "persisted",
    "centered",
    "macos-restore",
    "plugin-windows",
    "windows-notification",
    "atspi-focus",
    "fcitx",
    "wayland-pinyin",
    "wayland-fcitx",
    "sway-fcitx",
    "wayland-displays",
    "previews",
    "terminal-automated",
    "chart-automated",
    "firmware",
    "offline-fixture",
    "unix-pty",
    "recorded-peer",
    "replay-transmit",
    "replay-readonly",
    "session-crash",
    "script-codec",
    "file-transfer",
    "device-tls",
    "marketplace",
    "send-preprocess",
    "protocol-learning",
    "device-files",
    "browser-takeover",
    "wayland-global-send",
    "lan-owner",
    "lan-caller",
  ].includes(phase) ||
  (phaseDirectory !== null && !isAbsolute(phaseDirectory ?? ""))
)
  throw new Error(
    "请通过 pnpm test:e2e --interactive 或 pnpm docs:capture --interactive 运行隔离窗口。",
  );
const outputDir = resolve(phaseDirectory ?? join("artifacts", "e2e"), phase);
mkdirSync(outputDir, { recursive: true });

export const config = {
  runner: "local",
  // 双屏用例只连接私有 Wayland，不让本地运行器再创建 X11 显示。
  autoXvfb: phase !== "wayland-displays",
  hostname: "127.0.0.1",
  port: Number(process.env.STARTER_E2E_PORT),
  path: "/",
  automationProtocol: "webdriver",
  specs: [`./e2e/specs/${phase.endsWith("-fcitx") ? "fcitx" : phase}.spec.mjs`],
  maxInstances: 1,
  capabilities: [
    {
      browserName: "tauri",
      "wdio:enforceWebDriverClassic": true,
    },
  ],
  logLevel: "warn",
  outputDir,
  waitforTimeout: 15000,
  connectionRetryTimeout: 90000,
  // execute 超时前可能已经执行 Native 副作用，不能由驱动再次投递同一脚本。
  connectionRetryCount: 0,
  framework: "mocha",
  reporters: ["spec"],
  // 同阶段复用设置与工作区；首个失败后停止，避免后续连锁超时掩盖根因。
  mochaOpts: {
    ui: "bdd",
    timeout: [
      "macos-restore",
      "plugin-windows",
      "windows-notification",
      "atspi-focus",
      "fcitx",
      "wayland-pinyin",
      "wayland-fcitx",
      "sway-fcitx",
      "wayland-displays",
      "firmware",
      "chart-automated",
      "offline-fixture",
      "unix-pty",
      "recorded-peer",
      "replay-transmit",
      "replay-readonly",
      "script-codec",
      "file-transfer",
      "device-tls",
      "marketplace",
      "send-preprocess",
      "protocol-learning",
      "device-files",
    ].includes(phase)
      ? 240000
      : 90000,
    bail: true,
  },
  async afterTest(test, _context, { passed }) {
    if (!passed) {
      const { browser } = await import("@wdio/globals");
      await browser.execute(hidePairingCodes);
      await browser.saveScreenshot(
        join(outputDir, `${test.title.replace(/[^a-z0-9]+/gi, "-")}.png`),
      );
    }
  },
};
