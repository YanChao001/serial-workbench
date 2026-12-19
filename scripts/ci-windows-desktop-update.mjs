import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { sessionScopes } from "../e2e/session-scopes.mjs";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  createReadStream,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:https";
import { once } from "node:events";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "@playwright/test";
import { spawnOwned, stopOwned } from "../e2e/process.mjs";
import {
  reviewActiveInstall,
  showUpgradeWorkbench,
  startDesktopInstall,
} from "../e2e/update-workbench-navigation.ts";
import { fileSha256 } from "./artifact-lib.mjs";
import { bindWindowsUpdaterSignature } from "./hosting/windows-updater-signature.mjs";

function fixtureValue(name) {
  const value = process.env[`SWB_TEST_UPDATE_${name}`];
  assert.ok(value, `Missing update fixture setting ${name}`);
  return value;
}

const fixture = fixtureValue("DIRECTORY");
const evidence = fixtureValue("EVIDENCE");
const oldVersion = fixtureValue("OLD_VERSION");
const newVersion = fixtureValue("NEW_VERSION");
const oldCommit = fixtureValue("OLD_COMMIT");
const newCommit = fixtureValue("NEW_COMMIT");
const oldProtocol = fixtureValue("OLD_PROTOCOL");
const newProtocol = fixtureValue("NEW_PROTOCOL");
const oldSetup = fixtureValue("OLD_INSTALLER");
const newSetup = fixtureValue("NEW_INSTALLER");
const password = fixtureValue("PASSWORD");
const signingKey = fixtureValue("SIGNING_KEY");
const verifier = fixtureValue("VERIFIER");
const profile = join(fixture, "profile");
const install = join(fixture, "installed-suite");
const executable = join(install, "serial-workbench.exe");
const previousPidFile = join(fixture, "previous-desktop.pid");
const webview = join(fixture, "webview-data");
const config = JSON.parse(readFileSync("app.config.json", "utf8"));
const ignoredSecrets = /^SWB_TEST_UPDATE_/;
const testEnv = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => !ignoredSecrets.test(key)),
);

function run(file, args, options = {}) {
  const result = spawnSync(file, args, {
    env: testEnv,
    encoding: "utf8",
    windowsHide: true,
    timeout: 45_000,
    ...options,
  });
  assert.equal(result.status, 0, result.error?.message ?? result.stderr);
  return result.stdout.trim();
}

function verifyRetiredClient(executable) {
  const result = spawnSync(
    executable,
    ["catalog", "--profile", profile, "--json"],
    {
      env: testEnv,
      encoding: "utf8",
      windowsHide: true,
      timeout: 20_000,
    },
  );
  assert.ifError(result.error);
  assert.ok(result.status !== null && result.status !== 0);
  const reply = JSON.parse(result.stdout);
  assert.equal(reply.ok, false);
  assert.equal(reply.error.code, "PROTOCOL_UNSUPPORTED");
  assert.deepEqual(reply.error.details, {
    supportedProtocolVersions: [newProtocol],
    upgradeTarget: newProtocol,
  });
  return {
    sha256: fileSha256(executable),
    code: reply.error.code,
    ...reply.error.details,
  };
}

function powerShell(script, env = {}) {
  return run(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-Command", script],
    {
      env: { ...testEnv, ...env },
    },
  );
}

function registration() {
  return JSON.parse(
    powerShell(
      "Get-ItemProperty -LiteralPath ('HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\' + $env:SWB_TEST_PRODUCT) | Select-Object DisplayVersion,DisplayName,InstallLocation,UninstallString,MainBinaryName,EstimatedSize | ConvertTo-Json -Compress",
      { SWB_TEST_PRODUCT: config.name },
    ),
  );
}

async function waitFor(check, timeout, description) {
  const deadline = Date.now() + timeout;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const value = await check();
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await delay(150);
  }
  throw new Error(`Timed out waiting for ${description}`, { cause: lastError });
}

function discovery() {
  return JSON.parse(
    readFileSync(join(profile, "host-v0", "discovery.json"), "utf8"),
  );
}

async function desktopAttachment(page, record, protocol) {
  return waitFor(
    async () => {
      const attachment = await page.evaluate(async () => {
        const { attachment } =
          await globalThis.__TAURI_INTERNALS__.invoke("host_attachment");
        return {
          hostId: attachment.hostId,
          instanceEpoch: attachment.instanceEpoch,
          protocolVersion: attachment.protocolVersion,
        };
      });
      assert.deepEqual(attachment, {
        hostId: record.hostId,
        instanceEpoch: record.instanceEpoch,
        protocolVersion: protocol,
      });
      return attachment;
    },
    20_000,
    "the desktop attachment for Host protocol " + protocol,
  );
}

