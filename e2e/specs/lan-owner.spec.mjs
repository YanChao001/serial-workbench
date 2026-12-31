import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { $, browser } from "@wdio/globals";
import { Key } from "webdriverio";
import { language, navigate, openDeepLink, ready } from "../helpers.mjs";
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
  selected,
  sendDraft,
  sendParams,
  sibling,
  waitForEcho,
} from "./lan.mjs";
import { byText, button, click, dialogButton } from "./reference-plugin.mjs";
import { activateWindow, nativeValue } from "../settings.mjs";
import { openVirtual } from "./workbench.mjs";

async function chooseAccess(label) {
  await click($("#lan-session-0"));
  await click(byText("*[@role='option']", label));
}

async function checkSharingRevision(caller, session) {
  const main = await browser.getWindowHandle();
  // 会话到达后，同一对端的按钮会从已配对列表移到会话权限区。
  // 等候实际会话行，避免在布局切换时点到旧位置。
  async function editSession() {
    await click(
      $(
        "section[aria-label='Session permissions'] button[aria-label='Edit permissions for " +
          caller.hostId +
          "']",
      ),
    );
    await dialogButton("Change peer").waitForDisplayed();
    await byText(
      "bdi",
      caller.hostId,
      "//*[@role='dialog']",
    ).waitForDisplayed();
    await $("#lan-session-0").waitForEnabled();
  }
  const input = () => $("#lan-peer-info");
  const status = async (access) => {
    const result = await cli(ownerProfile, "lan", "status");
    assert.equal(result.listener.kind, "disabled");
    assert.equal(result.peers.length, 1);
    const [paired] = result.peers;
    assert.deepEqual(paired.peer, caller);
    assert.deepEqual(paired.shares, [{ target: session, access }]);
    return paired.version;
  };
  async function rejectStale(action, version) {
    await activateWindow(main, "main");
    await click(dialogButton(action));
    if (action === "Unpair") await click(dialogButton("Confirm unpair"));
    await input().waitForDisplayed();
    await browser.waitUntil(() => input().isFocused());
    assert.equal(await input().getValue(), "");
    await byText(
      "*[@role='status']",
      "The pairing or permissions changed. Check the peer and review sharing again.",
    ).waitForDisplayed();
    assert.deepEqual(await status("readOnly"), version);
    await editSession();
    assert.equal(await $("#lan-session-0").getText(), "View only");
    assert.equal(await dialogButton("Save sharing").isExisting(), false);
  }

  // 主窗口保留一份要求录制且允许写的草稿，副窗口先降为只读。
  const initial = await status("operate");
  await click(
    $("[role='dialog'] [role='checkbox'][aria-label^='Allow recording for']"),
  );
  await dialogButton("Save sharing").waitForDisplayed();
  await nativeValue("open_other_window");
  await browser.waitUntil(
    async () => (await browser.getWindowHandles()).length === 2,
  );
  const other = (await browser.getWindowHandles()).find((id) => id !== main);
  assert.ok(other);
  try {
    await browser.switchToWindow(other);
    await ready("secondary");
    await activateWindow(other, "secondary");
    assert.deepEqual(await liveSession(), session);
    await openDeepLink("/settings?focus=lanAccess");
    await click(button("Manage sharing"));
    await input().waitForDisplayed();
    await editSession();
    await browser.saveScreenshot(evidence("secondary-sharing.png"));
    await chooseAccess("View only");
    await click(dialogButton("Save sharing"));
    await dialogButton("Save sharing").waitForExist({ reverse: true });
    const reduced = await status("readOnly");
    assert.equal(reduced.pairingId, initial.pairingId);
    assert.notEqual(reduced.revision, initial.revision);
    await rejectStale("Save sharing", reduced);

    // 用同一个对端重新配对，确保旧窗口的解除操作不会作用到新配对。
    await activateWindow(other, "secondary");
    await click(dialogButton("Unpair"));
    await click(dialogButton("Confirm unpair"));
    await input().waitForDisplayed();
    await input().waitForEnabled();
    await input().setValue(JSON.stringify(caller));
    await chooseAccess("View only");
    await click(dialogButton("Trust and pair"));
    await dialogButton("Unpair").waitForDisplayed();
    await dialogButton("Unpair").waitForEnabled();
    const replaced = await status("readOnly");
    assert.notEqual(replaced.pairingId, reduced.pairingId);
    await rejectStale("Unpair", replaced);
    await activateWindow(other, "secondary");
    await browser.keys(Key.Escape);
    await $("[role=dialog]").waitForExist({ reverse: true });
  } catch (error) {
    // 先保留当前窗口。清理回到主窗口后，通用失败截图会丢失副窗口现场。
    await browser
      .saveScreenshot(evidence("sharing-failure.png"))
      .catch(() => {});
    throw error;
  } finally {
    await activateWindow(main, "main");
    await nativeValue("plugin:window|close", { label: "secondary" });
    await browser.waitUntil(
      async () => (await browser.getWindowHandles()).length === 1,
    );
  }
  await chooseAccess("View and operate");
  await click(dialogButton("Save sharing"));
  await dialogButton("Save sharing").waitForExist({ reverse: true });
  assert.deepEqual(await liveSession(), session);
  return status("operate");
}

