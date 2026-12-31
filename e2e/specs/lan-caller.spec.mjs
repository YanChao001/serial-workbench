import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { $, browser } from "@wdio/globals";
import { Key } from "webdriverio";
import { queryArgs } from "../cli-query.mjs";
import { language, navigate, ready } from "../helpers.mjs";
import { nativeValue } from "../settings.mjs";
import {
  callerProfile,
  cli,
  connectAssistant,
  discovery,
  evidence,
  handoff,
  liveSession,
  ownerProfile,
  paramsFile,
  sendDraft,
  sendParams,
  sibling,
  waitForEcho,
} from "./lan.mjs";
import {
  byText,
  click,
  dialogButton,
  selectWindowsFile,
} from "./reference-plugin.mjs";
import { openTool, openVirtual } from "./workbench.mjs";

async function connectionDialog() {
  await click($("button[aria-label='Workspace menu']"));
  await browser.keys(Key.ArrowDown);
  await click(byText("*[@role='menuitem']", "LAN connection"));
  return $("[role='dialog']");
}

async function sendFileWithNativePicker(session) {
  const button = $("button[aria-label='Send file']:has(svg.lucide-file-up)");
  const text = "LAN file from the caller desktop";
  const path = join(process.env.STARTER_E2E_DATA_ROOT, "发送样本.txt");
  await writeFile(path, text, { flag: "wx" });
  const metrics = queryArgs(
    "session.metrics",
    await paramsFile(session),
    await paramsFile({}),
  );
  async function readMetrics() {
    const { value } = await cli(ownerProfile, ...metrics);
    return value;
  }
  const before = await readMetrics();
  const cancelled = await selectWindowsFile(button, "Cancel", "");
  await button.waitForEnabled();
  const afterCancel = await readMetrics();
  assert.equal(afterCancel.txAcceptedBytes, before.txAcceptedBytes);
  assert.equal(afterCancel.txUnknownBytes, before.txUnknownBytes);
  const opened = await selectWindowsFile(button, "Open", path);
  assert.equal(opened.owner, cancelled.owner);
  async function expectSent(selected, baseline) {
    await waitForEcho(selected);
    const bytes = Buffer.byteLength(selected);
    const expected = BigInt(baseline.txAcceptedBytes) + BigInt(bytes);
    let afterSend = baseline;
    try {
      await browser.waitUntil(async () => {
        afterSend = await readMetrics();
        return BigInt(afterSend.txAcceptedBytes) >= expected;
      });
    } catch (cause) {
      const counters = JSON.stringify({
        before: baseline.txAcceptedBytes,
        after: afterSend.txAcceptedBytes,
        expected: expected.toString(),
        unknown: afterSend.txUnknownBytes,
      });
      throw new Error(
        `The owner did not settle the exact LAN file byte count: ${counters}`,
        { cause },
      );
    }
    assert.equal(afterSend.txAcceptedBytes, expected.toString());
    assert.equal(afterSend.txUnknownBytes, baseline.txUnknownBytes);
    return bytes;
  }
  const bytes = await expectSent(text, before);
  await browser.saveScreenshot(evidence("shared-file-sent.png"));

  const rangedPath = join(process.env.STARTER_E2E_DATA_ROOT, "选区样本.txt");
  const selected = "LAN-range-only";
  const prefix = "skip-";
  await writeFile(rangedPath, prefix + selected + "-skip", { flag: "wx" });
  const beforeRange = await readMetrics();
  await openTool("File transfer");
  const dialog = $("[role='dialog']");
  const panel = dialog.$("section[aria-label='File transfer options']");
  const chooseRange = await selectWindowsFile(
    panel.$("button[aria-label='Select source file']"),
    "Open",
    rangedPath,
  );
  await click(panel.$(".//*[@role='tab'][normalize-space()='Advanced']"));
  const field = (caption) =>
    panel.$(`.//label[span[normalize-space()='${caption}']]/input`);
  await field("Length (bytes)").setValue(String(Buffer.byteLength(selected)));
  await field("Byte offset").setValue(String(Buffer.byteLength(prefix)));
  await field("Chunk size (bytes)").setValue("32");
  await field("Bytes per second").setValue("240");
  const sample = panel.$("output[aria-label='Beginning of selected bytes']");
  const hex = Buffer.from(selected)
    .toString("hex")
    .toUpperCase()
    .match(/../g)
    .join(" ");
  await browser.waitUntil(async () => (await sample.getText()).includes(hex));
  const afterPreview = await readMetrics();
  assert.equal(afterPreview.txAcceptedBytes, beforeRange.txAcceptedBytes);
  assert.equal(afterPreview.txUnknownBytes, beforeRange.txUnknownBytes);
  await browser.saveScreenshot(evidence("shared-file-range.png"));
  await click(panel.$("button=Send file"));
  const rangeBytes = await expectSent(selected, beforeRange);
  await panel
    .$(".//summary/span[@role='status' and normalize-space()='Completed']")
    .waitForDisplayed();
  await click(dialog.$("button[data-slot='dialog-close']"));
  await byText(
    "*",
    "Unfinished work",
    "//*[@role='dialog']",
  ).waitForDisplayed();
  await click(dialogButton("Discard and continue"));
  await dialog.waitForExist({ reverse: true });
  assert.deepEqual(await liveSession(), session);
  const afterClose = await readMetrics();
  assert.equal(
    BigInt(afterClose.txAcceptedBytes),
    BigInt(beforeRange.txAcceptedBytes) + BigInt(rangeBytes),
  );
  assert.equal(afterClose.txUnknownBytes, beforeRange.txUnknownBytes);
  return {
    bytes,
    sessionId: session.sessionId,
    cancelled,
    opened,
    range: {
      bytes: rangeBytes,
      offset: Buffer.byteLength(prefix),
      picker: chooseRange,
      settingsDiscardedOnClose: true,
    },
  };
}

