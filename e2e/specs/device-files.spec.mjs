import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { $, browser } from "@wdio/globals";
import { Key } from "webdriverio";
import { withDeviceFilesPeer } from "../device-files-peer.mjs";
import { language, navigate, ready } from "../helpers.mjs";
import { hostQuery, nativeValue } from "../settings.mjs";
import {
  approveMarketPublisher,
  dialog,
  readMarketInstalled,
  searchMarketRelease,
} from "./marketplace-controls.mjs";
import {
  nativeFilePickerPlatform,
  selectNativeFile,
} from "./native-file-picker.mjs";
import {
  byText,
  click,
  closePluginDetails,
  dialogButton,
  showPluginDetails,
  trustAndEnablePlugin,
} from "./reference-plugin.mjs";
import { connectTcp, openTool, tcpConnectionName } from "./workbench.mjs";

const packageId = "swb.reference.device-files";
const actionPrefix = `${packageId}.micropython.`;
const original = "/flash/wave.bin";
const newFile = "/flash/new.bin";
const upload = Buffer.from("ab00fe07", "hex");
const output = process.env.STARTER_E2E_MARKETPLACE_DIR;
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

function inputWithin(scope, name) {
  return $(
    `${scope}//input[@id=${scope}//label[normalize-space()=${JSON.stringify(name)}]/@for]`,
  );
}

async function installFromMarket() {
  const fixture = process.env.SWB_MARKETPLACE_FIXTURE_DIR;
  const input = JSON.parse(readFileSync(join(fixture, "ready.json"), "utf8"));
  assert.equal(input.first.packageId, packageId);
  await navigate("/plugins");
  await click(byText("*[@role='tab']", "Plugin market"));
  const installLabel = `Install ${input.first.version}`;
  await searchMarketRelease(input.label, input.label, input.first.version);
  assert.equal(await dialogButton(installLabel).isEnabled(), false);
  await approveMarketPublisher(input.publisher);
  await searchMarketRelease(input.label, input.label, input.first.version);
  await click(dialogButton(installLabel));
  await byText("*", "This release is installed.", dialog).waitForDisplayed();
  const installed = await readMarketInstalled(input.first);
  await closePluginDetails();
  await click(byText("*[@role='tab']", "Installed"));
  await showPluginDetails(input.label);
  await trustAndEnablePlugin({ opensView: false });
  await browser.waitUntil(async () => {
    const { value } = await hostQuery(
      "node.packages.runtime",
      "host",
      undefined,
      { id: packageId },
    );
    assert.notEqual(value.phase, "failed", JSON.stringify(value.error));
    return (
      value.phase === "active" &&
      value.archiveSha256 === installed.archiveSha256
    );
  });
  await closePluginDetails();
  return installed;
}

