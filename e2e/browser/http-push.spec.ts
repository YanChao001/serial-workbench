import { pasteLines } from "./automation-hex";
import { confirmWhilePressed, withComposition } from "./keyboard";
import { auditAccessibility } from "./accessibility";
import { en } from "../../src/i18n/en";
import { zhCN } from "../../src/i18n/zh-CN";
import { createTranslator } from "../../src/i18n/translate";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";
import type { Operation } from "../../packages/contracts/src/generated/types";
import { validateNodePackageManifest } from "../../packages/contracts/src/generated/validators.mjs";
import { fixtureDevice, seedWorkbenchFixture } from "./workbench.fixture";

const hostId = "workbench-gui-host";
const actionId = "swb.market.http-push.post";
const previewId = "swb.market.http-push.preview";
const batch = { endEventSeq: "3", sha256: "a".repeat(64), byteCount: 3 };

function receipt(
  outcome:
    | "preview"
    | "delivered"
    | "failed"
    | "noResponse"
    | "empty"
    | "gap"
    | "cooldown",
  cursor = "1",
  retryAfterSeconds?: number,
  candidate = batch,
  authMode?: "host_bearer",
) {
  const [attempts, status] = {
    cooldown: [0, 0],
    empty: [0, 0],
    preview: [0, 0],
    delivered: [1, 204],
    failed: [2, 503],
    gap: [1, 503],
    noResponse: [2, 0],
  }[outcome];
  const bytes = Buffer.from(
    JSON.stringify({
      outcome: outcome === "noResponse" ? "failed" : outcome,
      attempts,
      status,
      rxCount: outcome === "empty" || outcome === "cooldown" ? 0 : 1,
      nextEventSeq:
        outcome === "delivered"
          ? candidate.endEventSeq
          : outcome === "empty"
            ? String(BigInt(cursor) + 1n)
            : cursor,
      hasMore: true,
      retryAfterSeconds,
      authMode,
      ...(outcome === "preview" ? { batch: candidate } : {}),
    }),
  );
  return {
    fileRef: {
      kind: "plugin_result",
      id: "http-push-" + outcome + "-" + cursor,
      hostId,
    },
    offset: "0",
    nextOffset: String(bytes.length),
    totalBytes: String(bytes.length),
    bytesBase64: bytes.toString("base64"),
    atEnd: true,
    fingerprint: createHash("sha256").update(bytes).digest("hex"),
  };
}

async function finishHeldPush(
  page: Page,
  op: Operation,
  file: ReturnType<typeof receipt>,
) {
  file.fileRef.id = op.operationId;
  const finished: Operation = {
    ...op,
    revision: String(BigInt(op.revision) + 1n),
    state: "succeeded",
    settledAt: op.acceptedAt,
    result: { kind: "reference", value: { resultRef: file.fileRef } },
  };
  await page.evaluate(
    ({ operations, file }) =>
      window.workbenchFixture.emitPeerOperations(JSON.parse(operations), file),
    { operations: JSON.stringify([finished]), file },
  );
}

async function savedReceipts(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.savedTextExports.length),
    )
    .toBe(1);
  const file = await page.evaluate(
    () => window.workbenchFixture.savedTextExports[0]!,
  );
  expect(file.name).toBe("http-push-receipts.json");
  return file.content;
}

async function importReceipts(open: Locator, json: string) {
  const choosing = open.page().waitForEvent("filechooser");
  await open.click();
  await (
    await choosing
  ).setFiles({
    name: "http-push-receipts.json",
    mimeType: "application/json",
    buffer: Buffer.from(json),
  });
}

const pushCalls = (page: Page) =>
  page.evaluate(
    (ids) =>
      window.workbenchFixture.invocations
        .filter((call) => ids.includes(call.actionId))
        .map(({ actionId, target, params }) => ({
          actionId,
          target,
          params: params as unknown,
        })),
    [previewId, actionId],
  );

async function openPush(page: Page, language: "zh" | "en", legacy = false) {
  const manifest: unknown = JSON.parse(
    readFileSync(
      new URL(
        "../../packages/plugin-sdk/examples/reference-http-push/manifest.json",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  if (!validateNodePackageManifest(manifest))
    throw new Error("Invalid HTTP push manifest");
  const action = manifest.contributes.actions.find(
    (entry) => entry.actionId === actionId,
  );
  const preview = manifest.contributes.actions.find(
    (entry) => entry.actionId === previewId,
  );
  if (!action || !preview) throw new Error("Missing HTTP push actions");
  expect(manifest.version).toBe("0.8.0");
  if (legacy) {
    manifest.version = "0.5.0";
    preview.inputSchema = JSON.parse(
      JSON.stringify(preview.inputSchema, (key, value: unknown) =>
        key === "stopBefore" ? undefined : value,
      ),
    ) as typeof preview.inputSchema;
  }
  const archiveSha256 = "e".repeat(64);
  const verifiedSource = {
    source: "Workbench",
    keyId: "http-push-signing",
    publicKeySha256: "f".repeat(64),
  };
  await seedWorkbenchFixture(page, {
    language,
    existingSessionEpoch: "1",
    watchDeviceDirectory: true,
    sidebarCollapsed: true,
    plugin: {
      initiallyInstalled: true,
      source: {
        ...verifiedSource,
        publicKey: [
          1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20,
          21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32,
        ],
        approved: true,
      },
      archive: {
        reference: { kind: "file", id: "http-push", hostId },
        name: "http-push.zip",
        length: "4096",
        mime: "application/zip",
      },
      installation: {
        manifest,
        archiveSha256,
        verifiedSource,
        enabled: true,
        executionTrust: {
          archiveSha256,
          permissions: manifest.permissions,
          verifiedSource,
        },
      },
    },
    framing: {
      action,
      additionalActions: [preview],
      dependencies: [
        { id: manifest.id, version: manifest.version, digest: archiveSha256 },
      ],
      page: receipt("preview"),
    },
  });
  await page.goto("./#/plugins");
  await page.getByRole("button", { name: /HTTP Push/i }).click();
  return page.getByRole("region", {
    name: language === "en" ? "HTTP push" : "HTTP 推送",
  });
}

test("HTTP push isolates a candidate endpoint from the batch preview", async ({
  page,
}) => {
  const panel = await openPush(page, "en");
  const endpoint = panel.getByLabel("HTTP endpoint");
  const preview = panel.getByRole("button", { name: "Preview batch" });
  await endpoint.fill("https://receiver.example/rx");
  await endpoint.press("End");
  await withComposition(page, async (compose, commit) => {
    await compose("2");
    await preview.hover();
    await confirmWhilePressed(page, preview, async () => {
      await expect(endpoint).toBeFocused();
      await commit("3");
    });
    expect(await pushCalls(page)).toHaveLength(0);
  });
  await expect(endpoint).toHaveValue("https://receiver.example/rx3");
  await expect(
    panel.getByRole("group", { name: "Batch preview" }),
  ).toBeHidden();
  await preview.click();
  await expect(
    panel.getByRole("group", { name: "Batch preview" }),
  ).toContainText("https://receiver.example/rx3");
  expect(await pushCalls(page)).toMatchObject([
    {
      actionId: previewId,
      params: { url: "https://receiver.example/rx3", startEventSeq: "1" },
    },
  ]);
});

test("HTTP push keeps the reviewed batch when preedit is cancelled", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 420, height: 740 });
  const panel = await openPush(page, "en");
  const endpoint = panel.getByLabel("HTTP endpoint");
  const summary = panel.getByRole("group", { name: "Batch preview" });
  const consent = panel.getByRole("checkbox");
  await endpoint.fill("https://receiver.example/rx");
  await panel.getByRole("button", { name: "Preview batch" }).click();
  await consent.check();
  const send = panel.getByRole("button", { name: "Send RX batch" });
  await expect(send).toBeEnabled();
  await page.screenshot({ path: info.outputPath("push-reviewed.png") });
  const first = panel.getByLabel("First event", { exact: true });
  const end = panel.getByLabel("Stop before event");
  for (const field of [endpoint, first, end]) {
    await field.press("End");
    await withComposition(page, async (compose) => {
      await compose("2");
      await expect(summary).toContainText("https://receiver.example/rx");
      await expect(summary).not.toContainText("/rx2");
      await expect(consent).toBeDisabled();
      await expect(
        panel.getByRole("button", { name: "Discard preview" }),
      ).toBeDisabled();
      await send.hover();
      await confirmWhilePressed(page, send, async () => {
        await expect(field).toBeFocused();
        await compose("");
      });
    });
    await expect(summary).toBeVisible();
    await expect(consent).toBeChecked();
    expect(await pushCalls(page)).toHaveLength(1);
  }
  await expect(endpoint).toHaveValue("https://receiver.example/rx");
  await expect(first).toHaveValue("1");
  await expect(end).toHaveValue("");
  const retries = panel.getByLabel("Retries");
  await retries.selectText();
  await withComposition(page, async (compose, commit) => {
    await compose("2");
    await expect(send).toBeDisabled();
    await expect(summary).toContainText("Retries 0");
    await commit("1");
  });
  await expect(summary).toContainText("Retries 1");
  await expect(consent).not.toBeChecked();
  await expect(send).toBeDisabled();
  await page.evaluate(
    (result) => window.workbenchFixture.setFramingResult(result),
    receipt("delivered"),
  );
  await consent.check();
  await send.click();
  await expect(first).toHaveValue("3");
  expect(await pushCalls(page)).toMatchObject([
    { actionId: previewId },
    {
      actionId,
      params: {
        url: "https://receiver.example/rx",
        startEventSeq: "1",
        retries: 1,
        batch,
      },
    },
  ]);
  await panel.getByText("Recent submissions (1)").click();
  const key = panel.getByText("Idempotency key", { exact: true });
  await expect(
    panel.getByText("Idempotency-Key " + batch.sha256, { exact: true }),
  ).toBeHidden();
  await key.press("Enter");
  await expect(
    panel.getByText("Idempotency-Key " + batch.sha256, { exact: true }),
  ).toBeVisible();
  await endpoint.press("End");
  await withComposition(page, async (compose) => {
    await compose("9");
    await compose("");
  });
  await expect(key).toBeVisible();
  expect(await pushCalls(page)).toHaveLength(2);
  await auditAccessibility(page, info, "push-receipt");
});

