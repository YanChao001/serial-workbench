import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { createInterface } from "node:readline";
import { browser, $, $$ } from "@wdio/globals";
import { Key } from "webdriverio";
import { fileSha256 } from "../../scripts/artifact-lib.mjs";
import {
  readFirmwarePeerEvent,
  readFirmwareOperationRequest,
  requestFirmwarePeer,
} from "../firmware-peer.mjs";
import { language, navigate, ready } from "../helpers.mjs";
import { sessionScopes } from "../session-scopes.mjs";
import { hostQuery, nativeValue } from "../settings.mjs";
import { selectNativeFile } from "./native-file-picker.mjs";
import { byText, click, dialogButton } from "./reference-plugin.mjs";
import {
  restartOwnedHost,
  sendDraft,
  streamPayloadState,
} from "./workbench.mjs";

const dir = process.env.STARTER_E2E_FIRMWARE_DIR;
const workspace = process.env.STARTER_E2E_DATA_ROOT;
const port =
  process.platform === "darwin" && dir
    ? JSON.parse(readFileSync(join(dir, "firmware-inputs.json"), "utf8")).port
    : process.platform === "linux"
      ? "/dev/tnt0"
      : "COM4294967294";
const describeWindows = process.platform === "win32" ? describe : describe.skip;
const linuxOpenOcd =
  process.platform === "linux" &&
  process.env.SWB_STLINK_ACCEPTANCE_MODE === "write";
const linuxUsbDfu =
  process.platform === "linux" &&
  process.env.SWB_DFU_ACCEPTANCE_MODE === "write";
const describeUnixSerial =
  (process.platform === "darwin" || process.platform === "linux") &&
  !linuxOpenOcd &&
  !linuxUsbDfu
    ? describe
    : describe.skip;
const describeLinuxOpenOcd = linuxOpenOcd ? describe : describe.skip;
const describeLinuxUsbDfu = linuxUsbDfu ? describe : describe.skip;
const panel = "//*[@role='tabpanel' and @data-state='active']";
const fileButton = (text) => byText("button", text, panel);
const firmwarePicker = () =>
  $(panel + "//button[@aria-label='Choose firmware']");
const flashStatus = (message) =>
  $(
    panel +
      "//*[@role='status' and text()[normalize-space(.)=" +
      JSON.stringify(message) +
      "]]",
  );
const packageList = async () =>
  (
    await hostQuery("node.packages.list", "host", undefined, {
      pageSize: "100",
    })
  ).value;
const sources = async () =>
  (await hostQuery("node.sources.list", "host")).value;
const evidence = {};

async function observe(read, matches, message) {
  let value;
  await browser.waitUntil(async () => matches((value = await read())), {
    timeoutMsg: message,
    timeout: 25000,
  });
  return value;
}

function packageMatches(item, fixture) {
  return (
    item.id === fixture.packageId &&
    item.archiveSha256 === fixture.archiveSha256 &&
    item.version === fixture.version
  );
}

async function apply(kind, expectedRevision, params) {
  const { generation } = await nativeValue("host_attachment");
  const operation = await nativeValue("host_apply_node_intent", {
    generation,
    intent: { kind, expectedRevision, params },
  });
  assert.ok(operation.operationId);
  return operation.operationId;
}

async function approve(fixture) {
  const { revision } = await sources();
  const operation = await apply("approveSource", revision, fixture.approval);
  await observe(
    sources,
    ({ keys }) =>
      keys.some(
        (key) =>
          key.source === fixture.approval.source &&
          key.approved &&
          key.publicKeySha256 === fixture.approval.publicKeySha256,
      ),
    "Source trust was not approved",
  );
  return operation;
}

async function install(fixture) {
  const { generation } = await nativeValue("host_attachment");
  let selection;
  const picker = await selectNativeFile(
    null,
    "Open",
    fixture.archive,
    undefined,
    async () => {
      selection = await nativeValue("choose_file_resource", {
        generation,
        role: "source",
        captureNameHint: null,
      });
    },
  );
  assert.equal(selection.name, fixture.archive.split(/[\\/]/).at(-1));
  const { revision } = await packageList();
  const operation = await apply("install", revision, {
    archiveRef: selection.reference,
    source: {
      kind: "trusted",
      source: fixture.approval.source,
      keyId: fixture.approval.keyId,
    },
  });
  const installed = await observe(
    packageList,
    ({ packages }) =>
      packages.some(
        (item) => packageMatches(item, fixture) && item.sourceVerified,
      ),
    "Signed archive did not install through the desktop",
  );
  return { operation, revision: installed.revision, picker };
}

async function configure(fixture, kind, expected, extra = {}) {
  const { revision } = await packageList();
  const operation = await apply(kind, revision, {
    id: fixture.packageId,
    archiveSha256: fixture.archiveSha256,
    ...extra,
  });
  await observe(
    packageList,
    ({ packages }) =>
      expected(packages.find((item) => item.id === fixture.packageId)),
    kind + " did not take effect",
  );
  return operation;
}

async function settlement(operationId) {
  return observe(
    async () =>
      (await hostQuery("operation.get", "host", undefined, { operationId }))
        .value.operation,
    ({ state }) => !["queued", "running", "cancel_requested"].includes(state),
    "Package operation did not settle",
  );
}

