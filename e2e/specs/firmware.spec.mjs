import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { browser, $, $$ } from "@wdio/globals";
import { Key } from "webdriverio";
import { language, navigate, ready } from "../helpers.mjs";
import { sessionScopes } from "../session-scopes.mjs";
import { hostQuery, nativeValue } from "../settings.mjs";
import {
  byText,
  click,
  dialogButton,
  selectWindowsFile,
} from "./reference-plugin.mjs";
import {
  restartOwnedHost,
  sendDraft,
  streamPayloadState,
} from "./workbench.mjs";

const dir = process.env.STARTER_E2E_FIRMWARE_DIR;
const workspace = process.env.STARTER_E2E_DATA_ROOT;
const port = "COM4294967294";
const panel = "//*[@role='tabpanel' and @data-state='active']";
const fileButton = (text) => byText("button", text, panel);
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
  await selectWindowsFile(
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
  return { operation, revision: installed.revision };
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
  const tab = byText("*[@role='tab']", "Firmware flash");
  if ((await tab.getAttribute("aria-selected")) !== "true") await click(tab);
}

const recipeSelect = () => $(panel + "//*[@role='combobox']");
const option = (label) => byText("*[@role='option']", label);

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
  label,
  mode,
  cancel = false,
  errorCode,
}) {
  await firmwareTab();
  await click(recipeSelect());
  await click(option(fixture.name + " " + fixture.version));
  await selectWindowsFile(
    fileButton("Choose firmware"),
    "Open",
    join(workspace, input),
  );
  if (offset)
    await $(
      "//input[@id=//label[normalize-space()='Write offset']/@for]",
    ).setValue(offset);
  const range = offset ? "[0x10000, 0x11000)" : "[0x0, 0x100)";
  await byText("code", range, panel).waitForDisplayed();
  await click(fileButton("Review flash"));
  await byText("code", range, "//*[@role='dialog']").waitForDisplayed();
  await browser.saveScreenshot(join(dir, "firmware-" + label + "-confirm.png"));
  await click(dialogButton("Start flash"));
  if (cancel) {
    await flashStatus("Flashing 42%").waitForDisplayed();
    await click(fileButton("Cancel flash"));
  }
  await flashStatus(status).waitForDisplayed({ timeout: 30000 });
  if (errorCode) await byText("code", errorCode, panel).waitForDisplayed();
  await byText("p", "Serial port returned", panel).waitForDisplayed();
  const observedBytes = readFileSync(
    join(workspace, "tool-" + label + "-" + mode + ".txt"),
    "utf8",
  );
  assert.equal(
    observedBytes,
    Buffer.from([mode, 0x42, 0x01, 0xfe, 3, 7, 8, 9]).toString("hex"),
  );
  await browser.saveScreenshot(
    join(dir, "firmware-" + label + "-" + mode + "-result.png"),
  );
  await closeTransfer();
  await $("button[aria-label='Close session']").waitForEnabled();
  const payload = "FW-HANDOFF-" + label + "-" + mode;
  await (await sendDraft()).setValue(payload);
  await click($("button[aria-label='Send']"));
  const resumed = await observe(
    () => streamPayloadState(payload),
    ({ acceptedTxRows, rxRows }) => acceptedTxRows === 1 && rxRows === 1,
    "The returned serial session did not echo one write from the workbench",
  );
  return {
    status,
    resumed,
    ...(errorCode && { errorCode }),
    portReturned: true,
    bytes: observedBytes,
    range,
    archiveSha256: fixture.archiveSha256,
  };
}

describe("Two independently signed firmware recipes on the native Windows desktop", () => {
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
      "No approved flashing recipes are available for this session.",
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

describe("USB DFU from the local Windows workbench", () => {
  it("scans a signed profile without serial, confirms sectors, verifies readback, and cancels", async () => {
    const { dfu } = JSON.parse(
      readFileSync(join(dir, "firmware-inputs.json"), "utf8"),
    );
    const control = join(workspace, "usb-dfu-fixture");
    const name = "0483:DF11 · 245-1.4 · SWB-USB-DFU-FIXTURE";
    const range = "[0x08000000, 0x08004000)";
    const input = join(workspace, "usb-dfu.bin");
    await ready();
    await language("en");
    await navigate("/");
    const closeSession = $("button[aria-label='Close session']");
    if (await closeSession.isDisplayed()) await click(closeSession);
    const serialCanOpen = () =>
      $("button[aria-label='Open " + port + "']").waitForEnabled();
    await serialCanOpen();

    async function context() {
      const { generation, attachment } = await nativeValue("host_attachment");
      return {
        generation,
        target: {
          hostId: attachment.hostId,
          id: attachment.hostId,
          kind: "host",
        },
      };
    }
    const listProfiles = async () =>
      nativeValue("host_usb_dfu_profiles", await context());
    assert.deepEqual((await listProfiles()).profiles, []);
    const installation = await installAndEnable(dfu);
    const { profiles } = await listProfiles();
    assert.equal(profiles.length, 1);
    assert.equal(profiles[0].probe.archiveSha256, dfu.archiveSha256);
    const writable = await nativeValue("host_usb_dfu_targets", {
      ...(await context()),
      params: profiles[0].probe,
    });
    assert.equal(writable.targets.length, 1);
    assert.equal(writable.targets[0].serialNumber, "SWB-USB-DFU-FIXTURE");
    assert.equal(writable.targets[0].alternateSetting, 0);

    await firmwareTab();
    assert.equal(
      await $(
        "button[data-slot='toggle-group-item'][data-state='on']",
      ).getText(),
      "USB DFU",
    );

    async function confirm(label) {
      await click(fileButton("Scan USB"));
      const target = $(
        "//button[@id=//label[normalize-space()='USB target']/@for]",
      );
      await target.waitForEnabled();
      await click(target);
      await click(option(name));
      await selectWindowsFile(fileButton("Choose firmware"), "Open", input);
      await byText("code", range, panel).waitForDisplayed();
      await click(fileButton("Review flash"));
      await byText("code", range, "//*[@role='dialog']").waitForDisplayed();
      await browser.saveScreenshot(
        join(dir, "usb-dfu-" + label + "-confirm.png"),
      );
      await click(dialogButton("Start flash"));
    }

    writeFileSync(join(control, "trace"), "");
    await confirm("verified");
    await flashStatus("Write verified").waitForDisplayed({ timeout: 30000 });
    await byText(
      "p",
      "USB released. Device remains in DFU mode.",
      panel,
    ).waitForDisplayed();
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
    await confirm("cancel");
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
      listProfiles,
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
          writableTargets: writable.targets,
          range,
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
