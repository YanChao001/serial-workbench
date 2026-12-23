import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { parseE2EOptions, waylandLaunchScenarios } from "./run-options.mjs";

test("the desktop runner accepts all workbench scenarios from the isolated Wayland launcher", () => {
  const script = readFileSync(
    new URL("./run-wayland.sh", import.meta.url),
    "utf8",
  );
  const suites = [...script.matchAll(/^\s*scenarios=\(([^)]+)\)/gm)];
  assert.equal(suites.length, 2);
  const scenarios = new Set(suites.flatMap(([, names]) => names.split(/\s+/)));
  // The KWin input control is handled by the shell without launching Workbench.
  assert.ok(scenarios.delete("key-control"));
  assert.deepEqual(scenarios, new Set(waylandLaunchScenarios));
});

function readWebdriverConfig(phase) {
  const configUrl = new URL("../wdio.conf.mjs", import.meta.url).href;
  const result = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `import {config} from ${JSON.stringify(configUrl)}; console.log(JSON.stringify([config.specs,config.autoXvfb,config.outputDir]));`,
    ],
    {
      env: {
        ...process.env,
        STARTER_E2E_BINARY: process.execPath,
        STARTER_E2E_DATA_ROOT: process.cwd(),
        STARTER_E2E_PORT: "8123",
        STARTER_E2E_PHASE: phase,
      },
      windowsHide: true,
      encoding: "utf8",
    },
  );
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

test("WebdriverIO loads the isolated mixed-DPI suite without starting a client", () => {
  assert.deepEqual(readWebdriverConfig("wayland-displays"), [
    ["./e2e/specs/wayland-displays.spec.mjs"],
    false,
    resolve("artifacts/e2e/wayland-displays"),
  ]);
});

test("Weston and Sway reuse the Fcitx spec with separate evidence from X11 and IBus", () => {
  for (const phase of ["wayland-fcitx", "sway-fcitx"])
    assert.deepEqual(readWebdriverConfig(phase), [
      ["./e2e/specs/fcitx.spec.mjs"],
      true,
      resolve("artifacts/e2e", phase),
    ]);
});

test("Windows notification return runs alone on a hosted Windows x64 virtual desktop", () => {
  const args = ["--interactive", "--skip-build", "--virtual-only"];
  const env = {
    GITHUB_ACTIONS: "true",
    RUNNER_ENVIRONMENT: "github-hosted",
    SWB_E2E_WINDOWS_NOTIFICATION: "1",
  };
  const desktop = { platform: "win32", arch: "x64", env };
  assert.deepEqual(parseE2EOptions(args, desktop), {
    skipBuild: true,
    withNodeRuntime: true,
    virtualOnly: true,
    phases: ["windows-notification"],
  });
  assert.deepEqual(readWebdriverConfig("windows-notification"), [
    ["./e2e/specs/windows-notification.spec.mjs"],
    true,
    resolve("artifacts/e2e/windows-notification"),
  ]);
  for (const invalid of [
    { platform: "linux" },
    { platform: "darwin" },
    { arch: "arm64" },
    { env: { ...env, GITHUB_ACTIONS: "false" } },
    { env: { ...env, RUNNER_ENVIRONMENT: "self-hosted" } },
    { env: { ...env, SWB_E2E_PLUGIN_WINDOWS: "1" } },
  ])
    assert.throws(
      () => parseE2EOptions(args, { ...desktop, ...invalid }),
      /Windows notifications/,
    );
  assert.throws(
    () => parseE2EOptions(["--interactive"], desktop),
    /Windows notifications/,
  );
  assert.throws(
    () => parseE2EOptions(["--virtual-only"], desktop),
    /默认不启动/,
  );
});