async function openVirtualEcho(page) {
  await showUpgradeWorkbench(page);
  await page
    .getByRole("combobox", { name: /^(Choose device|选择设备)$/ })
    .click();
  await page.getByRole("option", { name: "virtual:echo", exact: true }).click();
  await page
    .getByRole("button", { name: /^(Open|打开) virtual:echo$/ })
    .click();
  await page
    .getByRole("tab", { name: "virtual:echo", exact: true })
    .locator('[data-session-state="connected"]')
    .waitFor({ timeout: 20_000 });
}

async function activeEcho(page) {
  const { attachment, generation } = await page.evaluate(() =>
    globalThis.__TAURI_INTERNALS__.invoke("host_attachment"),
  );
  const { hostId, instanceEpoch, actorId, protocolVersion } = attachment;
  async function query(actionId, target) {
    const reply = await page.evaluate(
      (args) => globalThis.__TAURI_INTERNALS__.invoke("host_request", args),
      {
        generation,
        request: {
          method: "action.query",
          params: {
            protocolVersion,
            hostId,
            instanceEpoch,
            actorId,
            requestId: randomUUID(),
            actionId,
            target,
            params: {},
            revealTarget: { pageId: "workbench" },
          },
        },
      },
    );
    assert.equal(reply.ok, true, actionId);
    return reply.result;
  }
  const result = await query("state.scopes", {
    kind: "host",
    id: hostId,
    hostId,
  });
  const sessions = sessionScopes(result.value.scopes);
  assert.equal(sessions.length, 1);
  const { value } = await query("session.get", sessions[0].target);
  assert.equal(value.deviceId, "virtual:echo");
  assert.equal(value.state, "open");
  assert.ok(value.sessionId && value.sessionEpoch);
  return {
    hostId,
    instanceEpoch,
    sessionId: value.sessionId,
    sessionEpoch: value.sessionEpoch,
  };
}

let observedDesktopVersion;
let observedOldClientRejection;

async function openDesktop(expectedVersion) {
  return waitFor(
    async () => {
      const port = Number(
        readFileSync(
          join(webview, "EBWebView", "DevToolsActivePort"),
          "utf8",
        ).split(/\r?\n/)[0],
      );
      if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
      const browser = await chromium.connectOverCDP(
        `http://127.0.0.1:${port}`,
        { timeout: 2000 },
      );
      let matched = false;
      try {
        const pages = browser.contexts().flatMap((context) => context.pages());
        for (const page of pages) {
          if (!/^(?:https?:\/\/tauri\.localhost\/|tauri:\/\/)/.test(page.url()))
            continue;
          const version = await page.evaluate(() =>
            Promise.race([
              window.__TAURI_INTERNALS__?.invoke("plugin:app|version"),
              new Promise((resolve) => setTimeout(() => resolve(null), 750)),
            ]),
          );
          if (typeof version === "string") observedDesktopVersion = version;
          if (version === expectedVersion) {
            matched = true;
            return { browser, page };
          }
        }
        return null;
      } finally {
        if (!matched) await browser.close();
      }
    },
    45_000,
    `the installed desktop's WebView2 for version ${expectedVersion}`,
  );
}

function processIds(name = "serial-workbench") {
  const output = powerShell(
    "@(Get-Process -Name $env:SWB_TEST_PROCESS -ErrorAction SilentlyContinue | Where-Object Path -eq $env:SWB_TEST_EXE | ForEach-Object Id) -join ','",
    { SWB_TEST_PROCESS: name, SWB_TEST_EXE: join(install, `${name}.exe`) },
  );
  return output ? output.split(",").map(Number) : [];
}

