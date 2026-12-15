import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { browser, $ } from "@wdio/globals";
import { startDeviceTlsPeer } from "../device-tls-peer.mjs";
import {
  language,
  navigate,
  openDeepLink,
  openReportDialog,
  ready,
} from "../helpers.mjs";
import {
  nativeFilePickerPlatform,
  selectNativeFile,
} from "./native-file-picker.mjs";
import { byText, click, dialogButton } from "./reference-plugin.mjs";
import { saveDrafts } from "./workbench.mjs";
import clientCertificates from "../../scripts/test-fixtures/device-websocket-windows-client.json" with { type: "json" };

const directory = process.env.STARTER_E2E_DEVICE_TLS_DIR;
const open = () => $("button[aria-label='Open WebSocket device']");
const close = () => $("button[aria-label='Close session']");
const dialogPath =
  "//*[@role='dialog' and .//*[@data-slot='dialog-title' and normalize-space()='WebSocket device']]";
const dialog = () => $(dialogPath);
const field = (name) => $("form input[name='" + name + "']");
const connect = () => dialogButton("Connect");
const fingerprint = () => field("peerCertificateSha256");
const identity = () => field("clientCertificateSha256");

async function openParameters(peer, serverPin, clientPin) {
  await click(open());
  await dialog().waitForDisplayed();
  const url = field("url");
  await url.waitForDisplayed();
  await url.setValue(peer.url);
  await fingerprint().waitForDisplayed();
  await fingerprint().setValue(serverPin);
  await identity().waitForDisplayed();
  await identity().setValue(clientPin);
}

async function selectCa(path) {
  const choose = dialog().$("button[aria-label='Choose CA file']");
  const receipt = await selectNativeFile(choose, "Open", path);
  await dialogButton("Clear CA file").waitForDisplayed();
  await connect().waitForEnabled();
  return receipt;
}

async function expectConnectionRefused(peer, existingConnections) {
  await click(connect());
  await dialog().$("[role='alert']").waitForDisplayed();
  await connect().waitForEnabled();
  assert.equal(
    peer.connections.length,
    existingConnections,
    "The untrusted WSS connection must not upgrade",
  );
}

async function selectHex(panel) {
  const control = byText(
    "*[@role='radio']",
    "HEX",
    "//*[@data-panel-id='" + panel + "']",
  );
  await control.waitForEnabled();
  if ((await control.getAttribute("aria-checked")) !== "true")
    await click(control);
  assert.equal(await control.getAttribute("aria-checked"), "true");
}

async function exchange(peer, position, clientPin, hex) {
  await click(connect());
  await dialog().waitForDisplayed({ reverse: true });
  await close().waitForEnabled();
  await browser.waitUntil(() => peer.connections.length === position + 1, {
    timeoutMsg:
      "The independent WSS peer did not authenticate the expected connection",
  });
  const receipt = peer.connections[position];
  assert.equal(receipt.fingerprint, clientPin);
  await selectHex("terminal");
  await selectHex("send");
  const draft = $(".workbench-draft");
  await draft.waitForEnabled();
  await draft.setValue(hex.match(/../g).join(" "));
  await click($("button[aria-label='Send']"));
  await browser.waitUntil(() => receipt.received.length > 0, {
    timeoutMsg: "No binary frame reached the independent WSS peer",
  });
  await browser.waitUntil(
    () =>
      browser.execute((expected) => {
        const incoming = document.querySelectorAll(
          '.workbench-receive-frame [data-direction="rx"] [data-hex-byte-count]',
        );
        return Array.from(incoming).some(
          (item) =>
            Number(item.getAttribute("data-hex-byte-count")) * 2 ===
              expected.length &&
            item.textContent?.replace(/\s/g, "").toLowerCase() === expected,
        );
      }, hex),
    { timeoutMsg: "The native workbench did not render the echoed HEX bytes" },
  );
  await click(close());
  await open().waitForEnabled();
  await browser.waitUntil(() => receipt.closeCode !== null, {
    timeoutMsg: "The WSS peer has not observed its terminal close",
  });
  // The Host sends a WebSocket close with an empty status payload.
  assert.equal(receipt.closeCode, 1005);
  assert.deepEqual(receipt.received, [{ hex, binary: true }]);
  return { ...receipt, displayedHex: hex };
}