test("complete push inputs gate preview and edits revoke consent", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 390, height: 720 });
  const panel = await openPush(page, "en");
  const endpoint = panel.getByLabel("HTTP endpoint");
  const first = panel.getByLabel("First event", { exact: true });
  const stop = panel.getByLabel("Stop before event");
  const retries = panel.getByLabel("Retries");
  const preview = panel.getByRole("button", { name: "Preview batch" });
  const consent = panel.getByRole("checkbox");
  const send = panel.getByRole("button", { name: "Send RX batch" });
  const limit = "18446744073709551615";
  const url = "https://receiver.example/".padEnd(2048, "a");
  await endpoint.fill(url);
  await first.fill(limit);
  await expect(preview).toBeEnabled();
  for (const [field, value] of [
    [endpoint, url + "z"],
    [first, limit + "0"],
    [stop, limit + "1"],
    [retries, "30"],
  ] as const) {
    await field.selectText();
    await page.keyboard.insertText(value);
    expect.soft((await field.inputValue()).length).toBe(value.length);
    expect.soft(await field.getAttribute("aria-invalid")).toBe("true");
  }
  await expect(preview).toBeDisabled();
  await panel.screenshot({ path: info.outputPath("http-input-errors.png") });
  expect(
    await panel.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  ).toBe(true);
  await endpoint.fill("https://receiver.example/rx");
  await first.fill("4");
  await stop.fill("3");
  await expect(stop).toHaveAccessibleDescription(/after/);
  await stop.fill("4");
  await expect(stop).not.toHaveAttribute("aria-invalid", "true");
  await expect(retries).toHaveAccessibleDescription(/0.*3/);
  await first.fill("1");
  await stop.fill("");
  await retries.fill("0");
  for (const [field, value, valid] of [
    [first, "1\n2", "1"],
    [stop, "2\n3", ""],
    [endpoint, "https://receiver.example/\nrx", "https://receiver.example/rx"],
  ] as const) {
    await pasteLines(field, value);
    await expect(field).toHaveValue(value.replace("\n", " "));
    await expect(preview).toBeDisabled();
    await field.fill(valid);
  }
  expect(await pushCalls(page)).toEqual([]);
  await preview.click();
  await consent.check();
  await expect(send).toBeEnabled();
  await pasteLines(retries, "0\n3");
  await expect(consent).not.toBeChecked();
  await expect(consent).toBeDisabled();
  await retries.fill("0");
  await expect(consent).toBeEnabled();
  await expect(send).toBeDisabled();
  await consent.check();
  await expect(send).toBeEnabled();
  await first.fill(limit + "1");
  await expect(preview).toBeDisabled();
  await first.fill("1");
  await expect(preview).toBeEnabled();
  await expect(consent).toBeDisabled();
  expect((await pushCalls(page)).map(({ actionId }) => actionId)).toEqual([
    previewId,
  ]);
});

test("narrow Chinese push panel rejects an unapproved URL form before dispatch", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 720 });
  const panel = await openPush(page, "zh");
  const endpoint = panel.getByLabel("HTTP 接收地址");
  const preview = panel.getByRole("button", { name: "预览本批" });
  await endpoint.fill("http://127.0.0.1:8765/rx?debug=true");
  await expect(panel.getByRole("alert")).toBeVisible();
  await expect(preview).toBeDisabled();
  await expect(panel.getByRole("checkbox")).toBeDisabled();
  await endpoint.fill("http://127.0.0.1:8765/rx");
  await expect(panel.getByRole("checkbox")).toBeDisabled();
  await preview.click();
  await expect(panel.getByRole("checkbox")).toBeEnabled();
  await expect(panel).toContainText("本批之后仍有事件");
  await panel.screenshot({ path: test.info().outputPath("http-backlog.png") });
  await expect(
    panel.getByRole("button", { name: "发送本批接收数据" }),
  ).toBeDisabled();
  expect(
    await panel.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  ).toBe(true);
  await panel.getByRole("checkbox").check();
  await endpoint.fill("http://127.0.0.1:8765/another");
  await expect(panel.getByRole("checkbox")).not.toBeChecked();
  await expect(panel.getByRole("checkbox")).toBeDisabled();
  await endpoint.fill("http://127.0.0.1:8765/rx");
  await expect(panel.getByRole("checkbox")).toBeDisabled();
});

for (const language of ["zh", "en"] as const) {
  test(`HTTP batch requires a fresh press after consent is withdrawn and restored (${language})`, async ({
    page,
  }, info) => {
    const t = createTranslator(language === "zh" ? zhCN : en);
    await page.setViewportSize({
      width: language === "zh" ? 390 : 930,
      height: 740,
    });
    const panel = await openPush(page, language);
    const url = "https://receiver.example/rx";
    await panel.getByLabel(t("httpPush.url")).fill(url);
    await panel.getByLabel(t("httpPush.retries")).fill("1");
    const first = panel.getByLabel(t("httpPush.first"), { exact: true });
    const consent = panel.getByRole("checkbox");
    const send = panel.getByRole("button", { name: t("httpPush.send") });
    await panel.getByRole("button", { name: t("httpPush.preview") }).click();
    await consent.check();
    await page.evaluate(
      (result) => window.workbenchFixture.setFramingResult(result),
      receipt("failed"),
    );
    await send.click();
    const history = panel.getByText(t("httpPush.receipts", { count: 1 }));
    await expect(history).toBeVisible();
    await consent.check();
    await expect(consent).toHaveAccessibleDescription(
      language === "zh"
        ? /此批次尚未确认送达/
        : /Delivery of this batch is unconfirmed/,
    );
    await expect(send).toHaveAccessibleDescription(/receiver\.example\/rx/);
    const original = await pushCalls(page);
    expect(original).toMatchObject([
      { actionId: previewId },
      {
        actionId,
        target: { sessionId: "session", sessionEpoch: "1" },
        params: { url, startEventSeq: "1", retries: 1, batch },
      },
    ]);
    await page.evaluate(
      (result) => window.workbenchFixture.setFramingResult(result),
      receipt("delivered"),
    );
    await send.hover();
    await page.mouse.down();
    try {
      await page.keyboard.press("Shift+Tab");
      await expect(consent).toBeFocused();
      await page.keyboard.press("Space");
      await expect(send).toBeDisabled();
      await page.keyboard.press("Space");
      await expect(consent).toBeChecked();
      await expect(send).toBeEnabled();
      await send.hover();
    } finally {
      await page.mouse.up();
    }
    await expect(panel.getByText(t("httpPush.unconfirmed"))).toBeInViewport({
      ratio: 1,
    });
    await expect(send).toBeInViewport({ ratio: 1 });
    await page.screenshot({
      path: info.outputPath("reconfirmed-" + language + ".png"),
    });
    expect(await pushCalls(page)).toEqual(original);
    await expect(history).toBeVisible();
    await expect(first).toHaveValue("1");
    await expect(consent).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(send).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(first).toHaveValue("3");
    await expect(
      panel.getByText(t("httpPush.receipts", { count: 2 })),
    ).toBeVisible();
    expect(await pushCalls(page)).toEqual([...original, original[1]]);
  });

  test(`Host Bearer authentication follows only the confirmed HTTPS preview (${language})`, async ({
    page,
  }, info) => {
    const t = createTranslator(language === "zh" ? zhCN : en);
    await page.setViewportSize({ width: 390, height: 720 });
    const panel = await openPush(page, language);
    const endpoint = panel.getByLabel(t("httpPush.url"));
    const preview = panel.getByRole("button", { name: t("httpPush.preview") });
    const summary = panel.getByRole("group", { name: t("httpPush.summary") });
    const consent = panel.getByRole("checkbox");
    const send = panel.getByRole("button", { name: t("httpPush.send") });
    const result = (file: ReturnType<typeof receipt>) =>
      page.evaluate((r) => window.workbenchFixture.setFramingResult(r), file);
    await result(receipt("preview", "1", undefined, batch, "host_bearer"));
    await endpoint.fill("http://127.0.0.1:8765/rx");
    await preview.click();
    await expect(panel.getByRole("status")).toContainText(
      t("httpPush.authRequiresHttps"),
    );
    await expect(summary).toHaveCount(0);
    await expect(consent).toBeDisabled();
    await expect(send).toBeDisabled();

    const url = "https://receiver.example/rx";
    await endpoint.fill(url);
    await panel.getByLabel(t("httpPush.retries")).fill("1");
    await preview.press("Enter");
    await expect(summary).toBeFocused();
    await expect(summary).toContainText(t("httpPush.hostBearer"));
    await expect(consent).toHaveAccessibleDescription(/Bearer/);
    await expect(consent).not.toBeChecked();
    await expect(send).toBeDisabled();
    expect((await pushCalls(page)).map((call) => call.actionId)).toEqual([
      previewId,
      previewId,
    ]);
    await summary.screenshot({ path: info.outputPath("host-bearer.png") });
    await result(receipt("failed"));
    for (const count of [1, 2]) {
      await consent.check();
      await send.click();
      await expect(
        panel.getByText(t("httpPush.receipts", { count })),
      ).toBeVisible();
      await expect(consent).not.toBeChecked();
      await expect(send).toBeDisabled();
    }

    // The original bytes are the same, but only the new preview decides auth.
    await panel.getByText(t("httpPush.receipts", { count: 2 })).click();
    await result(receipt("preview"));
    await panel
      .getByRole("button", {
        name: t("httpPush.recheckRange", { start: "1", end: "3" }),
      })
      .first()
      .click();
    await expect(summary).not.toContainText(t("httpPush.hostBearer"));
    await expect(consent).toBeEnabled();
    await expect(consent).not.toBeChecked();
    await expect(send).toBeDisabled();
    await result(receipt("delivered"));
    await consent.check();
    await send.click();
    await expect(panel.getByLabel(t("httpPush.first"))).toHaveValue("3");
    const post = { url, startEventSeq: "1", retries: 1, batch };
    const authenticated = { ...post, authMode: "host_bearer" };
    expect(
      (await pushCalls(page))
        .filter((call) => call.actionId === actionId)
        .map((call) => call.params),
    ).toEqual([authenticated, authenticated, post]);
    await panel.getByRole("button", { name: t("httpPush.export") }).click();
    expect(await savedReceipts(page)).not.toMatch(
      /authMode|host_bearer|SWB_HTTP_PUSH_AUTH_REF/,
    );
  });

  test(`narrow receipt history evicts older attempts without advancing the cursor (${language})`, async ({
    page,
  }, info) => {
    const t = createTranslator(language === "zh" ? zhCN : en);
    await page.setViewportSize({ width: 390, height: 720 });
    const panel = await openPush(page, language);
    const endpoint = panel.getByLabel(t("httpPush.url"));
    await endpoint.fill("http://127.0.0.1:8765/rx");
    await panel.getByLabel(t("httpPush.retries")).fill("1");
    await panel.getByRole("button", { name: t("httpPush.preview") }).click();
    const consent = panel.getByRole("checkbox");
    const send = panel.getByRole("button", { name: t("httpPush.send") });
    const summary = (count: number) =>
      panel.getByText(t("httpPush.receipts", { count }));
    await expect(consent).toBeEnabled();
    const submit = async (n: number) => {
      await page.evaluate(
        (result) => window.workbenchFixture.setFramingResult(result),
        receipt(n === 1 ? "failed" : "noResponse"),
      );
      await consent.check();
      await send.click();
      await expect(summary(Math.min(n, 8))).toBeVisible();
      await expect(consent).toBeEnabled();
      await expect(consent).not.toBeChecked();
    };
    for (let n = 1; n <= 9; n++) await submit(n);
    await summary(8).click();
    await expect(panel).toContainText(
      t("httpPush.removed", { start: 2, end: 9, removed: 1 }),
    );
    await panel.getByRole("button", { name: t("httpPush.export") }).click();
    const content = await savedReceipts(page);
    expect(JSON.parse(content).submissions).toHaveLength(8);
    expect(content).not.toContain("127.0.0.1");
    const saved = panel.getByText(
      t("httpPush.savedRange", { start: 2, end: 9 }),
    );
    await expect(saved).toBeVisible();
    const rows = panel.getByRole("listitem");
    await expect(rows).toHaveCount(8);
    await expect(
      panel.getByRole("button", {
        name: t("httpPush.recheckRange", { start: 1, end: 3 }),
      }),
    ).toHaveCount(8);
    await expect(panel).not.toContainText("HTTP 503");
    await expect(rows.first()).toContainText(
      t("httpPush.failedBatch", { attempts: 2 }),
    );
    expect(await pushCalls(page)).toHaveLength(10);
    await submit(10);
    await expect(panel).toContainText(t("httpPush.sinceExport", { count: 1 }));
    await expect(panel).toContainText(
      t("httpPush.removed", { start: 3, end: 10, removed: 2 }),
    );
    await expect(saved).toBeVisible();
    await expect(rows).toHaveCount(8);
    await expect(panel.getByLabel(t("httpPush.first"))).toHaveValue("1");
    expect(
      await panel.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    ).toBe(true);
    const exportButton = panel.getByRole("button", {
      name: t("httpPush.export"),
    });
    await exportButton.scrollIntoViewIfNeeded();
    await expect(exportButton).toBeInViewport();
    await expect(exportButton).toBeEnabled();
    await expect(saved).toBeInViewport();
    await exportButton.focus();
    await expect(exportButton).toBeFocused();
    await page.screenshot({
      path: info.outputPath("receipt-coverage.png"),
      animations: "disabled",
    });
    await endpoint.fill("http://127.0.0.1:8765/other");
    await expect(summary(8)).toHaveCount(0);
    await expect(saved).toHaveCount(0);
  });
}

