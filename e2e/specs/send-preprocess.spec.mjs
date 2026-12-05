import assert from "node:assert/strict";
import {
  createDecipheriv,
  generateKeyPairSync,
  privateDecrypt,
} from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { inflateSync } from "node:zlib";
import { $, browser } from "@wdio/globals";
import {
  checkGlobalSendRaw,
  rawRxBytes,
  virtualEchoRawProbe,
} from "../global-send.mjs";
import { language, navigate, ready } from "../helpers.mjs";
import { hostQuery } from "../settings.mjs";
import {
  approveMarketPublisher,
  dialog,
  readMarketInstalled,
  searchMarketRelease,
} from "./marketplace-controls.mjs";
import {
  byText,
  click,
  closePluginDetails,
  dialogButton,
  showPluginDetails,
  trustAndEnablePlugin,
} from "./reference-plugin.mjs";
import { openVirtual } from "./workbench.mjs";

function restorePeerBytes(bytes, privateKey) {
  const parts = bytes.toString("ascii").split(".");
  assert.equal(parts.length, 5);
  assert.ok(parts.every((part) => /^[A-Za-z0-9_-]+$/.test(part)));
  const [protectedHeader, encryptedKey, iv, ciphertext, tag] = parts;
  const decode = (part) => Buffer.from(part, "base64url");
  const header = JSON.parse(decode(protectedHeader).toString("utf8"));
  assert.equal(header.alg, "RSA-OAEP-256");
  assert.equal(header.enc, "A256GCM");
  const key = privateDecrypt(
    { key: privateKey, oaepHash: "sha256" },
    decode(encryptedKey),
  );
  const decipher = createDecipheriv("aes-256-gcm", key, decode(iv), {
    authTagLength: 16,
  });
  decipher.setAAD(Buffer.from(protectedHeader, "ascii"));
  decipher.setAuthTag(decode(tag));
  return inflateSync(
    Buffer.concat([decipher.update(decode(ciphertext)), decipher.final()]),
  );
}

describe("native send preprocessing", () => {
  it("installs the exact signed extension and sends only the authenticated preview", async () => {
    const fixture = process.env.SWB_MARKETPLACE_FIXTURE_DIR;
    const output = process.env.STARTER_E2E_MARKETPLACE_DIR;
    const input = JSON.parse(readFileSync(join(fixture, "ready.json"), "utf8"));
    const query = "send preprocessing";
    const installLabel = `Install ${input.first.version}`;
    await ready();
    await language("en");
    await navigate("/plugins");
    await click(byText("*[@role='tab']", "Plugin market"));
    await searchMarketRelease(query, input.label, input.first.version);
    assert.equal(await dialogButton(installLabel).isEnabled(), false);
    await approveMarketPublisher(input.publisher);
    await searchMarketRelease(query, input.label, input.first.version);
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
        {
          id: input.first.packageId,
        },
      );
      assert.notEqual(value.phase, "failed", JSON.stringify(value.error));
      return (
        value.phase === "active" &&
        value.archiveSha256 === installed.archiveSha256
      );
    });
    await closePluginDetails();
    await navigate("/");
    await openVirtual();
    const { read } = await virtualEchoRawProbe();

    const { privateKey, publicKey } = generateKeyPairSync("rsa", {
      modulusLength: 2048,
    });
    const recipient = publicKey
      .export({ type: "spki", format: "der" })
      .toString("base64");
    const definitionFor = (recipientPublicKey) =>
      JSON.stringify([
        {
          kind: "query",
          actionId: `${input.first.packageId}.compressZlib`,
          input: "payload",
          output: "output",
        },
        {
          kind: "query",
          actionId: `${input.first.packageId}.encryptJwe`,
          input: "payload",
          output: "output",
          params: { recipientPublicKey },
        },
      ]);
    await click(
      byText("*[@role='radio']", "HEX", "//*[@data-panel-id='send']"),
    );
    await $("textarea.workbench-draft").setValue("00 41 FF");
    const trigger = $("button[aria-label='Send preprocessing']");
    await click(trigger);
    const settings = $("[role='dialog'][aria-label='Send preprocessing']");
    await click(settings.$("[role='switch']"));
    const definition = settings.$("textarea");
    const generate = byText(
      "button",
      "Generate preview",
      "//*[@role='dialog' and @aria-label='Send preprocessing']",
    );
    await definition.setValue(definitionFor("AAAA"));
    await click(generate);
    const status = settings.$("[role='status']");
    await browser.waitUntil(
      async () =>
        (await status.isDisplayed()) &&
        (await status.getText()).includes("Step 2"),
    );
    const send = $("button[aria-label='Send']");
    assert.equal(await send.isEnabled(), false);
    const invalidKeyTx = (await read()).events.filter(
      ({ kind }) => kind === "tx" || kind === "tx_intent",
    ).length;
    assert.equal(invalidKeyTx, 0);

    await definition.setValue(definitionFor(recipient));
    await click(generate);
    const preview = settings.$("[role='region'] pre");
    await preview.waitForDisplayed();
    const hex = (await preview.getProperty("textContent")).replace(/\s/g, "");
    assert.match(hex, /^(?:[0-9a-f]{2}){450}$/i);
    const expected = Buffer.from(hex, "hex");
    assert.deepEqual(rawRxBytes(await read()), Buffer.alloc(0));
    await browser.keys("Escape");
    await settings.waitForDisplayed({ reverse: true });
    await click(send);
    let raw;
    await browser.waitUntil(async () => {
      raw = await read();
      return (
        rawRxBytes(raw).length >= expected.length &&
        raw.events.some(({ kind }) => kind === "tx")
      );
    });
    checkGlobalSendRaw(raw, expected);
    const received = rawRxBytes(raw);
    const restored = restorePeerBytes(received, privateKey);
    assert.deepEqual(restored, Buffer.from("0041ff", "hex"));
    writeFileSync(
      join(output, "send-preprocess-desktop-receipt.json"),
      `${JSON.stringify(
        {
          candidate: process.env.GITHUB_SHA,
          unapprovedPublisherBlocked: true,
          installed,
          invalidKeyTx,
          tx: expected.length,
          rx: received.length,
          restoredHex: restored.toString("hex").toUpperCase(),
        },
        null,
        2,
      )}\n`,
      { flag: "wx" },
    );
  });
});
