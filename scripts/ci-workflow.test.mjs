import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import test from "node:test";
import { workspaceHostTest } from "./ci-device-tls.mjs";
import { removeProjectPath } from "./fs-utils.mjs";

const root = resolve(import.meta.dirname, "..");
const read = (name) => readFileSync(resolve(root, name), "utf8");
const ci = read(".github/workflows/ci.yml");
const native = read(".github/workflows/native-e2e.yml");
const job = (name, source = ci) => {
  const start = source.indexOf(`\n  ${name}:\n`);
  assert.notEqual(start, -1, name);
  return source.slice(start + 1).split(/\n {2}[\w-]+:\n/)[0];
};

// These assertions lock repository policy; actionlint and an actual manual run
// validate GitHub syntax, runner availability and the commands themselves.
test("Unix PTY preflight runs without pickers, recording fixtures or signed references", () => {
  const preflight = job("native-preflight");
  assert.match(
    preflight,
    /standalone_suite: .*contains\(fromJSON\('\["unix-pty",/,
  );
  assert.match(
    native,
    /unix-pty\) \[\[ "\$RUNNER_OS" == Linux \|\| "\$RUNNER_OS" == macOS \]\]/,
  );
  assert.match(
    native,
    /封存 Linux 或 macOS 验收录制\n +if: .*inputs\.standalone_suite != 'unix-pty'/,
  );
  assert.match(
    native,
    /编译 macOS 系统选择器助手.*\n +if: .*inputs\.standalone_suite != 'unix-pty'/,
  );
  assert.match(
    native,
    /SWB_E2E_MACOS_NATIVE_PICKERS: .*inputs\.standalone_suite == 'unix-pty' && '0' \|\| '1'/,
  );
  assert.match(
    native,
    /if \[\[ "\$STANDALONE_SUITE" != unix-pty \]\]; then\n +export SWB_E2E_GTK_NATIVE_PICKERS=1/,
  );
  assert.match(
    native,
    /准备桌面验收用签名参考包\n +if: .*inputs\.standalone_suite == ''/,
  );
  assert.ok(
    native.includes(
      'pnpm test:e2e --interactive --skip-build --"$STANDALONE_SUITE"',
    ),
  );
  assert.ok(
    native.includes(
      'pnpm test:e2e --interactive --skip-build --"$1"\' sh "$STANDALONE_SUITE"',
    ),
  );
  const receipt = native
    .split("核对工作台 PTY 收发和释放收据")[1]
    ?.split("\n      - name:")[0];
  assert.ok(receipt);
  for (const token of [
    "inputs.standalone_suite == 'unix-pty'",
    "native-unix-pty.json",
    "result.candidate !== process.env.GITHUB_SHA",
    "result.architecture !== process.arch",
    "result.platform !== process.platform",
    "result.selectedIndex !== 1",
    "result.requestHex",
    "result.replyHex",
    "result.busyRejected !== true",
    "result.released !== true",
  ])
    assert.ok(receipt.includes(token), token);
});

test("Windows, Linux and macOS virtual desktops share an isolated build and report their own result", () => {
  const desktop = job("virtual-desktop-preflight");
  const selection =
    "(inputs.native_preflight_target == 'windows-virtual' || inputs.native_preflight_target == 'linux-virtual' || inputs.native_preflight_target == 'macos-virtual' || inputs.native_preflight_target == 'macos-virtual-arm26')";
  for (const target of [
    "windows-virtual",
    "linux-virtual",
    "macos-virtual",
    "macos-virtual-arm26",
  ]) {
    assert.ok(
      job("native-preflight").includes(
        "inputs.native_preflight_target != '" + target + "'",
      ),
    );
  }
  assert.ok(
    desktop.includes(
      "if: inputs.native_preflight && !inputs.runtime_preflight && !inputs.paired_workbench && " +
        selection,
    ),
  );
  assert.ok(
    job("quality-gate").includes(
      selection + " && needs.virtual-desktop-preflight.result",
    ),
  );
  assert.ok(
    desktop.includes(
      "platform: ${{ fromJSON(inputs.native_preflight_target == 'macos-virtual-arm26' && '[\"macos-26\",\"macos-15-intel\"]' || inputs.native_preflight_target == 'macos-virtual' && '[\"macos-15\",\"macos-15-intel\"]' || inputs.native_preflight_target == 'linux-virtual' && '[\"ubuntu-24.04\"]' || '[\"windows-2022\"]') }}",
    ),
  );
  assert.match(
    desktop,
    /if: runner\.os == 'Windows'\n +shell: powershell\n +timeout-minutes: 2\n +run: .\/scripts\/ci-windows-input\.ps1/,
  );
  assert.match(
    desktop,
    /if: runner\.os == 'Windows' \|\| runner\.os == 'macOS'\n +run: pnpm test:e2e --interactive --skip-build --virtual-only/,
  );
  assert.match(
    desktop,
    /id: virtual_build\n +run: pnpm e2e:build --virtual-only/,
  );
  assert.ok(
    desktop.includes(
      "if: ${{ !cancelled() && steps.virtual_build.outcome == 'success' && (runner.os == 'Windows' || runner.os == 'macOS') }}\n        env:\n          SWB_E2E_PLUGIN_WINDOWS: \"1\"\n        run: pnpm test:e2e --interactive --skip-build --virtual-only",
    ),
  );
  const notification = desktop
    .split("      - name: ")
    .find((step) => step.includes("SWB_E2E_WINDOWS_NOTIFICATION"));
  assert.match(
    notification,
    /steps\.virtual_build\.outcome == 'success' && runner\.os == 'Windows'/,
  );
  assert.match(notification, /src-tauri\/tauri\.e2e\.conf\.json/);
  assert.match(notification, /windows-notification\/notification\.json/);
  assert.match(notification, /::warning::Windows toast activation unverified/);
  assert.deepEqual(desktop.match(/pnpm (?:e2e:build|test:e2e).*/g), [
    "pnpm e2e:build --virtual-only",
    "pnpm test:e2e --interactive --skip-build --virtual-only",
    "pnpm test:e2e --interactive --skip-build --virtual-only",
    "pnpm test:e2e --interactive --skip-build --virtual-only",
    "pnpm test:e2e --interactive --skip-build --virtual-only",
  ]);
  assert.doesNotMatch(
    desktop,
    /sign_reference|plugin-sdk:fixture|ci-windows-usb|secrets\.|SWB_E2E_X11_GLOBAL_SEND/,
  );
  assert.ok(
    desktop.includes(
      "name: ${{ inputs.native_preflight_target }}-desktop${{ runner.os == 'macOS' && format('-{0}', matrix.platform) || '' }}",
    ),
  );
  assert.match(
    desktop,
    /if: always\(\)\n +uses: actions\/upload-artifact@[\s\S]+?src-tauri\/target\/e2e\/build.json\n +artifacts\/e2e/,
  );
});

test("Windows virtual desktop checks the same native window after relaunch, tray activation and recovery", (t) => {
  const step = job("virtual-desktop-preflight")
    .split("      - name: ")
    .find((part) => part.includes("tray-restore.json"));
  assert.ok(step?.includes("if: runner.os == 'Windows'"));
  const code = step.match(/node -e '([^']+)'/)?.[1];
  assert.ok(code);
  const parent = resolve(root, ".cache", "ci-workflow");
  mkdirSync(parent, { recursive: true });
  const cwd = mkdtempSync(join(parent, "tray-"));
  t.after(() => removeProjectPath(root, relative(root, cwd)));
  const dir = join(cwd, "artifacts/e2e/fresh");
  mkdirSync(dir, { recursive: true });
  const candidate = "a".repeat(40);
  const config = read("src-tauri/tauri.e2e.conf.json");
  mkdirSync(join(cwd, "src-tauri"));
  writeFileSync(join(cwd, "src-tauri/tauri.e2e.conf.json"), config);
  const original = { pid: 14, handle: 28, writes: 0 };
  const menu = {
    name: JSON.parse(config).productName,
    expanded: false,
    action: "Move main window to primary display",
  };
  const work = { x: -1200, y: 40, width: 1200, height: 800 };
  const after = { x: -1100, y: 90, width: 1000, height: 700 };
  const before = { ...after, x: after.x - 16 };
  const placement = { before, after, work };
  function check(changes) {
    const receipt = {
      candidate,
      icon: { name: menu.name },
      relaunch: original,
      tray: original,
      recovery: original,
      menu,
      placement,
      ...changes,
    };
    writeFileSync(join(dir, "tray-restore.json"), JSON.stringify(receipt));
    return spawnSync(process.execPath, ["-e", code], {
      cwd,
      encoding: "utf8",
      env: { ...process.env, GITHUB_SHA: candidate },
      windowsHide: true,
    });
  }
  const valid = check({});
  assert.equal(valid.status, 0, valid.stderr);
  const expanded = check({
    menu: { ...menu, expanded: true },
    placement: {
      work,
      before: { ...after, y: after.y + 15 },
      after: { ...after, x: after.x + 1, y: after.y - 1 },
    },
  });
  assert.equal(expanded.status, 0, expanded.stderr);
  const written = { ...original, writes: 1 };
  for (const changes of [
    { candidate: "wrong" },
    {
      icon: { name: JSON.parse(read("src-tauri/tauri.conf.json")).productName },
    },
    { tray: undefined },
    { tray: { ...original, handle: 29 } },
    { tray: { ...original, pid: 15 } },
    { tray: { ...original, writes: 1 }, relaunch: { ...original, writes: 1 } },
    { recovery: undefined },
    { recovery: { ...original, handle: 29 } },
    { recovery: { ...original, pid: 15 } },
    { recovery: written },
    { relaunch: written, tray: written, recovery: written },
    { menu: undefined },
    { menu: { ...menu, name: "Other product" } },
    { menu: { ...menu, expanded: 1 } },
    { menu: { ...menu, action: "Show main window" } },
    { placement: undefined },
    { placement: { ...placement, before: { ...before, x: before.x + 0.5 } } },
    { placement: { ...placement, before: { ...before, width: 999 } } },
    { placement: { ...placement, after: { ...after, height: 699 } } },
    { placement: { ...placement, work: { ...work, width: 0 } } },
    { placement: { ...placement, work: { ...work, y: "40" } } },
    { placement: { ...placement, after: { ...after, x: after.x + 2 } } },
    { placement: { ...placement, after: { ...after, y: after.y - 2 } } },
    { placement: { ...placement, work: { ...after, x: after.x + 1 } } },
    {
      placement: {
        ...placement,
        before: { ...after, x: after.x - 15, y: after.y + 15 },
      },
    },
    {
      placement: {
        ...placement,
        before: { ...before, x: Number.MAX_SAFE_INTEGER + 1 },
      },
    },
  ])
    assert.notEqual(check(changes).status, 0, JSON.stringify(changes));
});

