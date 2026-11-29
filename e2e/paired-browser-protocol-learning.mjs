import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { chromium, expect } from "@playwright/test";

const [output] = process.argv.slice(2);
assert.ok(output, "Missing protocol learning evidence directory");
const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
const messages = input[Symbol.asyncIterator]();
const descriptor = await messages.next();
assert.ok(!descriptor.done, "Missing Host pairing");
const fixture = JSON.parse(descriptor.value);
assert.match(fixture.url, /^http:\/\/127\.0\.0\.1:\d+$/);

const browser = await chromium.launch({ headless: true });
let stage = "pairing";
try {
  const page = await browser.newPage({
    locale: "en-US",
    viewport: { width: 1240, height: 780 },
    reducedMotion: "reduce",
    acceptDownloads: true,
  });
  const calls = [];
  const replayChecks = [];
  let operationId;
  let resultSha256;
  page.on("websocket", (socket) => {
    const pending = new Map();
    socket.on("framesent", ({ payload }) => {
      if (typeof payload !== "string") return;
      const { requestId, body } = JSON.parse(payload);
      const request = body.request;
      if (!request) return;
      const call = request.params;
      if (
        request.method === "action.invoke" &&
        call?.actionId === fixture.actionId
      ) {
        calls.push({ samples: call.params.samples, target: call.target });
        pending.set(requestId, "analysis");
      }
      if (request.method !== "action.query") return;
      if (
        call.actionId === "file.read" &&
        call.params.fileRef?.id === operationId &&
        operationId
      )
        pending.set(requestId, "result");
      if (
        call.actionId === "action.check" &&
        call.params.actionId === "replay.read"
      )
        replayChecks.push(call.target);
    });
    socket.on("framereceived", ({ payload }) => {
      if (typeof payload !== "string") return;
      const { requestId, body } = JSON.parse(payload);
      const kind = pending.get(requestId);
      if (!kind || !body.reply) return;
      pending.delete(requestId);
      if (!body.reply.ok) return;
      const result = body.reply.result;
      if (kind === "analysis") operationId = result.operation?.operationId;
      if (kind === "result" && result.kind === "file_read")
        resultSha256 = result.value.fingerprint;
    });
  });
  assert.ok((await page.goto(fixture.url))?.ok());
  const pairing = page.getByLabel(/^(Pairing code|配对码)$/);
  await expect(pairing).toBeVisible();
  await pairing.fill(fixture.pairingCode);
  await page.getByRole("button", { name: /^(Connect|连接)$/ }).click();
  await expect(pairing).toHaveCount(0, { timeout: 20_000 });

  stage = "open sealed replay";
  await page.getByRole("button", { name: "Activity", exact: true }).click();
  const activity = page.getByRole("dialog", { name: "Activity", exact: true });
  await activity
    .getByRole("button", {
      name: `Locate ${fixture.replayOperationId}`,
      exact: true,
    })
    .click({ timeout: 20_000 });
  await expect(activity).toBeHidden();
  const capture = page.getByRole("dialog", { name: "Capture", exact: true });
  if (await capture.isVisible()) {
    await page.keyboard.press("Escape");
    await expect(capture).toBeHidden();
  }
  const replay = page.getByRole("region", { name: "Replay", exact: true });
  const browse = replay.getByRole("button", {
    name: "Browse archive",
    exact: true,
  });
  await browse.click({ timeout: 20_000 });
  const receive = replay.getByRole("log", { name: "Receive", exact: true });
  await replay.getByRole("radio", { name: "HEX", exact: true }).click();
  await expect(receive).toContainText("A5 30 03 DD 7E");

  stage = "analyze explicitly selected replay samples";
  const chart = replay.getByRole("button", {
    name: "Replay field chart",
    exact: true,
  });
  await chart.click();
  const dialog = page.getByRole("dialog", {
    name: "Replay field chart",
    exact: true,
  });
  const offset = dialog.getByLabel("First frame byte offset", { exact: true });
  const length = dialog.getByLabel("Frame length (bytes)", { exact: true });
  for (const [start, width] of [
    [0, 3],
    [3, 4],
    [7, 5],
  ]) {
    await offset.fill(String(start));
    await length.fill(String(width));
    await dialog
      .getByRole("button", {
        name: "Add range as learning sample",
        exact: true,
      })
      .click();
  }
  const samples = dialog.getByRole("group", {
    name: "Capture samples",
    exact: true,
  });
  const choices = samples.getByRole("checkbox");
  await expect(choices).toHaveCount(3);
  for (const choice of await choices.all()) await choice.check();
  await samples
    .getByRole("button", { name: "Analyze selected frames" })
    .click();
  const evidence = dialog.getByRole("region", {
    name: "Sample evidence",
    exact: true,
  });
  await expect(evidence).toContainText("Value plus 2 equals frame length", {
    timeout: 20_000,
  });
  for (const value of ["01", "02", "03"])
    await expect(evidence.getByText(value, { exact: true })).toBeVisible();
  assert.ok(
    operationId,
    "Missing accepted operation on the real browser connection",
  );
  assert.match(resultSha256 ?? "", /^[0-9a-f]{64}$/);
  assert.deepEqual(
    calls.map(({ samples }) => samples),
    [["pRAB", "pSACzA==", "pTAD3X4="]],
  );
  assert.equal(calls[0].target.kind, "session");
  assert.equal(calls[0].target.id, fixture.replaySessionId);
  assert.equal(calls[0].target.sessionId, fixture.replaySessionId);
  assert.equal(calls[0].target.sessionEpoch, fixture.replaySessionEpoch);
  assert.ok(replayChecks.length >= 3);
  assert.ok(
    replayChecks.every(
      ({ sessionId, sessionEpoch }) =>
        sessionId === fixture.replaySessionId &&
        sessionEpoch === fixture.replaySessionEpoch,
    ),
  );
  await evidence.screenshot({ path: join(output, "sample-evidence.png") });

  stage = "edit and download the verified draft";
  await dialog
    .getByRole("button", { name: "Edit this draft", exact: true })
    .click();
  const editor = dialog.getByRole("textbox", {
    name: "Protocol draft JSON",
    exact: true,
  });
  const draft = JSON.parse(await editor.inputValue());
  assert.equal(draft.version, "1");
  assert.equal(draft.byteLength, 3);
  draft.fields[0].id = "recorded_header";
  await editor.fill(JSON.stringify(draft, null, 2));
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    dialog.getByRole("button", { name: "Save draft", exact: true }).click(),
  ]);
  assert.equal(download.suggestedFilename(), "protocol-draft.json");
  const downloadPath = join(output, "protocol-draft.json");
  await download.saveAs(downloadPath);
  const bytes = await readFile(downloadPath);
  assert.deepEqual(JSON.parse(bytes), draft);
  const downloadSha256 = createHash("sha256").update(bytes).digest("hex");

  stage = "reveal an original recorded byte";
  await evidence
    .getByRole("button", { name: "View source bytes", exact: true })
    .first()
    .click();
  await expect(dialog).toBeHidden();
  await expect
    .poll(() => page.evaluate(() => document.getSelection()?.toString()))
    .toBe("01");
  await receive.screenshot({ path: join(output, "original-byte.png") });
  process.stdout.write(
    JSON.stringify({
      stage: "learned",
      operationId,
      resultSha256,
      downloadSha256,
    }) + "\n",
  );

  stage = "remove retained archive data after source revocation";
  const revoked = await messages.next();
  assert.equal(revoked.value, "source-revoked");
  await expect(browse).toBeDisabled({ timeout: 20_000 });
  await expect(receive).not.toContainText("A5 30 03 DD 7E");
  await expect(chart).toBeDisabled();
  assert.equal(calls.length, 1);
  await writeFile(
    join(output, "browser-receipt.json"),
    JSON.stringify(
      {
        operationId,
        resultSha256,
        downloadSha256,
        replayAuthorizationChecks: replayChecks.length,
        selectedSourceByte: "01",
        sourceRevoked: true,
      },
      null,
      2,
    ),
  );
} catch (error) {
  throw new Error(`Paired protocol learning failed while ${stage}`, {
    cause: error,
  });
} finally {
  input.close();
  await browser.close();
}