test("virtual-only runs select only the expected suite on each supported desktop", () => {
  const args = ["--interactive", "--skip-build", "--virtual-only"];
  const env = {
    GITHUB_ACTIONS: "true",
    RUNNER_ENVIRONMENT: "github-hosted",
    GDK_BACKEND: "x11",
    DISPLAY: ":99",
    DBUS_SESSION_BUS_ADDRESS: "unix:path=/tmp/test-session",
  };
  const linux = { platform: "linux", arch: "x64", env };
  const options = { skipBuild: true, withNodeRuntime: true, virtualOnly: true };
  assert.deepEqual(parseE2EOptions(args, { platform: "win32", arch: "x64" }), {
    ...options,
    phases: ["fresh", "persisted", "centered"],
  });
  assert.deepEqual(parseE2EOptions(args, linux), {
    ...options,
    phases: ["atspi-focus"],
  });
  const pluginEnv = { ...env, SWB_E2E_PLUGIN_WINDOWS: "1" };
  for (const platform of ["darwin", "win32", "linux"]) {
    const desktop = { platform, arch: "x64", env: pluginEnv };
    assert.deepEqual(parseE2EOptions(args, desktop), {
      ...options,
      phases: ["plugin-windows"],
    });
    assert.throws(
      () =>
        parseE2EOptions(args, {
          ...desktop,
          env: { ...pluginEnv, RUNNER_ENVIRONMENT: "self-hosted" },
        }),
      /Plugin windows/,
    );
  }
  assert.throws(
    () =>
      parseE2EOptions(args, {
        ...linux,
        env: { ...pluginEnv, SWB_E2E_FCITX_PID: "123" },
      }),
    /Plugin windows/,
  );
  assert.deepEqual(
    parseE2EOptions(args, {
      ...linux,
      env: { ...env, SWB_E2E_FCITX_PID: "123" },
    }),
    { ...options, phases: ["fcitx"] },
  );
  const displays = {
    ...env,
    DISPLAY: "",
    SWB_E2E_DISPLAYS: "1",
    SWAYSOCK: "/tmp/sway-ipc.1000.123.sock",
    GDK_BACKEND: "wayland",
    XDG_SESSION_TYPE: "wayland",
    WAYLAND_DISPLAY: "wayland-1",
  };
  assert.deepEqual(parseE2EOptions(args, { ...linux, env: displays }), {
    ...options,
    phases: ["wayland-displays"],
  });
  for (const invalid of [
    { SWAYSOCK: "" },
    { DISPLAY: ":0" },
    { WAYLAND_DISPLAY: "" },
    { GDK_BACKEND: "x11" },
    { SWB_E2E_COMPOSITOR_WINDOW: "23" },
    { RUNNER_ENVIRONMENT: "self-hosted" },
  ])
    assert.throws(
      () =>
        parseE2EOptions(args, { ...linux, env: { ...displays, ...invalid } }),
      /isolated hosted Linux desktop/,
    );
  const nested = {
    ...env,
    SWB_E2E_ATSPI: "1",
    SWB_E2E_COMPOSITOR_WINDOW: "234",
    GDK_BACKEND: "wayland",
    WAYLAND_DISPLAY: "swb-pinyin",
    XDG_SESSION_TYPE: "wayland",
    GTK_IM_MODULE: "ibus",
  };
  assert.deepEqual(parseE2EOptions(args, { ...linux, env: nested }), {
    ...options,
    phases: ["wayland-pinyin"],
  });
  const westonFcitx = {
    ...nested,
    GTK_IM_MODULE: "fcitx",
    SWB_E2E_FCITX_PID: "123",
  };
  assert.deepEqual(parseE2EOptions(args, { ...linux, env: westonFcitx }), {
    ...options,
    phases: ["wayland-fcitx"],
  });
  const swayFcitx = {
    ...westonFcitx,
    SWAYSOCK: displays.SWAYSOCK,
    WAYLAND_DISPLAY: displays.WAYLAND_DISPLAY,
    GTK_IM_MODULE: "wayland",
  };
  assert.deepEqual(parseE2EOptions(args, { ...linux, env: swayFcitx }), {
    ...options,
    phases: ["sway-fcitx"],
  });
  for (const pid of ["", "0", "-1", "12a", " 123"])
    for (const input of [westonFcitx, swayFcitx])
      assert.throws(
        () =>
          parseE2EOptions(args, {
            ...linux,
            env: { ...input, SWB_E2E_FCITX_PID: pid },
          }),
        /isolated hosted Linux desktop/,
      );
  for (const invalid of [
    { SWAYSOCK: "" },
    { WAYLAND_DISPLAY: "swb-pinyin" },
    { WAYLAND_DISPLAY: "wayland-test" },
    { GTK_IM_MODULE: "fcitx" },
    { GTK_IM_MODULE: "ibus" },
  ])
    assert.throws(
      () =>
        parseE2EOptions(args, { ...linux, env: { ...swayFcitx, ...invalid } }),
      /isolated hosted Linux desktop/,
    );
  for (const invalid of [
    { GDK_BACKEND: "x11" },
    { WAYLAND_DISPLAY: "" },
    { SWB_E2E_COMPOSITOR_WINDOW: "0" },
    { SWB_E2E_COMPOSITOR_WINDOW: "" },
    { GTK_IM_MODULE: "" },
    { SWB_E2E_DISPLAYS: "1" },
    { DBUS_SESSION_BUS_ADDRESS: "" },
    { GITHUB_ACTIONS: "" },
    { RUNNER_ENVIRONMENT: "self-hosted" },
    { XDG_SESSION_TYPE: "x11" },
    { DISPLAY: "" },
    { SWB_E2E_ATSPI: "" },
  ])
    for (const input of [nested, westonFcitx, swayFcitx])
      assert.throws(
        () =>
          parseE2EOptions(args, { ...linux, env: { ...input, ...invalid } }),
        /isolated hosted Linux desktop/,
      );
  for (const input of [nested, westonFcitx])
    for (const mismatch of [
      { WAYLAND_DISPLAY: "wayland-0" },
      { SWAYSOCK: displays.SWAYSOCK },
    ])
      assert.throws(
        () =>
          parseE2EOptions(args, { ...linux, env: { ...input, ...mismatch } }),
        /isolated hosted Linux desktop/,
      );
  for (const mismatch of [
    { GTK_IM_MODULE: "fcitx" },
    { SWB_E2E_FCITX_PID: "123" },
  ])
    assert.throws(
      () =>
        parseE2EOptions(args, { ...linux, env: { ...nested, ...mismatch } }),
      /isolated hosted Linux desktop/,
    );
  for (const invalid of [
    { GITHUB_ACTIONS: "" },
    { RUNNER_ENVIRONMENT: "self-hosted" },
    { GDK_BACKEND: "wayland" },
    { DISPLAY: "" },
    { DBUS_SESSION_BUS_ADDRESS: "" },
  ])
    assert.throws(
      () => parseE2EOptions(args, { ...linux, env: { ...env, ...invalid } }),
      /isolated hosted Linux desktop/,
    );
  for (const arch of ["x64", "arm64"]) {
    const mac = { platform: "darwin", arch, env };
    assert.deepEqual(parseE2EOptions(args, mac), {
      ...options,
      phases: ["macos-restore"],
    });
    for (const invalid of [
      { GITHUB_ACTIONS: "" },
      { RUNNER_ENVIRONMENT: "self-hosted" },
    ])
      assert.throws(
        () => parseE2EOptions(args, { ...mac, env: { ...env, ...invalid } }),
        /isolated hosted macOS/,
      );
  }
  for (const invalid of [
    { platform: "darwin", arch: "ia32" },
    { arch: "arm64" },
  ])
    assert.throws(
      () => parseE2EOptions(args, { ...linux, ...invalid }),
      /Windows or Linux x64/,
    );
});