test("an older preview action still works without range controls", async ({
  page,
}) => {
  const panel = await openPush(page, "en", true);
  await expect(panel.getByLabel("Stop before event")).toHaveCount(0);
  await expect(
    panel.getByRole("button", { name: "Use current end" }),
  ).toHaveCount(0);
  await panel.getByLabel("HTTP endpoint").fill("http://127.0.0.1:8765/rx");
  await panel.getByRole("button", { name: "Preview batch" }).click();
  await expect(panel.getByRole("checkbox")).toBeEnabled();
  expect((await pushCalls(page))[0]!.params).not.toHaveProperty("stopBefore");
  await panel.getByLabel("Retries").fill("1");
  await panel.getByRole("checkbox").check();
  await page.evaluate(
    (r) => window.workbenchFixture.setFramingResult(r),
    receipt("failed"),
  );
  await panel.getByRole("button", { name: "Send RX batch" }).click();
  await panel.getByText("Recent submissions (1)").click();
  await expect(
    panel.getByRole("button", { name: /Preview original batch/ }),
  ).toHaveCount(0);
  await expect(
    panel.getByRole("button", { name: en["httpPush.openHistory"] }),
  ).toHaveCount(0);
});

test("expired push history requires a deliberate new start within the selected range", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 780 });
  const panel = await openPush(page, "en");
  await panel.getByLabel("HTTP endpoint").fill("http://127.0.0.1:8765/rx");
  const start = panel.getByLabel("First event", { exact: true });
  const end = panel.getByLabel("Stop before event");
  const check = panel.getByRole("button", { name: "Check first event" });
  const resume = panel.getByRole("button", {
    name: "Start at 9007199254740994",
  });
  const consent = panel.getByRole("checkbox");
  await panel.getByRole("button", { name: "Preview batch" }).click();
  await consent.check();
  await page.evaluate(() => {
    window.workbenchFixture.expireRawThrough = "9007199254740993";
    window.workbenchFixture.automationCursorScope = "raw:other:1";
  });
  await check.click();
  await expect(panel).toContainText("Range unchanged");
  await expect(resume).toHaveCount(0);
  await expect(consent).not.toBeChecked();
  await expect(consent).toBeDisabled();
  await page.evaluate(() => {
    window.workbenchFixture.automationCursorScope = undefined;
  });
  await end.fill("9007199254740994");
  await check.click();
  await expect(panel).toContainText(
    "The entire range [1, 9007199254740994) has expired",
  );
  await expect(resume).toHaveCount(0);
  await end.fill("9007199254740995");
  await check.click();
  await expect(panel).toContainText(
    "Events [1, 9007199254740994) have expired",
  );
  await expect(start).toHaveValue("1");
  await expect(resume).toBeVisible();
  expect(
    await panel.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  ).toBe(true);
  await panel.screenshot({ path: test.info().outputPath("push-expired.png") });
  await end.fill("9007199254740996");
  await expect(resume).toHaveCount(0);
  await check.click();
  await resume.click();
  await expect(start).toBeFocused();
  await expect(start).toHaveValue("9007199254740994");
  await expect(end).toHaveValue("9007199254740996");
  await expect(consent).toBeDisabled();
  await check.click();
  await expect(panel).toContainText(
    "Event 9007199254740994 has not arrived yet",
  );
  expect(await pushCalls(page)).toHaveLength(1);
  const checks = await page.evaluate(() =>
    window.workbenchFixture.queryInputs.filter(
      (q) => q.actionId === "stream.read",
    ),
  );
  expect(checks).toHaveLength(5);
  expect(checks.at(-1)?.params).toMatchObject({
    startEventSeq: "9007199254740994",
    maxBytes: "65536",
    maxEvents: "1",
  });
});

test("freeze the current session end without reading a batch or carrying over consent", async ({
  page,
}) => {
  const panel = await openPush(page, "en");
  await panel.getByLabel("HTTP endpoint").fill("http://127.0.0.1:8765/rx");
  const end = panel.getByLabel("Stop before event");
  const freeze = panel.getByRole("button", { name: "Use current end" });
  const preview = panel.getByRole("button", { name: "Preview batch" });
  const consent = panel.getByRole("checkbox");
  await freeze.click();
  await expect(end).toHaveValue("1");
  await expect(preview).toBeDisabled();
  expect(await pushCalls(page)).toHaveLength(0);
  await page.evaluate(() => {
    window.workbenchFixture.automationCursorPosition = "9007199254740993";
  });
  await freeze.click();
  await expect(end).toHaveValue("9007199254740994");
  await expect(panel).toContainText(
    "Remaining range spans 9007199254740993 event numbers",
  );
  await preview.click();
  await consent.check();
  await page.evaluate(() => {
    window.workbenchFixture.automationCursorPosition = "8";
    window.workbenchFixture.automationCursorScope = "raw:other:1";
  });
  await freeze.click();
  await expect(panel).toContainText("Range unchanged");
  await expect(end).toHaveValue("9007199254740994");
  await expect(consent).not.toBeChecked();
  await consent.check();
  await page.evaluate(() => {
    window.workbenchFixture.automationCursorScope = undefined;
  });
  await freeze.click();
  await expect(end).toHaveValue("9");
  await expect(consent).toBeDisabled();
  await expect(consent).not.toBeChecked();
  expect(await pushCalls(page)).toHaveLength(1);
  await page.evaluate(() => {
    window.workbenchFixture.automationCursorPosition = "11";
  });
  await preview.click();
  await expect(consent).toBeEnabled();
  expect((await pushCalls(page)).at(-1)).toMatchObject({
    params: { stopBefore: "9" },
  });
});

test("the exclusive end bounds the preview and stops the cursor after delivery", async ({
  page,
}) => {
  const panel = await openPush(page, "en");
  await panel.getByLabel("HTTP endpoint").fill("http://127.0.0.1:8765/rx");
  const end = panel.getByLabel("Stop before event");
  const preview = panel.getByRole("button", { name: "Preview batch" });
  const consent = panel.getByRole("checkbox");
  await end.fill("1");
  await expect(preview).toBeDisabled();
  await end.fill("4");
  await preview.click();
  await consent.check();
  await end.fill("3");
  await expect(consent).not.toBeChecked();
  await expect(consent).toBeDisabled();
  await preview.click();
  await expect(consent).toBeEnabled();
  expect((await pushCalls(page)).at(-1)).toMatchObject({
    params: { startEventSeq: "1", stopBefore: "3" },
  });
  await expect(panel).not.toContainText("More events follow");
  await page.evaluate(
    (result) => window.workbenchFixture.setFramingResult(result),
    receipt("delivered"),
  );
  await consent.check();
  await panel.getByRole("button", { name: "Send RX batch" }).click();
  await expect(panel.getByLabel("First event")).toHaveValue("3");
  await expect(panel).toContainText("At the end of the range");
  await expect(panel).not.toContainText("More events remain");
  await expect(preview).toBeDisabled();
  await end.fill("");
  await expect(preview).toBeEnabled();
  expect(await pushCalls(page)).toHaveLength(3);
});

