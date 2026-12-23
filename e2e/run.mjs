import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { buildE2E, readE2EBuildReceipt, root } from "./build.mjs";
import {
  waitForSuiteHost,
  probeSuiteCatalog,
  waitForSuiteHostExit,
  serveSuiteHostRestarts,
} from "./suite-host.mjs";
import { Resvg } from "@resvg/resvg-js";
import {
  virtualTargets,
  parseE2EOptions,
  waylandLaunchScenarios,
} from "./run-options.mjs";
import {
  prepareFirmwareFixtures,
  prepareLinuxUsbFirmwareFixture,
} from "./firmware-fixture.mjs";
import {
  readFirmwarePeerReady,
  readFirmwarePeerStopped,
} from "./firmware-peer.mjs";
import { readCrashObservations } from "./session-crash.mjs";
import { checkNativeRequestDiagnostics } from "./native-log-evidence.mjs";
import {
  prepareSignedReferenceEvidence,
  prepareTerminalEvidence,
  readSignedReferenceFixture,
} from "./terminal-manual.mjs";
import {
  spawnOwned,
  stopOwned,
  waitForWebDriver,
  waitOwned,
} from "./process.mjs";

const require = createRequire(import.meta.url);
const owned = [];
let dataRoot;
let preserveData = false;
let artifacts = join(root, "artifacts", "e2e");
let suiteHost;
let suiteCli;
let suiteEnv;
let suiteHostBinary;
let suiteHostMarketplaceCa;
let suiteControl;
let lanCaller;
let lanCallerEnv;
let hostRun = 0;
let firmwarePeer;
const cancellation = new AbortController();
const interrupt = () => cancellation.abort(new Error("桌面测试已中断"));
function startHostCommand(args, name, env) {
  const command = spawnOwned(
    suiteCli,
    [...args, "--profile", env.SWB_PROFILE, "--json"],
    {
      cwd: root,
      env,
      logPath: join(artifacts, `${name}-${hostRun}.log`),
    },
  );
  owned.push(command);
  return command;
}
async function checkSuiteCatalog(host, name, env) {
  await probeSuiteCatalog(
    host,
    env.SWB_PROFILE,
    AbortSignal.any([cancellation.signal, AbortSignal.timeout(15000)]),
    (attempt) =>
      startHostCommand(
        ["catalog"],
        attempt ? `${name}-retry-${attempt}` : name,
        env,
      ),
  );
}
async function startSuiteHost(retiredPid) {
  const ownedMacosPty = Boolean(suiteEnv.SWB_FIRMWARE_E2E_MACOS_PTY);
  suiteHost = spawnOwned(
    suiteHostBinary,
    [
      ...(suiteEnv.STARTER_E2E_VIRTUAL_ONLY ? ["--e2e-virtual-only"] : []),
      "--profile",
      suiteEnv.SWB_PROFILE,
      ...(ownedMacosPty ? ["--owned-run-stdio"] : []),
    ],
    {
      cwd: root,
      env: suiteHostMarketplaceCa
        ? { ...suiteEnv, SWB_MARKETPLACE_E2E_CA: suiteHostMarketplaceCa }
        : suiteEnv,
      logPath: join(artifacts, `host-${hostRun}.log`),
      pipeStdin: ownedMacosPty,
    },
  );
  owned.push(suiteHost);
  await waitForSuiteHost(
    suiteHost,
    suiteEnv.SWB_PROFILE,
    cancellation.signal,
    retiredPid,
  );
  await checkSuiteCatalog(suiteHost, "host-ready", suiteEnv);
}
async function stopSuiteHost(host = suiteHost, env = suiteEnv, name = "host") {
  await waitForSuiteHost(host, env.SWB_PROFILE, AbortSignal.timeout(2000));
  const command = startHostCommand(["host", "stop"], `${name}-stop`, env);
  await waitOwned(command, AbortSignal.timeout(15000));
  await stopOwned(command);
  await waitForSuiteHostExit(host);
}
try {
  const { skipBuild, withNodeRuntime, virtualOnly, phases } = parseE2EOptions(
    process.argv.slice(2),
  );
  const manual = phases.includes("terminal-manual");
  const automated = phases.includes("terminal-automated");
  const chart = phases.includes("chart-automated");
  const firmware = phases.includes("firmware");
  const offlineFixture = phases.includes("offline-fixture");
  const unixPty = phases.includes("unix-pty");
  if (
    unixPty &&
    (!["linux", "darwin"].includes(process.platform) ||
      process.env.GITHUB_ACTIONS !== "true" ||
      process.env.RUNNER_ENVIRONMENT !== "github-hosted")
  )
    throw new Error(
      "Unix PTY acceptance requires an isolated hosted Linux or macOS desktop.",
    );
  const recordedPeer = phases.includes("recorded-peer");
  const replayTransmit = phases.includes("replay-transmit");
  const replayReadonly = phases.includes("replay-readonly");
  const sessionCrash = phases.includes("session-crash");
  const scriptCodec = phases.includes("script-codec");
  const fileTransfer = phases.includes("file-transfer");
  const deviceTls = phases.includes("device-tls");
  const protocolLearning = phases.includes("protocol-learning");
  const deviceFiles = phases.includes("device-files");
  const marketplace =
    phases.includes("marketplace") ||
    phases.includes("send-preprocess") ||
    protocolLearning ||
    deviceFiles;
  const marketplaceFixture = process.env.SWB_MARKETPLACE_FIXTURE_DIR;
  const recordingAcceptance =
    offlineFixture || recordedPeer || replayTransmit || replayReadonly;
  const nativePickerAcceptance =
    recordingAcceptance ||
    fileTransfer ||
    deviceTls ||
    protocolLearning ||
    deviceFiles;
  if (deviceTls) {
    const output = process.env.SWB_E2E_DEVICE_TLS_OUTPUT;
    if (
      process.env.GITHUB_ACTIONS !== "true" ||
      process.env.RUNNER_ENVIRONMENT !== "github-hosted" ||
      !isAbsolute(output ?? "") ||
      !existsSync(output)
    )
      throw new Error(
        "Use the hosted desktop WSS runner to provision the system identities.",
      );
    artifacts = output;
  }
  if (marketplace) {
    const output = process.env.SWB_MARKETPLACE_DESKTOP_OUTPUT;
    if (
      process.env.GITHUB_ACTIONS !== "true" ||
      process.env.RUNNER_ENVIRONMENT !== "github-hosted" ||
      !isAbsolute(output ?? "") ||
      !existsSync(output) ||
      !isAbsolute(marketplaceFixture ?? "") ||
      !existsSync(join(marketplaceFixture, "ready.json"))
    ) {
      throw new Error(
        "Use the hosted desktop marketplace runner to provision the signed loopback.",
      );
    }
    artifacts = output;
  }
  const browserTakeover = phases.includes("browser-takeover");
  const lan = phases.includes("lan-owner");
  const wayland = phases.includes("wayland-global-send");
  if (
    wayland &&
    (process.platform !== "linux" ||
      process.env.GDK_BACKEND !== "wayland" ||
      !isAbsolute(process.env.SWB_E2E_WAYLAND_ARTIFACTS ?? "") ||
      !waylandLaunchScenarios.includes(process.env.SWB_E2E_WAYLAND_SCENARIO) ||
      !/^\d+$/.test(process.env.SWB_E2E_KWIN_WINDOW ?? ""))
  )
    throw new Error(
      "Run the isolated Wayland phase with bash e2e/run-wayland.sh.",
    );
  if (wayland) artifacts = process.env.SWB_E2E_WAYLAND_ARTIFACTS;
  const nativePickers = process.env.SWB_E2E_WINDOWS_NATIVE_PICKERS === "1";
  if (
    nativePickers &&
    (!(automated || chart || firmware || nativePickerAcceptance || lan) ||
      process.platform !== "win32" ||
      process.env.GITHUB_ACTIONS !== "true")
  ) {
    throw new Error(
      "Native file dialog automation requires an independent Windows CI reference scenario.",
    );
  }
  const gtkPickers = process.env.SWB_E2E_GTK_NATIVE_PICKERS === "1";
  if (
    gtkPickers &&
    (!(nativePickerAcceptance || chart || firmware) ||
      process.platform !== "linux" ||
      process.env.GITHUB_ACTIONS !== "true" ||
      process.env.GDK_BACKEND !== "x11" ||
      !process.env.DISPLAY ||
      !process.env.DBUS_SESSION_BUS_ADDRESS)
  ) {
    throw new Error(
      "GTK file picker automation requires the isolated Linux CI desktop.",
    );
  }
  const usbFirmwareModes = Object.entries({
    openocd: process.env.SWB_STLINK_ACCEPTANCE_MODE,
    dfu: process.env.SWB_DFU_ACCEPTANCE_MODE,
  }).filter(([, mode]) => mode);
  const [usbFirmwareKind, usbFirmwareMode] = usbFirmwareModes[0] ?? [];
  if (
    usbFirmwareKind &&
    (usbFirmwareModes.length !== 1 ||
      usbFirmwareMode !== "write" ||
      !firmware ||
      !gtkPickers ||
      process.env.RUNNER_ENVIRONMENT !== "github-hosted")
  )
    throw new Error(
      "Run one USB firmware fixture at a time on the isolated Linux desktop.",
    );
  const macPickers = process.env.SWB_E2E_MACOS_NATIVE_PICKERS === "1";
  if (
    macPickers &&
    (!(nativePickerAcceptance || chart || firmware) ||
      process.platform !== "darwin" ||
      process.env.GITHUB_ACTIONS !== "true")
  ) {
    throw new Error(
      "macOS file picker automation requires the isolated macOS CI desktop.",
    );
  }
  const macPicker = process.env.SWB_E2E_MACOS_PICKER_BIN;
  if (
    macPickers &&
    (!macPicker || !isAbsolute(macPicker) || !existsSync(macPicker))
  )
    throw new Error("Missing the compiled macOS picker helper from this run.");
  if (firmware && !(nativePickers || gtkPickers || macPickers))
    throw new Error("Firmware acceptance requires the isolated native picker.");
  if (nativePickerAcceptance && !(nativePickers || gtkPickers || macPickers))
    throw new Error(
      `${deviceTls ? "System WSS" : protocolLearning ? "Protocol learning" : deviceFiles ? "Device files" : fileTransfer ? "File transfer" : offlineFixture ? "Offline fixture" : recordedPeer ? "Recorded peer" : replayTransmit ? "Replay transmit" : "Read-only replay"} acceptance requires an isolated native picker.`,
    );
  const picker = process.env.SWB_E2E_WINDOWS_PICKER_BIN;
  if (
    nativePickers &&
    (!picker || !isAbsolute(picker) || !existsSync(picker))
  ) {
    throw new Error(
      "Missing the compiled Windows picker helper from this run.",
    );
  }
  const fixtureRecording = process.env.SWB_E2E_OFFLINE_RECORDING;
  if (
    recordingAcceptance &&
    (!fixtureRecording ||
      !isAbsolute(fixtureRecording) ||
      !existsSync(fixtureRecording))
  )
    throw new Error("Missing the sealed recording for desktop acceptance.");
  const terminalFixture =
    manual || automated
      ? readSignedReferenceFixture(
          process.env.SWB_TEST_SIGNED_TERMINAL_RECEIPT,
          "terminal",
        )
      : null;
  const chartFixture = chart
    ? readSignedReferenceFixture(
        process.env.SWB_TEST_SIGNED_CHART_RECEIPT,
        "chart",
      )
    : null;
  const nativeChart = chart && (nativePickers || gtkPickers || macPickers);
  const chartRecording = process.env.SWB_E2E_CHART_RECORDING;
  const themeFixture = nativeChart
    ? readSignedReferenceFixture(
        process.env.SWB_TEST_SIGNED_THEME_RECEIPT,
        "theme",
      )
    : null;
  const mdf4Fixture = nativeChart
    ? readSignedReferenceFixture(
        process.env.SWB_TEST_SIGNED_MDF4_RECEIPT,
        "mdf4",
      )
    : null;
  if (
    nativeChart &&
    (!isAbsolute(chartRecording ?? "") || !existsSync(chartRecording))
  )
    throw new Error("Missing the sealed native chart recording.");
  const buildOptions = {
    withNodeRuntime,
    firmwareFixture: firmware,
    virtualOnly,
  };
  if (!skipBuild) await buildE2E(buildOptions);
  const receipt = readE2EBuildReceipt(root, buildOptions);
  if (
    virtualOnly &&
    receipt.target !== virtualTargets[`${process.platform}-${process.arch}`]
  )
    throw new Error(
      "The virtual-only E2E candidate targets a different platform.",
    );
  const binary = receipt.executable;
  process.on("SIGINT", interrupt);
  process.on("SIGTERM", interrupt);
  const temporaryBase = realpathSync(tmpdir());
  dataRoot = mkdtempSync(join(temporaryBase, "starter-e2e-"));
  const crashInput = join(dataRoot, "crash-input");
  const profile = sessionCrash
    ? join(crashInput, "profile")
    : join(dataRoot, "host-profile");
  suiteEnv = {
    ...process.env,
    SWB_PROFILE: profile,
    STARTER_E2E_VIRTUAL_ONLY: virtualOnly ? "1" : undefined,
    STARTER_TEST_DATA_DIR: dataRoot,
    STARTER_E2E_BINARY: binary,
    STARTER_E2E_DATA_ROOT: dataRoot,
  };
  writeFileSync(
    join(dataRoot, "e2e-background.png"),
    new Resvg(
      '<svg xmlns="http://www.w3.org/2000/svg" width="1800" height="1000"><defs><linearGradient id="a"><stop stop-color="#476d98"/><stop offset="1" stop-color="#c6d9bf"/></linearGradient></defs><path fill="url(#a)" d="M0 0h1800v1000H0z"/></svg>',
    )
      .render()
      .asPng(),
  );
  mkdirSync(artifacts, { recursive: true });
  if (virtualOnly) mkdirSync(profile);
  let terminal;
  if (terminalFixture) {
    artifacts = mkdtempSync(join(artifacts, "signed-terminal-"));
    terminal = prepareTerminalEvidence(terminalFixture, artifacts);
    console.log(`Signed terminal inputs: ${terminal.path}`);
  }
  if (chartFixture) {
    artifacts = mkdtempSync(join(artifacts, "signed-chart-"));
    const inputs = prepareSignedReferenceEvidence(
      chartFixture,
      artifacts,
      "chart",
    );
    writeFileSync(
      join(artifacts, "chart-inputs.json"),
      JSON.stringify(inputs, null, 2),
      { flag: "wx" },
    );
    // Keep AppKit rows visible as exports and logs accumulate in the root.
    const pickerDirectory = macPickers
      ? join(artifacts, "chart-picker-inputs")
      : artifacts;
    if (macPickers && (themeFixture || mdf4Fixture)) mkdirSync(pickerDirectory);
    if (themeFixture) {
      writeFileSync(
        join(artifacts, "theme-inputs.json"),
        JSON.stringify(
          prepareSignedReferenceEvidence(
            themeFixture,
            pickerDirectory,
            "theme",
          ),
          null,
          2,
        ),
        { flag: "wx" },
      );
    }
    if (mdf4Fixture) {
      const recording = join(pickerDirectory, "图表回放");
      cpSync(chartRecording, recording, {
        recursive: true,
        force: false,
        errorOnExist: true,
      });
      const inputs = prepareSignedReferenceEvidence(
        mdf4Fixture,
        artifacts,
        "mdf4",
      );
      if (macPickers) {
        inputs.archive = prepareSignedReferenceEvidence(
          mdf4Fixture,
          pickerDirectory,
          "mdf4",
        ).archive;
      }
      writeFileSync(
        join(artifacts, "mdf4-inputs.json"),
        JSON.stringify({ ...inputs, recording }, null, 2),
        { flag: "wx" },
      );
    }
  }
  if (firmware) {
    artifacts = mkdtempSync(join(artifacts, "signed-firmware-"));
    if (usbFirmwareKind) {
      prepareLinuxUsbFirmwareFixture(
        root,
        dataRoot,
        artifacts,
        usbFirmwareKind,
      );
    } else {
      const prepared = prepareFirmwareFixtures(
        root,
        dataRoot,
        artifacts,
        receipt,
      );
      if (macPickers) {
        const processHandle = spawnOwned(
          prepared.peer.path,
          [prepared.directory],
          {
            cwd: root,
            env: suiteEnv,
            pipeStdin: true,
            logPath: join(artifacts, "macos-firmware-peer.log"),
          },
        );
        firmwarePeer = {
          process: processHandle,
          directory: prepared.directory,
        };
        owned.push(processHandle);
        const deadline = performance.now() + 10000;
        let ready;
        while (
          !(ready = readFirmwarePeerReady(
            prepared.directory,
            processHandle.child.pid,
          ))
        ) {
          cancellation.signal.throwIfAborted();
          if (processHandle.state.done || performance.now() >= deadline)
            throw new Error("The owned macOS PTY holder did not initialize");
          await delay(25, undefined, { signal: cancellation.signal });
        }
        suiteEnv.SWB_FIRMWARE_E2E_MACOS_PTY = ready.roster;
        writeFileSync(
          join(artifacts, "firmware-inputs.json"),
          JSON.stringify(
            {
              ...prepared.inputs,
              peer: prepared.peer.path,
              peerDirectory: prepared.directory,
              peerPid: ready.pid,
              port: ready.primary,
            },
            null,
            2,
          ),
          { flag: "wx" },
        );
      } else if (gtkPickers) suiteEnv.SWB_FIRMWARE_E2E_TTY0TTY = "1";
      else suiteEnv.SWB_FIRMWARE_E2E = "1";
    }
  }
  if (unixPty || recordingAcceptance || fileTransfer || scriptCodec)
    artifacts = mkdtempSync(join(artifacts, `${phases[0]}-`));
  if (gtkPickers) {
    // Only this owned desktop has bookmarks for the two acceptance directories.
    const config = deviceTls
      ? suiteEnv.XDG_CONFIG_HOME
      : join(dataRoot, "xdg-config");
    if (!isAbsolute(config ?? ""))
      throw new Error("The isolated WSS token configuration is unavailable.");
    const gtk = join(config, "gtk-3.0");
    mkdirSync(gtk, { recursive: true });
    writeFileSync(
      join(gtk, "bookmarks"),
      [
        ...(recordingAcceptance
          ? [
              `${pathToFileURL(dirname(fixtureRecording)).href} Fixture recordings`,
            ]
          : []),
        `${pathToFileURL(firmware ? dataRoot : artifacts).href} Fixture output`,
        "",
      ].join("\n"),
      { flag: "wx" },
    );
    suiteEnv.XDG_CONFIG_HOME = config;
  }
  if (browserTakeover)
    artifacts = mkdtempSync(join(artifacts, "browser-takeover-"));
  if (lan) artifacts = mkdtempSync(join(artifacts, "lan-desktop-"));
  if (sessionCrash) artifacts = mkdtempSync(join(artifacts, "session-crash-"));
  writeFileSync(
    join(artifacts, "candidate.json"),
    JSON.stringify(receipt, null, 2),
  );
  const component = (name) =>
    receipt.components.find((item) => item.name === name).path;
  suiteCli = component("serial-workbench-cli");
  suiteHostBinary = component("serial-workbench-host");
  if (virtualOnly) suiteEnv.SWB_DEV_EXPECTED_HOST_EXECUTABLE = suiteHostBinary;
  let retiredCrashPid;
  if (sessionCrash) {
    const seed = spawnOwned(
      "cargo",
      [
        "test",
        "--locked",
        "--target-dir",
        join(root, "src-tauri", "target"),
        "-p",
        "serial-workbench-host",
        "--test",
        "startup_main",
        "calendar_process_recovery::prepare_native_desktop_crash_profile",
        "--",
        "--ignored",
        "--exact",
        "--test-threads=1",
      ],
      {
        cwd: root,
        env: {
          ...suiteEnv,
          SWB_TEST_CALENDAR_HOST_BIN: suiteHostBinary,
          SWB_TEST_CALENDAR_CRASH_OUTPUT: crashInput,
        },
        logPath: join(artifacts, "prepare-crash.log"),
      },
    );
    owned.push(seed);
    await waitOwned(seed, cancellation.signal);
    const input = JSON.parse(
      readFileSync(join(crashInput, "native-crash-seed.json"), "utf8"),
    );
    const discovery = JSON.parse(
      readFileSync(join(profile, "host-v0", "discovery.json"), "utf8"),
    );
    retiredCrashPid = discovery.pid;
    const hostReceipt = receipt.components.find(
      (item) => item.name === "serial-workbench-host",
    );
    if (
      input.hostBinarySha256 !== hostReceipt.sha256 ||
      input.hostId !== discovery.hostId ||
      input.oldInstanceEpoch !== discovery.instanceEpoch
    )
      throw new Error(
        "The crash fixture did not use the selected isolated Host",
      );
    writeFileSync(
      join(artifacts, "crash-seed.json"),
      JSON.stringify(
        {
          ...input,
          crashedPid: retiredCrashPid,
          before: readCrashObservations(profile, input),
        },
        null,
        2,
      ),
      { flag: "wx" },
    );
  }
  if (marketplace) {
    const { configuration } = JSON.parse(
      readFileSync(join(marketplaceFixture, "ready.json"), "utf8"),
    );
    for (const [address, path] of [
      [configuration.catalogUrl, "/catalog.json"],
      [configuration.signatureUrl, "/catalog.sig"],
    ]) {
      const url = new URL(address);
      if (
        url.protocol !== "https:" ||
        url.hostname !== "127.0.0.1" ||
        url.pathname !== path
      ) {
        throw new Error(
          "The isolated marketplace must point at the owned loopback catalog.",
        );
      }
    }
    mkdirSync(profile);
    writeFileSync(
      join(profile, "marketplace-v1.json"),
      JSON.stringify(configuration),
      { flag: "wx" },
    );
    if (process.platform === "darwin")
      suiteHostMarketplaceCa = join(marketplaceFixture, "ca.pem");
  }
  await startSuiteHost(retiredCrashPid);
  if (lan) {
    const callerRoot = join(dataRoot, "caller-desktop");
    lanCallerEnv = {
      ...suiteEnv,
      SWB_PROFILE: join(callerRoot, "host-profile"),
      STARTER_TEST_DATA_DIR: callerRoot,
      STARTER_E2E_DATA_ROOT: callerRoot,
    };
    lanCaller = spawnOwned(
      suiteHostBinary,
      ["--profile", lanCallerEnv.SWB_PROFILE],
      {
        cwd: root,
        env: lanCallerEnv,
        logPath: join(artifacts, "caller-host.log"),
      },
    );
    owned.push(lanCaller);
    await waitForSuiteHost(
      lanCaller,
      lanCallerEnv.SWB_PROFILE,
      cancellation.signal,
    );
    await checkSuiteCatalog(lanCaller, "caller-host-ready", lanCallerEnv);
  }
  const hostDiscovery = () =>
    JSON.parse(
      readFileSync(join(profile, "host-v0", "discovery.json"), "utf8"),
    );
  const hostEvidence = join(
    artifacts,
    terminal ? "terminal-host.json" : "host.json",
  );
  if (terminal || chart || firmware) {
    const { hostId, instanceEpoch, pid } = hostDiscovery();
    writeFileSync(
      hostEvidence,
      JSON.stringify({ hostId, instanceEpoch, pid }, null, 2),
      { flag: "wx" },
    );
  }
  if (!terminal && !lan)
    suiteControl = serveSuiteHostRestarts(dataRoot, async () => {
      const previous = suiteHost;
      await stopSuiteHost();
      await stopOwned(previous);
      hostRun++;
      await startSuiteHost(previous.child.pid);
      const { hostId, instanceEpoch, pid } = hostDiscovery();
      const evidence = {
        hostId,
        instanceEpoch,
        pid,
        previousPid: previous.child.pid,
      };
      writeFileSync(
        join(artifacts, `host-restart-${hostRun}.json`),
        JSON.stringify(evidence, null, 2),
      );
      return evidence;
    });
  // 测试部署显式关闭真实更新源，避免启动检查访问生产 GitHub。
  for (const desktopRoot of [
    dataRoot,
    lanCallerEnv?.STARTER_TEST_DATA_DIR,
  ].filter(Boolean)) {
    mkdirSync(join(desktopRoot, "config"));
    writeFileSync(
      join(desktopRoot, "config", "deployment.json"),
      JSON.stringify({ updates: { endpoint: "", publicKey: "" } }),
    );
  }
  for (const phase of phases) {
    await waitForSuiteHost(suiteHost, profile, cancellation.signal);
    if (lan) {
      await waitForSuiteHost(
        lanCaller,
        lanCallerEnv.SWB_PROFILE,
        cancellation.signal,
      );
    }
    const port = await new Promise((done, fail) => {
      const socket = createServer();
      socket.once("error", fail);
      socket.listen(0, "127.0.0.1", () => {
        const port = socket.address().port;
        socket.close((error) => (error ? fail(error) : done(port)));
      });
    });
    const env = {
      ...(phase === "lan-caller" ? lanCallerEnv : suiteEnv),
      // 普通 EOF 属于调试信息；独立验收仍保留其时刻，不提升生产告警级别。
      SWB_LOG_LEVEL: "debug",
      TAURI_WEBDRIVER_PORT: String(port),
      STARTER_E2E_BINARY: binary,
      STARTER_E2E_PHASE: phase,
      STARTER_E2E_PORT: String(port),
    };
    const phaseArtifacts = join(artifacts, phase);
    const nestedInput = [
      "wayland-pinyin",
      "wayland-fcitx",
      "sway-fcitx",
    ].includes(phase);
    if (phase === "wayland-displays")
      env.STARTER_E2E_DISPLAYS_DIR = phaseArtifacts;
    if (nestedInput || phase === "atspi-focus" || phase === "fcitx")
      env.STARTER_E2E_ATSPI_DIR = phaseArtifacts;
    if (phase === "plugin-windows")
      env.STARTER_E2E_TERMINAL_DIR = phaseArtifacts;
    if (automated) {
      env.STARTER_E2E_TERMINAL_DIR = artifacts;
      env.STARTER_E2E_TERMINAL_CLI = suiteCli;
    }
    if (chart) {
      env.STARTER_E2E_CHART_DIR = artifacts;
      env.STARTER_E2E_CHART_NATIVE = nativeChart ? "1" : "0";
    }
    if (firmware) env.STARTER_E2E_FIRMWARE_DIR = artifacts;
    if (offlineFixture) {
      env.STARTER_E2E_OFFLINE_FIXTURE_DIR = artifacts;
      env.STARTER_E2E_CLI = suiteCli;
      env.SWB_DEV_EXPECTED_HOST_EXECUTABLE = suiteHostBinary;
    }
    if (unixPty) env.STARTER_E2E_UNIX_PTY_DIR = artifacts;
    if (recordedPeer) env.STARTER_E2E_RECORDED_PEER_DIR = artifacts;
    if (replayTransmit) env.STARTER_E2E_REPLAY_TRANSMIT_DIR = artifacts;
    if (replayReadonly) env.STARTER_E2E_REPLAY_READONLY_DIR = artifacts;
    if (sessionCrash) env.STARTER_E2E_SESSION_CRASH_DIR = artifacts;
    if (scriptCodec) env.STARTER_E2E_SCRIPT_CODEC_DIR = artifacts;
    if (fileTransfer) env.STARTER_E2E_FILE_TRANSFER_DIR = artifacts;
    if (deviceTls) env.STARTER_E2E_DEVICE_TLS_DIR = artifacts;
    if (marketplace) env.STARTER_E2E_MARKETPLACE_DIR = artifacts;
    if (browserTakeover || lan) {
      env.STARTER_E2E_CLI = suiteCli;
      env.STARTER_E2E_MCP = component("serial-workbench-mcp");
      env.SWB_DEV_EXPECTED_HOST_EXECUTABLE = suiteHostBinary;
    }
    if (browserTakeover) env.STARTER_E2E_BROWSER_DIR = artifacts;
    if (lan) {
      env.STARTER_E2E_LAN_DIR = artifacts;
      env.STARTER_E2E_LAN_HANDOFF = join(dataRoot, "lan-handoff.json");
      env.STARTER_E2E_LAN_OWNER_PROFILE = profile;
      env.STARTER_E2E_LAN_CALLER_PROFILE = lanCallerEnv.SWB_PROFILE;
    }
    const app = spawnOwned(binary, [], {
      cwd: root,
      // 外层显示只留给 WebDriver 的按键助手，避免工作台退回 X11。
      env: nestedInput ? { ...env, DISPLAY: undefined } : env,
      logPath: join(phaseArtifacts, "native.log"),
      windowsJobReceipt:
        process.platform === "win32"
          ? join(dataRoot, `windows-job-owner-${phase}.txt`)
          : undefined,
    });
    owned.push(app);
    env.STARTER_E2E_APP_PID = String(app.child.pid);
    let runner;
    try {
      await waitForWebDriver(app, port, cancellation.signal);
      if (manual) {
        console.log(
          `Use the actual file dialogs. Quit the application after completing the scenario. Capture: ${terminal.capture}`,
        );
        await waitOwned(app, cancellation.signal);
      } else {
        runner = spawnOwned(
          process.execPath,
          [
            join(
              dirname(dirname(require.resolve("@wdio/cli"))),
              "bin",
              "wdio.js",
            ),
            "run",
            "wdio.conf.mjs",
          ],
          {
            cwd: root,
            env,
            ...(automated ||
            chart ||
            firmware ||
            unixPty ||
            recordingAcceptance ||
            fileTransfer ||
            marketplace ||
            browserTakeover ||
            lan ||
            wayland
              ? { logPath: join(phaseArtifacts, "webdriver.log") }
              : {}),
          },
        );
        owned.push(runner);
        const deadline = AbortSignal.timeout(10 * 60 * 1000);
        try {
          await waitOwned(
            runner,
            AbortSignal.any([cancellation.signal, deadline]),
          );
        } catch (error) {
          if (app.child.exitCode !== null || app.child.signalCode !== null)
            throw new Error(
              `测试应用提前退出（code=${app.child.exitCode ?? "null"} signal=${app.child.signalCode ?? "null"}）；${error.message}`,
              { cause: error },
            );
          throw error;
        }
      }
    } finally {
      await stopOwned(runner);
      await stopOwned(app);
    }
    checkNativeRequestDiagnostics(
      join(phaseArtifacts, "native.log"),
      join(phaseArtifacts, "rpc-request-conflicts.json"),
    );
  }
  if (lan) {
    await stopSuiteHost(lanCaller, lanCallerEnv, "caller-host");
    await stopSuiteHost();
    writeFileSync(
      join(artifacts, "host-exit.json"),
      JSON.stringify({
        caller: lanCaller.child.pid,
        owner: suiteHost.child.pid,
      }) + "\n",
    );
  }
  if (terminal) {
    await stopSuiteHost();
    const verifier = receipt.referenceTools.find(
      ({ name }) => name === "terminal_capture_check",
    );
    const check = spawnOwned(
      verifier.path,
      [terminal.capture, terminal.expected, hostEvidence],
      {
        cwd: root,
        logPath: join(artifacts, "capture-verifier.log"),
      },
    );
    owned.push(check);
    await waitOwned(
      check,
      AbortSignal.any([
        cancellation.signal,
        AbortSignal.timeout(10 * 60 * 1000),
      ]),
    );
    await stopOwned(check);
    console.log(
      `Recorded RX verified. File selection, focus and view observations belong in: ${artifacts}`,
    );
  }
} catch (error) {
  preserveData = true;
  console.error(error.message);
  process.exitCode = cancellation.signal.aborted ? 130 : 1;
} finally {
  try {
    await suiteControl?.close();
  } catch (error) {
    preserveData = true;
    process.exitCode = 1;
    console.error(error.message);
  }
  for (const [host, env, name] of [
    [lanCaller, lanCallerEnv, "caller-host"],
    [suiteHost, suiteEnv, "host"],
  ]) {
    if (!host || host.state.done) continue;
    try {
      await stopSuiteHost(host, env, name);
    } catch (error) {
      preserveData = true;
      process.exitCode = 1;
      console.error(`Owned ${name} shutdown failed: ${error.message}`);
    }
  }
  if (firmwarePeer && !firmwarePeer.process.state.done) {
    try {
      firmwarePeer.process.child.stdin.end();
      await waitOwned(firmwarePeer.process, AbortSignal.timeout(5000));
      readFirmwarePeerStopped(
        firmwarePeer.directory,
        firmwarePeer.process.child.pid,
      );
    } catch (error) {
      preserveData = true;
      process.exitCode = 1;
      console.error(`Owned firmware peer shutdown failed: ${error.message}`);
    }
  }
  for (const processHandle of owned.reverse()) {
    try {
      await stopOwned(processHandle);
    } catch (error) {
      preserveData = true;
      console.error(error.message);
      process.exitCode = 1;
    }
  }
  if (dataRoot && !preserveData) {
    const temporaryBase = realpathSync(tmpdir());
    const resolved = resolve(dataRoot);
    if (
      dirname(resolved) !== temporaryBase ||
      !resolved.startsWith(join(temporaryBase, "starter-e2e-"))
    ) {
      console.error("拒绝清理非本次创建的测试目录");
      process.exitCode = 1;
    } else {
      try {
        rmSync(resolved, {
          recursive: true,
          force: true,
          maxRetries: 5,
          retryDelay: 300,
        });
      } catch (error) {
        console.warn(
          `测试数据清理失败，目录保留：${dataRoot}（${error.message}）`,
        );
      }
    }
  }
  if (dataRoot && preserveData)
    console.error(`E2E evidence preserved at ${dataRoot}`);
  // 合作取消覆盖实际资源清理，迟到的信号不能终止仍在回收子进程的负责人。
  process.removeListener("SIGINT", interrupt);
  process.removeListener("SIGTERM", interrupt);
}