/* global describe, it */
describe("LAN on the desktop using the shared serial port", () => {
  it("opens the owner’s session, exchanges data, follows a named MCP client and returns to the local Host", async () => {
    const { invitation, session, ownerInstance, callerInstance } = JSON.parse(
      await readFile(handoff, "utf8"),
    );
    assert.deepEqual(await discovery(ownerProfile), ownerInstance);
    assert.deepEqual(await discovery(callerProfile), callerInstance);
    await ready();
    await language("en");
    await navigate("/");
    const local = await nativeValue("host_attachment");
    assert.equal(local.attachment.hostId, callerInstance.hostId);

    const connection = await connectionDialog();
    await connection
      .$("input[type='password']")
      .setValue(JSON.stringify(invitation));
    const address = connection.$("input[placeholder='192.168.1.8:8022']");
    await address.waitForDisplayed();
    assert.equal(await address.getValue(), invitation.address);
    await click(dialogButton("Connect"));
    await connection.waitForExist({ reverse: true });
    await openVirtual();
    const remote = await nativeValue("host_attachment");
    assert.equal(remote.attachment.hostId, ownerInstance.hostId);
    assert.equal(remote.attachment.instanceEpoch, ownerInstance.instanceEpoch);
    assert.notEqual(remote.generation, local.generation);
    assert.deepEqual(await liveSession(), session);

    await sendDraft().setValue("LAN from the caller desktop");
    await click($("button[aria-label='Send']"));
    await waitForEcho("LAN from the caller desktop");
    await $("button[aria-label='Send'][aria-busy='true']").waitForExist({
      reverse: true,
    });
    await browser.saveScreenshot(evidence("shared-workbench.png"));
    await sendDraft().setValue("");
    const nativeFileSend =
      process.env.SWB_E2E_WINDOWS_NATIVE_PICKERS === "1"
        ? await sendFileWithNativePicker(session)
        : undefined;

    const readOwnerSession = queryArgs(
      "session.get",
      await paramsFile(session),
      await paramsFile({}),
    );
    const assistant = await connectAssistant(sibling, invitation);
    let configured;
    const configuredAt = "19200";
    try {
      await assistant.call(
        "swb_session_x2E_tx",
        session,
        sendParams("LAN from the named assistant"),
      );
      await waitForEcho("LAN from the named assistant");
      const sessionBefore = await assistant.call(
        "swb_session_x2E_get",
        session,
      );
      await click($("button[aria-label='Activity']"));
      await click($("[role='combobox'][aria-label='AI client to follow']"));
      await click(byText("*[@role='option']", sibling));
      const activity = $("[role='dialog']");
      await click(activity.$("[data-slot='dialog-close']"));
      await activity.waitForExist({ reverse: true });

      const draft = sendDraft();
      await browser.execute(
        (id) => document.getElementById(id).focus(),
        await draft.getAttribute("id"),
      );
      configured = await assistant.call(
        "swb_session_x2E_configure",
        session,
        {
          requested: { ...sessionBefore.configuration, baudRate: configuredAt },
        },
        { expectedRevision: sessionBefore.revision },
      );
      const parameters = byText(
        "*",
        "Connection parameters",
        "//*[@role='dialog']",
      );
      await browser.waitUntil(
        async () => {
          const reply = await cli(ownerProfile, ...readOwnerSession);
          return reply.value.configuration.baudRate === configuredAt;
        },
        { timeoutMsg: "The remote Host did not apply the requested baud rate" },
      );
      assert.equal(await draft.isFocused(), true);
      assert.equal(await parameters.isDisplayed(), false);
      await browser.execute(() => {
        document.querySelector("button[aria-label='Activity']").focus();
      });
      await parameters.waitForDisplayed();
      const callerSession = await assistant.call(
        "swb_session_x2E_get",
        session,
      );
      assert.equal(callerSession.configuration.baudRate, configuredAt);
      await browser.saveScreenshot(
        evidence("follow-connection-parameters.png"),
      );
      const configuration = $("[role='dialog']");
      await click(configuration.$("[data-slot='dialog-close']"));
      await configuration.waitForExist({ reverse: true });
    } finally {
      await assistant.stop();
    }

    const retainedDraft = "Draft for the shared serial port";
    await sendDraft().setValue(retainedDraft);
    const returning = await connectionDialog();
    await click(dialogButton("Return to this computer"));
    await click(dialogButton("Save and continue"));
    await returning.waitForExist({ reverse: true });
    const returned = await nativeValue("host_attachment");
    assert.equal(returned.attachment.hostId, callerInstance.hostId);
    assert.equal(
      returned.attachment.instanceEpoch,
      callerInstance.instanceEpoch,
    );
    const localState = await nativeValue("client_state_read");
    assert.ok(Object.values(localState.state.drafts).includes(retainedDraft));
    assert.deepEqual(await discovery(ownerProfile), ownerInstance);
    const ownerSession = await cli(ownerProfile, ...readOwnerSession);
    assert.equal(ownerSession.value.sessionId, session.sessionId);
    assert.equal(ownerSession.value.sessionEpoch, session.sessionEpoch);
    assert.equal(ownerSession.value.state, "open");
    await writeFile(
      evidence("receipt.json"),
      JSON.stringify(
        {
          ownerInstance,
          callerInstance,
          session,
          ownerGeneration: remote.generation,
          callerGeneration: returned.generation,
          echoedFromDesktop: true,
          nativeFileSend,
          followedAssistantOperation: configured.operationId,
          baudRate: configuredAt,
          followedAfterLeavingDraft: true,
          draftSavedOnCaller: true,
          ownerSessionStayedOpen: true,
        },
        null,
        2,
      ) + "\n",
    );
  });
});