test("holding Enter across batch controls never confirms a new HTTP action", async ({
  page,
}) => {
  const panel = await openPush(page, "en");
  await panel.getByLabel("HTTP endpoint").fill("http://127.0.0.1:8765/rx");
  const preview = panel.getByRole("button", { name: "Preview batch" });
  const summary = panel.getByRole("group", { name: "Batch preview" });
  const discard = panel.getByRole("button", { name: "Discard preview" });
  const consent = panel.getByRole("checkbox");
  const send = panel.getByRole("button", { name: "Send RX batch" });
  await preview.press("Enter");
  await expect(summary).toBeFocused();
  await consent.check();
  await expect(send).toBeEnabled();
  await page.evaluate(
    (result) => window.workbenchFixture.setFramingResult(result),
    receipt("delivered"),
  );
  await summary.focus();
  await page.keyboard.down("Enter");
  try {
    await page.keyboard.press("Tab");
    await expect(summary.getByText("Batch digest")).toBeFocused();
    await page.keyboard.down("Enter");
    await expect(summary.getByText("SHA-256 " + batch.sha256)).toBeHidden();
    await page.keyboard.press("Tab");
    await expect(discard).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(consent).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(send).toBeFocused();
    await page.keyboard.down("Enter");
  } finally {
    await page.keyboard.up("Enter");
  }
  expect((await pushCalls(page)).map((call) => call.actionId)).toEqual([
    previewId,
  ]);
  await expect(send).toBeEnabled();
  await expect(consent).toBeChecked();
  await page.keyboard.press("Enter");
  await expect(panel.getByLabel("First event")).toHaveValue("3");
  expect((await pushCalls(page)).map((call) => call.actionId)).toEqual([
    previewId,
    actionId,
  ]);
});

test("keyboard preview and discard return focus without stealing it after a delayed read", async ({
  page,
}) => {
  const panel = await openPush(page, "en");
  const url = "http://127.0.0.1:8765/rx";
  await panel.getByLabel("HTTP endpoint").fill(url);
  const preview = panel.getByRole("button", { name: "Preview batch" });
  const summary = panel.getByRole("group", { name: "Batch preview" });
  const discard = panel.getByRole("button", { name: "Discard preview" });
  const consent = panel.getByRole("checkbox");
  const send = panel.getByRole("button", { name: "Send RX batch" });
  await preview.press("Enter");
  await expect(summary).toBeFocused();
  await expect(summary).toContainText(url);
  await expect(summary).toContainText("Events [1, 3)");
  await expect(summary).toContainText("Permission check passed");
  await summary.screenshot({
    path: test.info().outputPath("batch-preview.png"),
  });
  await expect(send).toBeDisabled();
  await page.keyboard.press("Tab");
  const digest = summary.getByText("Batch digest");
  await expect(digest).toBeFocused();
  await digest.press("Space");
  await expect(summary.getByText("SHA-256 " + batch.sha256)).toBeVisible();
  await digest.press("Enter");
  await expect(summary.getByText("SHA-256 " + batch.sha256)).toBeHidden();
  await page.keyboard.press("Tab");
  await expect(discard).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(consent).toBeFocused();
  await page.keyboard.press("Space");
  await expect(send).toBeEnabled();
  await page.keyboard.press("Shift+Tab");
  await expect(discard).toBeFocused();
  await page.keyboard.down("Enter");
  try {
    await expect(preview).toBeFocused();
    await page.keyboard.down("Enter");
  } finally {
    await page.keyboard.up("Enter");
  }
  await expect(preview).toBeFocused();
  expect((await pushCalls(page)).map((call) => call.actionId)).toEqual([
    previewId,
  ]);
  await expect(panel.getByLabel("First event")).toHaveValue("1");
  await expect(consent).not.toBeChecked();
  await expect(send).toBeDisabled();

  await page.evaluate(() => window.workbenchFixture.holdNextFraming());
  await page.keyboard.press("Enter");
  await expect
    .poll(() =>
      page.evaluate(
        () => window.workbenchFixture.lastFramingOperation()?.state,
      ),
    )
    .toBe("running");
  const history = panel.getByRole("button", {
    name: en["httpPush.openHistory"],
  });
  await history.focus();
  await expect(history).toBeFocused();
  await finishHeldPush(
    page,
    await page.evaluate(() => window.workbenchFixture.lastFramingOperation()!),
    receipt("preview"),
  );
  await expect(summary).toBeVisible();
  await expect(history).toBeFocused();
  await expect(consent).not.toBeChecked();
  await expect(send).toBeDisabled();
  expect((await pushCalls(page)).map((call) => call.actionId)).toEqual([
    previewId,
    previewId,
  ]);
});

test("editing the first event invalidates the preview even if restored", async ({
  page,
}) => {
  const panel = await openPush(page, "en");
  await panel.getByLabel("HTTP endpoint").fill("http://127.0.0.1:8765/rx");
  await panel.getByRole("button", { name: "Preview batch" }).click();
  const consent = panel.getByRole("checkbox");
  await consent.check();
  const first = panel.getByLabel("First event");
  await first.fill("2");
  await expect(consent).not.toBeChecked();
  await expect(consent).toBeDisabled();
  await first.fill("1");
  await expect(consent).toBeDisabled();
  await expect(
    panel.getByRole("button", { name: "Send RX batch" }),
  ).toBeDisabled();
});

test("show the entire destination and require a fresh preview after editing its path", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 720 });
  const panel = await openPush(page, "en");
  const endpoint = panel.getByLabel("HTTP endpoint");
  const url = "https://receiver.example/" + "a".repeat(128) + "/lab";
  await endpoint.fill(url);
  await panel.getByRole("button", { name: "Preview batch" }).click();
  await expect(
    panel.getByText(`Session session / 1 sends to ${url}`, { exact: true }),
  ).toBeVisible();
  const preview = panel.getByRole("group", { name: "Batch preview" });
  await expect(preview.getByText(url, { exact: true })).toBeVisible();
  expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
    true,
  );
  const consent = panel.getByRole("checkbox");
  await consent.check();
  await endpoint.fill(url + "2");
  await endpoint.fill(url);
  await expect(preview).toHaveCount(0);
  await expect(consent).not.toBeChecked();
  await expect(consent).toBeDisabled();
  await expect(
    panel.getByRole("button", { name: "Send RX batch" }),
  ).toBeDisabled();
  expect((await pushCalls(page)).map((call) => call.actionId)).toEqual([
    previewId,
  ]);
});

for (const language of ["zh", "en"] as const) {
  test(`permission export follows only a freshly reviewed receiver (${language})`, async ({
    page,
  }, info) => {
    const t = createTranslator(language === "zh" ? zhCN : en);
    await page.setViewportSize({
      width: language === "zh" ? 390 : 880,
      height: 720,
    });
    const panel = await openPush(page, language);
    const endpoint = panel.getByLabel(t("httpPush.url"));
    const root = "https://receiver.example/" + "x".repeat(96);
    const url = root + "/bench-b";
    await endpoint.fill(root + "/bench-a");
    await panel.getByText(t("httpPush.access"), { exact: true }).click();
    const grant = panel.getByRole("button", { name: t("httpPush.grantFile") });
    const revoke = panel.getByRole("button", {
      name: t("httpPush.revokeFile"),
    });
    const files = () =>
      page.evaluate(() => window.workbenchFixture.savedTextExports);
    await grant.focus();
    await page.screenshot({
      path: info.outputPath("permission-" + language + ".png"),
    });
    for (const [button, next] of [
      [grant, url],
      [revoke, root + "/bench-c"],
    ] as const) {
      await button.hover();
      await page.mouse.down();
      try {
        await endpoint.fill(next);
        await button.hover();
      } finally {
        await page.mouse.up();
      }
      await page.screenshot({
        path: info.outputPath(
          "changed-" + language + "-" + next.at(-1) + ".png",
        ),
      });
      expect(await files()).toHaveLength(0);
      await expect(endpoint).toBeFocused();
    }
    await endpoint.fill(url);
    await grant.focus();
    await expect(grant).toHaveAccessibleDescription(/bench-b$/);
    await expect(revoke).toHaveAccessibleDescription(/bench-b$/);
    const address = panel.getByText(url, { exact: true });
    await expect(address).toBeInViewport({ ratio: 1 });
    expect(
      await address.evaluate((el) => el.scrollWidth <= el.clientWidth),
    ).toBe(true);
    await expect(panel.getByText(/SWB_HTTP_PUSH_AUTH_REF/)).toBeHidden();
    await page.screenshot({
      path: info.outputPath("receiver-" + language + ".png"),
    });
    await grant.press("Enter");
    await expect.poll(files).toHaveLength(1);
    const [file] = await files();
    expect(file!.name).toBe("http-push-authorize.json");
    expect(JSON.parse(file!.content)).toMatchObject({
      targets: [
        {
          sessionId: "session",
          sessionEpoch: "1",
          id: createHash("sha256").update(url).digest("hex"),
        },
      ],
    });
    expect(await pushCalls(page)).toHaveLength(0);
    const help = panel.getByText(t("httpPush.bearerSetup"), { exact: true });
    await help.press("Enter");
    await expect(panel.getByText(/SWB_HTTP_PUSH_AUTH_REF/)).toBeVisible();
    await help.press("Enter");
    await expect(help).toBeFocused();
    await auditAccessibility(page, info, "receiver-" + language);
  });
}