test("desktop runs require an explicit foreground choice, including reused builds", () => {
  for (const args of [
    [],
    ["--skip-build"],
    ["--with-node-runtime"],
    ["--virtual-only"],
    ["--terminal-manual"],
    ["--terminal-automated"],
    ["--chart-automated"],
    ["--offline-fixture"],
    ["--unix-pty"],
    ["--recorded-peer"],
    ["--replay-transmit"],
    ["--replay-readonly"],
    ["--session-crash"],
    ["--script-codec"],
    ["--file-transfer"],
    ["--browser-takeover"],
    ["--wayland-global-send"],
    ["--lan"],
  ])
    assert.throws(() => parseE2EOptions(args), /默认不启动/);
  const phases = ["fresh", "persisted", "centered"];
  assert.throws(
    () => parseE2EOptions(["--interactive", "--virtual-only", "--firmware"]),
    /Usage/,
  );
  assert.deepEqual(parseE2EOptions(["--interactive"]), {
    skipBuild: false,
    withNodeRuntime: false,
    phases,
  });
  assert.deepEqual(parseE2EOptions(["--interactive", "--skip-build"]), {
    skipBuild: true,
    withNodeRuntime: false,
    phases,
  });
  assert.deepEqual(parseE2EOptions(["--skip-build", "--interactive"]), {
    skipBuild: true,
    withNodeRuntime: false,
    phases,
  });
  assert.deepEqual(
    parseE2EOptions(["--interactive", "--skip-build", "--with-node-runtime"]),
    { skipBuild: true, withNodeRuntime: true, phases },
  );
  assert.deepEqual(parseE2EOptions(["--interactive", "--terminal-manual"]), {
    skipBuild: false,
    withNodeRuntime: true,
    phases: ["terminal-manual"],
  });
  assert.deepEqual(
    parseE2EOptions(["--interactive", "--skip-build", "--terminal-automated"]),
    { skipBuild: true, withNodeRuntime: true, phases: ["terminal-automated"] },
  );
  assert.deepEqual(
    parseE2EOptions(["--interactive", "--skip-build", "--chart-automated"]),
    { skipBuild: true, withNodeRuntime: true, phases: ["chart-automated"] },
  );
  assert.deepEqual(
    parseE2EOptions(["--interactive", "--skip-build", "--browser-takeover"]),
    { skipBuild: true, withNodeRuntime: false, phases: ["browser-takeover"] },
  );
  assert.deepEqual(
    parseE2EOptions(["--interactive", "--skip-build", "--wayland-global-send"]),
    {
      skipBuild: true,
      withNodeRuntime: false,
      phases: ["wayland-global-send"],
    },
  );
  assert.deepEqual(
    parseE2EOptions(["--interactive", "--skip-build", "--offline-fixture"]),
    { skipBuild: true, withNodeRuntime: true, phases: ["offline-fixture"] },
  );
  assert.deepEqual(
    parseE2EOptions(["--interactive", "--skip-build", "--unix-pty"]),
    { skipBuild: true, withNodeRuntime: true, phases: ["unix-pty"] },
  );
  assert.deepEqual(
    parseE2EOptions(["--interactive", "--skip-build", "--recorded-peer"]),
    { skipBuild: true, withNodeRuntime: true, phases: ["recorded-peer"] },
  );
  assert.deepEqual(
    parseE2EOptions(["--interactive", "--skip-build", "--replay-transmit"]),
    { skipBuild: true, withNodeRuntime: true, phases: ["replay-transmit"] },
  );
  assert.deepEqual(
    parseE2EOptions(["--interactive", "--skip-build", "--replay-readonly"]),
    { skipBuild: true, withNodeRuntime: true, phases: ["replay-readonly"] },
  );
  assert.deepEqual(
    parseE2EOptions(["--interactive", "--skip-build", "--session-crash"]),
    { skipBuild: true, withNodeRuntime: true, phases: ["session-crash"] },
  );
  assert.deepEqual(
    parseE2EOptions(["--interactive", "--skip-build", "--script-codec"]),
    { skipBuild: true, withNodeRuntime: true, phases: ["script-codec"] },
  );
  assert.deepEqual(
    parseE2EOptions(["--interactive", "--skip-build", "--file-transfer"]),
    { skipBuild: true, withNodeRuntime: true, phases: ["file-transfer"] },
  );
  assert.deepEqual(
    parseE2EOptions(["--interactive", "--skip-build", "--device-tls"]),
    { skipBuild: true, withNodeRuntime: true, phases: ["device-tls"] },
  );
  assert.throws(() => parseE2EOptions(["--device-tls"]), /默认不启动/);
  assert.deepEqual(
    parseE2EOptions(["--interactive", "--skip-build", "--marketplace"]),
    { skipBuild: true, withNodeRuntime: true, phases: ["marketplace"] },
  );
  assert.throws(() => parseE2EOptions(["--marketplace"]), /默认不启动/);
  assert.deepEqual(
    parseE2EOptions(["--interactive", "--skip-build", "--send-preprocess"]),
    { skipBuild: true, withNodeRuntime: true, phases: ["send-preprocess"] },
  );
  assert.throws(() => parseE2EOptions(["--send-preprocess"]), /默认不启动/);
  assert.deepEqual(
    parseE2EOptions(["--interactive", "--skip-build", "--protocol-learning"]),
    { skipBuild: true, withNodeRuntime: true, phases: ["protocol-learning"] },
  );
  assert.throws(() => parseE2EOptions(["--protocol-learning"]), /默认不启动/);
  assert.deepEqual(
    parseE2EOptions(["--interactive", "--skip-build", "--device-files"]),
    { skipBuild: true, withNodeRuntime: true, phases: ["device-files"] },
  );
  assert.throws(() => parseE2EOptions(["--device-files"]), /默认不启动/);
  assert.throws(
    () => parseE2EOptions(["--interactive", "--device-tls", "--session-crash"]),
    /Usage/,
  );
  assert.deepEqual(
    parseE2EOptions(["--interactive", "--skip-build", "--lan"]),
    {
      skipBuild: true,
      withNodeRuntime: false,
      phases: ["lan-owner", "lan-caller"],
    },
  );
});

