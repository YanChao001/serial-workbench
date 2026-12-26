import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { basename, isAbsolute, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { $, $$, browser } from "@wdio/globals";
import { Key } from "webdriverio";
import { fileSha256 } from "../../scripts/artifact-lib.mjs";
import {
  kermitExample,
  kermitInit,
  kermitPacket,
  kermitQuotedExample,
  withFileTransferPeer,
} from "../file-transfer-peer.mjs";
import { language, navigate, ready, waitForSelectReturn } from "../helpers.mjs";
import { transferFileLocators } from "../transfer-file-locators.ts";
import { xmodemExample, receiveXmodem, sendXmodem } from "../xmodem-peer.mjs";
import {
  receiveYmodem,
  sendYmodem,
  startPartialYmodem,
} from "../ymodem-peer.mjs";
import { receiveZmodem, sendZmodem, zmodemRequest } from "../zmodem-peer.mjs";
import { zmodemInputDirectory } from "../zmodem-evidence.mjs";
import { hostQuery } from "../settings.mjs";
import {
  nativeFilePickerPlatform,
  selectNativeFile,
} from "./native-file-picker.mjs";
import { byText, click } from "./reference-plugin.mjs";
import {
  connectTcp,
  openTool,
  sendDraft,
  singleSessionReader,
  tcpConnectionName,
} from "./workbench.mjs";

const output = process.env.STARTER_E2E_FILE_TRANSFER_DIR;
const dialog = "//*[@role='dialog']";
const inside = (section, tag, label) => byText(tag, label, section);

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
  try {
    await browser.waitUntil(() => picker.isFocused(), {
      timeoutMsg: "The file picker did not restore focus to its trigger",
    });
  } catch (cause) {
    const focus = await browser.execute((button) => {
      const active = document.activeElement;
      return {
        documentFocused: document.hasFocus(),
        connected: button.isConnected,
        triggerActive: active === button,
        triggerDisabled: button.matches(":disabled"),
        activeTag: active?.tagName,
        activeRole: active?.getAttribute("role"),
        activeSlot: active?.getAttribute("data-slot"),
        sameDialog:
          active?.closest('[role="dialog"]') ===
          button.closest('[role="dialog"]'),
      };
    }, picker);
    throw new Error("Native picker focus: " + JSON.stringify(focus), { cause });
  }
}

async function chooseFile(picker, action, path, suggested) {
  await picker.waitForDisplayed();
  // Resolve the WebDriver element before handing the same button to native and DOM checks.
  const trigger = await picker;
  assert.ok(trigger.elementId, "Missing file picker trigger before activation");
  const receipt = await selectNativeFile(trigger, action, path, suggested);
  await waitForPickerFocus(trigger, receipt);
  return receipt;
}

async function chooseTransferFile(panel, kind, action, path, suggested) {
  const { button, field } = transferFileLocators[kind];
  const trigger = $(panel + button);
  await trigger.waitForDisplayed();
  await browser.waitUntil(
    async () => (await trigger.getAttribute("aria-disabled")) !== "true",
    { timeoutMsg: "File action remained unavailable: " + kind },
  );
  const receipt = await chooseFile(trigger, action, path, suggested);
  const expected = action === "Cancel" ? "" : basename(path);
  const input = $(panel + field);
  await input.waitForDisplayed();
  await browser.waitUntil(
    async () =>
      (await trigger.getAttribute("aria-disabled")) !== "true" &&
      (await input.getValue()) === expected,
    { timeoutMsg: "File selection did not settle: " + kind },
  );
  return receipt;
}