const keyDirectory = join(fixture, "bound-signature");
console.log("staging and signing the candidate suite");
mkdirSync(keyDirectory);
const requestFile = join(keyDirectory, "stage.json");
const signed = bindWindowsUpdaterSignature({
  artifact: newSetup,
  version: newVersion,
  publicKey: config.updates.publicKey,
  activeInstall: install,
  directory: keyDirectory,
  sign: (file, version) =>
    run(
      process.execPath,
      [
        resolve("node_modules/@tauri-apps/cli/tauri.js"),
        "signer",
        "sign",
        "--private-key-path",
        signingKey,
        "--password",
        password,
        "--app-version",
        version,
        file,
      ],
      { timeout: 60_000 },
    ),
  runStage: (mode, request) => {
    writeFileSync(requestFile, JSON.stringify(request));
    return JSON.parse(run(verifier, [mode, requestFile], { timeout: 150_000 }));
  },
});
const candidateDesktop = fileSha256(
  join(signed.release.staged, "serial-workbench.exe"),
);
const signature = readFileSync(signed.signature, "utf8").trim();
let manifestRequests = 0;
let installerRequests = 0;
const server = createServer(
  {
    pfx: readFileSync(fixtureValue("PFX")),
    passphrase: password,
  },
  (request, response) => {
    if (request.method === "GET" && request.url === "/latest.json") {
      manifestRequests += 1;
      const entry = {
        url: `https://localhost:${server.address().port}/installer.exe`,
        signature,
      };
      response.writeHead(200, { "content-type": "application/json" });
      response.end(
        JSON.stringify({
          version: newVersion,
          notes: "Isolated Windows desktop update",
          platforms: { "windows-x86_64": entry, "windows-x86_64-nsis": entry },
        }),
      );
    } else if (request.method === "GET" && request.url === "/installer.exe") {
      installerRequests += 1;
      response.writeHead(200, {
        "content-type": "application/octet-stream",
        "content-length": statSync(newSetup).size,
      });
      createReadStream(newSetup).pipe(response);
    } else {
      response.writeHead(404).end();
    }
  },
);
server.listen(0, "127.0.0.1");
await once(server, "listening");
const base = `https://localhost:${server.address().port}`;
console.log("loopback update server ready");