test("invalid foreground flags fail without enabling the desktop runner", () => {
  for (const args of [
    ["--interactive=false"],
    ["--interactive", "--headless"],
    ["--interactive", "--previews"],
  ])
    assert.throws(() => parseE2EOptions(args), /Usage/);
  assert.throws(
    () =>
      parseE2EOptions([
        "--interactive",
        "--terminal-manual",
        "--terminal-automated",
      ]),
    /Usage/,
  );
});

for (const args of [
  [],
  ["--skip-build"],
  ["--virtual-only"],
  ["--terminal-manual"],
  ["--terminal-automated"],
  ["--chart-automated"],
  ["--offline-fixture"],
  ["--unix-pty"],
  ["--recorded-peer"],
  ["--replay-transmit"],
  ["--replay-readonly"],
  ["--script-codec"],
  ["--file-transfer"],
  ["--device-files"],
  ["--browser-takeover"],
  ["--wayland-global-send"],
  ["--lan"],
]) {
  test(`the CLI refuses ${args.join(" ") || "a default run"} before build lookup or launch`, () => {
    const result = spawnSync(
      process.execPath,
      [fileURLToPath(new URL("./run.mjs", import.meta.url)), ...args],
      {
        // 没有工具链且设置 CI，仍必须先返回前台运行提示，不能开始构建或读取收据。
        env: { ...process.env, PATH: "", Path: "", CI: "1" },
        encoding: "utf8",
        windowsHide: true,
        timeout: 15000,
      },
    );
    assert.equal(result.error, undefined);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /默认不启动/);
    assert.match(result.stderr, /pnpm test:ui/);
    assert.equal(result.stdout, "");
  });
}