async function uninstall(fixture) {
  let admissionRetries = 0;
  const pendingAdmission = (receipt) =>
    receipt.state === "interrupted" && receipt.error?.code === "HOST_BUSY";
  const attempt = () =>
    observe(
      async () => {
        const { revision, packages } = await packageList();
        assert.ok(packages.some((item) => packageMatches(item, fixture)));
        const receipt = await settlement(
          await apply("uninstall", revision, {
            id: fixture.packageId,
            archiveSha256: fixture.archiveSha256,
          }),
        );
        if (pendingAdmission(receipt)) {
          assert.equal(receipt.result, undefined);
          admissionRetries++;
        }
        return receipt;
      },
      (receipt) => !pendingAdmission(receipt),
      "Host installation recovery did not free capacity for uninstall",
    );
  let result = await attempt();
  const sharedNodeBusy =
    result.state === "failed" && result.error?.code === "HOST_BUSY";
  let restarted;
  if (sharedNodeBusy) {
    const { packages } = await packageList();
    assert.ok(packages.some((item) => packageMatches(item, fixture)));
    const { attachment: previous } = await nativeValue("host_attachment");
    // 重启隔离 Host，清理共享 Node 的旧模块引用，沿用原 profile 和已验证二进制。
    restarted = await restartOwnedHost();
    assert.equal(restarted.hostId, previous.hostId);
    assert.ok(BigInt(restarted.instanceEpoch) > BigInt(previous.instanceEpoch));
    const retry = $("button[aria-label='Retry local service connection']");
    await click(retry);
    await retry.waitForExist({ reverse: true });
    const { attachment } = await nativeValue("host_attachment");
    assert.equal(attachment.instanceEpoch, restarted.instanceEpoch);
    assert.ok(
      (await packageList()).packages.some((item) =>
        packageMatches(item, fixture),
      ),
    );
    result = await attempt();
  }
  assert.equal(result.state, "succeeded", JSON.stringify(result.error));
  assert.ok(
    !(await packageList()).packages.some(
      (item) => item.id === fixture.packageId,
    ),
  );
  return {
    operation: result.operationId,
    sharedNodeBusy,
    admissionRetries,
    ...(restarted && { restarted }),
  };
}

async function installAndEnable(fixture) {
  return {
    source: await approve(fixture),
    installed: await install(fixture),
    trusted: await configure(
      fixture,
      "confirmExecutionTrust",
      (item) => item?.executionApproved,
    ),
    enabled: await configure(fixture, "setEnabled", (item) => item?.enabled, {
      enabled: true,
    }),
  };
}

async function closeTransfer() {
  const dialog = $("[role='dialog']");
  await click(dialog.$("[data-slot='dialog-close']"));
  await dialog.waitForDisplayed({ reverse: true });
}

async function firmwareTab() {
  await $("[role='dialog']").waitForDisplayed({ reverse: true });
  await click($("button[aria-label='Workspace menu']"));
  await browser.keys(Key.ArrowDown);
  await click(byText("*[@role='menuitem']", "File transfer"));
  const tab = byText("*[@role='tab']", "Firmware");
  if ((await tab.getAttribute("aria-selected")) !== "true") await click(tab);
}

const recipeSelect = () => $(panel + "//*[@role='combobox']");
const option = (label) => byText("*[@role='option']", label);
const recipeLabel = ({ name, version, toolVersion }) =>
  `${name} ${toolVersion ?? version}`;

async function recipes(expected) {
  await recipeSelect().waitForDisplayed();
  await recipeSelect().click();
  const actual = await $$("[role='option']").map((item) => item.getText());
  assert.deepEqual(actual.sort(), [...expected].sort());
  await browser.keys(Key.Escape);
  return actual;
}

async function runFlash({
  fixture,
  input,
  offset,
  status,
  statusTimeout = 30_000,
  label,
  mode,
  response,
  cancel = false,
  errorCode,
  peer,
  beforeStart,
  expectedBytes = Buffer.from([mode, 0x42, 0x01, 0xfe, 3, 7, 8, 9]).toString(
    "hex",
  ),
  range = offset ? "[0x10000, 0x11000)" : "[0x0, 0x100)",
}) {
  await firmwareTab();
  await click(recipeSelect());
  await click(option(recipeLabel(fixture)));
  const picker = await selectNativeFile(
    firmwarePicker(),
    "Open",
    join(workspace, input),
  );
  if (offset)
    await $(
      "//input[@id=//label[normalize-space()='Write offset']/@for]",
    ).setValue(offset);
  await byText("code", range, panel).waitForDisplayed();
  await click(fileButton("Review flash"));
  const confirmation =
    "//button[normalize-space()='Start flash']/ancestor::*[@role='dialog'][1]";
  await byText("code", range, confirmation).waitForDisplayed();
  await byText("p", basename(input), confirmation).waitForDisplayed();
  await browser.saveScreenshot(
    join(dir, "firmware-" + label + "-" + mode + "-confirm.png"),
  );
  await beforeStart?.();
  await click(dialogButton("Start flash"));
  if (cancel) {
    if (peer) await peer.event("written");
    else await flashStatus("Flashing 42%").waitForDisplayed();
    await click(fileButton("Cancel flash"));
  }
  await flashStatus(status).waitForDisplayed({ timeout: statusTimeout });
  if (errorCode) await byText("code", errorCode, panel).waitForDisplayed();
  await byText("p", "Serial port returned", panel).waitForDisplayed();
  await recipeSelect().waitForDisplayed();
  const selectedTool = await observe(
    () => recipeSelect().getText(),
    (text) => text === recipeLabel(fixture),
    "The returned firmware form lost its selected flash tool",
  );
  await peer?.resume?.();
  const written = await peer?.event("written");
  const observedBytes = peer
    ? written.hex
    : readFileSync(
        join(workspace, "tool-" + label + "-" + mode + ".txt"),
        "utf8",
      );
  assert.equal(observedBytes, expectedBytes);
  await browser.saveScreenshot(
    join(dir, "firmware-" + label + "-" + mode + "-result.png"),
  );
  await closeTransfer();
  await $("button[aria-label='Close session']").waitForEnabled();
  const payload = "FW-HANDOFF-" + label + "-" + mode;
  await (await sendDraft()).setValue(payload);
  await click($("button[aria-label='Send']"));
  const resumed = response
    ? await observe(
        async () => ({
          received: await streamPayloadState(response),
          sent: await streamPayloadState(payload),
        }),
        ({ sent, received }) =>
          sent.acceptedTxRows === 1 && received.rxRows === 1,
        "Missing accepted write or independent reply after handoff",
      )
    : await observe(
        () => streamPayloadState(payload),
        ({ acceptedTxRows, rxRows }) => acceptedTxRows === 1 && rxRows === 1,
        "The returned serial session did not echo one write from the workbench",
      );
  const returned = await peer?.event("returned");
  if (peer) assert.equal(returned.payload, payload);
  if (response) {
    assert.equal(returned.response, response);
    assert.equal(resumed.sent.rows, 1);
    assert.equal(resumed.received.rows, 1);
  }
  return {
    status,
    resumed,
    ...(response && {
      payload: returned.payload,
      response: returned.response,
      eraseStart: written.eraseStart,
      eraseEnd: written.eraseEnd,
    }),
    ...(errorCode && { errorCode }),
    portReturned: true,
    selectedTool,
    bytes: observedBytes,
    range,
    archiveSha256: fixture.archiveSha256,
    picker,
  };
}