async function checkAscii(peer) {
  const panel = await panelFor("ASCII");
  const send = inside(panel, "button", "Send with ASCII");
  const text = join(output, "instrument.txt");
  writeFileSync(text, "A\r\nB\nCC", { flag: "wx" });
  await send.waitForEnabled({ reverse: true });
  const cancelled = await chooseTransferFile(panel, "source", "Cancel", "");
  await send.waitForEnabled({ reverse: true });
  const opened = await chooseTransferFile(panel, "source", "Open", text);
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

  const readSession = await singleSessionReader();
  const cancelDelay = 5000;
  await lineDelay.setValue(String(cancelDelay));
  const beforeCancel = peer.received();
  await click(send);
  const prefix = Buffer.from("A\r\n");
  assert.deepEqual(await peer.read(prefix.length), prefix);
  const active = await readSession();
  assert.equal(active.kind, "session");
  assert.equal(active.value.lease?.kind, "file_protocol");
  assert.equal(active.value.lease.state, "active");
  await click(inside(panel, "button", "Cancel"));
  await status(panel, "Stopped").waitForDisplayed();
  await send.waitForEnabled();
  const nextLineDue = peer.arrivalAt(beforeCancel) + cancelDelay;
  await delay(Math.max(0, nextLineDue + 100 - performance.now()));
  assert.deepEqual(peer.receivedSince(beforeCancel), prefix);
  await browser.saveScreenshot(join(output, "ascii-stop.png"));
  const released = await readSession();
  assert.equal(released.kind, "session");
  assert.equal(released.value.sessionId, active.value.sessionId);
  assert.equal(released.value.sessionEpoch, active.value.sessionEpoch);
  assert.equal(released.value.state, "open");
  assert.equal(released.value.txGate, "ready");
  if (released.value.lease) {
    assert.equal(released.value.lease.leaseId, active.value.lease.leaseId);
    assert.ok(["released", "expired"].includes(released.value.lease.state));
  }
  await browser.keys(Key.Escape);
  await $(dialog).waitForDisplayed({ reverse: true });
  const manual = Buffer.from("RESUME");
  await (await sendDraft()).setValue(manual.toString());
  await click($("button[aria-label='Send']"));
  assert.deepEqual(await peer.read(manual.length), manual);
  await openTool("File transfer");
  assert.deepEqual(
    peer.receivedSince(beforeCancel),
    Buffer.concat([prefix, manual]),
  );
  return {
    leaseReturnedOnSameSession: true,
    manualHex: manual.toString("hex"),
    sendHex: expected.toString("hex"),
    lineSpacingMs: Math.round(spacing),
    cancelledPrefixHex: prefix.toString("hex"),
    peerConfirmed: false,
    picker: { cancelled, opened },
  };
}

async function receiveFromPeer(
  peer,
  path,
  name,
  bytes,
  quoted,
  duplicate = false,
) {
  const init = kermitPacket(0, "S", kermitInit);
  await peer.write(init.subarray(0, 3));
  await peer.write(init.subarray(3));
  await peer.expectPacket(0, "Y", kermitInit);
  await peer.write(kermitPacket(1, "F", name));
  await peer.expectPacket(1, "Y");
  const block = kermitPacket(2, "D", quoted);
  await peer.write(block);
  await peer.expectPacket(2, "Y");
  if (duplicate) {
    await peer.write(block);
    await peer.expectPacket(2, "Y");
  }
  assert.equal(existsSync(path), false);
  await peer.write(kermitPacket(3, "Z"));
  await peer.expectPacket(3, "Y");
  assert.deepEqual(readFileSync(path), bytes);
  await peer.write(kermitPacket(4, "B"));
  await peer.expectPacket(4, "Y");
}

async function waitForFileLease(readSession) {
  await browser.waitUntil(
    async () => {
      const session = await readSession();
      const lease = session.value.lease;
      return lease?.kind === "file_protocol" && lease.state === "active";
    },
    { timeoutMsg: "File transfer did not acquire the session" },
  );
}