for (const mode of [
  "--terminal-manual",
  "--terminal-automated",
  "--chart-automated",
]) {
  const name = mode.startsWith("--chart-") ? "chart" : "terminal";
  test(`native ${name} run ${mode} requires its signed input before build or launch`, () => {
    const result = spawnSync(
      process.execPath,
      [
        fileURLToPath(new URL("./run.mjs", import.meta.url)),
        "--interactive",
        mode,
      ],
      {
        env: {
          ...process.env,
          [`SWB_TEST_SIGNED_${name.toUpperCase()}_RECEIPT`]: "relative.json",
        },
        encoding: "utf8",
        windowsHide: true,
        timeout: 15000,
      },
    );
    assert.equal(result.error, undefined);
    assert.equal(result.status, 1);
    assert.ok(result.stderr.includes(`absolute signed ${name} receipt path`));
    assert.equal(result.stdout, "");
  });
}

for (const [runnerEnvironment, message] of [
  ["self-hosted", /Use the hosted desktop WSS runner/],
  ["github-hosted", /System WSS acceptance requires an isolated native picker/],
]) {
  test(`native WSS rejects an unprovisioned ${runnerEnvironment} runner before build or launch`, () => {
    const result = spawnSync(
      process.execPath,
      [
        "--permission",
        "--allow-fs-read=*",
        "--allow-addons", // run.mjs loads the SVG fixture renderer on import.
        fileURLToPath(new URL("./run.mjs", import.meta.url)),
        "--interactive",
        "--skip-build",
        "--device-tls",
      ],
      {
        env: {
          ...process.env,
          GITHUB_ACTIONS: "true",
          RUNNER_ENVIRONMENT: runnerEnvironment,
          SWB_E2E_DEVICE_TLS_OUTPUT: fileURLToPath(
            new URL(".", import.meta.url),
          ),
          SWB_E2E_WINDOWS_NATIVE_PICKERS: "",
          SWB_E2E_GTK_NATIVE_PICKERS: "",
          SWB_E2E_MACOS_NATIVE_PICKERS: "",
        },
        encoding: "utf8",
        windowsHide: true,
        timeout: 15000,
      },
    );
    assert.equal(result.error, undefined);
    assert.equal(result.status, 1);
    assert.match(result.stderr, message);
    assert.equal(result.stdout, "");
  });
}