test("receiver grants bind the client and exact session without sending or authorizing", async ({
  page,
}) => {
  const panel = await openPush(page, "en");
  const url = "http://127.0.0.1:8765/rx";
  await panel.getByLabel("HTTP endpoint").fill(url);
  const source = panel.getByRole("combobox", { name: "Connection" });
  await expect(source).toHaveText("Virtual serial · session / 1");
  await page.evaluate(
    (devices) => window.workbenchFixture.publishDeviceDirectory(devices),
    [{ ...fixtureDevice, deviceId: "other" }, fixtureDevice],
  );
  await expect(source).toHaveText("Virtual serial · device · session / 1");
  await expect(panel.getByLabel("HTTP endpoint")).toHaveValue(url);
  await panel.getByText("Receiver permission", { exact: true }).click();
  await expect(panel.getByText(en["httpPush.bearerSetup"])).toHaveCount(0);
  await panel.getByRole("button", { name: "Export grant parameters" }).click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.savedTextExports.length),
    )
    .toBe(1);
  await panel.getByRole("button", { name: "Export revoke parameters" }).click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.savedTextExports.length),
    )
    .toBe(2);
  const files = await page.evaluate(
    () => window.workbenchFixture.savedTextExports,
  );
  const scope = {
    permissions: ["http.push"],
    targets: [
      {
        hostId,
        kind: "swb.market.http-push:receiver",
        id: createHash("sha256").update(url).digest("hex"),
        sessionId: "session",
        sessionEpoch: "1",
      },
    ],
  };
  expect(files.map((file) => file.name)).toEqual([
    "http-push-authorize.json",
    "http-push-revoke.json",
  ]);
  expect(files.map((file) => JSON.parse(file.content) as unknown)).toEqual([
    { clientId: "workbench-gui-client", ...scope },
    { actorId: "workbench-gui-actor", ...scope },
  ]);
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.invocations.filter(
        (call) =>
          call.actionId.startsWith("auth.") ||
          call.actionId.startsWith("swb.market.http-push."),
      ),
    ),
  ).toEqual([]);
});

test("permission denied before admission leaves the preview without a submission receipt", async ({
  page,
}) => {
  const panel = await openPush(page, "en");
  await panel.getByLabel("HTTP endpoint").fill("http://127.0.0.1:8765/rx");
  await panel.getByRole("button", { name: "Preview batch" }).click();
  const consent = panel.getByRole("checkbox");
  await consent.check();
  await page.evaluate(() => {
    window.workbenchFixture.denyNextFraming = true;
  });
  await panel.getByRole("button", { name: "Send RX batch" }).click();
  await expect(panel.getByText(/Host declined the submission/)).toBeVisible();
  await expect(consent).not.toBeChecked();
  await expect(consent).toBeEnabled();
  await expect(panel.getByText(/Recent submissions/)).toHaveCount(0);
  await expect(panel.getByLabel("First event")).toHaveValue("1");
});

test("a zero-byte RX batch still needs consent and records delivery", async ({
  page,
}) => {
  const panel = await openPush(page, "en");
  const zero = { ...batch, byteCount: 0 };
  await panel.getByLabel("HTTP endpoint").fill("http://127.0.0.1:8765/rx");
  await panel.getByLabel("First event").fill("1");
  await page.evaluate(
    (result) => window.workbenchFixture.setFramingResult(result),
    receipt("preview", "1", undefined, zero),
  );
  await panel.getByRole("button", { name: "Preview batch" }).click();
  await expect(panel).toContainText("RX events: 1 · 0 B");
  const send = panel.getByRole("button", { name: "Send RX batch" });
  await expect(send).toBeDisabled();
  expect((await pushCalls(page)).map((call) => call.actionId)).toEqual([
    previewId,
  ]);
  await page.evaluate(
    (result) => window.workbenchFixture.setFramingResult(result),
    receipt("delivered"),
  );
  await panel.getByRole("checkbox").check();
  await send.click();
  await expect(panel).toContainText("Next event 3");
  expect(await pushCalls(page)).toEqual([
    expect.objectContaining({ actionId: previewId }),
    expect.objectContaining({
      actionId,
      params: expect.objectContaining({ batch: zero }),
    }),
  ]);
  await panel.getByText("Recent submissions (1)").click();
  await panel
    .getByRole("button", { name: "Export recent submissions (JSON)" })
    .click();
  expect(JSON.parse(await savedReceipts(page))).toMatchObject({
    submissions: [
      { rxCount: 1, byteCount: 0, outcome: "delivered", httpStatus: 204 },
    ],
  });
});

test("HTTP push requires consent per batch and advances only after delivery", async ({
  page,
}) => {
  await page.clock.install();
  const panel = await openPush(page, "en");
  const first = panel.getByLabel("First event");
  const consent = panel.getByRole("checkbox");
  const send = panel.getByRole("button", { name: "Send RX batch" });
  const calls = () => pushCalls(page);
  const url = "http://127.0.0.1:8765/rx";
  await panel.getByLabel("HTTP endpoint").fill(url);
  await first.fill("1");
  await panel.getByLabel("Retries").fill("1");
  await expect(consent).not.toBeChecked();
  await expect(consent).toBeDisabled();
  await expect(send).toBeDisabled();
  expect(await calls()).toHaveLength(0);
  const target = {
    kind: "session",
    hostId,
    id: "session",
    sessionId: "session",
    sessionEpoch: "1",
  };
  const params = { url, startEventSeq: "1" };
  const preview = { actionId: previewId, target, params };
  const post = { actionId, target, params: { ...params, retries: 1, batch } };
  await panel.getByRole("button", { name: "Preview batch" }).click();
  await expect(consent).toBeEnabled();
  await expect(send).toBeDisabled();
  expect(await calls()).toEqual([preview]);

  await page.evaluate(
    (result) => window.workbenchFixture.setFramingResult(result),
    receipt("failed", "1", 60),
  );
  await consent.check();
  await send.click();
  await expect(panel).toContainText("HTTP 503");
  await expect(panel.getByRole("alert")).toContainText(
    "Delivery of this batch is unconfirmed",
  );
  const timer = panel.getByRole("timer");
  await expect(timer).toContainText("Retry available in 60 s");
  await expect(consent).toBeDisabled();
  await panel.getByLabel("Retries").fill("0");
  await page.clock.fastForward(58000);
  await expect(consent).toBeDisabled();
  await expect(send).toBeDisabled();
  await panel.getByLabel("Retries").fill("1");
  await page.clock.fastForward(3000);
  await expect(timer).toHaveCount(0);
  await expect(first).toHaveValue("1");
  await expect(consent).not.toBeChecked();
  await expect(consent).toBeEnabled();
  await expect(send).toBeDisabled();
  expect(await calls()).toEqual([preview, post]);
  await expect(panel).toContainText("More events follow this batch");
  await page.evaluate(
    (result) => window.workbenchFixture.setFramingResult(result),
    receipt("noResponse"),
  );
  await consent.check();
  await send.click();
  await expect(panel).toContainText("No HTTP response. Attempts: 2");
  await expect(panel.getByRole("alert")).toContainText(
    "Delivery of this batch is unconfirmed",
  );
  await expect(first).toHaveValue("1");
  await expect(consent).not.toBeChecked();
  await expect(send).toBeDisabled();
  expect(await calls()).toEqual([preview, post, post]);

  await page.evaluate(
    (result) => window.workbenchFixture.setFramingResult(result),
    receipt("delivered"),
  );
  await consent.check();
  await send.click();
  await expect(panel).toContainText("Next event 3");
  await expect(first).toHaveValue("3");
  await expect(consent).not.toBeChecked();
  await expect(consent).toBeDisabled();
  await expect(send).toBeDisabled();
  await expect(panel).not.toContainText("More events follow this batch");
  expect(await calls()).toEqual([preview, post, post, post]);
  await panel.getByText("Recent submissions (3)").click();
  const rows = panel.getByRole("listitem");
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toContainText("Delivered · Attempts: 1 · HTTP 204");
  await expect(rows.nth(0)).toContainText("Events [1, 3)");
  await expect(rows.nth(0)).toContainText("Idempotency-Key " + batch.sha256);
  await expect(rows.nth(1)).toContainText("Delivery unconfirmed · Attempts: 2");
  await expect(rows.nth(1)).not.toContainText("HTTP 0");
  await expect(rows.nth(2)).toContainText("HTTP 503");
  await panel
    .getByRole("button", { name: "Export recent submissions (JSON)" })
    .click();
  const content = await savedReceipts(page);
  const fields = {
    startEventSeq: "1",
    endEventSeq: "3",
    rxCount: 1,
    byteCount: 3,
    idempotencyKey: batch.sha256,
  };
  expect(JSON.parse(content)).toEqual({
    schemaVersion: 2,
    origin: {
      hostId,
      instanceEpoch: "1",
      sessionId: "session",
      sessionEpoch: "1",
      archiveSha256: "e".repeat(64),
      receiverSha256: createHash("sha256").update(url).digest("hex"),
    },
    limit: 8,
    submissions: [
      { ...fields, outcome: "delivered", attempts: 1, httpStatus: 204 },
      { ...fields, outcome: "failed", attempts: 2, httpStatus: null },
      { ...fields, outcome: "failed", attempts: 2, httpStatus: 503 },
    ],
  });
  await expect(first).toHaveValue("3");
  expect(await calls()).toEqual([preview, post, post, post]);
  await first.fill("1");
  await page.evaluate(
    (result) => window.workbenchFixture.setFramingResult(result),
    receipt("preview"),
  );
  await panel.getByRole("button", { name: "Preview batch" }).click();
  await expect(panel.getByRole("alert")).toContainText(
    "already received a successful response",
  );
  await expect(consent).not.toBeChecked();
  await expect(send).toBeDisabled();
  expect(await calls()).toEqual([preview, post, post, post, preview]);
  for (const start of ["2", "3"]) {
    await first.fill(start);
    await page.evaluate(
      (result) => window.workbenchFixture.setFramingResult(result),
      receipt("preview", start, undefined, {
        ...batch,
        endEventSeq: "4",
        sha256: start.repeat(64),
      }),
    );
    await panel.getByRole("button", { name: "Preview batch" }).click();
    await expect(consent).toBeEnabled();
    await expect(consent).not.toBeChecked();
    await expect(send).toBeDisabled();
    if (start === "2")
      await expect(panel.getByRole("alert")).toContainText(
        "overlaps a previous submission [1, 3)",
      );
    else await expect(panel.getByRole("alert")).toHaveCount(0);
  }
  await panel.getByLabel("HTTP endpoint").fill(url + "/other");
  await expect(panel.getByText(/Recent submissions/)).toHaveCount(0);
  await expect(panel.getByRole("alert")).toHaveCount(0);
});