async function verifyDiagnostics() {
  const output = join(directory, "WSS diagnostics.json");
  await openDeepLink("/diagnostics");
  let preview;
  let control;
  async function focusControl(disclosure) {
    await browser.waitUntil(
      async () => {
        control = await browser.execute((details) => {
          const buttons = [
            ...document.querySelectorAll(
              "main button[data-testid='diagnostics-save']",
            ),
          ];
          // Settings also renders diagnostics and remains mounted while hidden.
          const visible = buttons.filter(
            (button) =>
              button.getClientRects().length > 0 &&
              getComputedStyle(button).visibility === "visible" &&
              !button.closest("[hidden], [inert], [aria-hidden='true']") &&
              button
                .closest(".studio-page")
                ?.querySelector(":scope > .studio-intro > h2")
                ?.textContent?.trim() === "Diagnostics & recovery",
          );
          const save = visible.length === 1 ? visible[0] : undefined;
          const button = details
            ? save
                ?.closest('[role="region"]')
                ?.querySelector("button[aria-haspopup='dialog']")
            : save;
          const disabled =
            button?.matches(":disabled, [aria-disabled='true']") ||
            save?.matches(":disabled, [aria-disabled='true']");
          if (button && !disabled) {
            button.focus({ preventScroll: true });
            if (!details && document.activeElement === button) {
              const activation = { clicks: 0, trusted: false };
              globalThis.__swbDiagnosticsSaveActivation = activation;
              button.addEventListener(
                "click",
                (event) => {
                  activation.clicks++;
                  activation.trusted = event.isTrusted;
                },
                { capture: true },
              );
            }
          }
          return {
            matches: visible.length,
            hiddenMatches: buttons.length - visible.length,
            disabled,
            focused: !!button && document.activeElement === button,
          };
        }, disclosure);
        return control.focused && !control.disabled;
      },
      {
        timeoutMsg: disclosure
          ? "The diagnostics report button did not receive focus"
          : "The current diagnostics Save button did not receive focus",
      },
    );
  }
  try {
    await focusControl(true);
    const dialog = await openReportDialog(
      await $("main button[aria-haspopup='dialog']:focus"),
    );
    try {
      preview = await browser.execute(
        (report) => report.textContent,
        dialog.report,
      );
      assert.ok(preview, "The diagnostics report is empty");
    } finally {
      await dialog.dismiss();
    }
    await focusControl(false);
  } finally {
    writeFileSync(
      join(directory, "diagnostics-save-ready.json"),
      JSON.stringify({ ...control, previewReady: Boolean(preview) }, null, 2) +
        "\n",
      { flag: "wx" },
    );
  }
  const save = await $("main button[data-testid='diagnostics-save']:focus");
  const suggested = "serial-workbench-diagnostics.json";
  try {
    let activation;
    const picker = await selectNativeFile(save, "Save", output, suggested, () =>
      save.click(),
    ).finally(async () => {
      activation = await browser
        .execute(() => globalThis.__swbDiagnosticsSaveActivation)
        .catch(() => null);
      if (activation) {
        writeFileSync(
          join(directory, "diagnostics-save-activation.json"),
          JSON.stringify(activation, null, 2) + "\n",
          { flag: "wx" },
        );
      }
    });
    assert.equal(
      activation?.clicks,
      1,
      "Diagnostics Save was not activated once",
    );
    await browser.waitUntil(() => existsSync(output));
    const payload = readFileSync(output);
    assert.deepEqual(payload, Buffer.from(preview, "utf8"));
    const report = JSON.parse(payload.toString("utf8"));
    assert.equal(report.formatVersion, "0.1");
    assert.equal(report.platform, nativeFilePickerPlatform);
    const text = payload.toString("utf8");
    for (const test of Object.values(clientCertificates.identities)) {
      assert.ok(
        !text.includes(test.pfx),
        "Client PFX bytes appeared in diagnostics",
      );
    }
    assert.doesNotMatch(
      text,
      /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----|loopback-test-only/,
    );
    return {
      picker,
      bytes: payload.length,
      sha256: createHash("sha256").update(payload).digest("hex"),
    };
  } finally {
    if (existsSync(output)) unlinkSync(output);
  }
}

describe(nativeFilePickerPlatform + " native system WSS", () => {
  it("imports a CA, verifies system identity and server rotation, and exports diagnostics", async function () {
    this.timeout(180_000);
    assert.ok(isAbsolute(directory ?? ""));
    const peer = await startDeviceTlsPeer();
    try {
      const path = join(directory, "WSS device CA.pem");
      writeFileSync(path, peer.ca, { flag: "wx" });
      await ready();
      await language("en");
      await navigate("/");
      await click($(".workbench-device-select"));
      await click(byText("*[@role='option']", "WebSocket device"));
      await openParameters(
        peer,
        peer.serverPins.current,
        peer.identityPins.p256,
      );
      await expectConnectionRefused(peer, 0);
      const firstPicker = await selectCa(path);
      const first = await exchange(peer, 0, peer.identityPins.p256, "00ff");

      peer.useServerCertificate("replacement");
      await openParameters(
        peer,
        [peer.serverPins.current, peer.serverPins.replacement].join(", "),
        peer.identityPins.p384,
      );
      const overlapPicker = await selectCa(path);
      const withBothPins = await exchange(
        peer,
        1,
        peer.identityPins.p384,
        "fe23",
      );

      peer.useServerCertificate("current");
      await openParameters(
        peer,
        peer.serverPins.replacement,
        peer.identityPins.p384,
      );
      const replacementPicker = await selectCa(path);
      await expectConnectionRefused(peer, 2);
      assert.equal(await fingerprint().getValue(), peer.serverPins.replacement);
      assert.equal(await identity().getValue(), peer.identityPins.p384);

      peer.useServerCertificate("replacement");
      const replacement = await exchange(
        peer,
        2,
        peer.identityPins.p384,
        "a501",
      );
      const transport = {
        candidate: process.env.GITHUB_SHA,
        platform: nativeFilePickerPlatform,
        caImports: [firstPicker, overlapPicker, replacementPicker],
        exchanges: [first, withBothPins, replacement],
        untrustedServerRejectedBeforeCaImport: true,
        rotatedServerAcceptedWithBothPins: true,
        retiredServerCertificateRejected: true,
      };
      writeFileSync(
        join(directory, "device-tls-transport-receipt.json"),
        JSON.stringify(transport, null, 2) + "\n",
        { flag: "wx" },
      );
      await saveDrafts();
      const diagnostics = await verifyDiagnostics();
      writeFileSync(
        join(directory, "device-tls-desktop-receipt.json"),
        JSON.stringify({ ...transport, diagnostics }, null, 2) + "\n",
        { flag: "wx" },
      );
    } finally {
      await peer.close();
    }
  });
});