async function checkYmodem(peer) {
  const panel = await panelFor("YMODEM");
  const readSession = await singleSessionReader();
  const add = inside(panel, "button", "Add file");
  const send = inside(panel, "button", "Send batch with YMODEM");
  const first = join(output, "xmodem-source.bin");
  const empty = join(output, "empty-source.bin");
  writeFileSync(empty, Buffer.alloc(0), { flag: "wx" });
  const before = peer.received();
  async function addSource(path, index, name) {
    const picker = await chooseFile(add, "Open", path);
    const field = $(panel + "//ol/li[" + index + "]//input");
    await field.waitForDisplayed();
    await browser.waitUntil(
      async () => (await field.getValue()) === basename(path),
    );
    await field.setValue(name);
    return picker;
  }
  const opened = await addSource(first, 1, "FIRST.BIN");
  const added = await addSource(empty, 2, "first.bin");
  await send.waitForEnabled({ reverse: true });
  await $(panel + "//ol/li[2]//input").setValue("EMPTY.BIN");
  await send.waitForEnabled();
  assert.equal(peer.received(), before);
  await click(send);
  await waitForFileLease(readSession);
  await receiveYmodem(peer);
  await send.waitForEnabled();
  await status(panel, "Completed files (2)").waitForDisplayed();
  const sentWireBytes = peer.received() - before;
  await click(inside(panel, "*[@role='radio']", "Receive"));
  const receive = inside(panel, "button", "Receive batch with YMODEM");
  await receive.waitForEnabled({ reverse: true });
  const directory = join(output, "ymodem-in");
  mkdirSync(directory);
  const folder = await chooseFile(
    $(panel + '//button[@aria-label="Choose save folder"]'),
    "Folder",
    directory,
  );
  await receive.waitForEnabled();
  const start = peer.received();
  assert.equal(start, before + sentWireBytes);
  await click(receive);
  await sendYmodem(peer, directory);
  await receive.waitForEnabled();
  await status(panel, "Completed files (2)").waitForDisplayed();
  const replyHex = peer.receivedSince(start).toString("hex");

  await click(receive);
  const partialStart = peer.received();
  await startPartialYmodem(peer, directory);
  const partialReplyHex = peer.receivedSince(partialStart).toString("hex");
  assert.ok(
    readdirSync(directory).some((name) => name.includes(".ymodem-pending-")),
  );
  await click(inside(panel, "button", "Cancel"));
  await status(panel, "Stopped").waitForDisplayed();
  await status(panel, "Saved files (1)").waitForDisplayed();
  await receive.waitForEnabled();
  assert.equal(existsSync(join(directory, "STOP.BIN")), false);
  assert.ok(
    !readdirSync(directory).some((name) => name.includes(".ymodem-pending-")),
  );
  assert.deepEqual(readFileSync(join(directory, "KEEP.BIN")), xmodemExample);
  await browser.saveScreenshot(join(output, "ymodem-cancel.png"));
  return {
    sentWireBytes,
    replyHex,
    partialReplyHex,
    picker: { opened, added, folder },
  };
}

async function checkXmodem(peer) {
  const panel = await panelFor("XMODEM");
  const readSession = await singleSessionReader();
  const send = inside(panel, "button", "Send with XMODEM");
  const source = join(output, "xmodem-source.bin");
  const target = join(output, "xmodem-target.bin");
  writeFileSync(source, xmodemExample, { flag: "wx" });
  const before = peer.received();
  const opened = await chooseTransferFile(panel, "source", "Open", source);
  await send.waitForEnabled();
  assert.equal(peer.received(), before);
  await click(send);
  await waitForFileLease(readSession);
  await receiveXmodem(peer);
  await send.waitForEnabled();
  await status(panel, "Completed ·").waitForDisplayed();
  const sentWireBytes = peer.received() - before;

  await click(inside(panel, "*[@role='radio']", "Receive"));
  const receive = inside(panel, "button", "Receive with XMODEM");
  await receive.waitForEnabled({ reverse: true });
  const saved = await chooseTransferFile(
    panel,
    "target",
    "Save",
    target,
    "received.bin",
  );
  const length = $(
    panel +
      "//input[@id=//label[normalize-space()='Expected bytes (optional)']/@for]",
  );
  await length.setValue("67108865");
  await receive.waitForEnabled({ reverse: true });
  await length.setValue(String(xmodemExample.length));
  await receive.waitForEnabled();
  assert.equal(existsSync(target), false);
  assert.equal(peer.received(), before + sentWireBytes);
  await click(receive);
  await sendXmodem(peer, target);
  await receive.waitForEnabled();
  await status(panel, "Completed ·").waitForDisplayed();
  return {
    sentWireBytes,
    replyHex: peer.receivedSince(before + sentWireBytes).toString("hex"),
    sourceSha256: fileSha256(source),
    savedSha256: fileSha256(target),
    picker: { opened, saved },
  };
}