test("native picker automation refuses the local desktop before build or launch", () => {
  const result = spawnSync(
    process.execPath,
    [
      fileURLToPath(new URL("./run.mjs", import.meta.url)),
      "--interactive",
      "--terminal-automated",
    ],
    {
      env: {
        ...process.env,
        GITHUB_ACTIONS: "",
        SWB_E2E_WINDOWS_NATIVE_PICKERS: "1",
        SWB_TEST_SIGNED_TERMINAL_RECEIPT: "relative.json",
      },
      encoding: "utf8",
      windowsHide: true,
      timeout: 15000,
    },
  );
  assert.equal(result.error, undefined);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /independent Windows CI reference scenario/);
  assert.equal(result.stdout, "");
});

test("GTK picker automation refuses an unisolated display before build or launch", () => {
  const result = spawnSync(
    process.execPath,
    [
      fileURLToPath(new URL("./run.mjs", import.meta.url)),
      "--interactive",
      "--offline-fixture",
    ],
    {
      env: {
        ...process.env,
        GITHUB_ACTIONS: "true",
        SWB_E2E_WINDOWS_NATIVE_PICKERS: "",
        SWB_E2E_GTK_NATIVE_PICKERS: "1",
        GDK_BACKEND: "x11",
        DISPLAY: "",
        DBUS_SESSION_BUS_ADDRESS: "",
      },
      encoding: "utf8",
      windowsHide: true,
      timeout: 15000,
    },
  );
  assert.equal(result.error, undefined);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /isolated Linux CI desktop/);
  assert.equal(result.stdout, "");
});

test("Unix PTY acceptance refuses a personal desktop before building", () => {
  const result = spawnSync(
    process.execPath,
    [
      fileURLToPath(new URL("./run.mjs", import.meta.url)),
      "--interactive",
      "--unix-pty",
    ],
    {
      env: { ...process.env, RUNNER_ENVIRONMENT: "self-hosted" },
      encoding: "utf8",
      windowsHide: true,
      timeout: 15000,
    },
  );
  assert.equal(result.status, 1);
  assert.match(result.stderr, /isolated hosted Linux or macOS desktop/);
});