test("Linux virtual desktop checks Orca speech, notification recovery and explicit sends after Pinyin input", (t) => {
  const desktop = job("virtual-desktop-preflight");
  assert.match(
    desktop,
    /if: runner\.os == 'Linux'\n +timeout-minutes: 12\n +run: bash scripts\/ci-linux-deps\.sh native-orca/,
  );
  assert.equal(
    desktop.match(/key: swb-linux-runtime-sources-.+/)?.[0],
    native.match(/key: swb-linux-runtime-sources-.+/)?.[0],
  );
  const linux = desktop
    .split("      - name: ")
    .find((step) => step.includes("SWB_E2E_ATSPI:"));
  assert.ok(linux);
  for (const field of [
    "if: runner.os == 'Linux'",
    'SWB_E2E_ATSPI: "1"',
    "GDK_BACKEND: x11",
    "GTK_MODULES: atk-bridge",
    'NO_AT_BRIDGE: "0"',
    'WEBKIT_DMABUF_RENDERER_FORCE_SHM: "1"',
    "LANG: C.UTF-8",
    "dbus-run-session -- xvfb-run -a sh -c",
    "openbox >",
    "dbus-run-session -- bash e2e/linux-displays.sh || status=$?",
    "export SWB_E2E_PLUGIN_WINDOWS=1",
    "exec pnpm test:e2e --interactive --skip-build --virtual-only",
    "exec bash e2e/linux-orca.sh",
    "exec bash e2e/linux-fcitx.sh",
    "dbus-run-session -- xvfb-run -a -s '-screen 0 1480x1040x24' bash e2e/linux-wayland-pinyin.sh || status=$?",
    "dbus-run-session -- xvfb-run -a -s '-screen 0 1480x1040x24' bash e2e/linux-wayland-pinyin.sh fcitx || status=$?",
    "dbus-run-session -- xvfb-run -a -s '-screen 0 1480x1040x24' bash e2e/linux-wayland-pinyin.sh sway || status=$?",
  ])
    assert.ok(linux.includes(field), field);
  assert.equal(linux.match(/' \|\| status=\$\?/g)?.length, 3);
  assert.ok(linux.includes('if ((status)); then exit "$status"; fi'));
  const code = linux.match(/node -e '([^']+)'/)?.[1];
  assert.ok(code);
  const parent = resolve(root, ".cache", "ci-workflow");
  mkdirSync(parent, { recursive: true });
  const cwd = mkdtempSync(join(parent, "orca-"));
  t.after(() => removeProjectPath(root, relative(root, cwd)));
  const dir = join(cwd, "artifacts/e2e/atspi-focus");
  mkdirSync(dir, { recursive: true });
  const candidate = "a".repeat(40);
  const spoken = (name) => ({ name, speech: name + " · text" });
  const rx = [41, 53, 71, 82, 95, 106];
  const sweep = ["Home", "Right", "End", "Left"];
  const moves = ["Tab", ...sweep, ...sweep, ...sweep].map((key) => {
    const frame = { Tab: 3, Home: 1, Right: 2, End: 5, Left: 4 }[key];
    return {
      key,
      role: "slider",
      speech: "Frame " + frame + " · sample " + rx[frame - 1] + " V",
      readings: 1,
    };
  });
  moves.push({
    key: "End",
    role: "slider",
    speech: "Frame 6 · sample 106 V",
    readings: 1,
  });
  const background = {
    focus: { ...spoken("Choose device"), key: "F4", window: "2" },
    returned: {
      ...spoken("Frame cursor"),
      key: "alt+Tab",
      role: "slider",
      window: "1",
    },
    rx: [106],
    utterances: 0,
  };
  const chart = {
    rx,
    moves: moves.map((move) => ({ ...move, window: "1" })),
    background,
    whileReceiving: 0,
    writes: 0,
  };
  const receipt = {
    candidate,
    chart,
    writes: 0,
    controls: ["Choose device", "Receive", "Search bytes", "Send draft"].map(
      spoken,
    ),
    zhControls: ["选择设备", "接收", "查找字节", "发送草稿"].map(spoken),
    errors: {
      message: "Alert: Invalid expression",
      returned: "Search bytes entry",
    },
    zhErrors: { message: "警告 表达式无效", returned: "查找字节 文本框" },
  };
  const notification = {
    candidate,
    tray: {
      menu: "Show main window",
      focused: true,
      sameSession: true,
      draftPreserved: true,
    },
    recovery: {
      menu: "Move main window to primary display",
      centered: true,
      sizePreserved: true,
      sameSession: true,
      draftPreserved: true,
    },
    commandRecovery: {
      id: "recover-main-window",
      label: "Move main window to primary display",
      hidden: true,
      focused: true,
      sameSession: true,
      draftPreserved: true,
      writes: 0,
      centered: true,
      sizePreserved: true,
      secondaryUnchanged: true,
    },
    hidden: true,
    restored: true,
    focused: true,
    actions: 1,
    notifications: 1,
    matched: true,
    draftPreserved: true,
    rxBytes: 11,
    txBytes: 0,
  };
  const pinyin = {
    candidate,
    backend: "x11",
    engine: "libpinyin",
    confirmed: "你好",
    cancelled: true,
    focused: true,
    unintendedWrites: 0,
    explicitSends: 1,
  };
  const screensDir = join(cwd, "artifacts/e2e/wayland-displays");
  mkdirSync(screensDir, { recursive: true });
  writeFileSync(
    join(screensDir, "screens.json"),
    JSON.stringify({
      candidate,
      draftPreserved: true,
      writes: 0,
      stages: [
        { scale: 1, outputs: 2 },
        { scale: 2, outputs: 2 },
        { scale: 1, outputs: 1 },
      ],
    }),
  );
  const waylandDir = join(cwd, "artifacts/e2e/wayland-pinyin");
  mkdirSync(waylandDir, { recursive: true });
  const waylandFcitxDir = join(cwd, "artifacts/e2e/wayland-fcitx");
  mkdirSync(waylandFcitxDir, { recursive: true });
  const swayDir = join(cwd, "artifacts/e2e/sway-fcitx");
  mkdirSync(swayDir, { recursive: true });
  const cursors = [0, 110, 131].map((x) => ({ x, y: 0, width: 0, height: 18 }));
  const fcitxDir = join(cwd, "artifacts/e2e/fcitx");
  mkdirSync(fcitxDir, { recursive: true });
  const positions = [160, 110, 190].map((x) => ({ panel: { x } }));
  const globalSend = {
    before: 3,
    disabled: 5,
    pressed: 5,
    restored: 8,
    unintendedWrites: 0,
    explicitSends: 1,
  };
  const receipts = { "atspi-focus": receipt, notification, pinyin };
  const check = (changes) => {
    writeFileSync(
      join(waylandDir, "pinyin.json"),
      JSON.stringify({ ...pinyin, backend: "wayland", ...changes.wayland }),
    );
    writeFileSync(
      join(fcitxDir, "pinyin.json"),
      JSON.stringify({
        ...pinyin,
        engine: "pinyin",
        positions: [...positions, { panel: { x: 190 } }],
        globalSend,
        ...changes.fcitx,
      }),
    );
    writeFileSync(
      join(waylandFcitxDir, "pinyin.json"),
      JSON.stringify({
        ...pinyin,
        engine: "pinyin",
        backend: "wayland",
        positions,
        ...changes.waylandFcitx,
      }),
    );
    if (changes.sway !== null)
      writeFileSync(
        join(swayDir, "pinyin.json"),
        JSON.stringify({
          ...pinyin,
          backend: "wayland",
          engine: "pinyin",
          protocol: "text-input-v3",
          cursors,
          ...changes.sway,
        }),
      );
    for (const [name, original] of Object.entries(receipts))
      writeFileSync(
        join(dir, name + ".json"),
        JSON.stringify({ ...original, ...changes[name] }),
      );
    return spawnSync(process.execPath, ["-e", code], {
      cwd,
      encoding: "utf8",
      env: { ...process.env, GITHUB_SHA: candidate },
      windowsHide: true,
    });
  };
  assert.match(check({ sway: null }).stderr, /sway-fcitx\/pinyin\.json/);
  const valid = check({});
  assert.equal(valid.status, 0, valid.stderr);
  for (const sway of [
    { candidate: "stale" },
    { backend: "x11" },
    { engine: "libpinyin" },
    { protocol: "text-input-v1" },
    { confirmed: "" },
    { cancelled: false },
    { focused: false },
    { unintendedWrites: 1 },
    { explicitSends: 0 },
    { explicitSends: 2 },
  ])
    assert.match(
      check({ sway }).stderr,
      /Unexpected Sway composition evidence/,
    );
  for (const invalid of [
    undefined,
    cursors.slice(1),
    ...[{ x: -1 }, { y: -1 }, { width: -1 }, { height: 0 }, { x: 0.5 }].map(
      (delta) => [{ ...cursors[0], ...delta }, cursors[1], cursors[2]],
    ),
  ])
    assert.match(
      check({ sway: { cursors: invalid } }).stderr,
      /Invalid Sway cursor rectangles/,
    );
  for (const x of [110, 130]) {
    const sway = { cursors: [cursors[0], cursors[1], { ...cursors[2], x }] };
    assert.match(check({ sway }).stderr, /Missing Sway cursor movement/);
  }
  for (const wayland of [
    { backend: "x11" },
    { candidate: "stale" },
    { unintendedWrites: 1 },
    { explicitSends: 2 },
    { cancelled: false },
  ])
    assert.match(
      check({ wayland }).stderr,
      /Unexpected Wayland Pinyin evidence/,
    );
  for (const waylandFcitx of [
    { globalSend },
    { backend: "x11" },
    { engine: "libpinyin" },
    { candidate: "stale" },
    { unintendedWrites: 1 },
    { positions: [] },
  ])
    assert.match(check({ waylandFcitx }).stderr, /Fcitx .* wayland-fcitx/);
  for (const invalid of [
    undefined,
    { ...globalSend, before: 0 },
    { ...globalSend, before: 1.5 },
    { ...globalSend, disabled: 3, pressed: 3 },
    { ...globalSend, pressed: 3 },
    { ...globalSend, restored: 5 },
    { ...globalSend, restored: Number.MAX_SAFE_INTEGER + 1 },
    { ...globalSend, unintendedWrites: 1 },
    { ...globalSend, explicitSends: 2 },
  ])
    assert.match(
      check({ fcitx: { globalSend: invalid } }).stderr,
      /Fcitx global send/,
    );
  for (const fcitx of [
    { candidate: "wrong" },
    { unintendedWrites: 1 },
    { engine: "libpinyin" },
    { explicitSends: 2 },
    { positions: [] },
    { positions },
    { positions: Array(4).fill(positions[0]) },
  ])
    assert.match(
      check({ fcitx }).stderr,
      /Unexpected Fcitx input evidence|Missing Fcitx candidate movement/,
    );
  for (const changes of [
    { candidate: "wrong" },
    { writes: 1 },
    { chart: undefined },
    { chart: { ...chart, whileReceiving: 1 } },
    { chart: { ...chart, background: undefined } },
    { chart: { ...chart, background: { ...background, utterances: 1 } } },
    { chart: { ...chart, background: { ...background, rx: [] } } },
    ...[
      undefined,
      { ...background.returned, window: "2" },
      { ...background.returned, speech: "" },
    ].map((returned) => ({
      chart: { ...chart, background: { ...background, returned } },
    })),
    {
      chart: {
        ...chart,
        background: {
          ...background,
          focus: { ...background.focus, window: "1" },
        },
      },
    },
    {
      chart: {
        ...chart,
        moves: chart.moves.map((m, i) =>
          i === 13 ? { ...m, window: "2" } : m,
        ),
      },
    },
    { chart: { ...chart, writes: 1 } },
    { chart: { ...chart, rx: rx.slice(1) } },
    { chart: { ...chart, moves: chart.moves.slice(1) } },
    {
      chart: {
        ...chart,
        moves: chart.moves.map((move) => ({ ...move, readings: 2 })),
      },
    },
    {
      chart: {
        ...chart,
        moves: chart.moves.map((move) => ({ ...move, speech: "Frame 1" })),
      },
    },
    { controls: receipt.controls.slice(1) },
    { zhControls: receipt.zhControls.slice(1) },
    { controls: receipt.controls.map(({ name }) => ({ name })) },
    {
      zhControls: receipt.zhControls.map(({ name }) => ({
        name,
        speech: "wrong",
      })),
    },
    { errors: { ...receipt.errors, message: "wrong" } },
    { zhErrors: { ...receipt.zhErrors, returned: "Search bytes" } },
  ])
    assert.match(
      check({ "atspi-focus": changes }).stderr,
      /Missing Orca speech evidence/,
    );
  for (const changes of [
    { candidate: "wrong" },
    { tray: undefined },
    { tray: { ...notification.tray, menu: "Open secondary window" } },
    { tray: { ...notification.tray, focused: false } },
    { tray: { ...notification.tray, sameSession: false } },
    { tray: { ...notification.tray, draftPreserved: false } },
    { commandRecovery: undefined },
    ...[
      "hidden",
      "focused",
      "sameSession",
      "draftPreserved",
      "centered",
      "sizePreserved",
      "secondaryUnchanged",
    ].map((key) => ({
      commandRecovery: { ...notification.commandRecovery, [key]: false },
    })),
    { commandRecovery: { ...notification.commandRecovery, writes: 1 } },
    { recovery: undefined },
    { recovery: { ...notification.recovery, menu: "Show main window" } },
    { recovery: { ...notification.recovery, centered: false } },
    { recovery: { ...notification.recovery, sizePreserved: false } },
    { recovery: { ...notification.recovery, sameSession: false } },
    { recovery: { ...notification.recovery, draftPreserved: false } },
    { hidden: false },
    { restored: false },
    { focused: false },
    { actions: 2 },
    { notifications: 2 },
    { matched: false },
    { draftPreserved: false },
    { rxBytes: 10 },
    { txBytes: 1 },
  ])
    assert.match(
      check({ notification: changes }).stderr,
      /Unexpected notification recovery evidence/,
    );
  for (const changes of [
    { candidate: "wrong" },
    { engine: "xkb" },
    { confirmed: "nihao" },
    { cancelled: false },
    { focused: false },
    { unintendedWrites: 1 },
    { explicitSends: 0 },
    { explicitSends: 2 },
  ])
    assert.match(
      check({ pinyin: changes }).stderr,
      /Unexpected Pinyin input evidence/,
    );
});

test("Linux terminal preflight shares real full-screen peers with the full browser run", () => {
  const smoke = job("browser-smoke");
  assert.match(smoke, /strategy:\s+fail-fast: false\s+matrix:/);
  assert.ok(
    smoke.includes(
      "shard: ${{ fromJSON(inputs.native_preflight && inputs.native_preflight_target == 'linux-terminal' && '[1]' || '[1,2,3,4]') }}",
    ),
  );
  assert.ok(smoke.includes("name: browser-smoke-${{ matrix.shard }}"));
  assert.match(
    smoke,
    /if: \$\{\{ \(!inputs\.native_preflight \|\| inputs\.native_preflight_target == 'linux-terminal' \|\| inputs\.native_preflight_target == 'linux-browser'\) && !inputs\.runtime_preflight && !inputs\.paired_workbench \}\}/,
  );
  assert.match(smoke, /install .* vim htop kconfig-frontends-nox\n/);
  assert.match(smoke, /command -v kconfig-mconf\n +command -v script/);
  assert.match(smoke, /SWB_TEST_VIM: "1"\n +SWB_TEST_CURSES: "1"/);
  assert.match(
    smoke,
    /TERMINAL_ONLY: \$\{\{ inputs\.native_preflight && inputs.native_preflight_target == 'linux-terminal' \}\}/,
  );
  assert.match(
    smoke,
    /if \[\[ "\$TERMINAL_ONLY" == "true" \]\]; then\n +pnpm exec playwright test e2e\/browser\/ansi-interactions\.spec\.ts -g 'Vim\|htop\|menuconfig\|ANSI replay follows\|fixed ANSI viewport'\n +else\n +pnpm exec playwright test --shard=\$\{\{ matrix\.shard \}\}\/4\n +fi/,
  );
  assert.match(
    job("native-preflight"),
    /inputs\.native_preflight_target != 'linux-terminal' && inputs\.native_preflight_target != 'linux-browser'/,
  );
  assert.match(
    job("quality-gate"),
    /\(inputs.native_preflight_target == 'linux-terminal' \|\| inputs.native_preflight_target == 'linux-browser'\) && needs\.browser-smoke\.result/,
  );
});

test("paired workbench uses four native targets and a Windows-only companion from the same candidate", () => {
  assert.match(ci, /^ {6}paired_workbench:\n[\s\S]+?default: false/m);
  assert.match(job("paired-workbench"), /^ {4}if: inputs\.paired_workbench$/m);
  assert.match(
    job("paired-workbench"),
    /uses: \.\/\.github\/workflows\/paired-workbench\.yml\n {4}with:\n {6}conflicting_preflight: \$\{\{ inputs\.native_preflight \|\| inputs\.runtime_preflight \}\}/,
  );
  for (const name of [
    "frontend",
    "browser-smoke",
    "rust",
    "linux-node-backend",
    "bindings",
    "runtime-preflight",
    "native-preflight",
    "virtual-desktop-preflight",
    "macos-input-preflight",
    "wayland-global-send-preflight",
    "desktop-e2e",
    "matlab-mdf4",
    "quality-gate",
  ]) {
    assert.match(job(name), /^ {4}if: .*&& !inputs\.paired_workbench/m, name);
  }

  const workflow = read(".github/workflows/paired-workbench.yml");
  const conflict = job("reject-conflicting-mode", workflow);
  assert.match(conflict, /if: inputs\.conflicting_preflight/);
  assert.match(conflict, /exit 1/);
  const acceptance = job("acceptance", workflow);
  assert.match(acceptance, /if: \$\{\{ !inputs\.conflicting_preflight \}\}/);
  assert.match(acceptance, /fail-fast: false/);
  assert.deepEqual(
    [...acceptance.matchAll(/- platform: (\S+)\n +target: (\S+)/g)].map(
      ([, platform, target]) => [platform, target],
    ),
    [
      ["windows-2022", "x86_64-pc-windows-msvc"],
      ["ubuntu-22.04", "x86_64-unknown-linux-gnu"],
      ["macos-15", "aarch64-apple-darwin"],
      ["macos-15-intel", "x86_64-apple-darwin"],
    ],
  );
  assert.match(
    acceptance,
    /pnpm exec playwright install --with-deps --only-shell chromium/,
  );
  assert.match(
    acceptance,
    /pnpm exec playwright install --only-shell chromium/,
  );
  assert.match(
    acceptance,
    /cargo test[^\n]+--test browser_pairing[^\n]+\n[\s\S]+?run: pnpm e2e:build --with-node-runtime\n[\s\S]+?run: node e2e\/paired-workbench-acceptance\.mjs "\$FUT08_TARGET" "\$FUT08_OUTPUT"\n/,
  );
  assert.match(
    acceptance,
    /if: runner\.os == 'Windows'\n {8}run: pnpm test:e2e --interactive --skip-build --browser-takeover\n[\s\S]+?if: runner\.os == 'Windows'\n {8}shell: bash\n {8}run: node e2e\/paired-workbench-acceptance\.mjs "\$FUT08_TARGET" "\$FUT08_OUTPUT" --verify-native/,
  );
  const loopback = acceptance.split(" --verify-native")[1];
  assert.match(
    loopback,
    /pnpm build:web[\s\S]*?SWB_NODE_RUNTIME_BUILD_IMAGE=[^\n]*node-image\.json/,
  );
  assert.match(
    loopback,
    /--test capture_api_host\s+\\\s+-- --ignored --exact --test-threads=1\s+\\\s+hold_send_browser::paired_browser_held_send_settles_two_writes_and_stops_on_release\s+\\\s+loopback_series_browser::paired_browser_virtual_loopback_series/,
  );
  const receipts = ["host-receipt.json", "browser-receipt.json"];
  for (const file of receipts)
    assert.ok(
      loopback.includes(`test -s "$SWB_TEST_HOLD_SEND_OUTPUT/${file}"`),
    );
  const evidence = [...receipts, "preview.png", "summary.png"];
  for (const file of evidence)
    assert.ok(loopback.includes(`test -s "$SWB_TEST_LOOPBACK_OUTPUT/${file}"`));
  const archived = [...acceptance.matchAll(/^ {12}(artifacts\/\S+)$/gm)].map(
    ([, path]) => path,
  );
  assert.deepEqual(archived, [
    "artifacts/fut-08-host.log",
    "artifacts/fut-08/candidate.json",
    "artifacts/fut-08/paired/receipt.json",
    "artifacts/fut-08/paired/wire-metadata.json",
    "artifacts/fut-08/paired/failure-receipt.json",
    "artifacts/fut-08/native.json",
    ...receipts.map((file) => "artifacts/hold-send/" + file),
    ...evidence.map((file) => "artifacts/loopback-series/" + file),
  ]);
});

test("paired Host failures retain test names and locations without pairing data", () => {
  const workflow = read(".github/workflows/paired-workbench.yml");
  assert.match(
    workflow,
    /if ! cargo test .*--test browser_pairing .* > "\$log"; then\n +node scripts\/paired-host-failure\.mjs < "\$log" \| tee artifacts\/fut-08-host\.log\n +exit 1/,
  );
  assert.ok(workflow.includes("steps.host-tests.outcome == 'failure'"));
  const run = (input) => {
    const result = spawnSync(
      process.execPath,
      [resolve(root, "scripts/paired-host-failure.mjs")],
      { input, encoding: "utf8" },
    );
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim().split(/\r?\n/);
  };
  assert.deepEqual(
    run(
      [
        "test example::paired ... FAILED",
        "thread 'example::paired' (123) panicked at crates\\host\\tests\\browser_pairing.rs:140:9:",
        "left: private fixture value",
        "test other ... ok",
        "thread 'other' panicked at /home/private/case.rs:4:7:",
        "test extra ... FAILED private fixture value",
      ].join("\r\n"),
    ),
    [
      "example::paired crates/host/tests/browser_pairing.rs:140:9",
      "FAILED example::paired",
    ],
  );
  assert.deepEqual(
    run(
      "test example ... FAILED\nthread 'example' panicked at crates/host/src/lib.rs:1:2:\n",
    ),
    ["example crates/host/src/lib.rs:1:2", "FAILED example"],
  );
  assert.deepEqual(run("unknown failure with private content"), [
    "No failed test name reported by the Rust harness.",
  ]);
});

test("Rust job keeps separate standard and extended budgets on all four runners", () => {
  const rust = job("rust");
  assert.ok(
    rust.includes(
      "timeout-minutes: ${{ (inputs.device_tls_e2e || inputs.marketplace_e2e || inputs.send_preprocess_e2e || inputs.device_files_e2e) && matrix.extended_minutes || matrix.standard_minutes }}",
    ),
  );
  assert.deepEqual(
    [
      ...rust.matchAll(
        /- platform: (\S+)\n +target: (\S+)\n +standard_minutes: (\d+)\n +extended_minutes: (\d+)/g,
      ),
    ].map(([, platform, target, standard, extended]) => [
      platform,
      target,
      Number(standard),
      Number(extended),
    ]),
    [
      ["windows-2022", "x86_64-pc-windows-msvc", 90, 105],
      ["ubuntu-22.04", "x86_64-unknown-linux-gnu", 60, 60],
      ["macos-15", "aarch64-apple-darwin", 95, 110],
      ["macos-15-intel", "x86_64-apple-darwin", 135, 150],
    ],
  );
});

test("the native matrix requires paired pipe, terminal and chart receipts on every target", () => {
  const rust = job("rust");
  const step = rust.split("id: node-runtime\n")[1]?.split(/^ {6}- name:/m)[0];
  assert.ok(step);
  assert.ok(
    step.includes(
      "grep -F 'paired_pipe {' artifacts/node-runtime/paired-pipe.log",
    ),
  );
  assert.ok(
    step.includes(
      "grep -F 'test result: ok. 1 passed; 0 failed' artifacts/node-runtime/paired-pipe.log",
    ),
  );
  assert.match(
    step,
    /native-long-script\.log\s+export SWB_TEST_BROWSER_ASSETS=/,
  );
  for (const token of [
    "for view in terminal chart; do",
    "paired_chromium_opens_and_retires_a_signed_terminal_view",
    "paired_chromium_reads_and_retires_a_signed_chart_view",
    '--test browser_pairing "signed_terminal::$case_name" -- --ignored --exact',
    `grep -F 'test result: ok. 1 passed; 0 failed' "$output.log"`,
    'test -s "$output/browser-$view-receipt.json"',
    'test -s "$output/host-$view-receipt.json"',
  ])
    assert.ok(step.includes(token), token);
  for (const view of ["terminal", "chart"])
    assert.ok(
      rust.includes("artifacts/reference-" + view + "/paired-browser/**"),
    );
});

test("the native matrix exercises local pipes on each Host platform", () => {
  assert.match(
    job("rust"),
    /pnpm build:web[\s\S]*?pnpm plugin-sdk:fixture\s+node scripts\/reference-pipe\.test\.mjs --bundle[\s\S]*?--test client_parity node_transport::paired_browser_opens_installed_pipe -- --ignored --exact --nocapture/,
  );
  assert.match(
    job("rust"),
    / +name: 本机管道与 Unix 域套接字（CONN-15）\n\s+run: node --test scripts\/reference-pipe\.test\.mjs/,
  );
});

test("marketplace milestone checks use the candidate submodule on each Rust target", () => {
  assert.match(ci, /^ {6}marketplace_e2e:\n[\s\S]+?default: false/m);
  const rust = job("rust");
  assert.match(
    rust,
    /if: inputs\.marketplace_e2e\n\s+id: marketplace[\s\S]+?SWB_MARKETPLACE_TARGET: \$\{\{ matrix\.target \}\}[\s\S]+?git submodule update --init -- marketplace[\s\S]+?node scripts\/ci-marketplace\.mjs/,
  );
  assert.match(
    rust,
    /name: marketplace-host-\$\{\{ matrix\.target \}\}-attempt-\$\{\{ github\.run_attempt \}\}\n\s+path: artifacts\/marketplace\//,
  );
  assert.match(
    rust,
    /if: inputs\.marketplace_e2e && steps\.node-runtime\.outcome == 'success'\n\s+id: calibration-host[\s\S]+?SWB_CALIBRATION_TARGET: \$\{\{ matrix\.target \}\}[\s\S]+?node scripts\/ci-calibration\.mjs/,
  );
  assert.match(
    rust,
    /name: calibration-host-\$\{\{ matrix\.target \}\}-attempt-\$\{\{ github\.run_attempt \}\}[\s\S]+?artifacts\/calibration\/host-\*\/receipt\.json/,
  );
  assert.match(
    job("desktop-e2e"),
    /marketplace: \$\{\{ inputs\.marketplace_e2e \}\}/,
  );
  assert.match(
    native,
    /\(inputs\.marketplace \|\| inputs\.send_preprocess \|\| inputs\.device_files\) && steps\.desktop-build\.outcome == 'success'/,
  );
  assert.match(native, /node e2e\/marketplace-desktop\.mjs/);
  const macPicker = read("e2e/macos-file-picker.swift");
  assert.match(
    macPicker,
    /case "protocol-learning":\s+selection = \(\["Save", "Cancel"\], "STARTER_E2E_MARKETPLACE_DIR"\)/,
  );
  assert.match(
    job("quality-gate"),
    /\(inputs\.marketplace_e2e \|\| inputs\.send_preprocess_e2e \|\| inputs\.device_files_e2e\) && !inputs\.desktop_e2e/,
  );
});

test("send preprocessing milestone reuses the verified Host runtime on each Rust target", () => {
  assert.match(ci, /^ {6}send_preprocess_e2e:\n[\s\S]+?default: false/m);
  const rust = job("rust");
  assert.match(
    rust,
    /if: inputs\.send_preprocess_e2e && steps\.node-runtime\.outcome == 'success'\n\s+id: send-preprocess-host[\s\S]+?SWB_SEND_PREPROCESS_TARGET: \$\{\{ matrix\.target \}\}[\s\S]+?node scripts\/ci-send-preprocess\.mjs/,
  );
  assert.match(
    rust,
    /name: send-preprocess-host-\$\{\{ matrix\.target \}\}-attempt-\$\{\{ github\.run_attempt \}\}[\s\S]+?artifacts\/send-preprocess\/host-\*\/receipt\.json/,
  );
  assert.match(
    job("desktop-e2e"),
    /send_preprocess: \$\{\{ inputs\.send_preprocess_e2e \}\}/,
  );
  assert.match(native, /run_market_desktop --send-preprocess/);
});

test("device-files milestone binds the four signed Host and native desktop runs", () => {
  assert.match(ci, /^ {6}device_files_e2e:\n[\s\S]+?default: false/m);
  assert.match(
    job("rust"),
    /if: inputs\.device_files_e2e && steps\.node-runtime\.outcome == 'success' && steps\.core-workbench-build\.outcome == 'success'\n\s+id: device-files-host[\s\S]+?SWB_DEVICE_FILES_TARGET: \$\{\{ matrix\.target \}\}[\s\S]+?node scripts\/ci-device-files\.mjs/,
  );
  assert.match(
    job("desktop-e2e"),
    /device_files: \$\{\{ inputs\.device_files_e2e \}\}/,
  );
  assert.match(
    job("native-preflight"),
    /device_files: \$\{\{ inputs\.device_files_e2e && inputs\.native_preflight_target != 'unix-pty' \}\}/,
  );
  assert.match(native, /run_market_desktop --device-files/);
  assert.match(
    read("e2e/macos-file-picker.swift"),
    /case "device-files":\s+selection = \(\["Open", "Cancel"\], "STARTER_E2E_MARKETPLACE_DIR"\)/,
  );
  assert.match(
    job("rust"),
    /name: device-files-host-\$\{\{ matrix\.target \}\}-attempt-\$\{\{ github\.run_attempt \}\}/,
  );
});

test("marketplace compiles its fixture without replacing receipted desktop components", () => {
  const scenario = read("e2e/marketplace-desktop.mjs");
  assert.match(
    scenario,
    /export function buildMarketplaceFixture\(\)[\s\S]+?readE2EBuildReceipt\(root, buildOptions\);[\s\S]+?const compilation = run\("cargo", \[[\s\S]+?join\(root, "src-tauri", "target"\),[\s\S]+?readE2EBuildReceipt\(root, buildOptions\);/,
  );
  const sourceCache = /key: swb-linux-runtime-sources-[^\n]+/;
  assert.equal(
    native.match(sourceCache)?.[0],
    job("linux-node-backend").match(sourceCache)?.[0],
  );
  assert.match(
    native,
    /恢复已完整下载的 Ubuntu 固定源码\n\s+if: runner\.os == 'Linux'\n\s+uses: actions\/cache\/restore@/,
  );
});

test("file transfer milestones run actual Host and native desktop checks on the chosen candidate", () => {
  assert.match(ci, /^ {6}file_transfer_e2e:\n[\s\S]+?default: false/m);
  assert.match(
    job("rust"),
    /if: inputs\.file_transfer_e2e && steps\.node-runtime\.outcome == 'success'\n\s+id: file-transfer-host[\s\S]+?SWB_FILE_TRANSFER_TARGET: \$\{\{ matrix\.target \}\}[\s\S]+?node scripts\/ci-file-transfer\.mjs/,
  );
  assert.match(
    job("desktop-e2e"),
    /file_transfer: \$\{\{ inputs\.file_transfer_e2e \}\}/,
  );
  assert.match(
    native,
    /inputs\.file_transfer && steps\.desktop-build\.outcome == 'success'/,
  );
  assert.match(native, /dbus-run-session -- xvfb-run[\s\S]+?--file-transfer/);
  assert.match(
    native,
    /assert\.equal\(receipt\.candidate, process\.env\.GITHUB_SHA\)/,
  );
  assert.ok(
    job("native-preflight").includes(
      "file_transfer: ${{ inputs.file_transfer_e2e && (inputs.native_preflight_target == 'file-drop' || (inputs.desktop_e2e && !inputs.native_preflight_chart && inputs.native_preflight_target == matrix.target)) }}",
    ),
  );
  assert.match(
    native,
    /verifyExampleExport\(join\(root,\s*dirs\[0\]\),\s*process\.env\.GITHUB_SHA,\s*platform\)/,
  );
  assert.match(native, /assert\.equal\(readback\.staleRetryExtraTxBytes, 0\)/);
  assert.match(
    native,
    /assert\.equal\(readback\.freshSha256, readback\.originalSha256\)/,
  );
  assert.match(
    native,
    /verifyZmodem\(join\(root,\s*dirs\[0\]\),\s*process\.env\.GITHUB_SHA,\s*platform\)/,
  );
  assert.match(native, /receipt\.ymodem\.partialReplyHex/);
  assert.match(native, /"STOP\.BIN".*\.ymodem-pending-/);
  const hostTransfer = read("scripts/ci-file-transfer.mjs");
  for (const protocol of [
    "file-lease",
    "xmodem",
    "ymodem",
    "zmodem",
    "zmodem-auto",
  ]) {
    assert.match(hostTransfer, new RegExp(`run\\(\\s*"${protocol}"`));
  }
  assert.match(
    hostTransfer,
    /native_node_builtin_readback_compares_and_retries_only_the_current_named_file/,
  );
  assert.match(
    hostTransfer,
    /native_node_market_readback_uses_signed_child_actions_for_the_original_caller/,
  );
  assert.match(
    hostTransfer,
    /assert\.equal\(marketReadback\.archive, ascii\.archive\)/,
  );
  assert.match(
    read("e2e/macos-file-picker.swift"),
    /case "file-transfer":\s+selection = \(\["Open", "Folder", "Save", "Cancel"\], "STARTER_E2E_FILE_TRANSFER_DIR"\)/,
  );
  assert.match(
    job("quality-gate"),
    /inputs\.file_transfer_e2e && !inputs\.desktop_e2e/,
  );
});

test("installed WSS identities reuse exactly the workspace Host library test", (t) => {
  const parent = resolve(root, ".cache", "ci-workflow");
  mkdirSync(parent, { recursive: true });
  const directory = mkdtempSync(join(parent, "workspace-host-"));
  t.after(() => removeProjectPath(root, relative(root, directory)));
  const log = join(directory, "cargo.log");
  const hostTest = {
    reason: "compiler-artifact",
    manifest_path: resolve(root, "crates/host/Cargo.toml"),
    target: { name: "serial_workbench_host", kind: ["lib"] },
    profile: { test: true },
    executable: process.execPath,
  };
  const other = [
    { ...hostTest, target: { ...hostTest.target, kind: ["test"] } },
    { ...hostTest, manifest_path: resolve(root, "crates/core/Cargo.toml") },
    { ...hostTest, profile: { test: false } },
  ].map((entry) => ({ ...entry, executable: join(directory, "other") }));
  writeFileSync(
    log,
    [
      "running 1 test",
      ...other.map((entry) => JSON.stringify(entry)),
      JSON.stringify(hostTest),
      JSON.stringify(hostTest),
      "test result: ok.",
    ].join("\n"),
  );
  assert.equal(workspaceHostTest(log), process.execPath);
  writeFileSync(
    log,
    [hostTest, { ...hostTest, executable: join(directory, "ambiguous") }]
      .map((entry) => JSON.stringify(entry))
      .join("\n"),
  );
  assert.throws(() => workspaceHostTest(log), /Expected one compiled Host/);
});

test("CI and audit run only on manual dispatch and use read-only repository permission", () => {
  for (const name of ["ci", "audit"]) {
    const content = read(`.github/workflows/${name}.yml`);
    const triggers = content.split(/^on:\s*$/m)[1]?.split(/^\S/m)[0];
    assert.ok(triggers, name);
    assert.deepEqual(
      [...triggers.matchAll(/^ {2}([\w-]+):/gm)].map((m) => m[1]),
      ["workflow_dispatch"],
    );
    assert.match(content, /^permissions:\n {2}contents: read\n/m);
    assert.doesNotMatch(
      content,
      /contents: write|pull_request_target|publish-release/,
    );
  }
  assert.match(ci, /desktop_e2e:[\s\S]*?type: boolean\n {8}default: true/);
  assert.match(
    job("desktop-e2e"),
    /^ {4}if: inputs\.desktop_e2e && !inputs\.native_preflight && !inputs\.runtime_preflight && !inputs\.paired_workbench$/m,
  );
});

test("both native matrices cover all four targets without scope or tree reuse", () => {
  const expected = [
    ["windows-2022", "x86_64-pc-windows-msvc"],
    ["ubuntu-22.04", "x86_64-unknown-linux-gnu"],
    ["macos-15", "aarch64-apple-darwin"],
    ["macos-15-intel", "x86_64-apple-darwin"],
  ];
  for (const name of ["rust", "desktop-e2e"]) {
    const body = job(name);
    assert.match(body, /fail-fast: false/);
    assert.deepEqual(
      [...body.matchAll(/- platform: ([\w.-]+)\n {12}target: ([\w-]+)/g)].map(
        (m) => [m[1], m[2]],
      ),
      expected,
    );
    const runner = name === "desktop-e2e" ? native : body;
    assert.match(runner, /MACOSX_DEPLOYMENT_TARGET: "14\.0"/);
    if (name === "desktop-e2e") {
      assert.match(
        runner,
        /bash scripts\/ci-linux-deps\.sh \$\{\{ inputs\.device_tls && 'native-wss' \|\| \(inputs\.standalone_suite != '' \|\| inputs\.marketplace \|\| inputs\.file_transfer \|\| inputs\.device_files \|\| inputs\.chart_only \|\| inputs\.chart_with_desktop \|\| inputs\.firmware_only\) && 'native-fixture' \|\| 'native' \}\}/,
      );
    } else {
      assert.match(runner, /bash scripts\/ci-linux-deps\.sh rust/);
    }
    assert.match(
      runner,
      /key: (?:native|e2e)-\$\{\{ (?:matrix|inputs)\.target \}\}/,
    );
  }
  assert.doesNotMatch(ci, /docs_only|rust_required|reused_run|needs: changes/);
  for (const name of ["frontend", "linux-node-backend", "bindings"]) {
    assert.match(
      job(name),
      /^ {4}if: \$\{\{ !inputs\.native_preflight && !inputs\.runtime_preflight && !inputs\.paired_workbench \}\}$/m,
      name,
    );
  }
  assert.match(job("rust"), /cargo clippy --locked --workspace --all-targets/);
  assert.match(job("rust"), /cargo test --locked --workspace --no-fail-fast/);
  assert.match(job("rust"), /pnpm app:build --no-bundle --target/);
  assert.match(job("bindings"), /pnpm bindings:check/);
});

test("the selected WSS milestone uses all desktop targets and isolates native file selection", () => {
  assert.match(
    job("quality-gate"),
    /确认 WSS 里程碑包含原生桌面\n {8}if: \$\{\{ !inputs\.native_preflight && inputs\.device_tls_e2e && !inputs\.desktop_e2e \}\}/,
  );
  assert.match(
    job("desktop-e2e"),
    /device_tls: \$\{\{ inputs\.device_tls_e2e \}\}/,
  );
  assert.match(
    native,
    /^ {6}device_tls:\n {8}type: boolean\n {8}default: false$/m,
  );
  const preflight = job("native-preflight");
  assert.match(
    preflight,
    /device_tls: \$\{\{ inputs\.native_preflight_target == 'device-tls' \|\| \(inputs\.native_preflight_target == 'x86_64-pc-windows-msvc' && inputs\.desktop_e2e && inputs\.device_tls_e2e\) \}\}/,
  );
  assert.match(
    preflight,
    /device_tls_only: \$\{\{ inputs\.native_preflight_target == 'device-tls' \}\}/,
  );
  const recovery = preflight.match(
    /session_crash: \$\{\{ inputs\.desktop_e2e && \(inputs\.native_preflight_target == 'x86_64-unknown-linux-gnu' \|\| \(!inputs\.native_preflight_chart && contains\(fromJSON\('([^']+)'\), inputs\.native_preflight_target\)\) \|\| \(inputs\.native_preflight_target == 'x86_64-pc-windows-msvc' && inputs\.device_tls_e2e\)\) \}\}/,
  );
  assert.ok(
    recovery,
    "The desktop preflight must route crash recovery by target",
  );
  assert.deepEqual(JSON.parse(recovery[1]), [
    "aarch64-apple-darwin",
    "x86_64-apple-darwin",
    "macos",
    "windows-and-macos",
  ]);
  assert.match(
    native,
    /^ {6}device_tls_only:\n {8}type: boolean\n {8}default: false$/m,
  );
  assert.match(
    native,
    /桌面 E2E（Linux）\n {8}if: runner\.os == 'Linux' && !inputs\.chart_only && !inputs\.firmware_only && !inputs\.device_tls_only/,
  );
  const step = native
    .split("- name: 系统 WSS 证书导入、换证与原生诊断导出（NET-08）")[1]
    ?.split("\n      - name:")[0];
  assert.ok(step);
  assert.match(
    step,
    /if: \$\{\{ !cancelled\(\) && inputs\.device_tls && steps\.desktop-build\.outcome == 'success' \}\}/,
  );
  assert.match(step, /dbus-run-session -- xvfb-run -a/);
  assert.match(step, /node e2e\/device-tls-desktop\.mjs/);
  assert.doesNotMatch(
    native,
    /echo "SWB_E2E_MACOS_NATIVE_PICKERS=1" >> "\$GITHUB_ENV"/,
  );
  const macPicker = read("e2e/macos-file-picker.swift");
  assert.match(
    macPicker,
    /case "device-tls":\s+selection = \(\["Open", "Save"\], "STARTER_E2E_DEVICE_TLS_DIR"\)/,
  );
  assert.match(
    macPicker,
    /if let outputKey = selection\.hostedOutputKey \{\s+guard env\["RUNNER_ENVIRONMENT"\] == "github-hosted",\s+let output = env\[outputKey\], output\.hasPrefix\("\/"\)/,
  );
  assert.match(
    macPicker,
    /args\[1\] == "Cancel" \|\|\s+URL\(fileURLWithPath: args\[2\]\)\.standardizedFileURL\.deletingLastPathComponent\(\)\.path ==\s+URL\(fileURLWithPath: output\)\.standardizedFileURL\.path/,
  );
});

test("preflight shares the full native runner and retains successful source receipts", () => {
  for (const name of ["desktop-e2e", "native-preflight"])
    assert.match(job(name), /uses: \.\/.github\/workflows\/native-e2e.yml/);
  const preflight = job("native-preflight");
  const runnerMap = preflight.match(/platform: \$\{\{ fromJSON\('([^']+)'\)/);
  assert.ok(runnerMap, "preflight runners must come from a fixed whitelist");
  assert.deepEqual(JSON.parse(runnerMap[1]), {
    "x86_64-unknown-linux-gnu": "ubuntu-22.04",
    "x86_64-pc-windows-msvc": "windows-2022",
    "aarch64-apple-darwin": "macos-15",
    "x86_64-apple-darwin": "macos-15-intel",
  });
  const targetInput = ci.match(
    / {6}native_preflight_target:\n([\s\S]*?)(?=\n {6}\w|\n\S)/,
  )?.[1];
  assert.ok(targetInput);
  assert.match(targetInput, /type: choice/);
  assert.match(targetInput, /default: x86_64-unknown-linux-gnu/);
  const targetGroups = preflight.match(
    /fromJSON\('([^']+)'\)\[inputs\.native_preflight_target\]/,
  );
  assert.ok(targetGroups);
  const groups = JSON.parse(targetGroups[1]);
  const allTargets = [
    "x86_64-unknown-linux-gnu",
    "x86_64-pc-windows-msvc",
    "aarch64-apple-darwin",
    "x86_64-apple-darwin",
  ];
  assert.deepEqual(groups, {
    macos: ["aarch64-apple-darwin", "x86_64-apple-darwin"],
    "windows-and-macos": [
      "x86_64-pc-windows-msvc",
      "aarch64-apple-darwin",
      "x86_64-apple-darwin",
    ],
    "linux-desktop": ["x86_64-unknown-linux-gnu"],
    "linux-firmware": ["x86_64-unknown-linux-gnu"],
    "macos-firmware": ["aarch64-apple-darwin", "x86_64-apple-darwin"],
    "linux-openocd": ["x86_64-unknown-linux-gnu"],
    "linux-usb-dfu": ["x86_64-unknown-linux-gnu"],
    "windows-firmware": ["x86_64-pc-windows-msvc"],
    "windows-offline-fixture": ["x86_64-pc-windows-msvc"],
    "linux-offline-fixture": ["x86_64-unknown-linux-gnu"],
    "macos-offline-fixture": ["aarch64-apple-darwin", "x86_64-apple-darwin"],
    "unix-pty": [
      "x86_64-unknown-linux-gnu",
      "aarch64-apple-darwin",
      "x86_64-apple-darwin",
    ],
    "recorded-peer": allTargets,
    "replay-transmit": allTargets,
    "replay-readonly": allTargets,
    "linux-replay-readonly": ["x86_64-unknown-linux-gnu"],
    "file-drop": allTargets,
    "device-tls": allTargets,
  });
  assert.deepEqual(
    [...targetInput.matchAll(/^ {10}- ([\w-]+)$/gm)]
      .map((match) => match[1])
      .sort(),
    [
      ...Object.keys(JSON.parse(runnerMap[1])),
      ...Object.keys(groups),
      "macos-input",
      "wayland-global-send",
      "linux-terminal",
      "linux-browser",
      "windows-virtual",
      "linux-virtual",
      "macos-virtual",
      "macos-virtual-arm26",
    ].sort(),
  );
  assert.match(preflight, /fail-fast: false/);
  assert.match(
    preflight,
    /fromJSON\(format\('\["\{0\}"\]', inputs\.native_preflight_target \|\| 'x86_64-unknown-linux-gnu'\)\)/,
  );
  assert.match(preflight, /\)\[matrix\.target\] \}\}/);
  assert.match(preflight, /^ {6}target: \$\{\{ matrix\.target \}\}$/m);
  assert.match(
    preflight,
    /x11_hidpi: \$\{\{ inputs\.native_preflight_target == 'file-drop' && matrix\.target == 'x86_64-unknown-linux-gnu' \}\}/,
  );
  assert.match(
    preflight,
    /native_file_dialogs: \$\{\{ matrix\.target == 'x86_64-pc-windows-msvc' \}\}/,
  );
  assert.match(
    job("desktop-e2e"),
    /native_file_dialogs: \$\{\{ matrix\.target == 'x86_64-pc-windows-msvc' \}\}/,
  );
  assert.match(
    native,
    /if: runner\.os != 'Linux' && !inputs\.chart_only && !inputs\.firmware_only && inputs\.standalone_suite == '' && !\(runner\.os == 'Windows' && inputs\.native_file_dialogs\) && !inputs\.device_tls_only\n\s+run: pnpm test:e2e --interactive --skip-build --terminal-automated/,
  );
  assert.match(
    native,
    /if: runner\.os == 'Windows' && inputs\.native_file_dialogs && !inputs\.chart_only && !inputs\.firmware_only && inputs\.standalone_suite == '' && !inputs\.device_tls_only\n\s+env:\n\s+SWB_E2E_WINDOWS_NATIVE_PICKERS: "1"\n\s+run: pnpm test:e2e --interactive --skip-build --terminal-automated/,
  );
  const firmwareTargets = preflight.match(
    /firmware_only: \$\{\{ contains\(fromJSON\('([^']+)'\), inputs\.native_preflight_target\) \}\}/,
  );
  assert.ok(firmwareTargets);
  assert.deepEqual(JSON.parse(firmwareTargets[1]), [
    "windows-firmware",
    "linux-firmware",
    "macos-firmware",
    "linux-openocd",
    "linux-usb-dfu",
  ]);
  const linuxFirmwareSuites = preflight.match(
    /linux_firmware_suite: \$\{\{ fromJSON\('([^']+)'\)\[inputs\.native_preflight_target\] \|\| 'tty0tty' \}\}/,
  );
  assert.ok(linuxFirmwareSuites);
  assert.match(
    read("e2e/macos-file-picker.swift"),
    /case "firmware":\s+selection = \(\["Open"\], "STARTER_E2E_DATA_ROOT"\)/,
  );
  assert.match(
    native,
    /if: runner\.os == 'macOS' && inputs\.firmware_only\n\s+env:\n\s+SWB_E2E_FIXTURE_TARGET: \$\{\{ inputs\.target \}\}\n\s+run: bash scripts\/ci-macos-firmware\.sh/,
  );
  assert.deepEqual(JSON.parse(linuxFirmwareSuites[1]), {
    "linux-openocd": "openocd",
    "linux-usb-dfu": "usb-dfu",
  });
  assert.match(
    native,
    /linux_firmware_suite:\n\s+type: string\n\s+default: tty0tty/,
  );
  assert.match(
    native,
    /if: runner\.os == 'Windows' && inputs\.firmware_only\n\s+env:\n\s+SWB_E2E_WINDOWS_NATIVE_PICKERS: "1"\n\s+run: pnpm test:e2e --interactive --skip-build --firmware/,
  );
  assert.match(
    native,
    /if: runner\.os == 'Linux' && inputs\.firmware_only\n\s+env:\n\s+LINUX_FIRMWARE_SUITE: \$\{\{ inputs\.linux_firmware_suite \}\}\n\s+run: \|\n[\s\S]+?case "\$LINUX_FIRMWARE_SUITE" in\n\s+tty0tty\) bash scripts\/ci-tty0tty\.sh --desktop ;;\n\s+openocd\) bash scripts\/ci-linux-openocd\.sh --desktop ;;\n\s+usb-dfu\) bash scripts\/ci-linux-usb-dfu\.sh --desktop ;;/,
  );
  assert.match(
    native,
    /if: \$\{\{ !inputs\.chart_only && !inputs\.windows_reference_only && !inputs\.firmware_only && inputs\.standalone_suite == '' && !inputs\.device_tls_only \}\}\n\s+run: >-\n[\s\S]+?-file-drop-receipt\.json/,
  );
  const triggers = native.split(/^on:\s*$/m)[1]?.split(/^\S/m)[0];
  assert.deepEqual(
    [...triggers.matchAll(/^ {2}([\w-]+):/gm)].map((match) => match[1]),
    ["workflow_call"],
  );
  assert.match(native, /runs-on: \$\{\{ inputs\.platform \}\}/);
  assert.match(native, /保留原生收据、截图与测试日志\n {8}if: always\(\)/);
  assert.match(
    native,
    /if: runner\.os != 'Linux' && !inputs\.chart_only && !inputs\.firmware_only && inputs\.standalone_suite == '' && !\(runner\.os == 'Windows' && inputs\.windows_reference_only\) && !inputs\.device_tls_only\n\s+run: pnpm test:e2e --interactive --skip-build$/m,
  );
  assert.match(
    preflight,
    /windows_reference_only: \$\{\{ matrix\.target == 'x86_64-pc-windows-msvc' && !inputs\.desktop_e2e && inputs\.native_preflight_target != 'file-drop' \}\}/,
  );
  assert.match(
    preflight,
    /chart_only: \$\{\{ inputs\.native_preflight_chart && inputs\.native_preflight_target != 'linux-desktop' && inputs\.native_preflight_target != 'file-drop' && inputs\.native_preflight_target != 'unix-pty' \}\}/,
  );
  assert.match(
    native,
    /if: \$\{\{ !cancelled\(\) && steps\.desktop-build\.outcome == 'success' && runner\.os != 'Linux' && !inputs\.chart_only && !inputs\.firmware_only && inputs\.standalone_suite == '' && !\(runner\.os == 'Windows' && inputs\.windows_reference_only\) && !inputs\.device_tls_only \}\}\n\s+run: pnpm test:e2e --interactive --skip-build --script-codec$/m,
  );
  assert.match(
    native,
    /dbus-run-session -- xvfb-run [^\n]*sh -c '\s+openbox [^\n]*\s+status=0\s+pnpm test:e2e --interactive --skip-build && pnpm test:e2e --interactive --skip-build --terminal-automated \|\| status=\$\?\s+pnpm test:e2e --interactive --skip-build --script-codec \|\| status=\$\?\s+exit "\$status"\s+'/,
  );
  const chart = native
    .split("签名图表实际窗口与系统保存（VIZ-13）")[1]
    ?.split(/\n {6}- name: /)[0];
  assert.ok(chart);
  const prepareBrowser = native
    .split("准备桌面配对用无头 Chromium")[1]
    ?.split(/\n {6}- name: /)[0];
  assert.ok(prepareBrowser);
  assert.match(
    prepareBrowser,
    /inputs\.chart_only \|\| inputs\.chart_with_desktop/,
  );
  assert.match(prepareBrowser, /test -s dist\/index\.html/);
  assert.match(
    prepareBrowser,
    /pnpm exec playwright install --with-deps --only-shell chromium/,
  );
  assert.match(
    prepareBrowser,
    /pnpm exec playwright install --only-shell chromium/,
  );
  assert.match(chart, /read\(process\.env\.SWB_TEST_SIGNED_THEME_RECEIPT\)/);
  assert.match(chart, /theme\.archiveSha256 !== input\.archiveSha256/);
  assert.match(chart, /theme\.pairedArchiveSha256 !== input\.archiveSha256/);
  assert.match(
    chart,
    /theme\.busy !== \(theme\.firstUninstall !== theme\.uninstallOperation\)/,
  );
  assert.match(chart, /!theme\.reenabled \|\| !theme\.uninstalled/);
  assert.match(chart, /!theme\.reinstalledWithoutTrust \|\| !theme\.restored/);
  assert.match(chart, /inputs\.chart_only \|\| inputs\.chart_with_desktop/);
  assert.match(
    chart,
    /SWB_E2E_WINDOWS_NATIVE_PICKERS: .*runner\.os == 'Windows'/,
  );
  assert.match(chart, /SWB_E2E_MACOS_NATIVE_PICKERS: .*runner\.os == 'macOS'/);
  const runner = read("e2e/run.mjs");
  assert.match(
    runner,
    /prepareSignedReferenceEvidence\(\s*themeFixture,\s*pickerDirectory,\s*"theme"/,
  );
  const pickerInputs = runner.match(
    /macPickers\s*\? join\(artifacts, "([^"]+)"\)/,
  )?.[1];
  assert.equal(pickerInputs, "chart-picker-inputs");
  const macPicker = read("e2e/macos-file-picker.swift");
  assert.match(macPicker, /guard phase == "chart-automated" else/);
  assert.ok(macPicker.includes(`let fixtures = "${pickerInputs}"`));
  assert.match(macPicker, /action == "Open" && name == "reference-mdf4\.zip"/);
  assert.match(macPicker, /action == "Open" && name == "reference-theme\.zip"/);
  assert.match(macPicker, /action == "Folder" && name == "图表回放"/);
  assert.match(
    macPicker,
    /target\.resolvingSymlinksInPath\(\)\.path == resolvedTarget\.path/,
  );
  assert.match(
    chart,
    /SWB_E2E_GTK_NATIVE_PICKERS=1[^\n]*\n[^\n]*xvfb-run[^\n]*--chart-automated/,
  );
  assert.match(
    chart,
    /capture_fixture -- --chart-replay "\$SWB_E2E_CHART_RECORDING"/,
  );
  assert.match(
    job("desktop-e2e"),
    /chart_with_desktop: \$\{\{ inputs\.desktop_chart \}\}/,
  );
  const matlab = job("matlab-mdf4");
  assert.match(
    matlab,
    /if: inputs\.desktop_chart && inputs\.desktop_e2e && !inputs\.native_preflight && !inputs\.runtime_preflight/,
  );
  assert.match(matlab, /needs: \[rust, desktop-e2e\]/);
  assert.match(matlab, /name: desktop-e2e-x86_64-unknown-linux-gnu/);
  assert.match(matlab, /name: node-runtime-x86_64-unknown-linux-gnu/);
  assert.match(matlab, /receipt\.candidate, process\.env\.GITHUB_SHA/);
  assert.match(matlab, /receipt\.resultSha256, nativeSha256/);
  assert.match(matlab, /products: Vehicle_Network_Toolbox/);
  assert.match(matlab, /verify_viz13_mdf4/);
  assert.match(
    job("quality-gate"),
    /inputs\.desktop_chart && needs\.matlab-mdf4\.result != 'success'/,
  );
  assert.match(
    job("quality-gate"),
    /确认图表导出里程碑包含原生桌面\n {8}if: \$\{\{ !inputs\.native_preflight && inputs\.desktop_chart && !inputs\.desktop_e2e \}\}/,
  );
  assert.match(
    native,
    /REFERENCES: .*inputs\.chart_only && 'chart mdf4 theme'.*inputs\.chart_with_desktop && 'terminal chart mdf4 theme'/,
  );
  assert.ok(native.includes("for reference in $REFERENCES; do"));
  assert.ok(native.includes("examples/sign_reference_$reference$suffix"));
  assert.ok(
    native.includes(
      `receipt="SWB_TEST_SIGNED_$(printf '%s' "$reference" | tr '[:lower:]' '[:upper:]')_RECEIPT"`,
    ),
  );
  assert.ok(
    native.includes(
      'echo "$receipt=$output/signed-$reference.json" >> "$GITHUB_ENV"',
    ),
  );
  assert.match(
    job("quality-gate"),
    /name: \$\{\{ inputs\.native_preflight && '原生预检结果（非里程碑验收）' \|\| '质量门禁' \}\}/,
  );
  assert.match(
    job("quality-gate"),
    /确认所有检查通过\n {8}if: \$\{\{ !inputs\.native_preflight \}\}/,
  );
  assert.match(
    job("quality-gate"),
    /NATIVE_PREFLIGHT_RESULT\.split\(','\)\.some\(result => result !== 'success'\)/,
  );
});

test("macOS input preflight measures OS delivery without building a workbench", () => {
  const input = job("macos-input-preflight");
  assert.match(
    input,
    /if: inputs\.native_preflight && !inputs\.runtime_preflight && !inputs\.paired_workbench && inputs\.native_preflight_target == 'macos-input'/,
  );
  assert.match(
    job("native-preflight"),
    /inputs\.native_preflight_target != 'macos-input'/,
  );
  assert.match(input, /platform: \[macos-15, macos-15-intel\]/);
  assert.match(input, /bash e2e\/build-macos-global-send\.sh/);
  assert.match(native, /bash e2e\/build-macos-global-send\.sh/);
  assert.match(input, /node e2e\/macos-global-send-probe\.mjs/);
  assert.match(input, /保留系统热键证据\n {8}if: always\(\)/);
  assert.doesNotMatch(input, /cargo|rustup|pnpm|e2e:build|test:e2e/);
  assert.match(
    job("quality-gate"),
    /target == 'macos-input' && needs\.macos-input-preflight\.result/,
  );
});

test("Wayland hotkeys run in a targeted preflight or in the same selected full candidate", () => {
  const wayland = job("wayland-global-send-preflight");
  assert.match(
    ci,
    /wayland_e2e:\n\s+description: .*\n\s+type: boolean\n\s+default: false/,
  );
  assert.match(
    wayland,
    /if: \$\{\{ !inputs\.runtime_preflight && !inputs\.paired_workbench && \(inputs\.native_preflight && \(inputs\.native_preflight_target == 'wayland-global-send' \|\| inputs\.native_preflight_target == 'linux-desktop'\) \|\| !inputs\.native_preflight && inputs\.wayland_e2e\) \}\}/,
  );
  assert.match(
    job("quality-gate"),
    /CI_WAYLAND_E2E: \$\{\{ inputs\.wayland_e2e \}\}/,
  );
  assert.match(wayland, /runs-on: ubuntu-26\.04/);
  assert.match(wayland, /bash scripts\/ci-linux-deps\.sh wayland/);
  assert.equal([...wayland.matchAll(/pnpm e2e:build\n/g)].length, 1);
  assert.match(
    wayland,
    /\/usr\/bin\/python3 -B e2e\/wayland-desktop\.test\.py/,
  );
  assert.match(wayland, /bash e2e\/run-wayland\.sh/);
  assert.match(wayland, /sha256sum --check/);
  assert.match(wayland, /bash e2e\/run-wayland\.sh --portal-v1/);
  assert.match(
    wayland,
    /path: \|\n\s+artifacts\/e2e\/wayland\n\s+artifacts\/e2e\/wayland-v1/,
  );
  assert.match(wayland, /保留 Wayland 原生证据\n {8}if: always\(\)/);
  assert.match(
    job("native-preflight"),
    /inputs\.native_preflight_target != 'wayland-global-send'/,
  );
  assert.match(
    job("quality-gate"),
    /target == 'linux-desktop' && format\('\{0\},\{1\}', needs\.native-preflight\.result, needs\.wayland-global-send-preflight\.result\)/,
  );
  assert.match(
    job("quality-gate"),
    /target == 'wayland-global-send' && needs\.wayland-global-send-preflight\.result/,
  );
});

test("the gate always gathers every job, and all jobs have a time budget", () => {
  assert.match(
    job("quality-gate"),
    /if: always\(\) && !inputs\.runtime_preflight/,
  );
  assert.match(
    job("quality-gate"),
    /needs:\s*\[\s*frontend,\s*browser-smoke,\s*rust,\s*linux-node-backend,\s*bindings,\s*desktop-e2e,\s*matlab-mdf4,\s*native-preflight,\s*virtual-desktop-preflight,\s*macos-input-preflight,\s*wayland-global-send-preflight,?\s*\]/,
  );
  assert.match(
    job("quality-gate"),
    /CI_DESKTOP_E2E: \$\{\{ inputs\.desktop_e2e \}\}/,
  );
  for (const [, name] of ci.matchAll(/^ {2}([\w-]+):\n/g)) {
    if (name === "workflow_dispatch") continue;
    const runner =
      name === "runtime-preflight"
        ? read(".github/workflows/runtime-preflight.yml")
        : ["desktop-e2e", "native-preflight"].includes(name)
          ? job("desktop-e2e", native)
          : job(name);
    assert.match(runner, /timeout-minutes: \d+/, name);
  }
});

test("Windows gates real Chromium file transfer, experiments and held sends and archives their evidence", () => {
  const rust = job("rust");
  const step = rust
    .split("id: paired-workbench-files\n")[1]
    ?.split("\n      - name:")[0];
  assert.ok(step);
  assert.match(step, /if: runner\.os == 'Windows'/);
  const build = rust.indexOf("id: core-workbench-build");
  assert.ok(build >= 0 && build < rust.indexOf("id: paired-workbench-files"));
  assert.match(
    rust.slice(build),
    /id: core-workbench-build\n\s+run: pnpm build:web/,
  );
  assert.match(step, /cygpath -am "\$PWD\/artifacts\/paired-workbench"/);
  assert.match(step, /文件交接测试进程失败/);
  assert.match(step, /文件交接收据缺失/);
  assert.match(step, /实验包交换测试进程失败/);
  assert.match(step, /实验包交换收据缺失/);
  assert.match(
    step,
    /paired_browser_held_send_settles_two_writes_and_stops_on_release/,
  );
  assert.match(step, /SWB_TEST_HISTORY_BROWSER_OUTPUT="\$output\/history"/);
  assert.match(
    step,
    /--test device_runtime_host[^\n]*\n\s+paired_browser_reconnect::paired_browser_resends_history_in_preview_order[^\n]*\n\s+-- --ignored --exact --test-threads=1/,
  );
  assert.match(step, /历史重发测试进程失败/);
  assert.match(step, /历史重发收据缺失/);
  assert.match(step, /history\/host-receipt\.json/);
  assert.match(step, /history\/browser-receipt\.json/);
  assert.match(step, /按住连发测试进程失败/);
  assert.match(step, /按住连发收据缺失/);
  assert.match(step, /hold-send\/host-receipt\.json/);
  assert.match(step, /hold-send\/browser-receipt\.json/);
  assert.match(
    step,
    /按住连发收据缺失[^\n]*\n\s+exit 1\n\s+fi\n\s+printf[^\n]*\$GITHUB_SHA[\s\S]*?独立 Raw 确认两笔[\s\S]*?cygpath -u "\$GITHUB_STEP_SUMMARY"/,
  );
  assert.doesNotMatch(
    step,
    /\b(?:cat|tee)\b.*(?:transfer|experiment|history|hold-send)\.log/,
  );
  assert.match(
    step,
    /SWB_TEST_BROWSER_TRANSFER_OUTPUT=.*\n\s+if ! cargo test .*--test browser_pairing \\\n\s+browser_file_upload_sends_the_selected_range_once_and_returns_quota_after_revocation/,
  );
  assert.match(
    step,
    /SWB_TEST_EXPERIMENT_BROWSER_OUTPUT=.*\n\s+if ! cargo test .*--test capture_api_host \\\n\s+paired_browsers_exchange_experiment_between_two_hosts \\\n\s+-- --ignored/,
  );
  const archive = rust
    .split("      - name: 保留真实配对浏览器收据与失败日志\n")[1]
    ?.split("\n      - name:")[0];
  assert.ok(archive);
  assert.match(
    archive,
    /^ {8}if: always\(\) && \(steps\.paired-workbench-files\.outcome == 'success' \|\| steps\.paired-workbench-files\.outcome == 'failure'\)$/m,
  );
  assert.match(archive, /uses: actions\/upload-artifact@/);
  assert.match(
    archive,
    /^ {10}name: paired-workbench-x86_64-pc-windows-msvc$/m,
  );
  const paths = archive.match(/path: \|\n((?: {12}\S+\n)+)/)?.[1];
  assert.ok(paths);
  assert.deepEqual(paths.trim().split(/\n\s*/), [
    "artifacts/paired-workbench/*.log",
    "artifacts/paired-workbench/transfer/browser-transfer-receipt.json",
    "artifacts/paired-workbench/**/browser-receipt.json",
    "artifacts/paired-workbench/**/host-receipt.json",
    "artifacts/paired-workbench/experiment/*.png",
  ]);
  assert.match(archive, /if-no-files-found: error/);
});

test("all four Rust targets retain LOG-01, SESS-06 and LAN-01 evidence", () => {
  const rust = job("rust");
  const step = (id) => {
    const body = rust.split(`id: ${id}\n`)[1]?.split("\n      - name:")[0];
    assert.ok(body, id);
    return body;
  };
  const recording = step("mapped-capture");
  assert.match(recording, /steps\.core-workbench-build\.outcome == 'success'/);
  assert.match(recording, /steps\.node-runtime\.outcome == 'success'/);
  assert.doesNotMatch(recording, /runner\.os/);
  assert.match(recording, /SWB_NODE_RUNTIME_TEST_ROOT: [^\n]+matrix\.target/);
  assert.match(
    recording,
    /unset SWB_NODE_RUNTIME_BUILD_IMAGE\n\s+if \[\[ "\$RUNNER_OS" == "macOS" \]\]; then\n\s+export SWB_NODE_RUNTIME_BUILD_IMAGE="\$SWB_NODE_RUNTIME_TEST_ROOT\/runtime\/node-image\.json"\n\s+fi[\s\S]*?cargo test/,
  );
  assert.match(
    recording,
    /mapped_capture_browser::paired_browser_maps_signed_tcp_bytes_and_keeps_raw_recording_and_receipts/,
  );
  assert.match(recording, /test -s "\$output\/host-receipt\.json"/);
  assert.match(recording, /test -s "\$output\/browser-receipt\.json"/);
  assert.match(rust, /name: mapped-capture-\$\{\{ matrix\.target \}\}/);

  const calendar = step("session-crash-process");
  assert.match(
    calendar,
    /signed_calendar_does_not_replay_after_host_process_loss/,
  );
  assert.match(
    calendar,
    /signed_calendar_checks_reconfiguration_and_revocation_before_writing/,
  );
  assert.match(calendar, /\/calendar-guards"/);
  assert.equal(
    calendar.match(/test -s "\$SWB_TEST_CALENDAR_CRASH_OUTPUT\/receipt\.json"/g)
      ?.length,
    2,
  );
  assert.match(rust, /calendar-guards\/receipt\.json/);

  const restore = step("session-crash-workbench");
  assert.match(restore, /steps\.session-crash-process\.outcome == 'success'/);
  assert.doesNotMatch(restore, /runner\.os/);
  assert.match(
    restore,
    /SWB_TEST_SESSION_CRASH_RECEIPT="\$output\/receipt\.json"/,
  );
  assert.match(
    restore,
    /pnpm test:browser e2e\/browser\/capture-tail\.spec\.ts/,
  );
  assert.match(restore, /crash-recovered-recording-axe\.json/);
  assert.match(
    rust,
    /name: session-crash-workbench-\$\{\{ matrix\.target \}\}/,
  );

  const unitTests = rust
    .split("- name: 单元测试\n")[1]
    ?.split("\n      - name:")[0];
  assert.ok(unitTests);
  assert.match(
    unitTests,
    /export SWB_TEST_LAN_REPLAY_RECEIPT="\$output\/host-receipt\.json"\n\s+if \[\[ "\$SWB_DEVICE_TLS_E2E" == true \]\]; then/,
  );
  assert.match(
    unitTests,
    /cargo test --locked --workspace --no-fail-fast --message-format=json-render-diagnostics \\\n\s+\| tee "\$RUNNER_TEMP\/swb-device-tls-cargo\.log"/,
  );
  assert.match(
    unitTests,
    /else\n\s+cargo test --locked --workspace --no-fail-fast\n\s+fi/,
  );
  assert.match(step("device-tls"), /ci-device-tls\.mjs "\$cargo_log"/);
  const tlsStep = rust
    .split("\n      - name:")
    .find((section) => section.includes("\n        id: device-tls\n"));
  assert.ok(tlsStep);
  assert.match(unitTests, /id: workspace-tests/);
  assert.doesNotMatch(unitTests, /continue-on-error/);
  assert.match(tlsStep, /!cancelled\(\) && inputs\.device_tls_e2e/);
  assert.match(
    tlsStep,
    /steps\.workspace-tests\.outcome == 'success' \|\| steps\.workspace-tests\.outcome == 'failure'/,
  );
  assert.match(
    rust,
    /name: device-tls-\$\{\{ matrix\.target \}\}-attempt-\$\{\{ github\.run_attempt \}\}/,
  );
  const credentialSequence = step("credential-sequence");
  assert.match(
    credentialSequence,
    /inputs\.device_tls_e2e && steps\.node-runtime\.outcome == 'success'/,
  );
  assert.match(
    credentialSequence,
    /export SWB_NODE_RUNTIME_BUILD_IMAGE="\$SWB_NODE_RUNTIME_TEST_ROOT\/runtime\/node-image\.json"/,
  );
  assert.match(
    credentialSequence,
    /dbus-run-session -- node scripts\/ci-device-tls\.mjs --credential-sequence/,
  );
  assert.match(
    rust,
    /credential-sequence-\$\{\{ matrix\.target \}\}-attempt-\$\{\{ github\.run_attempt \}\}\n\s+path: artifacts\/credential-sequence\//,
  );
  const lanReplay = step("lan-replay-workbench");
  assert.doesNotMatch(lanReplay, /runner\.os/);
  assert.match(
    lanReplay,
    /test -s "\$SWB_TEST_LAN_REPLAY_RECEIPT"[\s\S]*?pnpm test:browser e2e\/browser\/lan-access\.spec\.ts/,
  );
  assert.match(
    lanReplay,
    /local and LAN replays plot the same sealed recording/,
  );
  assert.match(lanReplay, /sealed-replay-parity\.json/);
  // Preserve completed LAN evidence before slower runtime test stages.
  const stages = [
    "id: lan-route-recovery",
    "id: core-workbench-build",
    "id: lan-replay-workbench",
    "name: lan-core-",
    "id: node-runtime",
  ];
  const positions = stages.map((stage) => rust.indexOf(stage));
  assert.ok(
    positions.every(
      (position, index) =>
        position >= 0 && (index === 0 || position > positions[index - 1]),
    ),
  );
  assert.match(
    rust,
    /name: lan-core-\$\{\{ matrix\.target \}\}\n\s+path: artifacts\/lan-replay\//,
  );

  assert.match(job("desktop-e2e"), /session_crash: true/);
  assert.match(
    native,
    /inputs\.session_crash && steps\.desktop-build\.outcome == 'success'/,
  );
  assert.match(
    native,
    /pnpm test:e2e --interactive --skip-build --session-crash/,
  );
  assert.match(native, /native-session-crash\.json/);
});

test("all native Rust targets run the real redacted archive readback", () => {
  const step = job("rust")
    .split("- name: 独立读取真实脱敏录制卷\n")[1]
    ?.split("\n      - name:")[0];
  assert.ok(step);
  assert.doesNotMatch(step, /\bif:/);
  assert.match(step, /SWB_TEST_CAPTURE_NODE_BIN=.*process\.execPath/);
  assert.match(
    step,
    /cargo test --locked -p serial-workbench-host --test capture_api_host/,
  );
  assert.match(
    step,
    /redacted_host_archive_passes_independent_readback -- --ignored --exact --test-threads=1/,
  );
});

test("all native Rust targets exercise CLI-owned Host and batched replay", () => {
  const step = job("rust")
    .split("- name: 验证离线 CLI 自有 Host 和录制分页\n")[1]
    ?.split("\n      - name:")[0];
  assert.ok(step);
  assert.doesNotMatch(step, /\bif:/);
  assert.match(
    step,
    /SWB_TEST_HEADLESS_HOST_BIN="[^"\n]*\/serial-workbench-host\$suffix"/,
  );
  assert.match(
    step,
    /SWB_TEST_CLI_BIN="[^"\n]*\/serial-workbench-cli\$suffix"/,
  );
  assert.match(
    step,
    /cargo test --locked -p serial-workbench-cli --test commands headless_offline_ -- --ignored/,
  );
  assert.match(
    step,
    /cargo test --locked -p serial-workbench-host --test capture_api_host cli_batch_replay_search_ -- --ignored/,
  );
});

test("all native Rust targets run LAN recovery with fresh isolated profiles", () => {
  const step = job("rust")
    .split("id: lan-route-recovery\n")[1]
    ?.split("\n      - name:")[0];
  assert.ok(step);
  assert.doesNotMatch(step, /\bif:/);
  assert.match(step, /mkdtempSync\("artifacts\/rust-failures\/lan-route-"\)/);
  assert.match(
    step,
    /node e2e\/lan-route\.mjs "\$binaries\/serial-workbench-host\$suffix"/,
  );
  assert.match(
    step,
    /"\$binaries\/serial-workbench-cli\$suffix" "\$binaries\/serial-workbench-mcp\$suffix"/,
  );
  assert.match(step, /"\$evidence\/run" --loopback-roles/);
  assert.match(
    step,
    /cp "\$evidence\/run\/receipt\.json" artifacts\/lan-replay\/dual-stack-receipt\.json/,
  );
  assert.match(
    step,
    /"\$binaries\/serial-workbench-mcp\$suffix" \\\n\s+artifacts\/lan-replay\/mcp-route\n\s+test -s artifacts\/lan-replay\/mcp-route\/receipt\.json/,
  );
});

test("Linux verified backend checks are required and use an independent fixed runtime", () => {
  const backend = job("linux-node-backend");
  assert.match(backend, /runs-on: ubuntu-22\.04/);
  assert.match(backend, /timeout-minutes: 60/);
  assert.match(backend, /RUNTIME_TARGET: x86_64-unknown-linux-gnu/);
  assert.match(backend, /node scripts\/ci-prepare-node-runtime\.mjs/);
  assert.match(backend, /actions\/cache\/restore@[a-f0-9]{40}/);
  assert.match(backend, /key: swb-linux-runtime-sources-\$\{\{ hashFiles\(/);
  assert.doesNotMatch(backend, /restore-keys:|sources\/\*\*|payload\.partial/);
  assert.match(
    backend,
    /run: node scripts\/ci-prepare-node-runtime\.mjs\n\s+- name: 交付本次验签的 Ubuntu 固定源码\n[\s\S]*?actions\/upload-artifact@[a-f0-9]{40}/,
  );
  assert.match(
    backend,
    /source-artifact-id: \$\{\{ steps\.linux-source-artifact\.outputs\.artifact-id \}\}/,
  );
  const rust = job("rust");
  assert.match(
    rust,
    /needs: linux-node-backend\n {4}if: \$\{\{ !cancelled\(\) && !inputs\.native_preflight && !inputs\.runtime_preflight && !inputs\.paired_workbench \}\}/,
  );
  assert.match(rust, /actions\/download-artifact@[a-f0-9]{40}/);
  assert.match(
    rust,
    /artifact-ids: \$\{\{ needs\.linux-node-backend\.outputs\.source-artifact-id \}\}\n\s+path: \.cache\/node-runtime\/sources/,
  );
  assert.match(rust, /\^\[0-9\]\+\$/);
  assert.doesNotMatch(rust, /actions\/cache\/restore@/);
  assert.match(
    backend,
    /- name: 保存验签通过的 Ubuntu 固定源码\n[\s\S]*?actions\/cache\/save@[a-f0-9]{40}/,
  );
  const suite =
    "cargo test --locked -p serial-workbench-host --test node_packages verified_backend_ -- --ignored --test-threads=1 --nocapture";
  assert.ok(backend.includes(suite));
  assert.match(
    job("rust"),
    /if \[\[ "\$RUNNER_OS" != "Linux" \]\]; then\n\s+cargo test --locked -p serial-workbench-host --test node_packages verified_backend_/,
  );
  assert.ok(job("rust").includes("--duration-seconds 600"));
  assert.doesNotMatch(
    backend,
    /pnpm app:build|pnpm test:e2e|ci-linux-deps\.sh/,
  );
  assert.match(backend, /shell: bash/);
  assert.match(backend, /if: always\(\)/);
});

test("runtime diagnostics stay separate from the milestone gate and isolate desktop update", () => {
  const runtime = read(".github/workflows/runtime-preflight.yml");
  assert.ok(
    runtime.includes(
      "(inputs.suite == 'all' && matrix.target == 'x86_64-apple-darwin')) && 45 || 25",
    ),
  );
  assert.ok(
    runtime.includes(
      "(inputs.suite == 'connection-presets' && matrix.target == 'x86_64-apple-darwin')) && 50",
    ),
  );
  assert.match(job("runtime-preflight"), /if: inputs\.runtime_preflight/);
  assert.match(
    job("runtime-preflight"),
    /uses: \.\/.github\/workflows\/runtime-preflight\.yml/,
  );
  assert.match(
    job("native-preflight"),
    /if: inputs\.native_preflight && !inputs\.runtime_preflight/,
  );
  assert.match(runtime, /workflow_call:/);
  const hostIpc = runtime.match(
    /if: inputs\.suite == 'host-ipc'\n[\s\S]*?(?= {6}- name:)/,
  )?.[0];
  assert.ok(hostIpc);
  assert.match(
    hostIpc,
    /if \[\[ "\$RUNNER_OS" == "Linux" \]\]; then\s+cargo test [^\n]+ --lib device::serial::linux_rs485::tests:: [\s\S]+?unsupported_ioctl_and_bad_descriptor_are_distinct \.\.\. ok' artifacts\/runtime-preflight\/rs485-driver\.log/,
  );
  assert.match(
    hostIpc,
    /--test control_state rs485:: [\s\S]+?driver_direction_reserves_rts_without_blocking_ordinary_writes \.\.\. ok' artifacts\/runtime-preflight\/rs485-control\.log/,
  );
  assert.match(
    hostIpc,
    /--lib transmission::fix_round1_tests::rs485_dispatch_window_guards_assertion_and_write_but_allows_restore -- --exact [\s\S]+?test result: ok\. 1 passed; 0 failed' artifacts\/runtime-preflight\/rs485-dispatch\.log/,
  );
  assert.match(runtime, /artifacts\/runtime-preflight\/rs485-\*\.log/);
  assert.match(
    hostIpc,
    /--test ipc_security actual_host_process_holds_profile_and_transfers_bootstrap_only_over_pipe -- --exact/,
  );
  assert.match(
    hostIpc,
    /--lib node_packages::product::tests::bundled_startup_/,
  );
  assert.match(
    hostIpc,
    /2 passed; 0 failed' artifacts\/runtime-preflight\/host-bundled-startup\.log/,
  );
  assert.match(
    hostIpc,
    /signed_serial_recipe_discovery_requires_the_same_process_owner_as_execution/,
  );
  assert.match(
    hostIpc,
    /rejected_tool_handoffs_leave_the_original_serial_session_writable/,
  );
  assert.ok(runtime.includes("artifacts/runtime-preflight/tool-handoff-*.log"));
  assert.doesNotMatch(
    runtime,
    /workflow_dispatch:|pnpm test:e2e|contents: write/,
  );
  const nsisStage = runtime.match(
    /- name: 编译未签名的 NSIS 并在隔离 runner 验证暂存夹具\n[\s\S]*?(?= {6}- name:)/,
  )?.[0];
  assert.ok(nsisStage);
  assert.doesNotMatch(runtime.replace(nsisStage, ""), /pnpm app:build/);
  assert.match(nsisStage, /if: inputs\.suite == 'windows-nsis-stage'/);
  assert.match(nsisStage, /pnpm app:build .*--bundles nsis/);
  assert.match(nsisStage, /SWB_TEST_NSIS_STAGE_INSTALLER/);
  assert.match(
    nsisStage,
    /windows-nsis-stage'\) \{\s+\$offlineConfig = .*tauri\.offline\.conf\.json[\s\S]*?--config[\s\S]*?pnpm app:build .*@configArgs/,
  );
  assert.ok(
    nsisStage.includes(
      "ci-windows-webview.ps1 -Installer $env:SWB_TEST_NSIS_STAGE_INSTALLER -Config $offlineConfig",
    ),
  );
  assert.ok(
    runtime.includes("            artifacts/windows-nsis-stage/webview2.json"),
  );
  assert.match(nsisStage, /--features bindings --bin verify-updater/);
  assert.match(nsisStage, /SWB_TEST_NSIS_STAGE_VERIFIER/);
  assert.match(nsisStage, /windows-nsis-switch/);
  assert.match(nsisStage, /pnpm version:set \$nextVersion/);
  assert.match(nsisStage, /pnpm test:installer --interactive/);
  assert.match(
    nsisStage,
    /if \(\$env:NSIS_RUNTIME_SUITE -eq 'windows-nsis-stage'\) \{\s+\$env:SWB_TEST_NSIS_REFERENCES = '1'/,
  );
  assert.ok(
    runtime.includes("artifacts/windows-nsis-stage/installed-reference.log"),
  );
  for (const name of ["verified-*.json", "native-roundtrip.mf4"])
    assert.ok(runtime.includes("artifacts/windows-nsis-stage/results/" + name));
  const layout = read("scripts/installer-layout.test.mjs");
  assert.ok(layout.includes("realpathSync.native(expectedStage)"));
  assert.ok(
    read("scripts/ci-offline-references.sh").includes(
      '[[ ! -r "$stage/$entry" ]]',
    ),
  );
  assert.match(
    layout,
    /assert\.equal\(nodeSha256,[\s\S]*SWB_TEST_NSIS_REFERENCES[\s\S]*"scripts\/ci-offline-references\.sh",\s*expectedStage\.replaceAll[\s\S]*registry\(\),\s+before/,
  );
  assert.ok(
    runtime.includes("artifacts/windows-nsis-stage/installer-layout.log"),
  );
  assert.match(
    runtime,
    /if: inputs\.suite == 'windows-nsis-desktop-update'\s+shell: pwsh\s+run: \.\/scripts\/ci-windows-desktop-update\.ps1 -Target \$env:RUNTIME_TARGET/,
  );
  assert.match(
    runtime,
    /if: inputs\.suite == 'windows-nsis-wire-v1'\s+shell: pwsh\s+run: \.\/scripts\/ci-windows-desktop-update\.ps1 -Target \$env:RUNTIME_TARGET -PreviousCommit ffff1fec81f7762ea20450d075ab1c373bf6f249/,
  );
  assert.ok(runtime.includes("artifacts/windows-desktop-update/receipt.json"));
  assert.match(
    runtime,
    /cargo build --locked -p serial-workbench-host -p serial-workbench-cli -p serial-workbench-mcp\s+--example node_runtime_probe --bin serial-workbench-cli --bin serial-workbench-mcp/,
  );
  assert.match(
    runtime,
    /cargo test --locked -p serial-workbench-host --test node_runtime -- --include-ignored --test-threads=1/,
  );
  const esp = ci.slice(
    ci.indexOf("export SWB_TEST_ESP_RECEIPT="),
    ci.indexOf("unset SWB_TEST_ESP_RECEIPT"),
  );
  assert.match(
    esp,
    /esp-backtrace\/receipt\.json.*\n.*native_node_dynamic_ .*\n\s+test -s "\$SWB_TEST_ESP_RECEIPT"\s+node e2e\/firmware-symbols-desktop\.mjs/,
  );
  assert.ok(ci.includes("artifacts/node-runtime/**/receipt.json"));
  assert.ok(
    ci.includes("            artifacts/node-runtime/esp-backtrace/desktop.log"),
  );
  for (const workflow of [ci, runtime]) {
    assert.match(
      workflow,
      /cargo test --locked -p serial-workbench-host --test node_packages verified_backend_ -- --ignored --test-threads=1/,
    );
    assert.match(
      workflow,
      /cargo test --locked -p serial-workbench-host --lib native_node_ -- --ignored --test-threads=1 --nocapture/,
    );
    assert.match(
      workflow,
      /export SWB_TEST_CLI_BIN="\$PWD\/src-tauri\/target\/debug\/serial-workbench-cli\$suffix"/,
    );
    assert.match(
      workflow,
      /export SWB_TEST_MCP_BIN="\$PWD\/src-tauri\/target\/debug\/serial-workbench-mcp\$suffix"/,
    );
    assert.match(
      workflow,
      /export SWB_TEST_CLI_BIN=.*\n\s+export SWB_TEST_MCP_BIN=.*\n\s+cargo test --locked -p serial-workbench-host --lib native_node_/,
    );
    assert.match(
      workflow,
      /cargo test --locked -p serial-workbench-mcp --test stdio_roundtrip native_node_mcp_protocol_draft_roundtrip -- --ignored/,
    );
    assert.match(workflow, /pnpm plugin-sdk:fixture/);
    assert.match(
      workflow,
      /export SWB_TEST_NODE_SDK_FIXTURE="\$PWD\/\.cache\/plugin-sdk\/examples\/native-parity\.js"/,
    );
    assert.match(
      workflow,
      /cargo test --locked -p serial-workbench-host --test client_parity native_node_dynamic_ -- --ignored --test-threads=1 --nocapture/,
    );
    assert.match(
      workflow,
      /if \[\[ "\$RUNNER_OS" == "macOS" \]\]; then cargo test --locked -p serial-workbench-host --lib native_macos_ -- --ignored --test-threads=1; fi/,
    );
    for (const prefix of [
      "node-backend-",
      "host-node-backend-",
      "macos-node-before-auth-",
    ]) {
      assert.ok(workflow.includes(`artifacts/rust-failures/${prefix}*/**`));
    }
    assert.ok(
      workflow.includes(
        "artifacts/rust-failures/host-node-task-derived-*/derived.events",
      ),
    );
  }
  assert.match(
    job("rust"),
    /cargo build --locked -p serial-workbench-host \\\n\s+--example node_runtime_probe --example sign_reference_terminal \\\n\s+--example sign_reference_chart --example sign_reference_automation/,
  );
  assert.equal(
    (job("rust").match(/--example sign_reference_terminal/g) ?? []).length,
    1,
  );
  assert.match(
    ci,
    /cargo test --locked -p serial-workbench --lib native_reference_terminal_ -- --ignored --test-threads=1 --nocapture/,
  );
  assert.ok(
    ci.includes(
      'SWB_TEST_TERMINAL_HOST_BIN="$installed/serial-workbench-host$suffix"',
    ),
  );
  assert.ok(ci.includes("artifacts/reference-terminal/signed-terminal.json"));
  assert.ok(ci.includes("artifacts/reference-terminal/native-reader.log"));
  for (const [name, testName, log] of [
    [
      "chart",
      "native_chart_samples_exact_rx_from_the_signed_reference_package",
      "native-samples",
    ],
    [
      "mdf4",
      "native_mdf4_saved_bytes_match_the_signed_mcp_export",
      "native-roundtrip",
    ],
    [
      "automation",
      "native_automation_uses_exact_responses_and_keeps_capture_running",
      "native-response",
    ],
    [
      "automation",
      "native_automation_long_script_survives_caller_disconnect_and_settles_workers",
      "native-long-script",
    ],
  ]) {
    assert.ok(
      ci.includes(
        `cargo test --locked -p serial-workbench --lib ${testName} -- --ignored --test-threads=1 --nocapture`,
      ),
    );
    assert.ok(ci.includes(`artifacts/reference-${name}/signed-${name}.json`));
    assert.ok(ci.includes(`artifacts/reference-${name}/${log}.log`));
  }
  assert.ok(ci.includes("artifacts/reference-mdf4/native-roundtrip.mf4"));
  const offlineReferences = read("scripts/ci-offline-references.sh");
  const mac = read("scripts/ci-macos-offline-installer.sh");
  const linux = read("scripts/ci-linux-offline-installer.sh");
  for (const [runner, resources, layout, folder] of [
    [mac, "$installed/Contents/Resources", "dmg-copied", "offline-installer"],
    [linux, "/usr/lib/$name", "deb-installed", "offline-installer"],
    [offlineReferences, "$stage", "nsis-staged", "windows-nsis-stage"],
  ]) {
    assert.ok(
      runner.includes(
        'node scripts/ci-desktop-notices.mjs "' + resources + '"',
      ),
    );
    const issue = runner.indexOf(
      '"$output/components.json" ' +
        layout +
        ' > "$output/desktop-notices.json"',
    );
    const copy = runner.indexOf('/components.json" "$output/components.json"');
    assert.ok(copy >= 0 && issue > copy);
    assert.ok(runtime.includes("artifacts/" + folder + "/components.json"));
    assert.ok(
      runtime.includes("artifacts/" + folder + "/desktop-notices.json"),
    );
  }
  for (const [runner, enable] of [
    [mac, '(remote ip4 "localhost:*")'],
    [linux, "ip link set lo up"],
  ]) {
    assert.ok(runner.indexOf("7 passed; 0 failed") > 0);
    assert.ok(runner.indexOf(enable) > runner.indexOf("7 passed; 0 failed"));
    assert.ok(runner.indexOf("1 passed; 0 failed") > runner.indexOf(enable));
    assert.ok(runner.includes("ble_installed archive="));
  }
  for (const runner of [mac, linux]) {
    const verify = runner.indexOf('check_installed_references "$output"');
    assert.ok(verify > runner.indexOf("1 passed; 0 failed"));
    assert.ok(verify > runner.indexOf("desktop-notices.json"));
  }
  assert.ok(
    offlineReferences.includes(
      'installed-references.mjs" "$1" "$offline_ble_test" "${offline_core_tests[@]}"',
    ),
  );
  assert.ok(
    offlineReferences.includes('local tests=("${offline_core_tests[@]}")'),
  );
  for (const name of [
    "verified-references.json",
    "reference-mdf4/native-roundtrip.mf4",
  ]) {
    assert.ok(runtime.includes("artifacts/offline-installer/" + name));
  }
  assert.ok(offlineReferences.includes('loopback) tests=("$ble")'));
  assert.ok(offlineReferences.includes('staged) tests+=("$ble")'));
  assert.match(
    offlineReferences,
    /for reference in terminal chart automation mdf4 theme ble-simulator; do/,
  );
  assert.ok(
    offlineReferences.includes(
      "native_mdf4_saved_bytes_match_the_signed_mcp_export",
    ),
  );
  for (const entry of [
    "--example sign_reference_theme",
    'SWB_TEST_SIGNED_THEME_RECEIPT="$output/reference-theme/signed-theme.json"',
    "native_signed_theme_uses_installed_runtime_through_formal_host",
    "native_bundled_framing_scans_installed_host_echo",
    "--example sign_reference_ble_simulator",
    'SWB_TEST_SIGNED_BLE_RECEIPT="$output/reference-ble-simulator/signed-ble-simulator.json"',
    "native_signed_ble_simulator_through_installed_host",
  ]) {
    assert.ok(offlineReferences.includes(entry), entry);
  }
  assert.match(runtime, /name: runtime-preflight-\$\{\{ matrix\.target \}\}/);
  assert.match(runtime, /fail-fast: false/);
  assert.ok(
    runtime.includes(
      "cargo test --locked -p serial-workbench-host --lib dispatch::tests::actor_fifo_rotates_without_interleaving_requests -- --exact",
    ),
  );
  assert.ok(
    runtime.includes(
      "grep -F 'test result: ok. 1 passed; 0 failed' artifacts/runtime-preflight/session-tx.log",
    ),
  );
  const receiveBuild = runtime
    .split(/^ {6}- name: /m)
    .find((step) => step.includes("pnpm build:web"));
  assert.ok(
    receiveBuild?.includes(
      "VITE_SWB_TRACE_APPEND: ${{ inputs.suite == 'slow-receive' && inputs.target != 'all' && '1' || '0' }}",
    ),
  );
  assert.ok(receiveBuild?.includes("inputs.suite == 'firmware-symbols'"));
  assert.ok(receiveBuild?.includes("inputs.suite == 'rule-sqlite'"));
  assert.ok(ci.includes("          - worker-isolation\n"));
  assert.doesNotMatch(receiveBuild, /worker-isolation/);
  const isolation = runtime
    .split(/^ {6}- name: /m)
    .find((step) => step.includes("if: inputs.suite == 'worker-isolation'"));
  assert.ok(isolation);
  assert.match(isolation, /set -euo pipefail/);
  assert.ok(
    isolation.includes("output=artifacts/runtime-preflight/worker-isolation"),
  );
  assert.ok(
    isolation.includes(
      '"$(git rev-parse HEAD)" "$RUNTIME_TARGET" > "$output/source.txt"',
    ),
  );
  assert.ok(
    isolation.includes(
      'node scripts/test-worker-isolation.mjs 2>&1 | tee "$output/host.log"',
    ),
  );
  assert.ok(
    isolation.includes(
      `grep -F 'Worker isolation verified: 7 native cases' "$output/host.log"`,
    ),
  );
  for (const check of [
    "scripts/reference-framing.test.mjs",
    "scripts/protocol-field-actions.test.mjs",
    "scripts/node-backend-cancellation.test.mjs",
    "scripts/trusted-script-worker.test.mjs scripts/lua-codec.test.mjs",
    "native_node_signed_user_script_is_bound_to_operator_source_and_session -- --ignored",
    "node scripts/build-lua-codec.mjs",
    "node scripts/build-python-codec.mjs",
    "node_plugins::lua_codec::native_node_dynamic_sensor_scripts -- --ignored --exact",
    "native_node_signed_user_script_uses_bundled_tcp_session -- --ignored",
    "script_debug_tcp paused_line=3 fresh_rx=a5 same_revision=true cancelled_live_workers=0 extra_tx=0",
    "for language in lua python; do",
    "reference-$language-codec/sensor.zip",
    "sensor_script package=swb.market.$language-codec archive=$digest damaged_rejected=true roundtrip=true",
    "node_backend::owner::handler_result_depth_matches_node_control_frame -- --exact",
    `grep -F 'test result: ok. 1 passed; 0 failed' "$output/depth.log"`,
  ])
    assert.ok(isolation.includes(check), check);
  assert.doesNotMatch(isolation, /pnpm build|playwright/);
  assert.ok(
    runtime.includes(
      "            artifacts/runtime-preflight/worker-isolation/",
    ),
  );
  assert.ok(ci.includes("          - paired-theme\n"));
  assert.ok(receiveBuild?.includes("inputs.suite == 'paired-theme'"));
  const theme = runtime
    .split(/^ {6}- name: /m)
    .find((step) => step.includes("if: inputs.suite == 'paired-theme'"));
  assert.ok(theme);
  assert.ok(
    theme.includes(
      "pnpm exec tsc -p packages/plugin-sdk/tsconfig.fixture.json",
    ),
  );
  assert.doesNotMatch(theme, /pnpm build/);
  for (const check of [
    "cargo test --locked -p serial-workbench-host --lib native_node_theme_restart_preserves_selection_and_restores_configuration -- --ignored --test-threads=1 --nocapture",
    `grep -F 'test result: ok. 1 passed; 0 failed' "$output/restart.log"`,
    `grep -F 'absent_during_recovery=true settings_unchanged=true query_replayed=false disabled_after_recovery=true' "$output/restart.log"`,
  ])
    assert.ok(theme.includes(check), check);
  const fullTheme = job("rust")
    .split("node_transport::paired_browser_opens_installed_pipe")[1]
    ?.split("native_macos_")[0];
  assert.ok(fullTheme);
  for (const [step, directory] of [
    [theme, "runtime-preflight"],
    [fullTheme, "node-runtime"],
  ]) {
    assert.ok(step.includes("output=artifacts/" + directory + "/paired-theme"));
    assert.match(step, /git rev-parse HEAD.*source\.txt/);
    assert.ok(
      step.includes(
        "cargo test --locked -p serial-workbench-host --test client_parity node_plugins::reference_theme::paired_browser_tracks_signed_theme_lifecycle -- --ignored --exact --nocapture",
      ),
    );
    for (const marker of [
      "test result: ok. 1 passed; 0 failed",
      "paired_theme phase=revoked",
      "paired_theme phase=restored",
    ])
      assert.ok(step.includes("grep -F '" + marker + '\' "$output/host.log"'));
  }
  assert.ok(
    runtime.includes("            artifacts/runtime-preflight/paired-theme/"),
  );
  assert.ok(ci.includes("            artifacts/node-runtime/paired-theme/"));
  const rules = runtime
    .split(/^ {6}- name: /m)
    .find((step) => step.includes("if: inputs.suite == 'rule-sqlite'"));
  assert.ok(rules);
  assert.ok(
    rules.includes(
      "node --test scripts/rule-condition.test.mjs scripts/rule-trigger.test.mjs scripts/product-automation.test.mjs scripts/rule-sqlite.test.mjs",
    ),
  );
  assert.match(rules, /node scripts\/test-rule-sqlite-host\.mjs/);
  assert.match(rules, /SQLite journal verified one committed row/);
  assert.match(
    rules,
    /pnpm test:browser e2e\/browser\/rule-trigger\.spec\.ts [\\]\s+--workers=1 --retries=0 --reporter=list/,
  );
  assert.doesNotMatch(rules, /pnpm build/);
  const clicks = runtime
    .split(/^ {6}- name: /m)
    .find((step) => step.startsWith("验证规则提醒点击与原窗口归属"));
  assert.ok(clicks?.includes("if: inputs.suite == 'rule-sqlite'"));
  assert.ok(clicks.includes("rule-task-observations.test.ts"));
  assert.match(
    clicks,
    /ci-linux-deps\.sh rust[^]*pnpm build[^]*cargo test --locked -p serial-workbench --lib desktop::rule_alert_click_uses_only_the_original_notification_metadata -- --exact/,
  );
  assert.match(clicks, /set -euo pipefail[^]*cargo test/);
  assert.match(
    clicks,
    /if \[\[ "\$RUNNER_OS" == Linux \]\]; then\s+dbus-run-session -- env SWB_TEST_PRIVATE_NOTIFICATIONS=1 cargo test [^\n]+notification_clicks_keep_rule_identity -- --ignored --exact --nocapture/,
  );
  for (const log of ["rule-alert", "linux-notification"]) {
    assert.ok(
      clicks.includes(
        `grep -F 'test result: ok. 1 passed; 0 failed' "$output/${log}.log"`,
      ),
    );
  }
  assert.ok(
    clicks.includes(
      "notification service: reverse=2 closed=ignored unknown=ignored unbound=ignored",
    ),
  );
  assert.ok(
    runtime.includes("            artifacts/runtime-preflight/rule-sqlite/"),
  );
  const symbols = runtime
    .split(/^ {6}- name: /m)
    .find((step) => step.startsWith("验证固件符号、ESP 回执与桌面解码"));
  assert.ok(symbols);
  assert.match(
    symbols,
    /pnpm build\n\s+export SWB_TEST_ESP_RECEIPT=.*\n\s+cargo test .*native_node_dynamic_esp_backtrace/,
  );
  assert.match(
    symbols,
    /test -s "\$SWB_TEST_ESP_RECEIPT"\s+node e2e\/firmware-symbols-desktop\.mjs/,
  );
  assert.match(
    symbols,
    /pnpm test:browser .*firmware-symbols\.spec\.ts .*esp-backtrace\.spec\.ts/,
  );
  assert.ok(
    runtime.includes(
      "            artifacts/runtime-preflight/firmware-symbols/",
    ),
  );
  const receive = runtime
    .split(/^ {6}- name: /m)
    .find((step) => step.startsWith("验证慢视图下的完整录制和中途停录"));
  assert.ok(receive);
  const runs = receive
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("run_receive "));
  const reversedRuns = [
    'run_receive "$output/reverse/printable" 1 records_while_control_stays_responsive',
    'run_receive "$output/reverse" 0 records_while_control_stays_responsive',
    'run_receive "$output/reverse" 0 stops_recording_during_receive',
    'run_receive "$output/reverse/printable" 1 stops_recording_during_receive',
  ];
  assert.deepEqual(runs, [
    'run_receive "$output" 0 records_while_control_stays_responsive',
    'run_receive "$output/printable" 1 records_while_control_stays_responsive',
    'run_receive "$output/printable" 1 stops_recording_during_receive',
    'run_receive "$output" 0 stops_recording_during_receive',
    ...reversedRuns,
  ]);
  const [diagnostic, reverse] = receive
    .split('if [[ "$SWB_TEST_RECEIVE_TASKS" == 1 ]]; then')
    .slice(1)
    .map((block) => block.split("\n          fi")[0]);
  assert.deepEqual(
    reverse
      ?.trim()
      .split("\n")
      .map((line) => line.trim()),
    [
      ...reversedRuns,
      'node scripts/ci-receive.mjs "$output/reverse" > "$output/reverse/input-timing.json"',
      'node scripts/ci-receive.mjs "$output/reverse/printable" printable > "$output/reverse/printable/input-timing.json"',
    ],
  );
  assert.ok(
    diagnostic?.includes(
      'node scripts/ci-receive.mjs "$output/printable" printable',
    ),
  );
  assert.ok(receive.includes('SWB_TEST_RECEIVE_LONG_FRAMES: "1"'));
  assert.ok(receive.includes('SWB_TEST_RECEIVE_TAIL_INPUT: "1"'));
  const longLines = receive.indexOf(
    'pnpm test:browser e2e/browser/receive-layout-cost.spec.ts -g "binary tail with" --workers=1 --retries=0 2>&1 | tee "$output/long-lines.log"',
  );
  assert.ok(longLines > receive.lastIndexOf("node scripts/ci-receive.mjs"));
  assert.ok(receive.includes(`grep -F '2 passed' "$output/long-lines.log"`));
  assert.ok(
    receive.includes(
      "SWB_TEST_RECEIVE_TASKS: ${{ inputs.target != 'all' && '1' || '0' }}",
    ),
  );
  assert.ok(
    receive.includes(
      'node scripts/ci-receive.mjs "$output" > "$output/input-timing.json"',
    ),
  );
  assert.ok(
    runtime.includes(
      "check_case sharing lan::tests::rpc::paired_host_uses_owner_session_for_tx_and_raw_and_unpair_closes_only_lan --lib || failed=1",
    ),
  );
  for (const [step, suite] of [
    ["验证原生 runtime 安装布局与故障", "all"],
    ["定向验证 Host 管道、串口写入轮转和自动恢复", "host-ipc"],
    ["按目标验证 LAN 多读者、写入租约和接管", "lan-write"],
    ["验证双栈及 IPv6 链路本地的配对和恢复", "lan-addresses"],
    ["验证签名 UDP 的广播、组播和单播", "udp-interfaces"],
    ["验证百万条回放、搜索、滚动与并行录制", "replay-million"],
    ["验证慢视图下的完整录制和中途停录", "slow-receive"],
    ["验证虚拟回环、进程资源采样和退出回收", "soak-smoke"],
    ["验证三档连续接收、录制和供数节拍", "capture-rate"],
    ["验证原始数据留存、过期恢复和独立录制", "raw-retention"],
    ["验证收藏与最近连接的恢复和重绑", "connection-presets"],
    ["定向验证 macOS 进程签名", "macos-signature"],
    ["验证 Debian 离线安装与浏览器配对", "linux-offline-installer"],
    ["验证 macOS DMG 实际离线安装与参考包", "macos-offline-installer"],
  ]) {
    assert.ok(
      runtime.includes(
        `- name: ${step}\n        if: inputs.suite == '${suite}'`,
      ),
    );
  }
  assert.match(
    ci,
    /runtime_preflight:[\s\S]*?type: boolean\n {8}default: false/,
  );
});

test("connection preflight checks reconnect identity and serializes components only on Intel macOS", () => {
  const step = read(".github/workflows/runtime-preflight.yml")
    .split(/^ {6}- name: /m)
    .find((part) => part.startsWith("验证收藏与最近连接的恢复和重绑"));
  assert.ok(step);
  const host = step.match(
    /--test device_runtime_host -- --exact([\s\S]*?)--test-threads=1 2>&1 \| tee "\$output\/host\.log"/,
  )?.[1];
  assert.ok(host);
  assert.ok(
    host.includes(
      "disconnect_during_file_write_keeps_unknown_range_until_explicit_reopen",
    ),
  );
  assert.ok(
    host.includes(
      "host_ipc_reconnect_replaces_state_and_raw_subscriptions_without_replaying_tx",
    ),
  );
  assert.ok(
    host.includes(
      "reconnect_interrupts_file_and_requires_explicit_restart_before_queued_tx",
    ),
  );
  assert.ok(
    step.includes('6 passed; 0 failed; 0 ignored;\' "$output/host.log"'),
  );
  const reconnect = step.match(
    /--test device_runtime -- --exact([\s\S]*?)--test-threads=1 2>&1 \| tee "\$output\/reconnect\.log"/,
  )?.[1];
  assert.ok(reconnect);
  for (const name of [
    "reassigned_device_id_requires_rebind_even_after_the_duplicate_disappears",
    "duplicate_serial_requires_review_but_explicit_open_can_keep_the_original_device_id",
    "opaque_id_resolves_trusted_locator_and_renumbering_preserves_identity",
    "reconnect_discards_late_open_when_the_original_port_changes_owners",
    "revoke_and_reauthorize_during_reopen_stops_without_publishing_another_wait",
    "reconnect_stops_on_the_last_failed_attempt_without_waiting_again",
    "reconnect_stops_when_an_unpublished_handle_fails_to_close",
    "reconnect_requires_rebind_when_a_duplicate_appears_during_open",
    "reconnect_stops_before_rebind_when_unpublished_cleanup_fails",
  ]) {
    assert.ok(reconnect.includes(name), name);
  }
  assert.ok(
    step.includes(
      `grep -F 'test result: ok. 9 passed; 0 failed; 0 ignored;' "$output/reconnect.log"`,
    ),
  );
  assert.match(
    step,
    /--test control_state configuration_trial[^]*?--include-ignored --test-threads=1.*baud-trial\.log/,
  );
  assert.ok(
    step.includes(
      "test baud_trial::configuration_trial_workbench_recognizes_sync_and_restores ... ok",
    ),
  );
  assert.ok(step.includes("src/features/workbench/baud-trial"));
  assert.match(
    step,
    /--lib device::serial::[^]*?--test-threads=1.*serial\.log/,
  );
  for (const file of [
    "src/features/workbench/use-stream-row-window.test.ts",
    "src/features/workbench/missing-port-guide.test.tsx",
    "src/features/workbench/diagnostic-panel.test.tsx",
    "src/providers/host-controller.test.ts",
    "e2e/browser/missing-port-guide.spec.ts",
    "e2e/browser/platform-guidance.spec.ts",
    "e2e/browser/troubleshooting.spec.ts",
    "e2e/browser/receive-history.spec.ts",
    "e2e/browser/desktop-ui.spec.ts",
    "e2e/browser/http-push.spec.ts",
    "e2e/browser/plugins.spec.ts",
    "e2e/browser/session-window.spec.ts",
    "e2e/browser/workbench-command-search.spec.ts",
    "e2e/browser/workbench-tool-layout.spec.ts",
    "e2e/browser/panel-dock.spec.ts",
    "e2e/browser/interaction-polish.spec.ts",
    "e2e/browser/chart-view.spec.ts",
    "src/features/workbench/virtual-serial-pairs-panel.test.tsx",
    "src/features/workbench/panel-dock-handle.test.tsx",
    "e2e/browser/ble-simulator.spec.ts",
    "e2e/browser/mqtt-transport.spec.ts",
    "e2e/browser/plugin-transport.spec.ts",
    "e2e/browser/composer-input.spec.ts",
    "e2e/browser/uart-waveform.spec.ts",
    "e2e/browser/update-notes.spec.ts",
    "src/providers/unsaved-work.test.tsx",
    "src/components/bundled-notices.test.tsx",
    "src/components/frontend-licenses.test.tsx",
    "src/features/workbench/rule-task-observations.test.ts",
    "src/features/workbench/session-tabs.test.tsx",
    "e2e/browser/global-send.spec.ts",
    "e2e/browser/frontend-licenses.spec.ts",
    "e2e/browser/command-library.spec.ts",
    "e2e/browser/workbench-tools-layout.spec.ts",
    "e2e/browser/rule-trigger.spec.ts",
    "src/features/plugins/node-management.test.ts",
    "src/features/plugins/package-details.test.tsx",
    "src/features/plugins/plugin-error.test.tsx",
    "src/features/plugins/http-push.test.tsx",
    "e2e/browser/broadcast-send.spec.ts",
    "e2e/browser/repeat-send.spec.ts",
    "e2e/browser/replay-layout.spec.ts",
    "e2e/browser/replay-transmit.spec.ts",
    "e2e/browser/firmware.spec.ts",
    "e2e/browser/usb-dfu.spec.ts",
    "e2e/browser/framing-tool.spec.ts",
    "src/features/workbench/framing-action.test.ts",
    "src/features/workbench/stream-view.test.tsx",
    "e2e/browser/plugin-view.spec.ts",
    "e2e/browser/theme-colors.spec.ts",
    "src/features/workbench/uart-discovery.test.ts",
    "src/features/plugins/plugin-view-launcher.test.tsx",
    "src/lib/updates-store.test.ts",
    "src/components/update-settings.test.tsx",
    "src/features/workbench/framing-tool.test.tsx",
    "src/features/workbench/live-field-alarm.test.tsx",
  ])
    assert.ok(step.includes(file), file);
  assert.ok(
    step.includes(
      ' --output="$output/browser" 2>&1 | tee "$output/browser.log"',
    ),
  );
  assert.ok(step.includes(' --output="$output/keyboard"'));
  assert.ok(step.includes('tee "$output/keyboard.log"'));
  for (const name of [
    "window handoff",
    "session offers respect",
    "settings window refreshes",
    "source revision changes",
    "refresh failure dismisses",
    "same archive revocation",
    "archive replacement closes",
    "offline plugin diagnostics",
    "wireless TCP retries",
    "mapped wireless serial",
    "BLE simulator binds UART B",
    "narrow Chinese BLE",
    "Enter in a will preserves lines",
    "plugin connection sends only valid JSON",
    "statistics drafts",
    "installed package shows its own notice paths",
    "market searches, cites ratings",
    "clearing a send draft",
    "imports measured VCD",
    "command editing follows the keyboard",
    "held Enter cannot confirm",
    "send history ignores held Enter",
    "installed license inventory",
    "tray alert requests the native action",
    "returning to settings does not revive",
    "desktop notification self-check",
    "virtual serial ports keep",
    "F6 and Quick actions",
    "byte search reveals",
    "keeps focus and the first row visible",
    "offline SDK chart ZIP",
    "offline SDK framing ZIP",
    "offline SDK BLE ZIP",
    "BlueZ requires a fresh peripheral",
    "node --test scripts/bluez-dbus.test.mjs scripts/bluez-uart.test.mjs scripts/build-bluez-uart.test.mjs",
    "offline SDK terminal ZIP",
    "plugin theme",
    "desktop startup checks a configured",
    "narrow updates keep",
    "removing the last frame parser",
    "Tab skips receive payloads",
    "Modbus registers watch",
    "live Modbus slave",
    "live RTU slave",
    "live ASCII slave",
    "Modbus master timeline",
    "bundled notices isolate",
    "background rule on another session",
    "desktop global send keeps",
    "two sharing windows retire",
    "rechecks a missed tray alert",
    "returning to cached settings",
    "receiver grants bind the client",
    "install later keeps an active session",
    "consecutive replay steps complete",
    "broadcast confirms one payload",
    "scheduled send discards late approval",
    "previews recorded TX before",
    "compact port picker",
    "refresh before flashing",
    "session marker search narrows",
    "USB DFU confirms a nonuniform",
    "USB DFU cancels on a narrow",
  ])
    assert.ok(step.includes(name), name);
  assert.ok(step.includes("local pipe validates against the attached"));
  assert.ok(step.includes("98 passed "));
  assert.ok(step.includes("e2e/browser/lan-access.spec.ts"));
  assert.ok(step.includes("LAN session permissions require a fresh Enter"));
  assert.ok(step.includes("LAN connection accepts Escape"));
  assert.ok(step.includes("held send shortcut keeps"));
  assert.ok(step.includes("e2e/browser/browser-access.spec.ts"));
  assert.ok(
    step.includes(
      "local_user_control_revokes_browser_access_without_closing_the_serial_session",
    ),
  );
  assert.ok(
    step.includes(
      'test result: ok. 1 passed; 0 failed; 0 ignored;\' "$output/browser-revision.log"',
    ),
  );
  assert.ok(step.includes("SWB_TEST_ACCESS_BROWSER_OUTPUT="));
  assert.ok(
    step.includes(
      "paired_browser_reconnect::paired_browser_observes_read_only_takeover_and_revocation",
    ),
  );
  assert.ok(
    step.includes('1 passed; 0 failed; 0 ignored;\' "$output/access.log"'),
  );
  for (const side of ["host", "browser"])
    assert.ok(
      step.includes('test -s "$output/access/' + side + '-receipt.json"'),
    );
  assert.ok(
    read(".github/workflows/runtime-preflight.yml").includes(
      "connection-presets/access/*.json",
    ),
  );
  assert.ok(step.includes("axe-*.json' | wc -l)\" -eq 21"));
  assert.ok(step.includes("component_options=(--maxWorkers=2)"));
  assert.match(
    step,
    /if \[\[ "\$RUNTIME_TARGET" == "x86_64-apple-darwin" \]\]; then\s+component_options=\(--maxWorkers=1 --testTimeout=15000 --reporter=verbose\)\s+fi/,
  );
  assert.ok(
    step.includes('workspace-startup.test.tsx "${component_options[@]}"'),
  );
  assert.ok(step.includes("--workers=1 --retries=0"));
});

test("macOS tool ownership preflight skips unrelated setup and keeps its evidence", () => {
  const suiteInput = ci
    .split("      runtime_preflight_suite:\n")[1]
    ?.split("\n      native_preflight_target:")[0];
  assert.ok(suiteInput);
  assert.match(suiteInput, /type: choice/);
  assert.match(suiteInput, /^ {10}- macos-tool-owner$/m);

  const runtime = read(".github/workflows/runtime-preflight.yml");
  const steps = runtime.split("\n  runtime:\n")[1].split(/^ {6}- /m);
  for (const setup of [
    "uses: pnpm/action-setup@",
    "uses: actions/setup-node@",
    "run: pnpm install --frozen-lockfile",
    "run: rustup toolchain install",
    "uses: Swatinem/rust-cache@",
    "brew install gnupg",
    "run: node scripts/ci-prepare-node-runtime.mjs",
  ]) {
    const step = steps.find((item) => item.includes(setup));
    assert.ok(step, setup);
    assert.match(step, /if: [^\n]*inputs\.suite != 'macos-tool-owner'/, setup);
  }
  const probe = steps.find((item) =>
    item.includes("bash scripts/ci-macos-tool-owner.sh"),
  );
  assert.ok(probe);
  assert.match(probe, /if: inputs\.suite == 'macos-tool-owner'/);
  assert.match(
    probe,
    /test -s artifacts\/runtime-preflight\/macos-tool-owner\/source\.txt/,
  );
  assert.match(
    probe,
    /test -s artifacts\/runtime-preflight\/macos-tool-owner\/result\.log/,
  );
  const upload = steps.find((item) =>
    item.includes("artifacts/runtime-preflight/macos-tool-owner/**"),
  );
  assert.ok(upload);
  assert.match(upload, /if: always\(\)/);
  assert.match(upload, /uses: actions\/upload-artifact@[a-f0-9]{40}/);
});

test("macOS signed serial preflight runs native Rust cases and keeps its evidence", () => {
  const suiteInput = ci
    .split("      runtime_preflight_suite:\n")[1]
    ?.split("\n      native_preflight_target:")[0];
  assert.ok(suiteInput);
  assert.match(suiteInput, /^ {10}- macos-signed-serial$/m);

  const runtime = read(".github/workflows/runtime-preflight.yml");
  const steps = runtime.split("\n  runtime:\n")[1].split(/^ {6}- /m);
  for (const setup of [
    "uses: pnpm/action-setup@",
    "uses: actions/setup-node@",
    "run: pnpm install --frozen-lockfile",
    "brew install gnupg",
    "run: node scripts/ci-prepare-node-runtime.mjs",
  ]) {
    const step = steps.find((item) => item.includes(setup));
    assert.ok(step, setup);
    assert.match(
      step,
      /if: [^\n]*inputs\.suite != 'macos-signed-serial'/,
      setup,
    );
  }
  for (const setup of [
    "run: rustup toolchain install",
    "uses: Swatinem/rust-cache@",
  ]) {
    const step = steps.find((item) => item.includes(setup));
    assert.ok(step, setup);
    assert.doesNotMatch(step, /if: [^\n]*macos-signed-serial/, setup);
  }

  const probe = steps.find((step) =>
    step.includes("if: inputs.suite == 'macos-signed-serial'"),
  );
  assert.ok(probe);
  assert.match(probe, /set -euo pipefail/);
  assert.match(probe, /source=\$\(git rev-parse HEAD\)/);
  assert.match(probe, /sw_vers >> "\$output\/source\.txt"/);
  assert.match(probe, /grep -Fx "host: \$RUNTIME_TARGET"/);
  assert.match(
    probe,
    /cargo test --locked -p serial-workbench-host --features firmware-e2e --test tool_handoff macos_signed_recipe_ -- --ignored --test-threads=1 --nocapture [\\]\n\s+2>&1 \| tee "\$output\/result\.log"/,
  );
  assert.ok(
    probe.includes(
      String.raw`grep -Eq '^test result: ok\. 3 passed; 0 failed; 0 ignored;' "$output/result.log"`,
    ),
  );
  for (const name of [
    "macos_signed_recipe_writes_and_returns_pty",
    "macos_signed_recipe_rejects_non_hardened_image",
    "macos_signed_recipe_cancels_and_reaps_tool",
  ]) {
    assert.ok(probe.includes(name), name);
  }
  assert.match(
    probe,
    /for scenario in write reject kernel-reject cancel restart-isolation; do\n\s+grep -Fq "macos_signed_serial=\$scenario"/,
  );

  const upload = steps.find((item) =>
    item.includes("artifacts/runtime-preflight/macos-signed-serial/**"),
  );
  assert.ok(upload);
  assert.match(upload, /if: always\(\)/);
  assert.match(upload, /name: runtime-preflight-\$\{\{ matrix\.target \}\}/);
});

for (const tool of ["avrdude", "bossac"]) {
  test(`macOS ${tool} preflight binds reproducible signed inputs to real Host results`, () => {
    const runtime = read(".github/workflows/runtime-preflight.yml");
    assert.ok(ci.includes(`          - macos-${tool}\n`));
    assert.ok(
      runtime.includes(
        `if: inputs.suite == 'macos-${tool}'\n        shell: bash\n        run: bash scripts/ci-macos-${tool}.sh`,
      ),
    );
    assert.ok(runtime.includes(`artifacts/runtime-preflight/macos-${tool}/**`));
    assert.ok(
      runtime.includes(
        `artifacts/rust-failures/macos-signed-${tool}-*/host.log`,
      ),
    );
    const script = read(`scripts/ci-macos-${tool}.sh`);
    assert.match(script, /for name in first second; do/);
    assert.match(
      script,
      /cmp "\$fixture_dir\/first\/\$name" "\$fixture_dir\/second\/\$name"/,
    );
    assert.ok(script.includes(`--example sign_reference_${tool} --`));
    assert.ok(script.includes(`--test tool_handoff official_macos_${tool}_`));
    assert.ok(script.includes("3 passed; 0 failed; 0 ignored;"));
    assert.match(script, /for scenario in write corrupt cancel; do/);
  });
}

test("Linux capture storage pressure stays isolated and requires a real write failure", () => {
  assert.match(ci, /^ {10}- linux-capture-enospc$/m);
  const runtime = read(".github/workflows/runtime-preflight.yml");
  const steps = runtime.split("\n  runtime:\n")[1].split(/^ {6}- /m);
  const test = steps.find((step) =>
    step.includes("if: inputs.suite == 'linux-capture-enospc'"),
  );
  assert.ok(test);
  assert.match(
    test,
    /CARGO_TARGET_X86_64_UNKNOWN_LINUX_GNU_RUNNER: bash .*ci-capture-enospc\.sh/,
  );
  assert.match(test, /--ignored --exact --nocapture --test-threads=1/);
  assert.match(test, /1 passed; 0 failed/);
  assert.match(test, /os_error=ENOSPC host_error=CAPTURE_IO_FAILED/);
  assert.match(test, /unmounted=true/);
  const runner = read("scripts/ci-capture-enospc.sh");
  assert.match(runner, /workflow_dispatch/);
  assert.match(runner, /github-hosted/);
  assert.match(runner, /unshare --mount --propagation private/);
  assert.match(
    runner,
    /mount -t tmpfs .*size=4M,.*mode=0700,nodev,nosuid,noexec/,
  );
  assert.match(
    runner,
    /trap cleanup EXIT[\s\S]*setpriv --reuid=.*--clear-groups --no-new-privs/,
  );
  assert.ok(
    steps.some(
      (step) =>
        step.includes("if: always()") &&
        step.includes("artifacts/runtime-preflight/capture-enospc/**"),
    ),
  );
});

function rustOnlyPreflight(suite) {
  const suiteInput = ci
    .split("      runtime_preflight_suite:\n")[1]
    ?.split("\n      native_preflight_target:")[0];
  assert.ok(suiteInput);
  assert.ok(suiteInput.split("\n").includes(`          - ${suite}`));

  const runtime = read(".github/workflows/runtime-preflight.yml");
  const steps = runtime.split("\n  runtime:\n")[1].split(/^ {6}- /m);
  for (const setup of [
    "uses: pnpm/action-setup@",
    "uses: actions/setup-node@",
    "run: pnpm install --frozen-lockfile",
    "brew install gnupg",
    "run: node scripts/ci-prepare-node-runtime.mjs",
  ]) {
    const step = steps.find((item) => item.includes(setup));
    assert.ok(step, setup);
    assert.ok(
      step.match(/if: [^\n]*/)?.[0].includes(`inputs.suite != '${suite}'`),
      setup,
    );
  }
  for (const setup of [
    "run: rustup toolchain install",
    "uses: Swatinem/rust-cache@",
  ]) {
    const step = steps.find((item) => item.includes(setup));
    assert.ok(step, setup);
    assert.ok(!step.match(/if: [^\n]*/)?.[0].includes(suite), setup);
  }
  return steps;
}

test("soak preflight checks the actual target and preserves partial samples", () => {
  const steps = rustOnlyPreflight("soak-smoke");
  const collect = steps.find((step) => step.includes("--soak-smoke"));
  assert.match(collect, /set -euo pipefail/);
  assert.ok(
    collect.includes('test -s "$output/run/$RUNTIME_TARGET/samples.jsonl"'),
  );
  assert.ok(
    collect.includes('node scripts/check-soak.mjs --smoke "$output/run"'),
  );
  assert.ok(
    steps.some(
      (step) =>
        step.includes("if: always()") &&
        step.includes("artifacts/runtime-preflight/soak-smoke/**"),
    ),
  );
});

test("capture rate keeps every round even if an earlier cadence check fails", () => {
  const steps = rustOnlyPreflight("capture-rate");
  const rate = steps.find((step) =>
    step.includes("if: inputs.suite == 'capture-rate'"),
  );
  assert.ok(rate);
  for (const expected of [
    "set -euo pipefail",
    "output=artifacts/runtime-preflight/capture-rate",
    '"$(git rev-parse HEAD)" "$RUNTIME_TARGET" > "$output/source.txt"',
    "cargo test --locked -p serial-workbench-host --test device_runtime_host --no-run",
    "for round in 1 2 3; do",
    'log="$output/round-$round.log"',
    "paired_browser_reconnect::controlled_capture_rate::records_and_reads_three_payload_rates",
    '-- --ignored --exact --nocapture --test-threads=1 2>&1 | tee "$log" || failed=1',
    `grep -Fq 'test result: ok. 1 passed; 0 failed; 0 ignored;' "$log" || failed=1`,
    `test "$(grep -Fc 'controlled_capture_rate {' "$log")" -eq 3 || failed=1`,
    'exit "$failed"',
  ])
    assert.ok(rate.includes(expected), expected);
  assert.ok(
    steps.some(
      (step) =>
        step.includes("if: always()") &&
        step.includes("artifacts/runtime-preflight/capture-rate/**"),
    ),
  );
});

test("raw retention preflight runs the budget suite and requires all rounds and a verified seal", () => {
  const steps = rustOnlyPreflight("raw-retention");
  const retention = steps.find((step) =>
    step.includes("if: inputs.suite == 'raw-retention'"),
  );
  assert.ok(retention);
  for (const expected of [
    "set -euo pipefail",
    "output=artifacts/runtime-preflight/raw-retention",
    "cargo test --locked -p serial-workbench-host --lib -- --exact",
    "dispatch::shutdown::final_fix_tests::plugin_disconnect_during_write_preserves_unknown_capture",
    "stream::reader::tests::backend_fault_and_capture_stop_preserve_the_first_boundary",
    "stream::reader::tests::backend_fault_drains_only_capture_until_tx_settles",
    "stream::reader::tests::backend_fault_releases_capture_when_tx_reservation_is_abandoned",
    `grep -F 'test result: ok. 4 passed; 0 failed; 0 ignored;' "$output/disconnect.log"`,
    'cargo test --locked -p serial-workbench-host --test capture_integrity -- --exact temporary_writer_stall_keeps_the_entire_admitted_rx_prefix slow_capture_overflow_does_not_block_rx_or_the_fast_reader --test-threads=1 2>&1 | tee "$output/writer-stall.log"',
    `grep -F 'test result: ok. 2 passed; 0 failed; 0 ignored;' "$output/writer-stall.log"`,
    '"$(git rev-parse HEAD)" "$RUNTIME_TARGET" > "$output/source.txt"',
    "cargo test --locked -p serial-workbench-host --test stream_budget -- --test-threads=1",
    '2>&1 | tee "$output/stream-budget.log"',
    `grep -F 'test expired_raw_read_and_subscription_resume_at_the_same_retained_boundary ... ok' "$output/stream-budget.log"`,
    "cargo test --locked -p serial-workbench-host --test device_runtime_host",
    "paired_browser_reconnect::controlled_capture_rate::retention::paused_reader_recovers_after_repeated_source_eviction",
    '-- --ignored --exact --nocapture --test-threads=1 2>&1 | tee "$output/retention.log"',
    `grep -F 'test result: ok. 1 passed; 0 failed; 0 ignored;' "$output/retention.log"`,
    `test "$(grep -Fc 'raw_retention {' "$output/retention.log")" -eq 4`,
    `test "$(grep -Fc 'raw_retention_sealed {' "$output/retention.log")" -eq 1`,
  ])
    assert.ok(retention.includes(expected), expected);
  const upload = steps.find((step) =>
    step.includes("artifacts/runtime-preflight/raw-retention/**"),
  );
  assert.ok(upload);
  assert.match(upload, /if: always\(\)/);
});

test("SQLite startup preflight runs only the required Rust setup and retains both recovery logs", () => {
  const steps = rustOnlyPreflight("sqlite-startup");
  const recovery = steps.find((step) =>
    step.includes("if: inputs.suite == 'sqlite-startup'"),
  );
  assert.ok(recovery);
  assert.match(recovery, /set -euo pipefail/);
  assert.match(
    recovery,
    /"\$\(git rev-parse HEAD\)" "\$RUNTIME_TARGET" > "\$output\/source\.txt"/,
  );
  assert.match(
    recovery,
    /cargo test --locked -p serial-workbench-host --lib storage::hot_rollback_tests -- --test-threads=1 --nocapture [\\]\n\s+2>&1 \| tee "\$output\/hot-rollback\.log"/,
  );
  assert.match(
    recovery,
    /cargo test --locked -p serial-workbench-host --lib storage::operation_recovery_tests -- --test-threads=1 [\\]\n\s+2>&1 \| tee "\$output\/operation-recovery\.log"/,
  );
  assert.match(
    recovery,
    /check_cases "\$output\/hot-rollback\.log" hot_rollback_tests 4/,
  );
  assert.match(
    recovery,
    /startup_preserves_future_database_and_journal_even_with_supported_header/,
  );
  assert.match(
    recovery,
    /check_cases "\$output\/operation-recovery\.log" operation_recovery_tests 17/,
  );
  assert.match(
    recovery,
    /process_kill_before_and_after_dispatch_recovers_without_resending/,
  );

  const upload = steps.find((step) =>
    step.includes("artifacts/runtime-preflight/sqlite-startup/**"),
  );
  assert.ok(upload);
  assert.match(upload, /if: always\(\)/);
  assert.match(upload, /name: runtime-preflight-\$\{\{ matrix\.target \}\}/);
});

test("signed T06 preflight binds the actual Host workload and publishes scoped evidence", () => {
  const options = ci
    .split(/^ {6}runtime_preflight_suite:\n/m)[1]
    ?.split(/^ {6}\w+:/m)[0];
  assert.ok(options);
  assert.match(options, /^ +- host-signed-t06$/m);
  assert.match(
    job("runtime-preflight"),
    /^ +suite: \$\{\{ inputs\.runtime_preflight_suite \|\| 'all' \}\}$/m,
  );
  const runtime = read(".github/workflows/runtime-preflight.yml");
  const steps = job("runtime", runtime).split(/(?=^ {6}- (?:name|uses):)/m);
  const byId = (id) =>
    steps.find((step) => step.split("\n").includes(`        id: ${id}`));
  const candidate = byId("host-signed-t06-candidate");
  const workload = byId("host-signed-t06");
  assert.ok(candidate);
  assert.ok(workload);
  assert.ok(steps.indexOf(candidate) < steps.indexOf(workload));
  for (const step of [candidate, workload])
    assert.match(step, /inputs\.suite == 'host-signed-t06'/);
  for (const input of [
    "serial-workbench-host",
    "serial-workbench-cli",
    "serial-workbench-mcp",
    "software_scenarios",
  ]) {
    assert.ok(candidate.includes(input), input);
  }
  assert.match(candidate, /readHostCandidate/);
  assert.match(candidate, /candidate\.json/);
  assert.match(candidate + workload, /pnpm plugin-sdk:fixture/);
  const lanes = workload.match(
    /if[^\n]*RUNNER_OS[^\n]*==[^\n]*Linux[^\n]*\n([\s\S]*?)\n +else\n([\s\S]*?)\n +fi/,
  );
  assert.ok(lanes);
  assert.match(
    lanes[1],
    /node scripts\/test-host-offline\.mjs.*"\$\{args\[@\]\}"/,
  );
  assert.doesNotMatch(lanes[1], /test-host-scenarios\.mjs/);
  assert.match(
    lanes[2],
    /node scripts\/test-host-scenarios\.mjs.*"\$\{args\[@\]\}"/,
  );
  assert.match(workload, /--duration-seconds["']?\s+["']?600\b/);
  assert.match(workload, /--node-runtime\s+"\$SWB_NODE_RUNTIME_TEST_ROOT"/);
  assert.match(
    workload,
    /--node-parser\s+\.cache\/plugin-sdk\/examples\/t06-parser\.js/,
  );

  const upload = steps.find((step) =>
    step.includes(
      "name: host-signed-t06-${{ matrix.target }}-attempt-${{ github.run_attempt }}",
    ),
  );
  assert.ok(upload);
  assert.match(upload, /!cancelled\(\)/);
  assert.match(
    upload,
    /steps\.host-signed-t06-candidate\.outcome == 'success'/,
  );
  const paths = upload.match(/^ {10}path: \|\n((?: {12}\S.*\n?)+)/m)?.[1];
  assert.ok(paths);
  assert.deepEqual(
    paths
      .trim()
      .split(/\s+/)
      .map((path) => path.replace(/\/(?:\*\*)?$/, ""))
      .sort(),
    [
      "artifacts/host-signed-t06/candidate.json",
      "artifacts/host-signed-t06/offline/child-result.json",
      "artifacts/host-signed-t06/offline/invocation.json",
      "artifacts/host-signed-t06/offline/launcher.log",
      "artifacts/host-signed-t06/offline/network",
      "artifacts/host-signed-t06/offline/run.json",
      "artifacts/host-signed-t06/offline/scenarios",
      "artifacts/host-signed-t06/scenarios",
    ],
  );
});

test("macOS esptool preflight verifies signed handoffs before collecting flash readback", () => {
  const runtime = read(".github/workflows/runtime-preflight.yml");
  const script = read("scripts/ci-macos-esptool-extension.sh");
  assert.match(
    runtime,
    /if: inputs\.suite == 'macos-esptool-extension'\n\s+shell: bash\n\s+run: bash scripts\/ci-macos-esptool-extension\.sh/,
  );
  assert.match(
    runtime,
    /artifacts\/runtime-preflight\/macos-esptool-extension\/\*\*/,
  );
  assert.match(
    script,
    /macos_serial_peer::macos_esptool_extension_[\s\S]+grep -Eq '\^test result: ok\\\. 2 passed;[\s\S]+bash scripts\/ci-prepare-macos-esp32-qemu\.sh/,
  );
  assert.match(
    script,
    /SWB_SIGNED_ESPTOOL_ARCHIVE="\$fixture\/signed-esptool\.zip"/,
  );
  assert.match(
    script,
    /SWB_ESP32_QEMU_STUB="\$emulator\/qemu\/bin\/qemu-system-xtensa"/,
  );
  assert.match(
    script,
    /macos_serial_peer::macos_esptool_stub_writes_and_reads_back_flash[\s\S]+--ignored --exact[\s\S]+macos_esptool_extension=stub-write[\s\S]+4194304[\s\S]+readback\.sha256/,
  );
});

test("runtime preflight executes a fixed four-target plan and rejects conflicting or unknown input", (t) => {
  const runtime = read(".github/workflows/runtime-preflight.yml");
  const script = runtime
    .match(/node --input-type=module <<'NODE'\n([\s\S]*?) {10}NODE/)?.[1]
    .replace(/^ {10}/gm, "");
  assert.ok(script);
  const parent = join(root, ".cache/script-tests");
  mkdirSync(parent, { recursive: true });
  const directory = mkdtempSync(join(parent, "runtime-plan-"));
  t.after(() => {
    if (t.passed) removeProjectPath(root, relative(root, directory));
  });
  const run = (target, conflict = "false", suite = "all") => {
    const output = join(directory, `${target}-${conflict}-${suite}.txt`);
    const result = spawnSync(process.execPath, ["--input-type=module"], {
      cwd: root,
      input: script,
      encoding: "utf8",
      timeout: 10_000,
      env: {
        ...process.env,
        RUNTIME_TARGET: target,
        RUNTIME_SUITE: suite,
        CONFLICTING_PREFLIGHT: conflict,
        GITHUB_OUTPUT: output,
      },
      windowsHide: true,
    });
    return { result, output };
  };
  const all = run("all");
  assert.equal(all.result.status, 0, all.result.stderr);
  const matrix = JSON.parse(
    readFileSync(all.output, "utf8").trim().slice("matrix=".length),
  );
  assert.deepEqual(matrix.include, [
    { target: "x86_64-unknown-linux-gnu", platform: "ubuntu-22.04" },
    { target: "x86_64-pc-windows-msvc", platform: "windows-2022" },
    { target: "aarch64-apple-darwin", platform: "macos-15" },
    { target: "x86_64-apple-darwin", platform: "macos-15-intel" },
  ]);
  for (const suite of [
    "remote-serial",
    "lan-write",
    "lan-addresses",
    "udp-interfaces",
    "replay-million",
    "slow-receive",
    "capture-rate",
    "raw-retention",
    "soak-smoke",
    "connection-presets",
    "firmware-symbols",
    "rule-sqlite",
    "paired-theme",
    "worker-isolation",
    "plugin-sdk",
    "sqlite-startup",
    "host-signed-t06",
  ]) {
    const focused = run("all", "false", suite);
    assert.equal(focused.result.status, 0, focused.result.stderr);
    assert.deepEqual(
      JSON.parse(readFileSync(focused.output, "utf8").trim().slice(7)),
      matrix,
    );
  }
  for (const [target, suite, platform] of [
    ["aarch64-apple-darwin", "host-ipc", "macos-15"],
    ...[
      "slow-receive",
      "capture-rate",
      "raw-retention",
      "soak-smoke",
      "connection-presets",
      "firmware-symbols",
      "rule-sqlite",
      "paired-theme",
      "worker-isolation",
      "plugin-sdk",
      "sqlite-startup",
      "host-signed-t06",
    ].flatMap((suite) =>
      matrix.include.map(({ target, platform }) => [target, suite, platform]),
    ),
    ["x86_64-unknown-linux-gnu", "linux-capture-enospc", "ubuntu-22.04"],
    ["x86_64-unknown-linux-gnu", "linux-tty0tty", "ubuntu-22.04"],
    ["x86_64-pc-windows-msvc", "windows-com0com", "windows-2022"],
    ["x86_64-pc-windows-msvc", "windows-usb-serial", "windows-2022"],
    ["x86_64-unknown-linux-gnu", "linux-ser2net", "ubuntu-22.04"],
    ["x86_64-pc-windows-msvc", "remote-serial", "windows-2022"],
    ["x86_64-pc-windows-msvc", "lan-write", "windows-2022"],
    ["x86_64-unknown-linux-gnu", "credential-sequence", "ubuntu-22.04"],
    ["x86_64-pc-windows-msvc", "credential-sequence", "windows-2022"],
    ["aarch64-apple-darwin", "credential-sequence", "macos-15"],
    ["x86_64-apple-darwin", "credential-sequence", "macos-15-intel"],
    ["x86_64-apple-darwin", "macos-signature", "macos-15-intel"],
    ["aarch64-apple-darwin", "macos-tool-owner", "macos-15"],
    ["x86_64-apple-darwin", "macos-tool-owner", "macos-15-intel"],
    ["aarch64-apple-darwin", "macos-signed-serial", "macos-15"],
    ["x86_64-apple-darwin", "macos-signed-serial", "macos-15-intel"],
    ["aarch64-apple-darwin", "macos-avrdude", "macos-15"],
    ["x86_64-apple-darwin", "macos-avrdude", "macos-15-intel"],
    ["aarch64-apple-darwin", "macos-bossac", "macos-15"],
    ["x86_64-apple-darwin", "macos-bossac", "macos-15-intel"],
    ["aarch64-apple-darwin", "macos-esptool-extension", "macos-15"],
    ["x86_64-apple-darwin", "macos-esptool-extension", "macos-15-intel"],
    ["x86_64-pc-windows-msvc", "windows-nsis-stage", "windows-2022"],
    ["x86_64-pc-windows-msvc", "windows-nsis-switch", "windows-2022"],
    ["x86_64-pc-windows-msvc", "windows-nsis-desktop-update", "windows-2022"],
    ["x86_64-pc-windows-msvc", "windows-nsis-wire-v1", "windows-2022"],
    [
      "x86_64-unknown-linux-gnu",
      "linux-pairing-offline-installer",
      "ubuntu-22.04",
    ],
    ["x86_64-unknown-linux-gnu", "linux-offline-installer", "ubuntu-22.04"],
    ["aarch64-apple-darwin", "macos-offline-installer", "macos-15"],
  ]) {
    const one = run(target, "false", suite);
    assert.equal(one.result.status, 0, one.result.stderr);
    assert.deepEqual(
      JSON.parse(readFileSync(one.output, "utf8").trim().slice(7)).include,
      [{ target, platform }],
    );
  }
  for (const [target, conflict, suite, message] of [
    ["all", "true", "all", /mutually exclusive/],
    ["all", "true", "sqlite-startup", /mutually exclusive/],
    ["all", "true", "host-signed-t06", /mutually exclusive/],
    ["unknown", "false", "all", /Unsupported runtime preflight target/],
    ["all", "false", "unknown", /Unsupported runtime preflight suite/],
    ["all", "false", "host-ipc", /needs one target/],
    ["all", "false", "linux-capture-enospc", /needs one target/],
    [
      "aarch64-apple-darwin",
      "false",
      "linux-capture-enospc",
      /requires Linux x64/,
    ],
    [
      "x86_64-pc-windows-msvc",
      "false",
      "linux-capture-enospc",
      /requires Linux x64/,
    ],
    ["all", "false", "linux-tty0tty", /needs one target/],
    ["x86_64-pc-windows-msvc", "false", "linux-tty0tty", /requires Linux x64/],
    ["all", "false", "windows-com0com", /needs one target/],
    ["all", "false", "windows-usb-serial", /needs one target/],
    [
      "x86_64-unknown-linux-gnu",
      "false",
      "windows-usb-serial",
      /requires Windows x64/,
    ],
    ["all", "false", "linux-ser2net", /needs one target/],
    ["aarch64-apple-darwin", "false", "linux-ser2net", /requires Linux x64/],
    [
      "x86_64-unknown-linux-gnu",
      "false",
      "windows-com0com",
      /requires Windows x64/,
    ],
    ["all", "false", "credential-sequence", /needs one target/],
    ["x86_64-pc-windows-msvc", "false", "macos-signature", /requires macOS/],
    ["all", "false", "macos-tool-owner", /needs one target/],
    ["x86_64-unknown-linux-gnu", "false", "macos-tool-owner", /requires macOS/],
    ["x86_64-pc-windows-msvc", "false", "macos-tool-owner", /requires macOS/],
    ["all", "false", "macos-signed-serial", /needs one target/],
    ["all", "false", "macos-avrdude", /needs one target/],
    ["all", "false", "macos-bossac", /needs one target/],
    ["x86_64-unknown-linux-gnu", "false", "macos-bossac", /requires macOS/],
    ["x86_64-pc-windows-msvc", "false", "macos-bossac", /requires macOS/],
    ["all", "false", "macos-esptool-extension", /needs one target/],
    [
      "x86_64-unknown-linux-gnu",
      "false",
      "macos-esptool-extension",
      /requires macOS/,
    ],
    [
      "x86_64-pc-windows-msvc",
      "false",
      "macos-esptool-extension",
      /requires macOS/,
    ],
    ["x86_64-unknown-linux-gnu", "false", "macos-avrdude", /requires macOS/],
    ["x86_64-pc-windows-msvc", "false", "macos-avrdude", /requires macOS/],
    [
      "x86_64-unknown-linux-gnu",
      "false",
      "macos-signed-serial",
      /requires macOS/,
    ],
    [
      "x86_64-pc-windows-msvc",
      "false",
      "macos-signed-serial",
      /requires macOS/,
    ],
    [
      "x86_64-unknown-linux-gnu",
      "false",
      "windows-nsis-stage",
      /requires Windows x64/,
    ],
    [
      "aarch64-apple-darwin",
      "false",
      "windows-nsis-switch",
      /requires Windows x64/,
    ],
    [
      "aarch64-apple-darwin",
      "false",
      "windows-nsis-desktop-update",
      /requires Windows x64/,
    ],
    [
      "x86_64-apple-darwin",
      "false",
      "linux-pairing-offline-installer",
      /requires Linux x64/,
    ],
    [
      "x86_64-apple-darwin",
      "false",
      "linux-offline-installer",
      /requires Linux x64/,
    ],
    [
      "x86_64-pc-windows-msvc",
      "false",
      "macos-offline-installer",
      /requires macOS/,
    ],
  ]) {
    const { result } = run(target, conflict, suite);
    assert.equal(result.status, 1);
    assert.match(result.stderr, message);
  }
});

test("Debian pairing-only mode keeps installation and notices without preparing reference plugins", () => {
  const runtime = read(".github/workflows/runtime-preflight.yml");
  const runner = read("scripts/ci-linux-offline-installer.sh");
  assert.ok(
    read(".github/workflows/ci.yml").includes(
      "- linux-pairing-offline-installer",
    ),
  );
  assert.ok(
    runtime.includes(
      "if: inputs.suite == 'linux-offline-installer' || inputs.suite == 'linux-pairing-offline-installer'",
    ),
  );
  assert.ok(runtime.includes("DEBIAN_SUITE: ${{ inputs.suite }}"));
  assert.ok(
    runtime.includes(
      'bash scripts/ci-linux-offline-installer.sh "$DEBIAN_SUITE"',
    ),
  );
  assert.ok(runner.includes("suite=${1-linux-offline-installer}"));
  assert.ok(
    runner.includes("linux-offline-installer|linux-pairing-offline-installer)"),
  );
  const fullOnly = runner.split(
    'if [[ "$suite" == linux-offline-installer ]]; then',
  );
  assert.equal(fullOnly.length, 3);
  const [build, setup, verify] = fullOnly;
  assert.ok(build.includes("--bundles deb --optimize speed --no-sign"));
  assert.ok(build.includes('"$output/suite.txt"'));
  const [references, install] = setup.split("\nfi\n");
  assert.ok(
    references.includes('test_bin=$(prepare_offline_references "$output")'),
  );
  assert.ok(references.includes('[[ -x "$test_bin" ]]'));
  const stop = setup.indexOf('if [[ -z "$test_bin" ]]; then');
  assert.ok(install.includes('dpkg --install "$deb"'));
  assert.ok(stop > setup.indexOf('dpkg --install "$deb"'));
  assert.ok(
    setup.indexOf("exit 0", stop) > stop &&
      setup.indexOf("exit 0", stop) < setup.indexOf("run_group offline"),
  );
  assert.ok(setup.includes("node scripts/ci-desktop-notices.mjs"));
  assert.ok(
    verify.startsWith('\n  check_installed_references "$output"\nfi\n'),
  );
  assert.ok(verify.includes("node e2e/paired-workbench-acceptance.mjs"));
});

test("Debian pairs installed programs as the runner over isolated loopback", () => {
  const runtime = read(".github/workflows/runtime-preflight.yml");
  const runner = read("scripts/ci-linux-offline-installer.sh");
  assert.match(
    runtime,
    /pnpm exec playwright install --with-deps --only-shell chromium\n +bash scripts\/ci-linux-offline-installer\.sh/,
  );
  const start = runner.indexOf('check_installed_references "$output"');
  assert.ok(
    start > runner.indexOf('deb-installed > "$output/desktop-notices.json"'),
  );
  const pairing = runner.slice(start);
  for (const part of [
    'sudo -n unshare --net /bin/bash -s -- "$(id -u)" "$(id -g)"',
    'GITHUB_ACTIONS=true GITHUB_SHA="$GITHUB_SHA"',
    'node e2e/paired-workbench-acceptance.mjs "$target" "$output/installed-pairing"',
    '--installed "/usr/lib/$name" "$deb" "$output/desktop-notices.json"',
    'tee "$output/installed-pairing.log"',
    "ip link set lo up",
    "$(ip -o link show | wc -l) == 1",
    "ip -4 route show default",
    "ip -6 route show default",
    'exec setpriv --reuid="$runner_uid" --regid="$runner_gid"',
    '--no-new-privs env -i "$@"',
  ])
    assert.ok(pairing.includes(part), part);
  for (const file of [
    "candidate.json",
    "paired/receipt.json",
    "paired/failure-receipt.json",
  ])
    assert.ok(
      runtime.includes("artifacts/offline-installer/installed-pairing/" + file),
      file,
    );
});

test("NSIS stage and copied DMG pair only after the verified reference runs", () => {
  const runtime = read(".github/workflows/runtime-preflight.yml");
  assert.match(
    runtime,
    /if: inputs\.suite == 'windows-nsis-stage' \|\| inputs\.suite == 'macos-offline-installer'\n +run: pnpm exec playwright install --only-shell chromium/,
  );
  const mac = read("scripts/ci-macos-offline-installer.sh");
  const windows = read("scripts/ci-offline-references.sh");
  for (const [runner, checkpoint, target, inputs] of [
    [windows, "8 passed; 0 failed", "$RUNTIME_TARGET", '"$stage" "$installer"'],
    [
      mac,
      'check_installed_references "$output"',
      "$target",
      '"$installed/Contents/Resources" "$dmg"',
    ],
  ]) {
    const after = runner.indexOf(checkpoint);
    assert.ok(after > runner.indexOf('> "$output/desktop-notices.json"'));
    const pairing = runner.slice(after);
    assert.ok(
      pairing.includes(
        'node e2e/paired-workbench-acceptance.mjs "' +
          target +
          '" "$output/installed-pairing"',
      ),
    );
    assert.ok(
      pairing.includes(
        "--installed " +
          inputs +
          ' "$output/desktop-notices.json" 2>&1 | tee "$output/installed-pairing.log"',
      ),
    );
  }
  const sandbox = mac.slice(
    mac.indexOf('check_installed_references "$output"'),
  );
  assert.ok(
    sandbox.includes('/usr/bin/sandbox-exec -f "$loopback" /usr/bin/env -i'),
  );
  assert.ok(sandbox.includes('GITHUB_ACTIONS=true GITHUB_SHA="$GITHUB_SHA"'));
  for (const file of [
    "installed-pairing.log",
    "installed-pairing/candidate.json",
    "installed-pairing/paired/receipt.json",
    "installed-pairing/paired/failure-receipt.json",
  ])
    assert.ok(runtime.includes("artifacts/windows-nsis-stage/" + file), file);
});