test("receiver cooldown survives a fresh preview and a competing send", async ({
  page,
}) => {
  await page.clock.install();
  const panel = await openPush(page, "en");
  const consent = panel.getByRole("checkbox");
  const send = panel.getByRole("button", { name: "Send RX batch" });
  const timer = panel.getByRole("timer");
  const first = panel.getByLabel("First event");
  await panel.getByLabel("HTTP endpoint").fill("http://127.0.0.1:8765/rx");
  await page.evaluate(
    (result) => window.workbenchFixture.setFramingResult(result),
    receipt("preview", "1", 60),
  );
  await panel.getByRole("button", { name: "Preview batch" }).click();
  await expect(timer).toContainText("Retry available in 60 s");
  await expect(consent).toBeDisabled();
  await expect(send).toBeDisabled();
  await page.clock.fastForward(61000);
  await expect(timer).toHaveCount(0);
  await expect(consent).not.toBeChecked();
  expect((await pushCalls(page)).map((call) => call.actionId)).toEqual([
    previewId,
  ]);

  await page.evaluate(
    (result) => window.workbenchFixture.setFramingResult(result),
    receipt("cooldown", "1", 30),
  );
  await consent.check();
  await send.click();
  await expect(timer).toContainText("Retry available in 30 s");
  await expect(panel.getByText(/Recent submissions/)).toHaveCount(0);
  await expect(consent).not.toBeChecked();
  await expect(consent).toBeDisabled();
  await expect(send).toBeDisabled();
  await page.clock.fastForward(31000);
  await expect(timer).toHaveCount(0);
  await expect(first).toHaveValue("1");
  await expect(panel).toContainText(batch.sha256);
  await expect(consent).toBeEnabled();
  await expect(consent).not.toBeChecked();
  await expect(send).toBeDisabled();
  expect((await pushCalls(page)).map((call) => call.actionId)).toEqual([
    previewId,
    actionId,
  ]);
});

test("imported successful deliveries warn on matching and overlapping previews without resending", async ({
  page,
}) => {
  const panel = await openPush(page, "en");
  const url = "http://127.0.0.1:8765/rx";
  const endpoint = panel.getByLabel("HTTP endpoint");
  const first = panel.getByLabel("First event");
  const preview = panel.getByRole("button", { name: "Preview batch" });
  const consent = panel.getByRole("checkbox");
  const send = panel.getByRole("button", { name: "Send RX batch" });
  const alert = panel.getByRole("alert");
  const result = (value: ReturnType<typeof receipt>) =>
    page.evaluate((r) => window.workbenchFixture.setFramingResult(r), value);
  await endpoint.fill(url);
  await preview.click();
  await consent.check();
  await result(receipt("delivered"));
  await send.click();
  await expect(first).toHaveValue("3");
  await panel.getByText("Recent submissions (1)").click();
  await panel
    .getByRole("button", { name: "Export recent submissions (JSON)" })
    .click();
  const content = await savedReceipts(page);
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await page.getByRole("button", { name: /HTTP Push/i }).click();
  await endpoint.fill(url);
  await first.fill("10");
  await importReceipts(
    panel.getByRole("button", { name: en["httpPush.openHistory"] }),
    content,
  );
  await expect(panel).toContainText("No unconfirmed batches to review");
  await expect(
    panel.getByRole("button", { name: /Preview (saved|original) batch/ }),
  ).toHaveCount(0);
  await expect(first).toHaveValue("10");
  await expect(consent).not.toBeChecked();
  await expect(send).toBeDisabled();
  expect(await pushCalls(page)).toHaveLength(2);

  await first.fill("1");
  await result(receipt("preview"));
  await preview.click();
  await expect(alert).toContainText(
    "The imported history reports a successful response",
  );
  await expect(consent).not.toBeChecked();
  await expect(send).toBeDisabled();
  await first.fill("2");
  await result(
    receipt("preview", "2", undefined, {
      ...batch,
      endEventSeq: "4",
      sha256: "b".repeat(64),
    }),
  );
  await preview.click();
  await expect(alert).toContainText("overlaps a previous submission [1, 3)");
  await expect(consent).not.toBeChecked();
  await expect(send).toBeDisabled();
  await endpoint.fill(url + "/other");
  await preview.click();
  await expect(consent).toBeEnabled();
  await expect(alert).toHaveCount(0);
  expect((await pushCalls(page)).map((call) => call.actionId)).toEqual([
    previewId,
    actionId,
    previewId,
    previewId,
    previewId,
  ]);
});

