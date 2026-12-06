import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, isAbsolute, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { $, browser } from "@wdio/globals";
import { Key } from "webdriverio";
import { fileSha256 } from "../../scripts/artifact-lib.mjs";
import {
  kermitExample,
  kermitInit,
  kermitPacket,
  kermitQuotedExample,
  withFileTransferPeer,
} from "../file-transfer-peer.mjs";
import { language, navigate, ready } from "../helpers.mjs";
import { hostQuery } from "../settings.mjs";
import {
  nativeFilePickerPlatform,
  selectNativeFile,
} from "./native-file-picker.mjs";
import { byText, click } from "./reference-plugin.mjs";
import { openTool } from "./workbench.mjs";

const output = process.env.STARTER_E2E_FILE_TRANSFER_DIR;
const tcpProvider = "swb.builtin.tcp.transport";
const dialog = "//*[@role='dialog']";
const inside = (section, tag, label) => byText(tag, label, section);

async function connectTcp(port) {
  const picker = $(".workbench-device-select");
  await click(picker);
  await click(byText("*[@role='option']", tcpProvider));
  await click($("button[aria-label='Open " + tcpProvider + "']"));
  await byText(
    "*[@data-slot='dialog-title']",
    "TCP connection",
    dialog,
  ).waitForDisplayed();
  const portField = $(
    dialog + "//input[@id=//label[normalize-space()='Port']/@for]",
  );
  await portField.waitForDisplayed();
  await portField.setValue(String(port));
  await click(inside(dialog, "button", "Connect"));
  await $(dialog).waitForDisplayed({ reverse: true });
  await $("button[aria-label='Close session']").waitForEnabled();
}

async function panelFor(name) {
  const tab = inside(dialog, "*[@role='tab']", name);
  await click(tab);
  const id = await tab.getAttribute("aria-controls");
  assert.ok(id);
  const panel = "//*[@role='tabpanel' and @id=" + JSON.stringify(id) + "]";
  await $(panel).waitForDisplayed();
  return panel;
}

function status(panel, text) {
  return $(
    panel +
      "//*[@role='status' and contains(normalize-space(), " +
      JSON.stringify(text) +
      ")]",
  );
}

async function waitForPickerFocus(picker, receipt) {
  assert.equal(receipt.returnedFocus, true);
  assert.equal(receipt.openedNext, false);
  await browser.waitUntil(() => picker.isFocused(), {
    timeoutMsg: "The file picker did not restore focus to its trigger",
  });
}

async function chooseFile(picker, action, path, suggested) {
  await picker.waitForDisplayed();
  const receipt = await selectNativeFile(picker, action, path, suggested);
  await waitForPickerFocus(picker, receipt);
  return receipt;
}

async function checkAscii(peer) {
  const panel = await panelFor("ASCII");
  const send = inside(panel, "button", "Send with ASCII");
  const picker = inside(panel, "button", "Select source file");
  const text = join(output, "instrument.txt");
  writeFileSync(text, "A\r\nB\nCC", { flag: "wx" });
  await send.waitForEnabled({ reverse: true });
  const cancelled = await chooseFile(picker, "Cancel", "");
  await send.waitForEnabled({ reverse: true });
  const opened = await chooseFile(picker, "Open", text);
  await inside(panel, "span", basename(text)).waitForDisplayed();
  assert.equal(opened.owner, cancelled.owner);
  const lineDelay = $(
    panel + "//input[@id=//label[normalize-space()='Between lines (ms)']/@for]",
  );
  await lineDelay.setValue("320");
  await click($(panel + "//*[@role='combobox']"));
  await click(byText("*[@role='option']", "CRLF"));
  await inside(
    panel,
    "p",
    "Prepare the peer to receive 7-bit ASCII text. This mode provides no peer confirmation.",
  ).waitForDisplayed();
  const start = peer.received();
  assert.equal(start, 0, "Choosing a file and settings must not send bytes");
  await click(send);
  const expected = Buffer.from("A\r\nB\r\nCC");
  assert.deepEqual(await peer.read(expected.length), expected);
  const spacing = peer.arrivalAt(start + 3) - peer.arrivalAt(start);
  assert.ok(
    spacing >= 280,
    "The peer did not observe the configured line delay",
  );
  await status(
    panel,
    "Host accepted 8 B · Peer unconfirmed",
  ).waitForDisplayed();
  assert.deepEqual(peer.receivedSince(start), expected);

  const cancelDelay = 5000;
  await lineDelay.setValue(String(cancelDelay));
  const beforeCancel = peer.received();
  await click(send);
  const prefix = Buffer.from("A\r\n");
  assert.deepEqual(await peer.read(prefix.length), prefix);
  await click(inside(panel, "button", "Cancel"));
  await status(panel, "Stopped").waitForDisplayed();
  await send.waitForEnabled();
  const nextLineDue = peer.arrivalAt(beforeCancel) + cancelDelay;
  await delay(Math.max(0, nextLineDue + 100 - performance.now()));
  assert.deepEqual(peer.receivedSince(beforeCancel), prefix);
  await browser.saveScreenshot(join(output, "ascii-stop.png"));
  return {
    sendHex: expected.toString("hex"),
    lineSpacingMs: Math.round(spacing),
    cancelledPrefixHex: prefix.toString("hex"),
    peerConfirmed: false,
    picker: { cancelled, opened },
  };
}