let owner;
let previousDesktopPid;
let first;
let second;
let previous;
try {
  assert.deepEqual(processIds(), []);
  console.log("installing the registered previous suite");
  run(oldSetup, ["/S", `/D=${install}`], {
    windowsVerbatimArguments: true,
    timeout: 120_000,
  });
  const original = registration();
  assert.equal(original.DisplayVersion, oldVersion);
  assert.equal(original.InstallLocation, `"${install}"`);
  const originalDesktop = fileSha256(executable);
  assert.notEqual(originalDesktop, candidateDesktop);
  let retiredCli;
  if (oldProtocol !== newProtocol) {
    assert.notEqual(oldCommit, newCommit);
    const retired = join(fixture, "retired-cli");
    mkdirSync(retired);
    retiredCli = join(retired, "serial-workbench-cli.exe");
    copyFileSync(join(install, "serial-workbench-cli.exe"), retiredCli);
  }
  const deployment = join(testEnv.APPDATA, config.identifier);
  mkdirSync(deployment, { recursive: true });
  writeFileSync(
    join(deployment, "deployment.json"),
    JSON.stringify({ updates: { endpoint: `${base}/latest.json` } }),
  );
  mkdirSync(profile);
  const sentinel = join(profile, "acceptance-sentinel.txt");
  writeFileSync(sentinel, "profile retained", { flag: "wx" });

  // A native launcher gives both desktop versions the same inherited Job policy.
  owner = spawnOwned(
    "pwsh.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-File",
      resolve("scripts/ci-windows-update-launch.ps1"),
      "-Executable",
      executable,
      "-PidFile",
      previousPidFile,
    ],
    {
      cwd: install,
      logPath: join(evidence, "old-desktop.log"),
      env: {
        ...testEnv,
        SWB_PROFILE: profile,
        SWB_LOG_LEVEL: "debug",
        NO_PROXY: "localhost,127.0.0.1",
        WEBVIEW2_USER_DATA_FOLDER: webview,
        WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: "--remote-debugging-port=0",
      },
    },
  );
  previousDesktopPid = await waitFor(
    () => {
      const pid = Number(readFileSync(previousPidFile, "utf8"));
      return processIds().includes(pid) ? pid : null;
    },
    30_000,
    "the previous desktop from the native launcher",
  );
  console.log("previous desktop started");
  first = await openDesktop(oldVersion);
  previous = await waitFor(discovery, 30_000, "the old Host identity");
  assert.equal(previous.protocolVersion, "0.1", "previous discovery format");
  assert.ok(processIds("serial-workbench-host").includes(previous.pid));
  const previousAttachment = await desktopAttachment(
    first.page,
    previous,
    oldProtocol,
  );
  // The pinned legacy build predates the activity review.
  let echo;
  if (oldCommit === newCommit) {
    await openVirtualEcho(first.page);
    echo = await activeEcho(first.page);
  }
  await first.page.evaluate(() => {
    location.hash = "/updates";
  });
  if (retiredCli) run(retiredCli, ["catalog", "--profile", profile, "--json"]);
  const check = /^(Check for updates|检查更新)$/;
  await first.page
    .getByRole("button", { name: check })
    .click({ timeout: 20_000 });
  await startDesktopInstall(first.page);
  let activeSessionReview;
  if (echo) {
    const initial = await reviewActiveInstall(first.page);
    assert.equal(installerRequests, 1);
    await initial.later.click();
    await initial.dialog.waitFor({ state: "hidden", timeout: 20_000 });
    await waitFor(
      async () =>
        (
          await first.page.evaluate(() =>
            globalThis.__TAURI_INTERNALS__.invoke("get_update_snapshot"),
          )
        )?.stage === "cancelled",
      20_000,
      "deferred install to settle",
    );
    assert.equal(registration().DisplayVersion, oldVersion);
    assert.ok(processIds().includes(previousDesktopPid));
    assert.equal(discovery().pid, previous.pid);
    assert.deepEqual(await activeEcho(first.page), echo);
    await startDesktopInstall(first.page);
    const retry = await reviewActiveInstall(first.page);
    assert.notEqual(retry.id, initial.id);
    assert.equal(installerRequests, 2);
    assert.deepEqual(await activeEcho(first.page), echo);
    activeSessionReview = {
      deferredRequest: initial.id,
      approvedRequest: retry.id,
      sessionEpoch: echo.sessionEpoch,
      sameOpenSession: true,
    };
    await retry.proceed.click({ timeout: 20_000 });
  }
  console.log("desktop update confirmed");
  const oldExit = await waitFor(
    () => {
      const { exitCode, signalCode } = owner.child;
      return exitCode !== null || signalCode !== null
        ? { exitCode, signalCode }
        : null;
    },
    150_000,
    "the previous desktop process to exit",
  );
  assert.deepEqual(oldExit, { exitCode: 0, signalCode: null });
  assert.ok(!processIds().includes(previousDesktopPid));
  console.log("previous desktop process exited");
  // WebView descendants can retain stdout/stderr handles after the owned process exits.
  await first.browser.close().catch(() => undefined);
  first = undefined;
  owner.child.stdout?.destroy();
  owner.child.stderr?.destroy();

  const newPid = await waitFor(
    () => processIds().find((pid) => pid !== previousDesktopPid),
    35_000,
    "the automatically relaunched desktop",
  );
  console.log("replacement desktop process detected");
  assert.equal(fileSha256(executable), candidateDesktop);
  second = await openDesktop(newVersion);
  console.log("replacement desktop native version verified");
  const after = await waitFor(
    () => {
      const value = discovery();
      return BigInt(value.instanceEpoch) > BigInt(previous.instanceEpoch)
        ? value
        : null;
    },
    35_000,
    "the new Host instance",
  );
  assert.ok(processIds("serial-workbench-host").includes(after.pid));
  assert.equal(after.protocolVersion, "0.1", "replacement discovery format");
  const nextAttachment = await desktopAttachment(
    second.page,
    after,
    newProtocol,
  );
  const oldClientRejection = retiredCli
    ? verifyRetiredClient(retiredCli)
    : undefined;
  observedOldClientRejection = oldClientRejection;
  assert.equal(discovery().pid, after.pid);
  console.log("replacement Host instance verified");
  await showUpgradeWorkbench(second.page);
  console.log("replacement Workbench visible through navigation");
  const updated = registration();
  assert.equal(updated.DisplayVersion, newVersion);
  for (const key of [
    "DisplayName",
    "InstallLocation",
    "UninstallString",
    "MainBinaryName",
  ]) {
    assert.equal(updated[key], original[key], key);
  }
  assert.equal(after.hostId, previous.hostId);
  assert.equal(readFileSync(sentinel, "utf8"), "profile retained");
  assert.ok(manifestRequests >= 1);
  assert.equal(installerRequests, echo ? 2 : 1);
  await second.page.evaluate(() => {
    location.hash = "/updates";
  });
  await second.page
    .getByRole("button", { name: check })
    .click({ timeout: 20_000 });
  const current = second.page.getByText(/^(Current version|当前版本)[：:]/);
  await current.waitFor({ timeout: 20_000 });
  assert.ok((await current.textContent()).includes(newVersion));
  writeFileSync(
    join(evidence, "receipt.json"),
    JSON.stringify(
      {
        oldVersion,
        newVersion,
        oldCommit,
        newCommit,
        oldProtocol: previousAttachment.protocolVersion,
        newProtocol: nextAttachment.protocolVersion,
        previousDiscoveryFormat: previous.protocolVersion,
        replacementDiscoveryFormat: after.protocolVersion,
        oldClientRejection,
        originalDesktop,
        candidateDesktop,
        oldPid: previousDesktopPid,
        newPid,
        oldHostEpoch: previous.instanceEpoch,
        newHostEpoch: after.instanceEpoch,
        suiteDigest: signed.release.digest,
        manifestRequests,
        installerRequests,
        activeSessionReview,
        workbenchVisible: true,
        registrationPreserved: true,
        profilePreserved: true,
      },
      null,
      2,
    ),
  );
  console.log("updated desktop and Host verified");
} catch (error) {
  try {
    const coordinatorErrors = readdirSync(fixture, { withFileTypes: true })
      .filter(
        (entry) => entry.isDirectory() && entry.name.startsWith(".swb-update-"),
      )
      .flatMap((entry) => {
        try {
          return [
            readFileSync(join(fixture, entry.name, "update-error.txt"), "utf8"),
          ];
        } catch (readError) {
          if (readError.code === "ENOENT") return [];
          throw readError;
        }
      });
    const record = await Promise.resolve()
      .then(discovery)
      .catch(() => null);
    const hostNoticeCode = await second?.page
      .locator(".workbench-connection-notice-code")
      .first()
      .getAttribute("title", { timeout: 1500 })
      .catch(() => null);
    const replacementView = await second?.page
      .evaluate(() => {
        const shell = document.querySelector(
          '[data-testid="serial-workbench-shell"]',
        );
        const ancestors = [];
        for (
          let element = shell;
          element && ancestors.length < 5;
          element = element.parentElement
        ) {
          const rect = element.getBoundingClientRect();
          ancestors.push({
            tag: element.tagName,
            layout: element.getAttribute("data-content-layout"),
            hidden: element.getAttribute("aria-hidden"),
            display: getComputedStyle(element).display,
            width: Math.round(rect.width),
            height: Math.round(rect.height),
          });
        }
        return {
          route: location.hash.split("?")[0].slice(0, 120),
          viewport: { width: innerWidth, height: innerHeight },
          ancestors,
        };
      })
      .catch(() => null);
    writeFileSync(
      join(evidence, "process-state.json"),
      JSON.stringify(
        {
          launcherPid: owner?.child.pid,
          oldPid: previousDesktopPid,
          oldExitCode: owner?.child.exitCode,
          oldSignal: owner?.child.signalCode,
          oldLogClosed: owner?.state.done,
          desktopPids: processIds(),
          hostPids: processIds("serial-workbench-host"),
          observedDesktopVersion,
          observedOldClientRejection,
          replacementView,
          previousHost: previous && {
            pid: previous.pid,
            instanceEpoch: previous.instanceEpoch,
          },
          observedHost: record && {
            pid: record.pid,
            instanceEpoch: record.instanceEpoch,
          },
          hostNoticeCode:
            typeof hostNoticeCode === "string" &&
            /^[A-Z][A-Z0-9_]+$/.test(hostNoticeCode)
              ? hostNoticeCode
              : null,
          manifestRequests,
          installerRequests,
          coordinatorErrors,
        },
        null,
        2,
      ),
    );
    const appLog = join(
      testEnv.LOCALAPPDATA,
      config.identifier,
      "logs",
      "app.log",
    );
    try {
      const entries = readFileSync(appLog, "utf8")
        .split(/\r?\n/)
        .filter((line) =>
          /Startup phase=|Startup configuration profileSource=|Application started v|Native Host (?:attachment phase=|state pump stopped)|Windows Host launch stage=/.test(
            line,
          ),
        )
        .slice(-40);
      writeFileSync(join(evidence, "desktop-startup.log"), entries.join("\n"));
    } catch (readError) {
      if (readError.code !== "ENOENT") throw readError;
    }
  } catch (snapshotError) {
    console.error("Cannot save Windows update process state", snapshotError);
  }
  throw error;
} finally {
  await first?.browser.close().catch(() => undefined);
  await second?.browser.close().catch(() => undefined);
  await stopOwned(owner);
  try {
    powerShell(
      "Get-Process -Name 'serial-workbench' -ErrorAction SilentlyContinue | Where-Object Path -eq $env:SWB_TEST_EXE | Stop-Process",
      { SWB_TEST_EXE: executable },
    );
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}