test("an unknown submission can be rechecked only for its receiver after reopening the panel", async ({
  page,
}) => {
  const panel = await openPush(page, "en");
  const url = "http://127.0.0.1:8765/rx";
  const endpoint = panel.getByLabel("HTTP endpoint");
  await endpoint.fill(url);
  await panel.getByRole("button", { name: "Preview batch" }).click();
  const consent = panel.getByRole("checkbox");
  await consent.check();
  // A preview is not a valid POST receipt, even when its body digest matches.
  await page.evaluate(
    (result) => window.workbenchFixture.setFramingResult(result),
    receipt("preview"),
  );
  await panel.getByRole("button", { name: "Send RX batch" }).click();
  await expect(panel.getByRole("status")).toContainText("Delivery unconfirmed");
  await expect(consent).not.toBeChecked();
  await panel.getByText("Recent submissions (1)").click();
  await panel
    .getByRole("button", { name: "Export recent submissions (JSON)" })
    .click();
  const content = await savedReceipts(page);
  const saved: { submissions: Record<string, unknown>[] } = JSON.parse(content);
  expect(saved).toMatchObject({
    submissions: [
      {
        startEventSeq: "1",
        outcome: "unknown",
        attempts: null,
        httpStatus: null,
        idempotencyKey: batch.sha256,
      },
    ],
  });
  await expect(consent).not.toBeChecked();
  await expect(panel.getByLabel("First event")).toHaveValue("1");
  expect(await pushCalls(page)).toHaveLength(2);

  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await page.getByRole("button", { name: /HTTP Push/i }).click();
  const open = panel.getByRole("button", {
    name: en["httpPush.openHistory"],
  });
  const loadHistory = (json = content) => importReceipts(open, json);
  const recheck = panel.getByRole("button", {
    name: /Preview saved batch/,
  });
  await expect(endpoint).toHaveValue("");
  await expect(open).toHaveCount(0);
  await endpoint.fill(url + "/other");
  await loadHistory();
  await expect(panel.getByRole("alert")).toContainText("Cannot use this file");
  await expect(recheck).toHaveCount(0);
  expect(await pushCalls(page)).toHaveLength(2);

  await endpoint.fill(url);
  await loadHistory(content.padEnd(16 * 1024 + 1));
  await expect(panel.getByRole("alert")).toContainText("Cannot use this file");
  await expect(recheck).toHaveCount(0);
  const first = panel.getByLabel("First event");
  await first.fill("10");
  await page.evaluate(
    (r) => window.workbenchFixture.setFramingResult(r),
    receipt("preview", "10", undefined, {
      ...batch,
      endEventSeq: "12",
      sha256: "c".repeat(64),
    }),
  );
  await panel.getByRole("button", { name: "Preview batch" }).click();
  await consent.check();
  // Skipping TX #1 leaves the same RX body. The newest retry is first.
  saved.submissions.unshift({ ...saved.submissions[0], startEventSeq: "2" });
  await loadHistory(JSON.stringify(saved));
  await expect(recheck).toHaveCount(1);
  await expect(recheck).toBeVisible();
  await expect(recheck).toHaveText("Preview saved batch [2, 3)");
  await page.setViewportSize({ width: 390, height: 720 });
  await expect
    .poll(() => panel.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
    .toBe(true);
  await recheck.scrollIntoViewIfNeeded();
  await page.screenshot({ path: test.info().outputPath("receipt-review.png") });
  await expect(first).toHaveValue("10");
  await expect(consent).not.toBeChecked();
  await expect(consent).toBeDisabled();
  expect(await pushCalls(page)).toHaveLength(3);

  await page.evaluate(
    (r) => window.workbenchFixture.setFramingResult(r),
    receipt("preview", "2", 60),
  );
  await recheck.click();
  await expect(panel.getByRole("status")).toContainText("Nothing sent");
  await expect(first).toHaveValue("2");
  await expect(panel.getByLabel("Stop before event")).toHaveValue("3");
  await expect(panel.getByRole("timer")).toBeVisible();
  await expect(consent).not.toBeChecked();
  await expect(consent).toBeDisabled();
  await expect(
    panel.getByRole("button", { name: "Send RX batch" }),
  ).toBeDisabled();
  await expect(panel.getByText(/Recent submissions \(/)).toHaveCount(0);
  const calls = await pushCalls(page);
  expect(calls.map((call) => call.actionId)).toEqual([
    previewId,
    actionId,
    previewId,
    previewId,
  ]);
  expect(calls[3]!.params).toEqual({
    url,
    startEventSeq: "2",
    stopBefore: "3",
  });
});

test("a retry gap retires consent but preserves the sent batch key for reconciliation", async ({
  page,
}) => {
  const panel = await openPush(page, "en");
  await panel.getByLabel("HTTP endpoint").fill("http://127.0.0.1:8765/rx");
  await panel.getByLabel("Retries").fill("1");
  const preview = panel.getByRole("button", { name: "Preview batch" });
  await preview.click();
  const consent = panel.getByRole("checkbox");
  await consent.check();
  await page.evaluate(
    (result) => window.workbenchFixture.setFramingResult(result),
    receipt("gap"),
  );
  const send = panel.getByRole("button", { name: "Send RX batch" });
  await send.click();
  const status = panel.getByRole("status");
  await expect(status).toContainText("Retries stopped");
  await expect(status).toContainText("Idempotency-Key " + batch.sha256);
  await expect(panel.getByLabel("First event")).toHaveValue("1");
  await expect(consent).toBeDisabled();
  await expect(consent).not.toBeChecked();
  await expect(send).toBeDisabled();
  await expect(preview).toBeEnabled();
  expect(await pushCalls(page)).toHaveLength(2);
  await panel.getByText("Recent submissions (1)").click();
  const recheck = panel.getByRole("button", { name: /Preview original batch/ });
  await page.evaluate(() => window.workbenchFixture.holdNextFraming());
  await recheck.click();
  await expect(recheck).toBeDisabled();
  await expect.poll(async () => (await pushCalls(page)).length).toBe(3);
  await panel.getByRole("button", { name: "Stop preview" }).click();
  await expect(status).toContainText("Preview stopped");
  await expect(consent).toBeDisabled();
  await page.evaluate(
    (result) => window.workbenchFixture.setFramingResult(result),
    receipt("preview"),
  );
  await recheck.click();
  await expect(status).toContainText("Nothing sent");
  await expect(consent).toBeEnabled();
  await expect(panel.getByRole("alert")).toContainText(
    "Delivery of this batch is unconfirmed",
  );
  await expect(consent).not.toBeChecked();
  await expect(send).toBeDisabled();
  expect(await pushCalls(page)).toHaveLength(4);
});

test("rechecking a receipt only restores an exact original batch and never posts", async ({
  page,
}) => {
  const panel = await openPush(page, "en");
  const url = "http://127.0.0.1:8765/rx";
  await panel.getByLabel("HTTP endpoint").fill(url);
  await panel.getByLabel("Retries").fill("1");
  const first = panel.getByLabel("First event");
  const end = panel.getByLabel("Stop before event");
  const consent = panel.getByRole("checkbox");
  const send = panel.getByRole("button", { name: "Send RX batch" });
  const status = panel.getByRole("status");
  const result = async (value: ReturnType<typeof receipt>) => {
    await page.evaluate(
      (r) => window.workbenchFixture.setFramingResult(r),
      value,
    );
  };
  await panel.getByRole("button", { name: "Preview batch" }).click();
  await consent.check();
  await result(receipt("noResponse"));
  await send.click();
  await panel.getByText("Recent submissions (1)").click();
  const recheck = panel.getByRole("button", {
    name: "Preview original batch [1, 3)",
  });
  await first.fill("10");
  await end.fill("18");
  await result(
    receipt("preview", "10", undefined, {
      ...batch,
      endEventSeq: "12",
      sha256: "c".repeat(64),
    }),
  );
  await panel.getByRole("button", { name: "Preview batch" }).click();
  await consent.check();
  await expect(send).toBeEnabled();

  for (const changed of [
    { ...batch, sha256: "b".repeat(64) },
    { ...batch, endEventSeq: "2" },
    { ...batch, byteCount: 4 },
  ]) {
    await result(receipt("preview", "1", undefined, changed));
    await recheck.press("Enter");
    await expect(status).toContainText("Preview not restored");
    await expect(status).toBeFocused();
    await expect(first).toHaveValue("10");
    await expect(end).toHaveValue("18");
    await expect(consent).not.toBeChecked();
    await expect(consent).toBeDisabled();
    await expect(send).toBeDisabled();
  }
  await result(receipt("preview", "1", 60));
  await recheck.click();
  await expect(status).toContainText("Nothing sent");
  await expect(first).toHaveValue("1");
  await expect(end).toHaveValue("3");
  await expect(panel.getByRole("timer")).toBeVisible();
  await expect(consent).not.toBeChecked();
  await expect(consent).toBeDisabled();
  await expect(send).toBeDisabled();
  await expect(panel.getByRole("listitem")).toHaveCount(1);
  const calls = await pushCalls(page);
  expect(calls.filter((c) => c.actionId === actionId)).toHaveLength(1);
  expect(calls.slice(3)).toMatchObject(
    Array.from({ length: 4 }, () => ({
      actionId: previewId,
      params: { url, startEventSeq: "1", stopBefore: "3" },
    })),
  );
});

for (const language of ["zh", "en"] as const) {
  test(`bounded backlog inspection counts mixed pages without changing the cursor or granting consent (${language})`, async ({
    page,
  }) => {
    const t = createTranslator(language === "zh" ? zhCN : en);
    await page.setViewportSize({ width: 390, height: 720 });
    const panel = await openPush(page, language);
    const url = "http://127.0.0.1:8765/rx";
    await panel.getByLabel(t("httpPush.url")).fill(url);
    const inspect = panel.getByRole("button", {
      name: t("httpPush.inspectBacklog"),
    });
    const first = panel.getByLabel(t("httpPush.first"));
    const end = panel.getByLabel(t("httpPush.stopBefore"));
    await expect(inspect).toBeDisabled();
    await end.fill("5");
    await panel
      .getByRole("button", { name: t("httpPush.preview"), exact: true })
      .click();
    const consent = panel.getByRole("checkbox");
    await consent.check();
    await page.evaluate(
      ([one, two, three]) =>
        window.workbenchFixture.setFramingResult(one, two, three),
      [
        receipt("preview"),
        receipt("empty", "3"),
        receipt("preview", "4", undefined, {
          ...batch,
          endEventSeq: "5",
          byteCount: 0,
        }),
      ] as const,
    );
    await inspect.press("Enter");
    const result = t("httpPush.checkedBacklog", {
      start: "1",
      end: "5",
      count: 2,
      bytes: 3,
      batches: 2,
    });
    await expect(panel).toContainText(result);
    await expect(first).toHaveValue("1");
    await expect(consent).toBeDisabled();
    await expect(consent).not.toBeChecked();
    await expect(
      panel.getByRole("button", { name: t("httpPush.send") }),
    ).toBeDisabled();
    expect(await pushCalls(page)).toMatchObject(
      ["1", "1", "3", "4"].map((startEventSeq) => ({
        actionId: previewId,
        params: { url, startEventSeq, stopBefore: "5" },
      })),
    );
    expect(
      await panel.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    ).toBe(true);
    await end.fill("20");
    await expect(panel).not.toContainText(result);
    const starts = Array.from({ length: 8 }, (_, i) => String(1 + i));
    await page.evaluate(
      ([first, ...rest]) =>
        window.workbenchFixture.setFramingResult(first, ...rest),
      [
        receipt("empty"),
        ...starts.slice(1).map((cursor) => receipt("empty", cursor)),
      ] as const,
    );
    await inspect.click();
    await expect(panel).toContainText(
      t("httpPush.partialBacklog", {
        start: "1",
        end: "9",
        count: 0,
        bytes: 0,
        batches: 0,
        remaining: "11",
      }),
    );
    await expect(first).toHaveValue("1");
    expect((await pushCalls(page)).slice(4)).toMatchObject(
      starts.map((startEventSeq) => ({
        actionId: previewId,
        params: { url, startEventSeq, stopBefore: "20" },
      })),
    );
  });
}

test("preview skips non-RX pages and requires consent for the first RX page", async ({
  page,
}) => {
  const panel = await openPush(page, "en");
  const url = "http://127.0.0.1:8765/rx";
  await panel.getByLabel("HTTP endpoint").fill(url);
  await page.evaluate(
    ([empty, rx]) => window.workbenchFixture.setFramingResult(empty, rx),
    [receipt("empty"), receipt("preview", "2")] as const,
  );
  await panel.getByRole("button", { name: "Preview batch" }).click();
  const first = panel.getByLabel("First event");
  const consent = panel.getByRole("checkbox");
  const send = panel.getByRole("button", { name: "Send RX batch" });
  await expect(consent).toBeEnabled();
  await expect(first).toHaveValue("2");
  await expect(consent).not.toBeChecked();
  await expect(send).toBeDisabled();
  const previews = ["1", "2"].map((startEventSeq) => ({
    actionId: previewId,
    params: { url, startEventSeq },
  }));
  expect(await pushCalls(page)).toMatchObject(previews);
  await page.evaluate(
    (result) => window.workbenchFixture.setFramingResult(result),
    receipt("delivered", "2"),
  );
  await consent.check();
  await send.click();
  await expect(first).toHaveValue("3");
  await expect(consent).toBeDisabled();
  expect(await pushCalls(page)).toMatchObject([
    ...previews,
    { actionId, params: { url, startEventSeq: "2", retries: 0, batch } },
  ]);
});
test("preview stops at eight non-RX pages even when more events follow", async ({
  page,
}) => {
  const panel = await openPush(page, "en");
  const url = "http://127.0.0.1:8765/rx";
  await panel.getByLabel("HTTP endpoint").fill(url);
  const cursors = Array.from({ length: 8 }, (_, index) => String(index + 1));
  await page.evaluate(
    ([first, ...rest]) =>
      window.workbenchFixture.setFramingResult(first, ...rest),
    [
      receipt("empty"),
      ...cursors.slice(1).map((cursor) => receipt("empty", cursor)),
    ] as const,
  );
  const preview = panel.getByRole("button", { name: "Preview batch" });
  await preview.click();
  await expect(panel.getByLabel("First event")).toHaveValue("9");
  await expect(preview).toBeEnabled();
  await expect(panel.getByRole("checkbox")).toBeDisabled();
  expect(await pushCalls(page)).toMatchObject(
    cursors.map((startEventSeq) => ({
      actionId: previewId,
      params: { url, startEventSeq },
    })),
  );
});

for (const language of ["zh", "en"] as const) {
  test(`a detached HTTP submission is recoverable only at its original endpoint (${language})`, async ({
    page,
  }, info) => {
    const t = createTranslator(language === "en" ? en : zhCN);
    await page.setViewportSize({
      width: language === "zh" ? 400 : 980,
      height: 760,
    });
    const panel = await openPush(page, language);
    const endpoint = panel.getByLabel(t("httpPush.url"), { exact: true });
    const url = "http://127.0.0.1:8765/rx";
    await endpoint.fill(url);
    await panel
      .getByRole("button", { name: t("httpPush.preview"), exact: true })
      .click();
    const consent = panel.getByRole("checkbox");
    const send = panel.getByRole("button", {
      name: t("httpPush.send"),
      exact: true,
    });
    await consent.check();
    await page.evaluate(() => window.workbenchFixture.holdNextFraming());
    await send.click();
    await expect(
      panel.getByRole("button", { name: t("httpPush.stopWaiting") }),
    ).toBeVisible();
    await expect(panel.getByRole("alert")).toHaveCount(0);
    const op = await page.evaluate(() =>
      window.workbenchFixture.lastFramingOperation()!,
    );
    expect(op.state).toBe("running");
    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
    await page.getByRole("button", { name: /HTTP Push/i }).click();
    await expect(endpoint).toHaveValue("");
    const recover = panel.getByRole("button", {
      name:
        language === "zh" ? /查看未确认的提交/ : /View unconfirmed submissions/,
    });
    await endpoint.fill(url + "/other");
    await expect(recover).toHaveCount(0);
    await endpoint.fill(url);
    await expect(recover).toBeVisible();
    await endpoint.fill(url + "/other");
    await expect(recover).toHaveCount(0);
    await endpoint.fill(url);
    await recover.scrollIntoViewIfNeeded();
    await page.screenshot({
      path: info.outputPath("reentry-" + language + ".png"),
    });
    await expect(recover).toBeVisible();
    await expect(consent).not.toBeChecked();
    await expect(send).toBeDisabled();
    await expect(
      panel.getByRole("group", { name: t("httpPush.summary") }),
    ).toHaveCount(0);
    await recover.press("Enter");
    const check = panel.getByRole("button", {
      name: t("httpPush.checkRange", { start: "1", end: "3" }),
      exact: true,
    });
    await expect(check).toBeFocused();
    await auditAccessibility(page, info, "pending-" + language);
    await page.screenshot({
      path: info.outputPath("recover-" + language + ".png"),
    });
    await check.press("Enter");
    await expect(panel.getByRole("status")).toContainText(
      t("httpPush.running"),
    );
    await finishHeldPush(page, op, receipt("delivered"));
    await check.press("Enter");
    await expect(panel.getByRole("status")).toContainText(
      t("httpPush.checked"),
    );
    await expect(panel.getByRole("listitem")).toContainText("HTTP 204");
    await expect(
      panel.getByLabel(t("httpPush.first"), { exact: true }),
    ).toHaveValue("1");
    await expect(consent).not.toBeChecked();
    await expect(send).toBeDisabled();
    await expect(check).toHaveCount(0);
    await expect(recover).toHaveCount(0);
    await endpoint.fill(url + "/other");
    await endpoint.fill(url);
    await expect(recover).toHaveCount(0);
    expect((await pushCalls(page)).map((call) => call.actionId)).toEqual([
      previewId,
      actionId,
    ]);
  });
}

test("stopping the wait for an accepted POST keeps its unknown receipt without cancelling the Host task", async ({
  page,
}) => {
  const panel = await openPush(page, "en");
  const url = "http://127.0.0.1:8765/rx";
  await panel.getByLabel("HTTP endpoint").fill(url);
  const preview = panel.getByRole("button", { name: "Preview batch" });
  const consent = panel.getByRole("checkbox");
  const send = panel.getByRole("button", { name: "Send RX batch" });
  await preview.click();
  await consent.check();
  await page.evaluate(() => window.workbenchFixture.holdNextFraming());
  await send.click();
  const status = panel.getByRole("status");
  const stop = panel.getByRole("button", { name: "Stop waiting" });
  await expect(stop).toBeVisible();
  await expect(status).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(stop).toBeFocused();
  await auditAccessibility(page, test.info(), "stop-waiting");
  await page.screenshot({
    path: test.info().outputPath("stop-waiting.png"),
    animations: "disabled",
  });
  await page.keyboard.press("Enter");
  await expect(status).toBeFocused();
  await expect(status).toContainText("Stopped waiting");
  await expect(status).toContainText("Check the receiver");
  await expect(panel.getByLabel("First event")).toHaveValue("1");
  await expect(preview).toBeEnabled();
  await expect(consent).not.toBeChecked();
  await expect(consent).toBeDisabled();
  await expect(send).toBeDisabled();

  await panel.getByText("Recent submissions (1)").click();
  await panel
    .getByRole("button", { name: "Export recent submissions (JSON)" })
    .click();
  expect(JSON.parse(await savedReceipts(page))).toMatchObject({
    submissions: [
      {
        outcome: "unknown",
        attempts: null,
        httpStatus: null,
        idempotencyKey: batch.sha256,
      },
    ],
  });
  expect(
    await page.evaluate(() => window.workbenchFixture.lastFramingOperation()),
  ).toMatchObject({ actionId, state: "running" });
  await panel
    .getByRole("button", { name: "Preview original batch [1, 3)" })
    .click();
  await expect(status).toContainText("Nothing sent");
  await expect(panel.getByRole("alert")).toContainText("Check the receiver");
  await expect(consent).toBeEnabled();
  await expect(consent).not.toBeChecked();
  await expect(send).toBeDisabled();
  await expect(panel.getByRole("listitem")).toHaveCount(1);
  expect(await pushCalls(page)).toMatchObject([
    { actionId: previewId },
    { actionId },
    {
      actionId: previewId,
      params: { url, startEventSeq: "1", stopBefore: "3" },
    },
  ]);
});

for (const [outcome, httpStatus, attempts] of [
  ["delivered", 204, 1],
  ["failed", 503, 2],
  ["mismatch", 204, 1],
] as const) {
  test(`checking the original HTTP result updates only its receipt (${outcome}, HTTP ${httpStatus})`, async ({
    page,
  }) => {
    const panel = await openPush(page, "en");
    const first = panel.getByLabel("First event");
    const preview = panel.getByRole("button", { name: "Preview batch" });
    const consent = panel.getByRole("checkbox");
    const send = panel.getByRole("button", { name: "Send RX batch" });
    await panel.getByLabel("HTTP endpoint").fill("http://127.0.0.1:8765/rx");
    await panel.getByLabel("Retries").fill("1");
    await preview.click();
    await consent.check();
    await page.evaluate(() => window.workbenchFixture.holdNextFraming());
    await send.click();
    await panel.getByRole("button", { name: "Stop waiting" }).click();
    await panel.getByText("Recent submissions (1)").click();
    const op = await page.evaluate(() =>
      window.workbenchFixture.lastFramingOperation()!,
    );
    expect(op).toMatchObject({ actionId, state: "running" });
    const reads = () =>
      page.evaluate(
        (id) =>
          window.workbenchFixture.queryInputs
            .filter(
              (query) =>
                (query.actionId === "operation.get" &&
                  query.params.operationId === id) ||
                (query.actionId === "file.read" && query.target.id === id),
            )
            .map((query) => query.actionId),
        op.operationId,
      );
    const row = panel.getByRole("listitem");
    const check = row.getByRole("button", {
      name: "Check original result [1, 3)",
      exact: true,
    });
    const initial = await reads();
    await check.press("Enter");
    await expect(panel.getByRole("status")).toContainText("still running");
    await expect(panel.getByRole("status")).toBeFocused();
    if (outcome === "delivered") {
      await row.screenshot({
        path: test.info().outputPath("check-result.png"),
      });
    }
    await expect.poll(reads).toEqual([...initial, "operation.get"]);
    await expect(check).toBeEnabled();
    await expect(row).toContainText("Delivery unconfirmed");
    await expect(first).toHaveValue("1");

    // A different batch is on screen when the original POST finally settles.
    await first.fill("10");
    const current = { ...batch, endEventSeq: "12", sha256: "c".repeat(64) };
    await page.evaluate(
      (file) => window.workbenchFixture.setFramingResult(file),
      receipt("preview", "10", undefined, current),
    );
    await preview.click();
    const summary = panel.getByRole("group", { name: "Batch preview" });
    await expect(summary).toContainText("Events [10, 12)");
    await finishHeldPush(
      page,
      op,
      outcome === "mismatch"
        ? receipt("delivered", "10", undefined, current)
        : receipt(outcome),
    );
    await expect(row).toContainText("Delivery unconfirmed");
    const before = await reads();
    await check.press("Enter");
    if (outcome === "mismatch") {
      await expect(panel.getByRole("status")).toContainText("Could not verify");
      await expect(row).toContainText("Delivery unconfirmed");
      await expect(row).not.toContainText("HTTP 204");
      await expect(check).toBeEnabled();
      await expect(first).toHaveValue("10");
      await expect(summary).toContainText(current.sha256);
      expect(
        (await pushCalls(page)).filter((call) => call.actionId === actionId),
      ).toHaveLength(1);
      return;
    }
    await expect(row).toContainText(
      (outcome === "delivered" ? "Delivered" : "Delivery unconfirmed") +
        ` · Attempts: ${attempts} · HTTP ${httpStatus}`,
    );
    expect(await reads()).toEqual([...before, "operation.get", "file.read"]);
    await expect(first).toHaveValue("10");
    await expect(summary).toContainText("Events [10, 12)");
    await expect(summary).toContainText(current.sha256);
    await expect(consent).toBeEnabled();
    await expect(consent).not.toBeChecked();
    await expect(send).toBeDisabled();
    await panel
      .getByRole("button", { name: "Export recent submissions (JSON)" })
      .click();
    const content = await savedReceipts(page);
    expect(content).not.toContain(op.operationId);
    expect(JSON.parse(content).submissions).toEqual([
      {
        startEventSeq: "1",
        endEventSeq: "3",
        rxCount: 1,
        byteCount: batch.byteCount,
        idempotencyKey: batch.sha256,
        outcome,
        attempts,
        httpStatus,
      },
    ]);
    expect((await pushCalls(page)).map((call) => call.actionId)).toEqual([
      previewId,
      actionId,
      previewId,
    ]);
  });
}

test("stopping a pending preview keeps the original cursor and allows an explicit restart", async ({
  page,
}) => {
  const panel = await openPush(page, "en");
  await panel.getByLabel("HTTP endpoint").fill("http://127.0.0.1:8765/rx");
  await page.evaluate(() => window.workbenchFixture.holdNextFraming());
  const preview = panel.getByRole("button", { name: "Preview batch" });
  await preview.click();
  await expect
    .poll(() =>
      page.evaluate(
        () => window.workbenchFixture.lastFramingOperation()?.state,
      ),
    )
    .toBe("running");
  await panel.getByRole("button", { name: "Stop preview" }).press("Enter");
  await expect(panel.getByRole("status")).toBeFocused();
  await expect(panel.getByRole("status")).toContainText("Preview stopped");
  await expect(panel.getByLabel("First event")).toHaveValue("1");
  await expect(panel.getByRole("checkbox")).toBeDisabled();
  await preview.click();
  await expect(panel.getByRole("checkbox")).toBeEnabled();
  expect(await pushCalls(page)).toMatchObject(
    [1, 2].map(() => ({ actionId: previewId, params: { startEventSeq: "1" } })),
  );
});