describeWindows("Two signed firmware recipes on Windows", () => {
  it("installs, flashes, upgrades, cancels, stops discovering revoked packages, and uninstalls", async () => {
    const inputs = JSON.parse(
      readFileSync(join(dir, "firmware-inputs.json"), "utf8"),
    );
    const hex = inputs.hex;
    const percent = inputs.percent;
    const upgrade = inputs["percent-next"];
    const host = JSON.parse(readFileSync(join(dir, "host.json"), "utf8"));
    assert.notEqual(
      hex.approval.publicKeySha256,
      percent.approval.publicKeySha256,
    );
    assert.notEqual(hex.probeSha256, percent.probeSha256);
    assert.equal(
      upgrade.approval.publicKeySha256,
      percent.approval.publicKeySha256,
    );
    await ready();
    await language("en");
    await navigate("/");
    await click($(".workbench-device-select"));
    await click(option(port));
    await click($("button[aria-label='Open " + port + "']"));
    await $("button[aria-label='Close session']").waitForEnabled();
    evidence.initial = host;
    evidence.hexInstall = await installAndEnable(hex);
    evidence.percentInstall = await installAndEnable(percent);
    const { generation } = await nativeValue("host_attachment");
    const scopes = await hostQuery("state.scopes", "host");
    const sessions = sessionScopes(scopes.value.scopes);
    assert.equal(sessions.length, 1);
    const discovery = await nativeValue("host_firmware_recipes", {
      generation,
      target: sessions[0].target,
    });
    assert.deepEqual(
      discovery.recipes.map((recipe) => recipe.archiveSha256).sort(),
      [hex.archiveSha256, percent.archiveSha256].sort(),
    );
    await firmwareTab();
    evidence.initialChoices = await recipes([
      hex.name + " 1.0.0",
      percent.name + " 1.0.0",
    ]);
    await closeTransfer();

    evidence.success = await runFlash({
      fixture: hex,
      input: "firmware-prepared.bin",
      offset: "0x10000",
      status: "Write verified",
      label: "hex",
      mode: 1,
    });
    evidence.failure = await runFlash({
      fixture: percent,
      input: "firmware-fails.bin",
      status: "Flashing did not complete successfully",
      errorCode: "TOOL_FAILED",
      label: "percent",
      mode: 2,
    });
    evidence.upgrade = await install(upgrade);
    const upgraded = (await packageList()).packages.find((item) =>
      packageMatches(item, upgrade),
    );
    assert.ok(
      upgraded?.enabled && upgraded.executionApproved,
      "Same-source upgrade did not retain enablement and trust",
    );
    evidence.cancelled = await runFlash({
      fixture: upgrade,
      input: "firmware-cancel.bin",
      status: "Flashing cancelled",
      label: "percent",
      mode: 3,
      cancel: true,
    });

    evidence.disabled = await configure(
      hex,
      "setEnabled",
      (item) => item && !item.enabled,
      { enabled: false },
    );
    await firmwareTab();
    evidence.afterDisable = await recipes([upgrade.name + " 2.0.0"]);
    await closeTransfer();
    const { revision } = await sources();
    const { source, keyId, publicKeySha256 } = upgrade.approval;
    evidence.revoked = await apply("revokeSource", revision, {
      source,
      keyId,
      publicKeySha256,
    });
    await observe(
      sources,
      ({ keys }) => keys.some((key) => key.source === source && !key.approved),
      "Source trust was not revoked",
    );
    await firmwareTab();
    await byText(
      "*",
      "No flash tools are available for this session.",
      panel,
    ).waitForDisplayed();
    evidence.afterRevoke = [];
    await closeTransfer();
    const { attachment } = await nativeValue("host_attachment");
    assert.equal(attachment.hostId, host.hostId);
    assert.equal(attachment.instanceEpoch, host.instanceEpoch);
    evidence.hexUninstall = await uninstall(hex);
    evidence.percentUninstall = await uninstall(upgrade);

    const candidate = JSON.parse(
      readFileSync(join(dir, "candidate.json"), "utf8"),
    );
    writeFileSync(
      join(dir, "native-firmware-lifecycle.json"),
      JSON.stringify(
        {
          ...evidence,
          desktop: candidate.sha256,
          host: candidate.components.find(
            (item) => item.name === "serial-workbench-host",
          ).sha256,
          packages: [hex, percent, upgrade].map(
            ({ packageId, version, archiveSha256, probeSha256, approval }) => ({
              packageId,
              version,
              archiveSha256,
              probeSha256,
              source: approval.source,
              signingKey: approval.publicKeySha256,
            }),
          ),
        },
        null,
        2,
      ),
      { flag: "wx" },
    );
  });
});

async function firmwareHostContext() {
  const { generation, attachment } = await nativeValue("host_attachment");
  const hostId = attachment.hostId;
  return { generation, target: { hostId, id: hostId, kind: "host" } };
}