test("recorded peer acceptance requires an isolated picker before build or launch", () => {
  const result = spawnSync(
    process.execPath,
    [
      fileURLToPath(new URL("./run.mjs", import.meta.url)),
      "--interactive",
      "--recorded-peer",
    ],
    {
      env: {
        ...process.env,
        SWB_E2E_WINDOWS_NATIVE_PICKERS: "",
        SWB_E2E_GTK_NATIVE_PICKERS: "",
        SWB_E2E_MACOS_NATIVE_PICKERS: "",
      },
      encoding: "utf8",
      windowsHide: true,
      timeout: 15000,
    },
  );
  assert.equal(result.error, undefined);
  assert.equal(result.status, 1);
  assert.match(
    result.stderr,
    /Recorded peer acceptance requires an isolated native picker/,
  );
  assert.equal(result.stdout, "");
});

test("file transfer acceptance requires an isolated picker before build or launch", () => {
  const result = spawnSync(
    process.execPath,
    [
      fileURLToPath(new URL("./run.mjs", import.meta.url)),
      "--interactive",
      "--file-transfer",
    ],
    {
      env: {
        ...process.env,
        SWB_E2E_WINDOWS_NATIVE_PICKERS: "",
        SWB_E2E_GTK_NATIVE_PICKERS: "",
        SWB_E2E_MACOS_NATIVE_PICKERS: "",
      },
      encoding: "utf8",
      windowsHide: true,
      timeout: 15000,
    },
  );
  assert.equal(result.error, undefined);
  assert.equal(result.status, 1);
  assert.match(
    result.stderr,
    /File transfer acceptance requires an isolated native picker/,
  );
  assert.equal(result.stdout, "");
});

test("replay transmit acceptance requires an isolated picker before build or launch", () => {
  const result = spawnSync(
    process.execPath,
    [
      fileURLToPath(new URL("./run.mjs", import.meta.url)),
      "--interactive",
      "--replay-transmit",
    ],
    {
      env: {
        ...process.env,
        SWB_E2E_WINDOWS_NATIVE_PICKERS: "",
        SWB_E2E_GTK_NATIVE_PICKERS: "",
        SWB_E2E_MACOS_NATIVE_PICKERS: "",
      },
      encoding: "utf8",
      windowsHide: true,
      timeout: 15000,
    },
  );
  assert.equal(result.error, undefined);
  assert.equal(result.status, 1);
  assert.match(
    result.stderr,
    /Replay transmit acceptance requires an isolated native picker/,
  );
  assert.equal(result.stdout, "");
});

test("macOS picker automation refuses the local desktop before build or launch", () => {
  const result = spawnSync(
    process.execPath,
    [
      fileURLToPath(new URL("./run.mjs", import.meta.url)),
      "--interactive",
      "--offline-fixture",
    ],
    {
      env: {
        ...process.env,
        GITHUB_ACTIONS: "",
        SWB_E2E_WINDOWS_NATIVE_PICKERS: "",
        SWB_E2E_GTK_NATIVE_PICKERS: "",
        SWB_E2E_MACOS_NATIVE_PICKERS: "1",
      },
      encoding: "utf8",
      windowsHide: true,
      timeout: 15000,
    },
  );
  assert.equal(result.error, undefined);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /isolated macOS CI desktop/);
  assert.equal(result.stdout, "");
});

test("ordinary script checks skip native installer executables before probing tools, including CI", () => {
  const env = {
    ...process.env,
    PATH: "",
    Path: "",
    LOCALAPPDATA: "",
    CI: "1",
  };
  // 子 CLI 独立输出 TAP，不继承父测试 runner 的内部二进制报告协议。
  delete env.NODE_TEST_CONTEXT;
  const result = spawnSync(
    process.execPath,
    [
      "--test",
      "--test-reporter=tap",
      fileURLToPath(
        new URL("../scripts/installer-layout.test.mjs", import.meta.url),
      ),
    ],
    {
      env,
      encoding: "utf8",
      windowsHide: true,
      timeout: 15000,
    },
  );
  assert.equal(result.error, undefined);
  assert.equal(result.status, 0, result.stderr);
  assert.match(
    result.stdout,
    /SKIP Native installer executable tests require pnpm test:installer --interactive/,
  );
});