async function checkKermit(peer) {
  const panel = await panelFor("Kermit");
  const start = inside(panel, "button", "Send with Kermit");
  const source = join(output, "local.bin");
  writeFileSync(source, kermitExample, { flag: "wx" });
  const opened = await chooseFile(
    inside(panel, "button", "Select source file"),
    "Open",
    source,
  );
  const name = $(
    panel + "//label[./span[normalize-space()='Name on peer']]//input",
  );
  await name.waitForDisplayed();
  const previous = peer.received();
  await name.setValue("PORT.BIN");
  await start.waitForEnabled();
  assert.equal(peer.received(), previous);
  await click(start);
  await peer.expectPacket(0, "S", kermitInit);
  await peer.write(kermitPacket(0, "Y", kermitInit));
  await peer.expectPacket(1, "F", "PORT.BIN");
  await peer.write(kermitPacket(1, "Y"));
  await peer.expectPacket(2, "D", kermitQuotedExample);
  await peer.write(kermitPacket(2, "N"));
  await peer.expectPacket(2, "D", kermitQuotedExample);
  await peer.write(kermitPacket(2, "Y"));
  await peer.expectPacket(3, "Z");
  await peer.write(kermitPacket(3, "Y"));
  await peer.expectPacket(4, "B");
  assert.equal(await start.isEnabled(), false);
  await peer.write(kermitPacket(4, "Y"));
  await status(panel, "Peer confirmed 6 B").waitForDisplayed();

  await click(inside(panel, "*[@role='radio']", "Receive"));
  const startReceive = inside(panel, "button", "Receive with Kermit");
  await startReceive.waitForEnabled({ reverse: true });
  const picker = inside(panel, "button", "Choose save location");
  const target = join(output, "selected.bin");
  const cancelled = await chooseFile(picker, "Cancel", "");
  await startReceive.waitForEnabled({ reverse: true });
  const saved = await chooseFile(picker, "Save", target, "received.bin");
  assert.equal(cancelled.owner, saved.owner);
  await inside(panel, "span", basename(target)).waitForDisplayed();
  assert.equal(existsSync(target), false);
  const receiveStart = peer.received();
  await click(startReceive);
  await inside(panel, "button", "Cancel").waitForEnabled();
  assert.equal(peer.received(), receiveStart, "Receive must wait for the peer");
  const init = kermitPacket(0, "S", kermitInit);
  await peer.write(init.subarray(0, 3));
  await peer.write(init.subarray(3));
  await peer.expectPacket(0, "Y", kermitInit);
  await peer.write(kermitPacket(1, "F", "OTHER.BIN"));
  await peer.expectPacket(1, "Y");
  const block = kermitPacket(2, "D", kermitQuotedExample);
  await peer.write(block);
  await peer.expectPacket(2, "Y");
  await peer.write(block);
  await peer.expectPacket(2, "Y");
  assert.equal(existsSync(target), false);
  await peer.write(kermitPacket(3, "Z"));
  await peer.expectPacket(3, "Y");
  assert.deepEqual(readFileSync(target), kermitExample);
  await peer.write(kermitPacket(4, "B"));
  await peer.expectPacket(4, "Y");
  await status(panel, "Saved 6 B").waitForDisplayed();
  assert.equal(existsSync(join(output, "OTHER.BIN")), false);
  await browser.saveScreenshot(join(output, "kermit-receive.png"));
  return {
    sourceSha256: fileSha256(source),
    savedSha256: fileSha256(target),
    sourceNameOnPeer: "PORT.BIN",
    peerFileName: "OTHER.BIN",
    receivedHex: kermitExample.toString("hex"),
    retryAcknowledged: true,
    peerConfirmed: true,
    duplicateNotSaved: true,
    publishedBeforeEnd: true,
    picker: { opened, cancelled, saved },
  };
}

describe("native ASCII and Kermit file transfers", () => {
  it("uses the real file picker and exchanges files with an independent TCP peer", async () => {
    assert.ok(isAbsolute(output));
    const report = await withFileTransferPeer(async (peer) => {
      await ready();
      await language("en");
      await navigate("/");
      await connectTcp(peer.port);
      await peer.connected();
      await openTool("File transfer");
      const ascii = await checkAscii(peer);
      const kermit = await checkKermit(peer);
      await browser.keys(Key.Escape);
      await $(dialog).waitForDisplayed({ reverse: true });
      await click($("button[aria-label='Close session']"));
      await $("button[aria-label='Open " + tcpProvider + "']").waitForEnabled();
      const installed = await hostQuery(
        "node.packages.list",
        "host",
        undefined,
        {
          pageSize: "100",
        },
      );
      assert.equal(installed.kind, "node_packages");
      const fileProtocol = installed.value.packages.find(
        ({ id }) => id === "swb.builtin.file-protocol",
      );
      assert.ok(fileProtocol?.sourceVerified);
      assert.match(fileProtocol.archiveSha256, /^[a-f0-9]{64}$/);
      return { ascii, kermit, archiveSha256: fileProtocol.archiveSha256 };
    });
    writeFileSync(
      join(output, "file-transfer-receipt.json"),
      JSON.stringify(
        {
          candidate: process.env.GITHUB_SHA,
          platform: nativeFilePickerPlatform,
          ...report,
        },
        null,
        2,
      ) + "\n",
      { flag: "wx" },
    );
  });
});