async function readDeviceFileOperations() {
  const { attachment, generation } = await nativeValue("host_attachment");
  const seen = new Set();
  const receipts = [];
  return {
    receipts,
    async record(action, path) {
      const actionId = actionPrefix + action;
      let operationId;
      await browser.waitUntil(
        async () => {
          const result = await hostQuery("state.snapshot", "host", undefined, {
            scopeId: "host.operations",
          });
          assert.equal(result.kind, "snapshot");
          const matches = result.value.state.items.filter(
            (item) =>
              item.actionId === actionId &&
              item.actorId === attachment.actorId &&
              !seen.has(item.operationId),
          );
          if (matches.length === 0) return false;
          assert.equal(matches.length, 1);
          assert.ok(
            ["queued", "running", "succeeded"].includes(matches[0].state),
            matches[0].errorCode,
          );
          if (matches[0].state !== "succeeded") return false;
          operationId = matches[0].operationId;
          return true;
        },
        {
          timeoutMsg: `Missing settled device file operation ${action} ${path}`,
        },
      );
      seen.add(operationId);
      const settled = await hostQuery("operation.get", "host", undefined, {
        operationId,
      });
      assert.equal(settled.kind, "operation");
      const operation = settled.value.operation;
      assert.equal(operation.operationId, operationId);
      assert.equal(operation.actionId, actionId);
      assert.equal(operation.target.kind, "session");
      assert.ok(operation.target.sessionId && operation.target.sessionEpoch);
      if (receipts.length)
        assert.deepEqual(operation.target, receipts[0].target);
      assert.equal(operation.result.kind, "reference");
      const fileRef = operation.result.value.resultRef;
      assert.equal(fileRef.kind, "plugin_result");
      assert.equal(fileRef.id, operationId);
      assert.equal(fileRef.hostId, attachment.hostId);
      const raw = await nativeValue("host_raw_request", {
        generation,
        request: {
          method: "action.query",
          params: {
            protocolVersion: attachment.protocolVersion,
            hostId: attachment.hostId,
            instanceEpoch: attachment.instanceEpoch,
            actorId: attachment.actorId,
            requestId: randomUUID(),
            actionId: "file.read",
            target: {
              hostId: fileRef.hostId,
              kind: fileRef.kind,
              id: fileRef.id,
            },
            params: { fileRef, offset: "0", maxBytes: "65536" },
            revealTarget: { pageId: "workbench" },
          },
        },
      });
      assert.ok(raw.ok, JSON.stringify(raw.error));
      assert.equal(raw.result.kind, "file_read");
      const result = raw.result.value;
      assert.equal(result.atEnd, true);
      const bytes = Buffer.from(result.bytesBase64, "base64");
      assert.equal(result.fingerprint, sha256(bytes));
      const body = JSON.parse(bytes.toString("utf8"));
      assert.equal(body.outcome, "completed");
      assert.equal(body.path, path);
      receipts.push({
        action,
        operationId,
        target: operation.target,
        fingerprint: result.fingerprint,
        body,
      });
      return body;
    },
  };
}