async function checkKermit(peer) {
  const panel = await panelFor("Kermit");
  const start = inside(panel, "button", "Send with Kermit");
  const source = join(output, "local.bin");
  writeFileSync(source, kermitExample, { flag: "wx" });
  const opened = await chooseTransferFile(panel, "source", "Open", source);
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
  const target = join(output, "selected.bin");
  const cancelled = await chooseTransferFile(panel, "target", "Cancel", "");
  await startReceive.waitForEnabled({ reverse: true });
  const saved = await chooseTransferFile(
    panel,
    "target",
    "Save",
    target,
    "received.bin",
  );
  assert.equal(cancelled.owner, saved.owner);
  assert.equal(existsSync(target), false);
  const receiveStart = peer.received();
  await click(startReceive);
  await inside(panel, "button", "Cancel").waitForEnabled();
  assert.equal(peer.received(), receiveStart, "Receive must wait for the peer");
  await receiveFromPeer(
    peer,
    target,
    "OTHER.BIN",
    kermitExample,
    kermitQuotedExample,
    true,
  );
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

async function chooseOperation(panel, label, excluded = []) {
  const trigger = $(
    panel +
      "//*[@role='combobox' and @aria-labelledby=//span[normalize-space()=" +
      JSON.stringify(label) +
      "]/@id]",
  );
  await click(trigger);
  const selected =
    "//*[@role='listbox']//*[@role='option' and @title" +
    excluded.map((id) => " and @title!=" + JSON.stringify(id)).join("") +
    "]";
  await $(selected).waitForDisplayed();
  const options = await $$(selected);
  assert.equal(options.length, 1, `Expected one new ${label} receipt`);
  const option = options[0];
  const id = await option.getAttribute("title");
  assert.ok(id);
  await click(option);
  await $("//*[@role='listbox']").waitForDisplayed({ reverse: true });
  return id;
}

async function getDeviceCopy(peer, fileName, bytes, quoted) {
  const panel = await panelFor("Kermit");
  await click(inside(panel, "*[@role='radio']", "Receive"));
  const path = join(output, fileName);
  const previous = peer.received();
  const picker = await chooseTransferFile(
    panel,
    "target",
    "Save",
    path,
    "received.bin",
  );
  await click(inside(panel, "button", "Receive with Kermit"));
  await inside(panel, "button", "Cancel").waitForEnabled();
  assert.equal(
    peer.received(),
    previous,
    "Preparing a device copy must not send bytes",
  );
  await receiveFromPeer(peer, path, "PORT.BIN", bytes, quoted);
  await status(panel, "Saved 6 B").waitForDisplayed();
  return { picker, sha256: fileSha256(path) };
}

async function expectReadbackDigests(panel, original, device) {
  const digests = panel + "//dl//dd/code";
  await $(digests).waitForDisplayed();
  const values = await $$(digests);
  assert.equal(values.length, 2);
  assert.equal(await values[0].getText(), original);
  assert.equal(await values[1].getText(), device);
}

async function checkReadback(peer, originalSha256) {
  let panel = await panelFor("Verify");
  const sendOperationId = await chooseOperation(panel, "Kermit send");
  const matchedOperationId = await chooseOperation(panel, "Device readback");
  const matchedText = "The readback matches the complete sent file.";
  const mismatchText = "The readback differs from the complete sent file.";
  const beforeMatch = peer.received();
  await click(inside(panel, "button", "Verify readback"));
  await status(panel, matchedText).waitForDisplayed();
  await expectReadbackDigests(panel, originalSha256, originalSha256);
  assert.equal(peer.received() - beforeMatch, 0);

  const different = Buffer.from(kermitExample);
  different[0] = 1;
  const mismatch = await getDeviceCopy(
    peer,
    "mismatch.bin",
    different,
    Buffer.from("#A#J###&&#@&#?"),
  );
  panel = await panelFor("Verify");
  assert.equal(await chooseOperation(panel, "Kermit send"), sendOperationId);
  const mismatchOperationId = await chooseOperation(panel, "Device readback", [
    matchedOperationId,
  ]);
  const beforeMismatch = peer.received();
  await click(inside(panel, "button", "Verify readback"));
  await status(panel, mismatchText).waitForDisplayed();
  await expectReadbackDigests(panel, originalSha256, mismatch.sha256);
  assert.notEqual(mismatch.sha256, originalSha256);
  assert.equal(peer.received() - beforeMismatch, 0);

  async function confirmRetry() {
    const retryToggle = $(
      panel +
        "//*[@role='checkbox' and @id=//label[normalize-space()='Retry once on mismatch']/@for]",
    );
    await retryToggle.waitForEnabled();
    assert.equal(await retryToggle.getAttribute("aria-checked"), "false");
    await click(retryToggle);
    const retry = inside(panel, "button", "Verify and allow one retry");
    await retry.waitForEnabled({ reverse: true });
    await $(
      panel +
        "//input[@id=//label[normalize-space()='Exact peer file name']/@for]",
    ).setValue("PORT.BIN");
    await retry.waitForEnabled();
    return retry;
  }
  const retry = await confirmRetry();
  assert.equal(
    peer.received() - beforeMismatch,
    0,
    "Editing the overwrite form must not write",
  );
  await click(retry);
  for (const [sequence, kind, data] of [
    [0, "S", kermitInit],
    [1, "F", "PORT.BIN"],
    [2, "D", kermitQuotedExample],
    [3, "Z", ""],
    [4, "B", ""],
  ]) {
    await peer.expectPacket(sequence, kind, data);
    if (kind === "B")
      await inside(panel, "button", "Cancel").waitForDisplayed();
    await peer.write(
      kermitPacket(sequence, "Y", kind === "S" ? kermitInit : ""),
    );
  }
  await status(
    panel,
    "The peer acknowledged the 6 B retry.",
  ).waitForDisplayed();
  const afterRetry = peer.received();
  await click(await confirmRetry());
  await status(
    panel,
    "The readback is no longer the latest confirmed exchange.",
  ).waitForDisplayed();
  assert.equal(peer.received() - afterRetry, 0);

  const fresh = await getDeviceCopy(
    peer,
    "fresh.bin",
    kermitExample,
    kermitQuotedExample,
  );
  panel = await panelFor("Verify");
  assert.equal(await chooseOperation(panel, "Kermit send"), sendOperationId);
  const freshOperationId = await chooseOperation(panel, "Device readback", [
    matchedOperationId,
    mismatchOperationId,
  ]);
  const beforeFresh = peer.received();
  await click(inside(panel, "button", "Verify readback"));
  await status(panel, matchedText).waitForDisplayed();
  await expectReadbackDigests(panel, originalSha256, fresh.sha256);
  assert.equal(fresh.sha256, originalSha256);
  assert.equal(peer.received() - beforeFresh, 0);
  await browser.saveScreenshot(join(output, "kermit-readback.png"));
  return {
    sendOperationId,
    readbackOperationIds: [
      matchedOperationId,
      mismatchOperationId,
      freshOperationId,
    ],
    originalSha256,
    mismatchSha256: mismatch.sha256,
    freshSha256: fresh.sha256,
    retryHex: kermitExample.toString("hex"),
    verifyExtraTxBytes: 0,
    staleRetryExtraTxBytes: 0,
    picker: { mismatch: mismatch.picker, fresh: fresh.picker },
  };
}

async function openTransferSession(peer) {
  await ready();
  await language("en");
  await navigate("/");
  await connectTcp(peer.port);
  await peer.connected();
  await openTool("File transfer");
}

async function closeTransferSession() {
  await browser.keys(Key.Escape);
  await $(dialog).waitForDisplayed({ reverse: true });
  await click($("button[aria-label='Close session']"));
  await $(
    "button[aria-label='Open " + tcpConnectionName + "']",
  ).waitForEnabled();
}

async function checkZmodem(peer) {
  const panel = await panelFor("ZMODEM");
  const readSession = await singleSessionReader();
  const inputs = zmodemInputDirectory(output, nativeFilePickerPlatform);
  if (inputs !== output) mkdirSync(inputs);
  const source = join(inputs, "zmodem-source.bin");
  const prefix = join(inputs, "zmodem-prefix.bin");
  writeFileSync(source, xmodemExample, { flag: "wx" });
  writeFileSync(prefix, xmodemExample.subarray(0, 512), { flag: "wx" });
  const opened = await chooseTransferFile(panel, "source", "Open", source);
  const name = $(
    panel + "//label[./span[normalize-space()='Name on peer']]//input",
  );
  await name.setValue("payload.bin");
  const send = inside(panel, "button", "Send with ZMODEM");
  await send.waitForEnabled();
  assert.equal(peer.received(), 0);
  await click(send);
  await receiveZmodem(peer);
  await send.waitForEnabled();
  const resumed = "Resumed at byte 512";
  await status(panel, resumed).waitForDisplayed();
  const sentWireBytes = peer.received();

  await click(inside(panel, "*[@role='radio']", "Receive"));
  const receive = inside(panel, "button", "Receive with ZMODEM");
  const arm = inside(panel, "button", "Wait for peer");
  await arm.waitForEnabled({ reverse: true });
  const partial = await chooseTransferFile(panel, "prefix", "Open", prefix);
  const picker = { opened, partial };
  const replies = {};
  let operationId;
  for (const mode of ["resume", "restart", "auto"]) {
    const before = peer.received();
    if (mode === "auto") {
      await click(inside(panel, "button", "Remove partial file"));
      await $(panel + transferFileLocators.prefix.field).waitForDisplayed();
      assert.equal(
        await $(panel + transferFileLocators.prefix.field).getValue(),
        "",
      );
    }
    const target = join(output, "zmodem-" + mode + ".bin");
    picker[mode] = await chooseTransferFile(
      panel,
      "target",
      "Save",
      target,
      "received.bin",
    );
    assert.equal(existsSync(target), false);
    assert.equal(peer.received(), before);
    if (mode === "auto") {
      await click(arm);
      await status(panel, "Waiting for the peer to start").waitForDisplayed();
      const session = await readSession();
      assert.equal(session.value.txGate, "ready");
      assert.notEqual(session.value.lease?.state, "active");
      const snapshot = await hostQuery("state.snapshot", "host", undefined, {
        scopeId: "host.operations",
      });
      const waiting = snapshot.value.state.items.filter(
        (item) =>
          item.actionId === "swb.builtin.file-protocol.zmodem-arm-receive" &&
          item.target.sessionId === session.value.sessionId &&
          item.target.sessionEpoch === session.value.sessionEpoch &&
          ["running", "queued"].includes(item.state),
      );
      assert.equal(waiting.length, 1);
      operationId = waiting[0].operationId;
      assert.equal(peer.received(), before);
    } else {
      await click(receive);
    }
    await sendZmodem(peer, target, mode);
    await receive.waitForEnabled();
    await status(
      panel,
      mode === "resume" ? resumed : "Completed ·",
    ).waitForDisplayed();
    assert.deepEqual(readFileSync(prefix), xmodemExample.subarray(0, 512));
    replies[mode] = peer.received() - before;
  }
  const detail = await hostQuery("operation.get", "host", undefined, {
    operationId,
  });
  assert.equal(detail.kind, "operation");
  const settled = detail.value.operation;
  assert.equal(settled.operationId, operationId);
  assert.equal(settled.state, "succeeded");
  assert.equal(settled.rootOperationId, operationId);
  const atCompletion = peer.received();
  await peer.write(zmodemRequest);
  await delay(300);
  assert.equal(peer.received(), atCompletion);
  return { sentWireBytes, replies, operationId, picker };
}

describe("native file transfers and readback", () => {
  it("uses the real file picker and exchanges files with an independent TCP peer", async () => {
    assert.ok(isAbsolute(output));
    const report = await withFileTransferPeer(async (peer) => {
      await openTransferSession(peer);
      const ascii = await checkAscii(peer);
      const kermit = await checkKermit(peer);
      const readback = await checkReadback(peer, kermit.sourceSha256);
      const xmodem = await checkXmodem(peer);
      const ymodem = await checkYmodem(peer);
      await closeTransferSession();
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
      return {
        ascii,
        kermit,
        readback,
        xmodem,
        ymodem,
        archiveSha256: fileProtocol.archiveSha256,
      };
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

  it("cancels and saves the bundled simulator and Arduino sketch from session templates", async () => {
    assert.ok(isAbsolute(output));
    await ready();
    await language("en");
    await navigate("/");
    await openTool("Session templates");
    const templateSelector =
      dialog +
      "//button[@id=//label[normalize-space()='Session template']/@for]";
    await $(templateSelector).waitForDisplayed();
    const template = await $(templateSelector);
    await click(template);
    await click(byText("*[@role='option']", "Arduino sample"));
    await waitForSelectReturn(template);
    const simulator = await inside(dialog, "button", "Save simulator");
    const sketch = await inside(dialog, "button", "Save Arduino sketch");
    const peerPath = join(output, "swb-example-peer.mjs");
    const sketchPath = join(output, "SwbExample.ino");
    const saved = () =>
      inside(dialog, "*[@role='status']", "Example file saved.");
    const idle = () =>
      browser.waitUntil(
        async () =>
          (await simulator.getAttribute("aria-disabled")) !== "true" &&
          (await sketch.getAttribute("aria-disabled")) !== "true",
        { timeoutMsg: "Example export remained busy after the picker closed" },
      );
    assert.ok(!existsSync(peerPath) && !existsSync(sketchPath));
    const cancel = await chooseFile(simulator, "Cancel", "");
    await idle();
    assert.ok(!existsSync(peerPath) && !existsSync(sketchPath));
    assert.equal(await saved().isExisting(), false);
    const peer = await chooseFile(
      simulator,
      "Save",
      peerPath,
      basename(peerPath),
    );
    await idle();
    await saved().waitForDisplayed();
    assert.ok(existsSync(peerPath) && !existsSync(sketchPath));
    const sketchSave = await chooseFile(
      sketch,
      "Save",
      sketchPath,
      basename(sketchPath),
    );
    await idle();
    await saved().waitForDisplayed();
    assert.ok(existsSync(sketchPath));
    await browser.keys(Key.Escape);
    await $(dialog).waitForDisplayed({ reverse: true });
    writeFileSync(
      join(output, "example-export-receipt.json"),
      JSON.stringify(
        {
          candidate: process.env.GITHUB_SHA,
          platform: nativeFilePickerPlatform,
          cancelledWithoutWrite: true,
          picker: { cancel, peer, sketch: sketchSave },
        },
        null,
        2,
      ) + "\n",
      { flag: "wx" },
    );
  });

  it("resumes ZMODEM in both directions, restarts and accepts one automatic transfer", async () => {
    assert.ok(isAbsolute(output));
    const report = await withFileTransferPeer(async (peer) => {
      await openTransferSession(peer);
      const result = await checkZmodem(peer);
      await closeTransferSession();
      return result;
    });
    writeFileSync(
      join(output, "zmodem-receipt.json"),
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
