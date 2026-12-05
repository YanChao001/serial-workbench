import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { browser, $ } from "@wdio/globals";
import { ready } from "../helpers.mjs";
import { hostQuery, nativeValue } from "../settings.mjs";
import { readCrashObservations } from "../session-crash.mjs";
import { byText, click } from "./reference-plugin.mjs";

describe("Crash recovery on the real desktop", () => {
  it("shows verified history on first open of the interrupted profile without writing", async () => {
    const artifacts = process.env.STARTER_E2E_SESSION_CRASH_DIR;
    const profile = join(
      process.env.STARTER_E2E_DATA_ROOT,
      "crash-input",
      "profile",
    );
    assert.equal(process.env.SWB_PROFILE, profile);
    const seed = JSON.parse(
      readFileSync(join(artifacts, "crash-seed.json"), "utf8"),
    );
    assert.equal(seed.before.oldState, "running");
    assert.equal(seed.before.oldChildren, "0");
    assert.ok(
      seed.before.effects.some(({ action }) => action === "device.open"),
    );
    assert.ok(
      seed.before.effects.some(({ action }) => action === "session.tx"),
    );
    assert.deepEqual(seed.before.files, seed.capture.originalFiles);
    const { workspaceId, workspaceRevision, workspaceName, reference } =
      seed.capture;
    assert.equal(workspaceId, "default");
    await ready();
    const { attachment } = await nativeValue("host_attachment");
    assert.equal(attachment.hostId, seed.hostId);
    assert.equal(attachment.clientId, "desktop");
    assert.equal(attachment.actorId, seed.desktopActor);
    assert.equal(
      BigInt(attachment.instanceEpoch),
      BigInt(seed.oldInstanceEpoch) + 1n,
    );
    const workspace = await hostQuery(
      "workspace.read",
      "workspace",
      workspaceId,
    );
    assert.equal(workspace.kind, "workspace");
    assert.equal(workspace.value.document.revision, workspaceRevision);
    assert.equal(workspace.value.document.value.name, workspaceName);
    assert.deepEqual(workspace.value.document.value.captures, [reference]);

    const locale = await browser.execute(() => document.documentElement.lang);
    const zh = locale.startsWith("zh");
    const recording = zh ? "录制" : "Recording";
    const tabName = `${recording} 1 · ${zh ? "只读" : "Read only"}`;
    await click(byText("*[@role='tab']", tabName));
    const incomplete = zh ? "录制未完成" : "Recording incomplete";
    await browser.waitUntil(
      () =>
        browser.execute(
          ({ recording, incomplete }) => {
            const visible = (element) =>
              element.getClientRects().length > 0 &&
              getComputedStyle(element).visibility === "visible";
            const panel = document.querySelector(
              `section[aria-label="${recording}"]`,
            );
            if (
              !panel ||
              !Array.from(panel.querySelectorAll("[role=status]")).some(
                (status) =>
                  status.textContent?.trim() === incomplete && visible(status),
              )
            )
              return false;
            const hex = Array.from(
              panel.querySelectorAll("button[role=radio]"),
            ).find(
              (radio) =>
                radio.textContent?.trim() === "HEX" &&
                visible(radio) &&
                !radio.disabled,
            );
            if (!hex) return false;
            if (hex.getAttribute("aria-checked") !== "true") hex.click();
            return true;
          },
          { recording, incomplete },
        ),
      {
        timeoutMsg:
          "The incomplete read-only recording did not show its HEX control",
      },
    );
    const expected = Buffer.from(seed.capture.rxBase64, "base64")
      .toString("hex")
      .toUpperCase();
    let rxHex;
    await browser.waitUntil(
      async () => {
        rxHex = await browser.execute(
          (label) =>
            Array.from(
              document.querySelectorAll(
                `section[aria-label="${label}"] [data-direction="rx"] [data-hex-source]`,
              ),
              (cell) => cell.textContent,
            )
              .join("")
              .replace(/\s+/g, ""),
          recording,
        );
        return rxHex === expected;
      },
      {
        timeoutMsg:
          "The workbench did not display the verified original RX bytes",
      },
    );
    const send = $(`button[aria-label="${zh ? "发送" : "Send"}"]`);
    await send.waitForDisplayed();
    assert.equal(await send.isEnabled(), false);
    const afterWindow = Date.parse(seed.oldDue) + 3000;
    assert.ok(Number.isFinite(afterWindow));
    await browser.waitUntil(() => Date.now() >= afterWindow, {
      timeout: 35000,
    });

    const after = readCrashObservations(profile, seed);
    assert.equal(after.oldState, "unknown");
    assert.equal(after.oldChildren, "0");
    assert.deepEqual(after.effects, seed.before.effects);
    assert.deepEqual(after.files, seed.capture.originalFiles);
    await browser.saveScreenshot(
      join(artifacts, "recovered-native-workbench.png"),
    );
    writeFileSync(
      join(artifacts, "native-session-crash.json"),
      JSON.stringify(
        {
          candidate: process.env.GITHUB_SHA ?? null,
          hostId: attachment.hostId,
          oldInstanceEpoch: seed.oldInstanceEpoch,
          newInstanceEpoch: attachment.instanceEpoch,
          workspaceId,
          workspaceRevision,
          captureId: reference.id,
          verifiedPrefix: seed.capture.verifiedPrefix,
          rxHex,
          checkedAt: new Date().toISOString(),
          oldState: after.oldState,
          oldChildren: after.oldChildren,
          newDeviceEffects: [],
          originalFiles: after.files,
        },
        null,
        2,
      ),
      { flag: "wx" },
    );
  });
});