async function exerciseDeviceFiles(peer) {
  await navigate("/");
  await connectTcp(peer.port);
  await peer.connected();
  await openTool("File transfer");
  const tab = byText("*[@role='tab']", "Device files", dialog);
  await click(tab);
  const panelId = await tab.getAttribute("aria-controls");
  assert.ok(panelId);
  const panel = `${dialog}//*[@role='tabpanel' and @id=${JSON.stringify(panelId)}]`;
  const control = (name) => byText("button", name, panel);
  const mode = (name) => click(byText("*[@role='radio']", name, panel));
  const path = inputWithin(panel, "Device path");
  const idle = $(`${panel}//*[@role='checkbox']`);
  const { receipts, record } = await readDeviceFileOperations();
  async function confirmIdle(explicit = false) {
    await idle.waitForEnabled();
    if (explicit) {
      assert.equal(await idle.getAttribute("aria-checked"), "false");
      await click(idle);
    }
    await browser.waitUntil(
      async () => (await idle.getAttribute("aria-checked")) === "true",
      {
        timeoutMsg:
          "The idle confirmation was not ready for the next device file action",
      },
    );
  }
  async function submit(button, action, path, expected) {
    await click(button);
    await peer.exchange(action, path, expected);
    return record(action, path);
  }
  async function list(explicitConfirmation = false) {
    await path.setValue("/flash");
    await confirmIdle(explicitConfirmation);
    return submit(control("List directory"), "list", "/flash");
  }
  async function read(name, file, contents, text) {
    await click(control(name));
    await inputWithin(panel, "Bytes to read").setValue("4");
    await confirmIdle();
    const body = await submit(control("Read file"), "read", file, {
      offset: 0,
      length: 4,
    });
    await byText("code", text, panel).waitForDisplayed();
    assert.equal(body.bytesBase64, contents);
  }

  assert.equal(peer.received(), 0);
  const initial = await list(true);
  assert.deepEqual(
    initial.entries.map(({ name }) => name),
    ["wave.bin"],
  );
  await read("wave.bin", original, "AAT/Cg==", "00 04 FF 0A");

  await mode("Create");
  await path.setValue(newFile);
  const picker = $(`${panel}//button[@aria-label='Select source file']`);
  const source = join(output, "device-source.bin");
  writeFileSync(source, upload, { flag: "wx" });
  const beforeSelection = peer.received();
  const waitForPickerReady = (returningFocus = false) =>
    browser.waitUntil(
      async () =>
        (await picker.getAttribute("aria-disabled")) !== "true" &&
        (!returningFocus || (await picker.isFocused())),
      {
        timeoutMsg: returningFocus
          ? "The source picker did not regain focus and become available after closing"
          : "The source picker did not become available after reading the device file",
      },
    );
  await waitForPickerReady();
  const cancel = await selectNativeFile(picker, "Cancel", "");
  await waitForPickerReady(true);
  await control("Create device file").waitForEnabled({ reverse: true });
  const opened = await selectNativeFile(picker, "Open", source);
  await waitForPickerReady(true);
  assert.equal(
    await inputWithin(panel, "Local source file").getValue(),
    "device-source.bin",
  );
  await byText("output", "4 B", panel).waitForDisplayed();
  await confirmIdle(true);
  assert.equal(opened.owner, cancel.owner);
  assert.equal(opened.applicationPid, cancel.applicationPid);
  assert.equal(cancel.returnedFocus, true);
  assert.equal(opened.returnedFocus, true);
  assert.equal(peer.received(), beforeSelection);
  const created = await submit(
    control("Create device file"),
    "create",
    newFile,
    upload,
  );
  assert.equal(created.status, "created");
  assert.equal(created.bytes, 4);
  await byText("*", "Created and verified 4 B.", panel).waitForDisplayed();

  await mode("Directory");
  const current = await list(true);
  assert.deepEqual(
    current.entries.map(({ name }) => name),
    ["new.bin", "wave.bin"],
  );
  await read("new.bin", newFile, "qwD+Bw==", "AB 00 FE 07");
  await mode("Directory");
  await list();
  const beforeDelete = peer.received();
  await click($(`${panel}//button[@aria-label='Delete new.bin']`));
  const confirm = `${dialog}[@aria-labelledby=//*[@data-slot='dialog-title' and normalize-space()='Delete device file']/@id]`;
  const confirmation = inputWithin(confirm, "Re-enter the device path");
  await confirmation.waitForDisplayed();
  await browser.waitUntil(() => confirmation.isFocused());
  const remove = byText("button", "Delete file", confirm);
  await confirmation.setValue(original);
  await remove.waitForEnabled({ reverse: true });
  await confirmation.setValue(newFile);
  await remove.waitForEnabled({ reverse: true });
  await click($(`${confirm}//*[@role='checkbox']`));
  assert.equal(peer.received(), beforeDelete);
  const deleted = await submit(remove, "delete", newFile);
  assert.equal(deleted.status, "deleted");
  await byText(
    "*",
    `Deleted ${newFile} and verified its absence.`,
    panel,
  ).waitForDisplayed();
  assert.deepEqual((await list(true)).entries, initial.entries);
  await control("wave.bin").waitForDisplayed();
  await control("new.bin").waitForDisplayed({ reverse: true });
  assert.deepEqual(
    receipts.map(({ action }) => action),
    peer.commands.map(({ action }) => action),
  );
  await browser.saveScreenshot(join(output, "device-files-desktop.png"));
  await browser.keys(Key.Escape);
  await $(dialog).waitForDisplayed({ reverse: true });
  await click($("button[aria-label='Close session']"));
  await $(
    "button[aria-label='Open " + tcpConnectionName + "']",
  ).waitForEnabled();
  return {
    receipts,
    commands: peer.commands,
    picker: { cancel, opened },
    sourceSha256: sha256(upload),
    selectionExtraTx: 0,
    confirmationExtraTx: 0,
  };
}

describe("native MicroPython device files", () => {
  it("installs the signed market package and exchanges real file bytes with the TCP device", async () => {
    assert.ok(isAbsolute(output));
    await ready();
    await language("en");
    const installed = await installFromMarket();
    const report = await withDeviceFilesPeer(async (peer) => {
      try {
        return await exerciseDeviceFiles(peer);
      } catch (error) {
        await browser
          .saveScreenshot(join(output, "device-files-before-peer-close.png"))
          .catch((cause) => {
            console.warn(
              "Could not record the open device session on failure",
              cause,
            );
          });
        throw error;
      }
    });
    writeFileSync(
      join(output, "device-files-desktop-receipt.json"),
      JSON.stringify(
        {
          candidate: process.env.GITHUB_SHA,
          platform: nativeFilePickerPlatform,
          installed,
          unapprovedPublisherBlocked: true,
          ...report,
        },
        null,
        2,
      ) + "\n",
      { flag: "wx" },
    );
  });
});