function linuxPeer(executable, mode, payload) {
  const child = spawn(executable, [mode, payload], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  const events = new Map();
  let failure;
  let stderr = "";
  let closed = false;
  const finished = new Promise((resolve) => child.once("close", resolve));
  child.on("error", (error) => {
    failure = error;
  });
  child.on("close", (code, signal) => {
    closed = true;
    if (code !== 0 && !failure)
      failure = new Error(`Serial peer ${code ?? signal}: ${stderr}`);
  });
  child.stderr.on("data", (data) => {
    stderr += data;
  });
  createInterface({ input: child.stdout }).on("line", (line) => {
    try {
      const value = JSON.parse(line);
      events.set(value.event, value);
    } catch (error) {
      failure = error;
    }
  });
  return {
    event(name) {
      return observe(
        () => {
          if (failure) throw failure;
          if (closed && !events.has(name))
            throw new Error(`Serial peer exited before ${name}`);
          return events.get(name);
        },
        Boolean,
        `The independent serial peer did not report ${name}`,
      );
    },
    async stop() {
      if (!closed) child.kill();
      await finished;
    },
  };
}

function macosPeer(directory, job, payload) {
  requestFirmwarePeer(directory, job, "request", payload);
  return {
    event(name) {
      return observe(
        () => readFirmwarePeerEvent(directory, job, name),
        Boolean,
        `The independent serial peer did not report ${job}/${name}`,
      );
    },
    async resume() {
      requestFirmwarePeer(directory, job, "resume-request", payload);
      await this.event("resumed");
    },
  };
}

describeUnixSerial(
  "Signed firmware recipes on the native Unix workbench",
  () => {
    it("uses the native chooser, verifies writes, distinguishes failure and cancellation, and resumes the serial session", async () => {
      const {
        avrdude,
        raw,
        bossac,
        esptool,
        peer: executable,
        peerDirectory,
      } = JSON.parse(readFileSync(join(dir, "firmware-inputs.json"), "utf8"));
      const secondary = raw ?? bossac;
      const fixtures = [avrdude, secondary];
      if (esptool) fixtures.push(esptool);
      assert.equal(
        new Set(fixtures.map(({ approval }) => approval.publicKeySha256)).size,
        fixtures.length,
      );
      await ready();
      await language("en");
      await navigate("/");
      await click($(".workbench-device-select"));
      await click(option(port));
      await click($("button[aria-label='Open " + port + "']"));
      await $("button[aria-label='Close session']").waitForEnabled();

      const installed = await installAndEnable(avrdude);
      const secondaryInstalled = await installAndEnable(secondary);
      const esptoolInstalled = esptool && (await installAndEnable(esptool));
      const sessionTarget = async () => {
        const scopes = await hostQuery("state.scopes", "host");
        const [scope, ...others] = sessionScopes(scopes.value.scopes);
        assert.ok(scope && others.length === 0);
        return scope.target;
      };
      let session = await sessionTarget();
      const { generation } = await nativeValue("host_attachment");
      const discovery = await nativeValue("host_firmware_recipes", {
        generation,
        target: session,
      });
      assert.deepEqual(
        discovery.recipes.map((recipe) => recipe.archiveSha256).sort(),
        fixtures.map((fixture) => fixture.archiveSha256).sort(),
      );
      await firmwareTab();
      const choices = await recipes(fixtures.map(recipeLabel));
      await closeTransfer();

      const image = readFileSync(
        avrdude.input ?? join(workspace, "firmware-optiboot.bin"),
      );
      const cases = raw
        ? [
            {
              mode: "raw",
              fixture: raw,
              input: "firmware-raw.bin",
              offset: "0x100",
              range: "[0x100, 0x200)",
              status: "Write verified",
              expectedBytes: readFileSync(
                join(workspace, "firmware-raw.bin"),
                "hex",
              ),
            },
            { mode: "success", status: "Write verified" },
            {
              mode: "failure",
              status: "Flashing did not complete successfully",
              errorCode: "TOOL_FAILED",
            },
            {
              mode: "cancel",
              status: "Flashing cancelled",
              cancel: true,
              expectedBytes: image.subarray(0, 128).toString("hex"),
            },
          ]
        : [avrdude, bossac].flatMap((fixture) => {
            const tool = fixture === avrdude ? "avrdude" : "bossac";
            const bytes = readFileSync(fixture.input);
            assert.equal(fileSha256(fixture.input), fixture.inputSha256);
            return ["success", "failure", "cancel"].map((mode) => ({
              fixture,
              tool,
              mode,
              input: basename(fixture.input),
              label: `macos-${tool}`,
              range: `[0x0, 0x${fixture.eraseEnd.toString(16)})`,
              expectedBytes: bytes
                .subarray(
                  0,
                  mode === "cancel" ? fixture.pageSize : bytes.length,
                )
                .toString("hex"),
              status:
                mode === "success"
                  ? "Write verified"
                  : mode === "failure"
                    ? "Flashing did not complete successfully"
                    : "Flashing cancelled",
              ...(mode === "failure" && { errorCode: "TOOL_FAILED" }),
              cancel: mode === "cancel",
            }));
          });
      if (esptool) {
        const bytes = readFileSync(esptool.input);
        assert.equal(bytes.length, 4099);
        assert.equal(fileSha256(esptool.input), esptool.inputSha256);
        cases.push({
          fixture: esptool,
          tool: "esptool",
          mode: "success",
          input: basename(esptool.input),
          label: "macos-esptool",
          offset: "0x10000",
          range: "[0x10000, 0x12000)",
          expectedBytes: bytes.toString("hex"),
          response: "FW-RETURN-macos-esptool-success",
          status: "Write verified",
          statusTimeout: 55_000,
        });
      }
      const receipts = {};
      for (const acceptance of cases) {
        const { mode } = acceptance;
        const key = acceptance.tool ? `${acceptance.tool}-${mode}` : mode;
        const label = acceptance.label ?? "linux";
        const payload = `FW-HANDOFF-${label}-${mode}`;
        const peer = peerDirectory
          ? macosPeer(peerDirectory, key, payload)
          : linuxPeer(executable, mode, payload);
        try {
          await peer.event("ready");
          const existing = new Set(
            (await firmwareOperations("session.toolHandoff", session)).map(
              (item) => item.operationId,
            ),
          );
          const newOperations = async () =>
            (await firmwareOperations("session.toolHandoff", session)).filter(
              (item) => !existing.has(item.operationId),
            );
          const result = await runFlash({
            fixture: avrdude,
            input: "firmware-optiboot.bin",
            expectedBytes: image.toString("hex"),
            label: "linux",
            ...acceptance,
            peer,
            beforeStart: async () => {
              assert.deepEqual(await newOperations(), []);
            },
          });
          const operations = await observe(
            newOperations,
            (items) => items.length === 1 && items[0].settledAt,
            "The serial UI flash has no unique settled Host operation",
          );
          const operationId = operations[0].operationId;
          const requestId = readFirmwareOperationRequest(
            workspace,
            process.env.SWB_PROFILE,
            operationId,
            session,
          );
          const operation = await observe(
            () =>
              nativeValue("host_firmware_operation", {
                generation,
                target: session,
                requestId,
                cancel: false,
              }),
            (item) =>
              item &&
              !["queued", "running", "cancel_requested"].includes(item.state),
            "The original firmware request has no controlled terminal receipt",
          );
          assert.equal(operation.operationId, operationId);
          const expectedState =
            mode === "cancel"
              ? "cancelled"
              : mode === "failure"
                ? "failed"
                : "succeeded";
          assert.equal(
            operation.state,
            expectedState,
            JSON.stringify(operation),
          );
          assert.equal(operation.executionMode, "independent");
          assert.equal(operation.target.sessionEpoch, session.sessionEpoch);
          assert.equal(operation.result.kind, "tool_handoff");
          const handoff = operation.result.value;
          assert.equal(handoff.ownershipUnconfirmed, false);
          const firmwarePath = join(
            workspace,
            acceptance.input ?? "firmware-optiboot.bin",
          );
          assert.equal(handoff.recipe.firmwareSha256, fileSha256(firmwarePath));
          assert.equal(
            handoff.recipe.byteLength,
            readFileSync(firmwarePath).length,
          );
          assert.equal(
            handoff.recipe.writeVerified,
            expectedState === "succeeded",
          );
          if (acceptance.tool === "esptool") {
            const { recipe } = handoff;
            assert.equal(handoff.exitCode, 0);
            assert.equal(recipe.packageId, esptool.packageId);
            assert.equal(recipe.archiveSha256, esptool.archiveSha256);
            assert.equal(
              recipe.recipeId,
              "swb.reference.esptool.macos.single-image",
            );
            assert.equal(recipe.toolId, "esptool");
            assert.equal(recipe.toolVersion, esptool.toolVersion);
            assert.equal(recipe.processStarted, true);
            assert.equal(recipe.reopenErrorCode, undefined);
            assert.equal(recipe.offset, esptool.eraseStart);
            assert.equal(recipe.eraseStart, esptool.eraseStart);
            assert.equal(recipe.eraseEnd, esptool.eraseEnd);
            assert.equal(result.eraseStart, recipe.eraseStart);
            assert.equal(result.eraseEnd, recipe.eraseEnd);
          }
          const returned = await sessionTarget();
          assert.equal(returned.sessionId, session.sessionId);
          assert.equal(
            BigInt(returned.sessionEpoch),
            BigInt(session.sessionEpoch) + 1n,
          );
          assert.equal(handoff.reopened.sessionId, returned.sessionId);
          assert.equal(handoff.reopened.sessionEpoch, returned.sessionEpoch);
          receipts[key] = {
            ...result,
            operation,
            before: session,
            after: returned,
          };
          writeFileSync(
            join(dir, `serial-case-${key}.json`),
            JSON.stringify(receipts[key], null, 2) + "\n",
            { flag: "wx" },
          );
          session = returned;
        } finally {
          await peer.stop?.();
        }
      }
      const candidate = JSON.parse(
        readFileSync(join(dir, "candidate.json"), "utf8"),
      );
      writeFileSync(
        join(dir, "native-firmware-lifecycle.json"),
        JSON.stringify(
          {
            desktop: candidate.sha256,
            host: candidate.components.find(
              (item) => item.name === "serial-workbench-host",
            ).sha256,
            peer: fileSha256(executable),
            installed,
            secondaryInstalled,
            esptoolInstalled,
            choices,
            receipts,
            packages: fixtures.map(
              ({ packageId, version, archiveSha256, approval }) => ({
                packageId,
                version,
                archiveSha256,
                source: approval.source,
                signingKey: approval.publicKeySha256,
              }),
            ),
          },
          null,
          2,
        ),
        { flag: "wx" },
      );
    });
  },
);

async function openHostFirmwareWorkbench(beforeInstall) {
  await ready();
  await language("en");
  await navigate("/");
  const closeSession = () => $("button[aria-label='Close session']");
  if (await closeSession().isDisplayed()) await click(closeSession());
  await browser.waitUntil(async () => !(await closeSession().isDisplayed()), {
    timeoutMsg: "The serial port did not close before USB firmware setup",
  });
  await beforeInstall?.();
}

async function selectFirmwareDevice(scan, label, name) {
  await click(fileButton(scan));
  const target = $(
    `//button[@id=//label[normalize-space()=${JSON.stringify(label)}]/@for]`,
  );
  await target.waitForEnabled();
  await click(target);
  await click(option(name));
}

const dfuProfiles = async () =>
  nativeValue("host_usb_dfu_profiles", await firmwareHostContext());
const dfuDevice = ({ position, serial }) =>
  `0483:DF11 · ${position} · ${serial}`;
const dfuReleased = "USB released. Device remains in DFU mode.";
const probeRevalidated = "Probe revalidated. Start the chip manually.";

async function openUsbDfu(fixture, selection, beforeInstall) {
  await openHostFirmwareWorkbench(beforeInstall);
  assert.deepEqual((await dfuProfiles()).profiles, []);
  const installation = await installAndEnable(fixture);
  const { profiles } = await dfuProfiles();
  assert.equal(profiles.length, 1);
  assert.equal(profiles[0].probe.archiveSha256, fixture.archiveSha256);
  assert.equal(profiles[0].toolVersion, "0.11");
  const writable = await nativeValue("host_usb_dfu_targets", {
    ...(await firmwareHostContext()),
    params: profiles[0].probe,
  });
  assert.equal(writable.targets.length, 1);
  const [target] = writable.targets;
  assert.equal(target.vendorId, 0x0483);
  assert.equal(target.productId, 0xdf11);
  assert.equal(target.serialNumber, selection.serial);
  assert.equal(target.path, selection.position);
  assert.equal(target.alternateSetting, 0);

  await firmwareTab();
  await $(
    panel +
      "//*[@role='radio' and @aria-checked='true' and normalize-space()='USB DFU']",
  ).waitForDisplayed();
  return { installation, writableTargets: writable.targets };
}

async function confirmUsbDfu(selection, label, afterEscape) {
  const name = dfuDevice(selection);
  await selectFirmwareDevice("Scan USB", "USB target", name);
  return confirmFlashReview(selection, [name], `usb-dfu-${label}`, afterEscape);
}

describeWindows("USB DFU from the local Windows workbench", () => {
  it("scans a signed profile without serial, confirms sectors, verifies readback, and cancels", async () => {
    const { dfu } = JSON.parse(
      readFileSync(join(dir, "firmware-inputs.json"), "utf8"),
    );
    const control = join(workspace, "usb-dfu-fixture");
    const input = join(workspace, "usb-dfu.bin");
    const selection = {
      input,
      firmwareBytes: 47,
      serial: "SWB-USB-DFU-FIXTURE",
      position: "245-1.4",
      range: "[0x08000000, 0x08004000)",
    };
    const serialCanOpen = () =>
      $("button[aria-label='Open " + port + "']").waitForEnabled();
    const { installation, writableTargets } = await openUsbDfu(
      dfu,
      selection,
      serialCanOpen,
    );

    writeFileSync(join(control, "trace"), "");
    await confirmUsbDfu(selection, "verified");
    await verifiedFlash(input, dfuReleased);
    assert.deepEqual(
      readFileSync(join(control, "flash.bin")),
      readFileSync(input),
    );
    const verifiedTrace = readFileSync(join(control, "trace"), "utf8")
      .split(/\r?\n/)
      .filter(Boolean);
    assert.deepEqual(verifiedTrace, [
      "discover",
      "list",
      "write",
      "list",
      "read",
      "list",
    ]);
    await browser.saveScreenshot(join(dir, "usb-dfu-verified.png"));

    writeFileSync(join(control, "trace"), "");
    writeFileSync(join(control, "mode"), "hold");
    await confirmUsbDfu(selection, "cancel");
    await flashStatus("Flashing 79%").waitForDisplayed({ timeout: 30000 });
    await click(fileButton("Cancel flash"));
    await flashStatus("Flashing cancelled").waitForDisplayed({
      timeout: 30000,
    });
    const cancelledTrace = readFileSync(join(control, "trace"), "utf8")
      .split(/\r?\n/)
      .filter(Boolean);
    assert.deepEqual(cancelledTrace, ["discover", "list", "write"]);
    await closeTransfer();
    await serialCanOpen();

    const { revision } = await sources();
    const { source, keyId, publicKeySha256 } = dfu.approval;
    const revoked = await apply("revokeSource", revision, {
      source,
      keyId,
      publicKeySha256,
    });
    await observe(
      dfuProfiles,
      ({ profiles: current }) => current.length === 0,
      "Revoked USB DFU profile is still selectable",
    );
    await firmwareTab();
    await byText(
      "p",
      "Install and enable a trusted USB DFU recipe first.",
      panel,
    ).waitForDisplayed();
    await closeTransfer();
    writeFileSync(
      join(dir, "native-usb-dfu-workbench.json"),
      JSON.stringify(
        {
          packageId: dfu.packageId,
          archiveSha256: dfu.archiveSha256,
          source: dfu.approval.source,
          installation,
          writableTargets,
          range: selection.range,
          verifiedTrace,
          cancelledTrace,
          noSerialSession: true,
          revoked,
          afterRevoke: [],
        },
        null,
        2,
      ),
      { flag: "wx" },
    );
  });
});

const flashDialog =
  "//*[@role='dialog' and .//button[normalize-space()='Start flash']]";
const openOcdProfiles = async () =>
  nativeValue("host_open_ocd_profiles", await firmwareHostContext());

async function openOpenOcd(fixture, beforeInstall) {
  await openHostFirmwareWorkbench(beforeInstall);
  assert.deepEqual((await openOcdProfiles()).profiles, []);
  const installation = await installAndEnable(fixture);
  const { profiles } = await openOcdProfiles();
  assert.equal(profiles.length, 1);
  assert.equal(profiles[0].probe.archiveSha256, fixture.archiveSha256);
  assert.equal(profiles[0].profile.enableFlash, true);
  const toolVersion = fixture.toolVersion ?? "0.12.0";
  assert.equal(profiles[0].toolVersion, toolVersion);

  await firmwareTab();
  await click(byText("*[@role='radio']", "OpenOCD", panel));
  await recipeSelect().waitForDisplayed();
  assert.equal(
    await recipeSelect().getText(),
    recipeLabel({ ...fixture, toolVersion }),
  );
  return installation;
}

async function confirmOpenOcd(selection, label, afterEscape) {
  const { serial, uid, position } = selection;
  await selectFirmwareDevice(
    "Scan probes",
    "Debug probe",
    `ST-LINK/V2.1 · ${serial}`,
  );
  await byText("code", uid, panel).waitForDisplayed();
  await byText("p", "Chip 0x10016413 · 1024 KiB", panel).waitForDisplayed();
  return confirmFlashReview(
    selection,
    [position, uid],
    `openocd-${label}`,
    afterEscape,
  );
}

async function confirmFlashReview(
  { input, firmwareBytes, startAddress, range },
  targetDetails,
  screenshot,
  afterEscape,
) {
  const picker = await selectNativeFile(firmwarePicker(), "Open", input);
  if (startAddress) {
    const address = $(
      "//input[@id=//label[normalize-space()='Start address']/@for]",
    );
    await address.setValue(startAddress);
  }
  await byText("code", range, panel).waitForDisplayed();
  const review = fileButton("Review flash");
  await click(review);
  const waitForConfirmedRange = () =>
    byText("code", range, flashDialog).waitForDisplayed();
  await waitForConfirmedRange();
  const description = $(flashDialog + "//*[@data-slot='dialog-description']");
  await description.waitForDisplayed();
  const warning = await description.getText();
  assert.ok(
    targetDetails.every((detail) => warning.includes(detail)),
    warning,
  );
  await byText(
    "p",
    `${basename(input)} (${firmwareBytes} bytes)`,
    flashDialog,
  ).waitForDisplayed();
  if (afterEscape) {
    await browser.waitUntil(() => dialogButton("Cancel").isFocused());
    await browser.keys(Key.Escape);
    await description.waitForDisplayed({ reverse: true });
    await browser.waitUntil(() => review.isFocused());
    await afterEscape();
    await click(review);
    await waitForConfirmedRange();
  }
  await browser.waitUntil(
    () =>
      browser.execute(() => {
        const dialog = [...document.querySelectorAll("[role='dialog']")].find(
          (candidate) =>
            [...candidate.querySelectorAll("button")].some(
              (button) => button.textContent.trim() === "Start flash",
            ),
        );
        return (
          dialog &&
          getComputedStyle(dialog).opacity === "1" &&
          !dialog
            .getAnimations()
            .some(({ playState }) => playState === "running")
        );
      }),
    { timeoutMsg: "The flash confirmation did not finish opening" },
  );
  await browser.saveScreenshot(join(dir, `${screenshot}-confirm.png`));
  await click(dialogButton("Start flash"));
  return picker;
}

async function verifiedFlash(input, releaseMessage) {
  await flashStatus("Write verified").waitForDisplayed({ timeout: 45000 });
  await byText("p", releaseMessage, panel).waitForDisplayed();
  const firmwareSha256 = fileSha256(input);
  assert.ok(!(await $(panel).getText()).includes(firmwareSha256));
  return firmwareSha256;
}

describeWindows("OpenOCD from the local Windows workbench", () => {
  it("confirms a signed probe and chip, independently reads back Flash, and cancels safely", async () => {
    const { openocd } = JSON.parse(
      readFileSync(join(dir, "firmware-inputs.json"), "utf8"),
    );
    const control = join(workspace, "openocd-fixture");
    const input = join(workspace, "openocd-firmware.bin");
    const selection = {
      input,
      firmwareBytes: 65537,
      serial: "SWBTEST123",
      uid: "abc1234567890abc78aa0099",
      position: "PCIROOT(0)#USBROOT(1)#USB(4)",
      startAddress: "0x08010000",
      range: "[0x08010000, 0x08040000)",
    };
    const tracePath = join(control, "trace");
    const trace = () =>
      readFileSync(tracePath, "utf8")
        .split(/\r?\n/)
        .filter(Boolean)
        .map((line) => {
          const [stage, pid] = line.split(" ");
          assert.match(pid, /^\d+$/);
          return { stage, pid: Number(pid) };
        });
    const serialCanOpen = () =>
      $("button[aria-label='Open " + port + "']").waitForEnabled();
    const installation = await openOpenOcd(openocd, serialCanOpen);

    writeFileSync(tracePath, "");
    const verifiedPicker = await confirmOpenOcd(selection, "verified", () => {
      assert.deepEqual(
        trace().map(({ stage }) => stage),
        ["version", "inspect"],
      );
    });
    const firmwareSha256 = await verifiedFlash(input, probeRevalidated);
    assert.deepEqual(
      readFileSync(join(control, "simulated-flash")),
      readFileSync(input),
    );
    const verifiedTrace = trace();
    assert.deepEqual(
      verifiedTrace.map(({ stage }) => stage),
      ["version", "inspect", "version", "write", "readback"],
    );
    assert.notEqual(verifiedTrace[3].pid, verifiedTrace[4].pid);
    await browser.saveScreenshot(join(dir, "openocd-verified.png"));

    writeFileSync(tracePath, "");
    writeFileSync(join(control, "hold-write"), "");
    const cancelledPicker = await confirmOpenOcd(selection, "cancel");
    await observe(
      trace,
      (events) => events.some(({ stage }) => stage === "write"),
      "OpenOCD write process did not start",
    );
    await click(fileButton("Cancel flash"));
    await flashStatus("Flashing cancelled").waitForDisplayed({
      timeout: 30000,
    });
    const cancelledTrace = trace();
    assert.deepEqual(
      cancelledTrace.map(({ stage }) => stage),
      ["version", "inspect", "version", "write"],
    );
    await browser.saveScreenshot(join(dir, "openocd-cancelled.png"));
    await closeTransfer();
    await serialCanOpen();

    const { revision } = await sources();
    const { source, keyId, publicKeySha256 } = openocd.approval;
    const revoked = await apply("revokeSource", revision, {
      source,
      keyId,
      publicKeySha256,
    });
    const afterRevoke = await observe(
      openOcdProfiles,
      ({ profiles: current }) => current.length === 0,
      "Revoked OpenOCD profile is still selectable",
    );
    await firmwareTab();
    await byText(
      "p",
      "No enabled, signed OpenOCD profile allows writing.",
      panel,
    ).waitForDisplayed();
    await closeTransfer();
    writeFileSync(
      join(dir, "native-openocd-workbench.json"),
      JSON.stringify(
        {
          packageId: openocd.packageId,
          archiveSha256: openocd.archiveSha256,
          source,
          installation,
          adapterSerial: selection.serial,
          position: selection.position,
          siliconUid: selection.uid,
          range: selection.range,
          noSerialSession: true,
          firmwareBytes: selection.firmwareBytes,
          firmwareSha256,
          verifiedTrace,
          cancelledTrace,
          verifiedPicker,
          cancelledPicker,
          revoked,
          afterRevoke: afterRevoke.profiles,
        },
        null,
        2,
      ),
      { flag: "wx" },
    );
  });
});

async function firmwareOperations(actionId, target) {
  const snapshot = await hostQuery("state.snapshot", "host", undefined, {
    scopeId: "host.operations",
  });
  assert.equal(snapshot.kind, "snapshot");
  return snapshot.value.state.items.filter(
    (item) =>
      item.actionId === actionId &&
      item.target.kind === target.kind &&
      item.target.id === target.id &&
      item.target.hostId === target.hostId,
  );
}

async function verifyLinuxUsbFlash({
  actionId,
  confirm,
  installation,
  releaseMessage,
  screenshot,
  selection,
  tracePath,
}) {
  assert.equal(readFileSync(selection.input).length, selection.firmwareBytes);
  const trace = () =>
    readFileSync(tracePath, "utf8").split(/\r?\n/).filter(Boolean);
  const { target } = await firmwareHostContext();
  const existing = new Set(
    (await firmwareOperations(actionId, target)).map(
      (item) => item.operationId,
    ),
  );
  const newOperations = async () =>
    (await firmwareOperations(actionId, target)).filter(
      (item) => !existing.has(item.operationId),
    );
  const verifiedPicker = await confirm(selection, "verified", async () => {
    assert.deepEqual(await newOperations(), []);
    assert.ok(!trace().some((line) => /^(erase|write) /.test(line)));
  });
  for (const picker of [installation.installed.picker, verifiedPicker]) {
    assert.equal(picker.input, "gtk-file-list");
    assert.equal(picker.confirmation, "open-button");
    assert.equal(picker.returnedFocus, true);
  }
  const firmwareSha256 = await verifiedFlash(selection.input, releaseMessage);
  const operations = await observe(
    newOperations,
    (items) => items.some((item) => item.settledAt),
    "The UI flash has no settled Host operation",
  );
  assert.equal(operations.length, 1);
  const [operation] = operations;
  assert.equal(operation.state, "succeeded", JSON.stringify(operation));
  assert.equal(operation.executionMode, "independent");
  const events = trace();
  const lastWrite = events.findLastIndex((line) => line.startsWith("write "));
  const lastRead = events.findLastIndex((line) => line.startsWith("read "));
  const usbReadbackObserved = lastWrite !== -1 && lastRead > lastWrite;
  assert.ok(
    usbReadbackObserved,
    "The USB peer did not report readback after writing",
  );
  await browser.saveScreenshot(join(dir, screenshot));
  await closeTransfer();
  return {
    firmwareSha256,
    verifiedPicker,
    reviewEscape: {
      cancelInitiallyFocused: true,
      returnedFocus: true,
      operationDispatched: false,
    },
    operation,
    peer: { usbReadbackObserved },
  };
}

describeLinuxOpenOcd("OpenOCD from the local Linux workbench", () => {
  it("confirms the signed ST-LINK target and reports verified Flash after USB readback", async () => {
    const { openocd } = JSON.parse(
      readFileSync(join(dir, "firmware-inputs.json"), "utf8"),
    );
    const tracePath = process.env.SWB_STLINK_ACCEPTANCE_TRACE;
    const position = process.env.SWB_STLINK_ACCEPTANCE_PATH;
    assert.ok(tracePath && position, "Missing owned ST-LINK fixture");
    const selection = {
      input: openocd.input,
      firmwareBytes: 257,
      serial: "SWBSTLINK01",
      uid: "00112233445566778899aabb",
      position,
      startAddress: "0x08000000",
      range: "[0x08000000, 0x08004000)",
    };
    const installation = await openOpenOcd(openocd);
    const result = await verifyLinuxUsbFlash({
      actionId: "debug.openOcdFlash",
      confirm: confirmOpenOcd,
      installation,
      releaseMessage: probeRevalidated,
      screenshot: "openocd-verified.png",
      selection,
      tracePath,
    });

    writeFileSync(
      join(dir, "native-openocd-workbench.json"),
      JSON.stringify(
        {
          platform: "linux",
          mode: "write",
          packageId: openocd.packageId,
          archiveSha256: openocd.archiveSha256,
          source: openocd.approval.source,
          installation,
          adapterSerial: selection.serial,
          position,
          siliconUid: selection.uid,
          range: selection.range,
          noSerialSession: true,
          firmwareBytes: selection.firmwareBytes,
          ...result,
        },
        null,
        2,
      ),
      { flag: "wx" },
    );
  });
});

describeLinuxUsbDfu("USB DFU from the local Linux workbench", () => {
  it("confirms the signed USB target and reports verified Flash after USB readback", async () => {
    const { dfu } = JSON.parse(
      readFileSync(join(dir, "firmware-inputs.json"), "utf8"),
    );
    const tracePath = process.env.SWB_DFU_ACCEPTANCE_TRACE;
    const position = process.env.SWB_DFU_ACCEPTANCE_PATH;
    assert.ok(tracePath && position, "Missing owned USB DFU fixture");
    const selection = {
      input: dfu.input,
      firmwareBytes: 16387,
      serial: "SWBDFUTEST001",
      position,
      range: "[0x08000000, 0x08008000)",
    };
    const { installation, writableTargets } = await openUsbDfu(dfu, selection);
    const result = await verifyLinuxUsbFlash({
      actionId: "usb.dfuFlash",
      confirm: confirmUsbDfu,
      installation,
      releaseMessage: dfuReleased,
      screenshot: "usb-dfu-verified.png",
      selection,
      tracePath,
    });

    writeFileSync(
      join(dir, "native-usb-dfu-workbench.json"),
      JSON.stringify(
        {
          platform: "linux",
          mode: "write",
          packageId: dfu.packageId,
          archiveSha256: dfu.archiveSha256,
          source: dfu.approval.source,
          installation,
          writableTargets,
          usbSerial: selection.serial,
          position,
          range: selection.range,
          noSerialSession: true,
          firmwareBytes: selection.firmwareBytes,
          ...result,
        },
        null,
        2,
      ),
      { flag: "wx" },
    );
  });
});