/* global describe, it */
describe("LAN on the host that owns the serial port", () => {
  it("shares one live session and takes control back from just one LAN client", async () => {
    await ready();
    await language("en");
    await navigate("/");
    await openVirtual();
    const session = await liveSession();
    const ownerInstance = await discovery(ownerProfile);
    const callerInstance = await discovery(callerProfile);
    assert.equal(session.hostId, ownerInstance.hostId);
    assert.notEqual(ownerInstance.pid, callerInstance.pid);
    assert.notEqual(ownerInstance.hostId, callerInstance.hostId);
    const { localPeer: caller } = await cli(callerProfile, "lan", "status");
    assert.equal(caller.hostId, callerInstance.hostId);

    await openDeepLink("/settings?focus=lanAccess");
    await click(button("Manage sharing"));
    await $("#lan-peer-info").setValue(JSON.stringify(caller));
    await chooseAccess("View and operate");
    await click(dialogButton("Trust and pair"));
    await byText("*", "Paired with this computer").waitForDisplayed();
    const version = await checkSharingRevision(caller, session);
    await $("#lan-listen-address").setValue("127.0.0.1:0");
    await click(dialogButton("Allow LAN connections"));
    await dialogButton("Stop listening").waitForEnabled();
    const status = await cli(ownerProfile, "lan", "status");
    const owner = status.localPeer;
    const { address } = status.listener;
    assert.match(address, /^127\.0\.0\.1:[1-9]\d*$/);
    assert.deepEqual(status.peers, [
      {
        peer: caller,
        version,
        shares: [{ target: session, access: "operate" }],
      },
    ]);
    await browser.saveScreenshot(evidence("sharing.png"));
    await browser.keys(Key.Escape);
    const route = { hostId: owner.hostId, address };
    await cli(
      callerProfile,
      "lan",
      "--params-json",
      await paramsFile({ kind: "setShares", peer: owner, shares: [] }),
    );
    for (const clientId of [selected, sibling]) {
      const local = await connectAssistant(clientId);
      await local.stop();
      await cli(
        callerProfile,
        "authorize",
        "--params-json",
        await paramsFile({
          clientId,
          permissions: ["lan.connect"],
          targets: [
            { hostId: caller.hostId, kind: "swb:lan-peer", id: owner.hostId },
          ],
        }),
      );
    }
    await navigate("/");
    const assistants = [];
    try {
      const taken = await connectAssistant(selected, route);
      assistants.push(taken);
      const other = await connectAssistant(sibling, route);
      assistants.push(other);
      const send = (assistant, text) =>
        assistant.call("swb_session_x2E_tx", session, sendParams(text));
      const allowed = async (assistant) => {
        const checked = await assistant.call("swb_action_x2E_check", session, {
          actionId: "session.tx",
          params: sendParams("write permission probe"),
        });
        return checked.allowed;
      };
      assert.equal(await allowed(taken), true);
      const before = await send(taken, "LAN selected writer before takeover");
      await waitForEcho("LAN selected writer before takeover");
      await click($("button[aria-label='Activity']"));
      await click($("[role='combobox'][aria-label='AI client to follow']"));
      await click(byText("*[@role='option']", selected));
      await click(button("Take control of virtual:echo"));
      await byText(
        "*",
        "AI write access to this port was revoked.",
      ).waitForDisplayed();
      await browser.saveScreenshot(evidence("takeover.png"));
      assert.equal(await allowed(taken), false);
      await assert.rejects(
        send(taken, "LAN TX after write revocation"),
        (error) => error.code === -32601 || error.code === "PERMISSION_DENIED",
      );
      await taken.call("swb_session_x2E_get", session);
      assert.equal(await allowed(other), true);
      const after = await send(other, "LAN sibling after takeover");
      assert.notEqual(before.actorId, after.actorId);
      await waitForEcho("LAN sibling after takeover");
      await browser.keys(Key.Escape);
      await sendDraft().setValue("LAN owner after takeover");
      await click($("button[aria-label='Send']"));
      await waitForEcho("LAN owner after takeover");
      assert.deepEqual(await liveSession(), session);
      await writeFile(
        handoff,
        JSON.stringify({
          invitation: { ...owner, address },
          session,
          ownerInstance,
          callerInstance,
        }),
        { flag: "wx" },
      );
      await writeFile(
        evidence("receipt.json"),
        JSON.stringify(
          {
            ownerInstance,
            callerInstance,
            session,
            before: {
              operationId: before.operationId,
              actorId: before.actorId,
            },
            after: { operationId: after.operationId, actorId: after.actorId },
            staleSaveRejected: true,
            staleUnpairRejected: true,
            selectedWriterRevoked: true,
            selectedReaderKeptAccess: true,
            localEchoAfterTakeover: true,
          },
          null,
          2,
        ) + "\n",
      );
    } finally {
      for (const assistant of assistants) await assistant.stop();
    }
  });
});
