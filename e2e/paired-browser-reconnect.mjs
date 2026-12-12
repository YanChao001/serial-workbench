import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { chromium, expect } from "@playwright/test";

const [output] = process.argv.slice(2);
assert.ok(output, "Missing paired serial evidence directory");
const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
const line = await input[Symbol.asyncIterator]().next();
assert.ok(!line.done, "Missing local Host pairing");
const { url, pairingCode, sessionId, epoch, configurationCheck } = JSON.parse(
  line.value,
);
input.close();
assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/);
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({
    locale: "en-US",
    reducedMotion: "reduce",
  });
  await page.route("**/*", (route) =>
    new URL(route.request().url()).origin === url
      ? route.continue()
      : route.abort(),
  );
  const writes = [];
  const configurations = [];
  const subscriptions = [];
  page.on("websocket", (socket) => {
    socket.on("framesent", ({ payload }) => {
      if (typeof payload !== "string") return;
      const request = JSON.parse(payload).body?.request;
      const action = request?.params;
      if (action?.actionId === "stream.subscribe")
        subscriptions.push(action.target.sessionEpoch);
      if (request?.method !== "action.invoke") return;
      if (action.actionId === "session.tx")
        writes.push([action.target.sessionId, action.target.sessionEpoch]);
      if (action.actionId === "session.configure")
        configurations.push({
          sessionId: action.target.sessionId,
          epoch: action.target.sessionEpoch,
          expectedRevision: action.expectedRevision,
          requested: action.params.requested,
        });
    });
  });
  assert.ok((await page.goto(url))?.ok());
  const pairing = page.getByLabel(/^(Pairing code|配对码)$/);
  await pairing.fill(pairingCode);
  await page.getByRole("button", { name: /^(Connect|连接)$/ }).click();
  await expect(pairing).toHaveCount(0);
  await page
    .getByRole("combobox", { name: "Choose device", exact: true })
    .click();
  await page.getByRole("option", { name: "COM42", exact: true }).click();
  const open = page.getByRole("button", { name: "Open COM42", exact: true });
  const connected = page.getByRole("button", {
    name: "Close session",
    exact: true,
  });
  await expect(open.or(connected)).toBeVisible();
  if (await open.isVisible()) await open.click();
  await expect(connected).toBeVisible();
  await expect.poll(() => subscriptions).toContain(epoch);
  const send = page.getByRole("region", { name: "Send", exact: true });
  const button = send.getByRole("button", { name: "Send", exact: true });
  const draft = send.getByRole("textbox", { name: "Send draft", exact: true });
  const transmit = async (text) => {
    if (text) await draft.fill(text);
    await button.click();
    await send.getByRole("button", { name: "Receipt", exact: true }).click();
    const receipt = page.getByRole("status", { name: "Receipt", exact: true });
    await expect(receipt).toContainText("Completed");
    await page.keyboard.press("Escape");
    await expect(receipt).toBeHidden();
  };
  const log = page.getByRole("log");
  async function confirmConfiguration(configuration) {
    await draft.fill("CHECK");
    await expect(button).toBeEnabled();
    process.stdout.write("draft-ready\n");
    await expect(log).toContainText("check-config");
    await expect(button).toBeDisabled();
    await page
      .getByRole("button", { name: "Connection parameters", exact: true })
      .click();
    const dialog = page.getByRole("dialog", {
      name: "Connection parameters",
      exact: true,
    });
    const apply = dialog.getByRole("button", { name: "Apply configuration" });
    const pending = "Connection parameters need confirmation";
    await expect(apply).toHaveAccessibleDescription(pending);
    await expect(apply).toBeEnabled();
    assert.deepEqual(configurations, []);
    assert.deepEqual(writes, []);
    await apply.click();
    await expect(dialog.getByText(pending, { exact: true })).toHaveCount(0);
    assert.equal(configurations.length, 1);
    const { expectedRevision, ...confirmed } = configurations[0];
    assert.match(expectedRevision, /^\d+$/);
    assert.deepEqual(confirmed, { sessionId, epoch, requested: configuration });
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(button).toBeEnabled();
    await expect(draft).toHaveValue("CHECK");
    assert.deepEqual(writes, []);
    process.stdout.write(`configuration-confirmed ${expectedRevision}\n`);
    await expect(log).toContainText("write-ready");
    await transmit();
    assert.deepEqual(writes, [[sessionId, epoch]]);
    return {
      configuration: configurations[0],
      pendingDisabledSend: true,
      preservedDraft: true,
    };
  }
  async function reconnect() {
    const nextEpoch = String(BigInt(epoch) + 1n);
    await transmit("FIRST");
    process.stdout.write("first-write\n");
    await expect(log).toContainText("before");
    process.stdout.write("before-visible\n");
    const stop = page.getByRole("button", { name: "Stop reconnecting" });
    await expect(stop).toHaveAccessibleDescription("Reopening the port");
    await expect(button).toBeDisabled();
    process.stdout.write("retry-visible\n");

    const history = page.getByRole("button", {
      name: "History before disconnect",
    });
    await expect(history).toBeVisible();
    await expect(connected).toBeVisible();
    await expect.poll(() => subscriptions).toContain(nextEpoch);
    process.stdout.write("history-available\n");
    await expect(log).toContainText("after");
    await expect(log).not.toContainText("before");
    await history.click();
    const previous = page.getByRole("dialog", {
      name: /History before disconnect.*Read only/,
    });
    await expect(previous.getByRole("log")).toContainText("before");
    await expect(previous.getByRole("log")).not.toContainText("after");
    await page.keyboard.press("Escape");
    await expect(previous).toBeHidden();
    assert.deepEqual(writes, [[sessionId, epoch]]);
    await transmit("SECOND");
    assert.deepEqual(writes, [
      [sessionId, epoch],
      [sessionId, nextEpoch],
    ]);
    return {
      retryDisabledSend: true,
      previousReadOnly: true,
      currentReceived: true,
    };
  }
  const result = configurationCheck
    ? await confirmConfiguration(configurationCheck)
    : await reconnect();
  await writeFile(
    join(output, "browser-receipt.json"),
    JSON.stringify(
      {
        subscriptions,
        writeEpochs: writes.map(([, value]) => value),
        ...result,
      },
      null,
      2,
    ) + "\n",
  );
} finally {
  await browser.close();
}
