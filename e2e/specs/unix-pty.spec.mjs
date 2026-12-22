import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { $, browser } from "@wdio/globals";
import {
  checkGlobalSendRaw,
  deviceRawProbe,
  rawRxBytes,
} from "../global-send.mjs";
import { language, navigate, ready } from "../helpers.mjs";
import { sessionScopes } from "../session-scopes.mjs";
import { hostQuery, nativeValue } from "../settings.mjs";
import { assertPtyReleased, openPtyPeer } from "../unix-pty-peer.mjs";
import { byText, click, dialogButton } from "./reference-plugin.mjs";
import { openTool, sendDraft } from "./workbench.mjs";

const dialog = "//*[@role='dialog']";
const empty = () => byText("p", "No virtual serial pairs.", dialog);
const create = () => dialogButton("Create port pair");
const close = () => $("button[aria-label='Close session']");

async function showPairs() {
  await openTool("Devices");
  await click(dialogButton("Virtual ports"));
}

async function expectNoSession() {
  const scopes = await hostQuery("state.scopes", "host");
  assert.equal(scopes.kind, "scopes");
  assert.equal(sessionScopes(scopes.value.scopes).length, 0);
}

describe("Unix virtual serial ports", () => {
  it("selects the second endpoint, keeps a busy pair alive and releases both paths after close", async () => {
    await ready();
    await language("en");
    await navigate("/");
    await $("button[aria-label='Workspace menu']").waitForDisplayed();
    const { generation, attachment } = await nativeValue("host_attachment");
    const pairs = async () =>
      (await nativeValue("host_list_virtual_serial_pairs", { generation }))
        .pairs;
    await showPairs();
    await empty().waitForDisplayed();
    assert.deepEqual(await pairs(), []);
    await expectNoSession();
    await click(create());
    await byText(
      "*[@role='status']",
      "Port pair created.",
      dialog,
    ).waitForDisplayed();
    const created = await pairs();
    assert.equal(created.length, 1);
    const [{ pairId, endpoints: paths, active }] = created;
    assert.equal(active, true);
    const shown = await browser.execute(() =>
      Array.from(
        document.querySelectorAll(
          '[role="dialog"] section[aria-label="Virtual ports"] li code',
        ),
        (node) => node.textContent,
      ),
    );
    assert.deepEqual(shown, paths);
    const peer = openPtyPeer(paths);
    const release = () =>
      $(`button[aria-label="Release the pair for ${paths[0]}"]`);
    const open = () => $(`button[aria-label="Open ${paths[1]}"]`);
    const request = Buffer.from("PTY-B_81");
    const reply = Buffer.from("PTY-A_972");
    try {
      const devices = await hostQuery("device.list", "host");
      assert.equal(devices.kind, "devices");
      const selected = devices.value.devices.filter(
        (device) =>
          device.hostId === attachment.hostId &&
          device.systemName === paths[1] &&
          device.fingerprint.transport === "pty" &&
          device.fingerprint.evidence === "topology" &&
          device.fingerprint.topologyPath === "swb-pty:" + pairId + ":1",
      );
      assert.equal(selected.length, 1);
      await click(
        $(`button[aria-label="Select ${paths[1]} in the connection bar"]`),
      );
      await $(dialog).waitForDisplayed({ reverse: true });
      await open().waitForEnabled();
      await browser.waitUntil(() =>
        browser.execute(() =>
          document.activeElement?.matches(".workbench-device-select"),
        ),
      );
      await expectNoSession();
      await click(open());
      await close().waitForEnabled();
      const { read } = await deviceRawProbe(selected[0].deviceId);
      await showPairs();
      await click(release());
      await byText(
        "*[@role='alert']",
        "Close the session using the port before releasing the pair.",
        dialog,
      ).waitForDisplayed();
      assert.deepEqual(await pairs(), created);
      await click($("[role=dialog] button[data-slot=dialog-close]"));
      await $(dialog).waitForDisplayed({ reverse: true });
      assert.deepEqual((await read()).events, []);
      const draft = sendDraft();
      await draft.waitForEnabled();
      await draft.setValue(request.toString());
      await click($(".workbench-send-button"));
      await peer.exchange(request, reply);
      await browser.waitUntil(
        async () => rawRxBytes(await read()).length >= reply.length,
      );
      checkGlobalSendRaw(await read(), request, reply);
      await browser.waitUntil(() =>
        browser.execute(
          (text) =>
            Array.from(
              document.querySelectorAll(
                '[data-direction="rx"] .workbench-payload',
              ),
              (node) => node.textContent,
            )
              .join("")
              .includes(text),
          reply.toString(),
        ),
      );
    } finally {
      peer.close();
    }
    await click(close());
    await open().waitForEnabled();
    await showPairs();
    await click(release());
    await byText(
      "*[@role='status']",
      "Port pair released.",
      dialog,
    ).waitForDisplayed();
    await empty().waitForDisplayed();
    assert.deepEqual(await pairs(), []);
    await assertPtyReleased(paths);
    await browser.waitUntil(async () => create().isFocused());
    writeFileSync(
      join(process.env.STARTER_E2E_UNIX_PTY_DIR, "native-unix-pty.json"),
      JSON.stringify(
        {
          candidate: process.env.GITHUB_SHA,
          platform: process.platform,
          architecture: process.arch,
          paths,
          selectedIndex: 1,
          requestHex: request.toString("hex"),
          replyHex: reply.toString("hex"),
          busyRejected: true,
          released: true,
        },
        null,
        2,
      ),
      { flag: "wx" },
    );
  });
});
