/// <reference lib="dom" />
import { generateKeyPairSync } from "node:crypto";
import { expect, test } from "@playwright/test";
import type { ActionSpec, Query } from "@serial-workbench/contracts";
import type { NodeQueryHandler } from "../../packages/plugin-sdk/src/node";
import { register } from "../../packages/plugin-sdk/examples/reference-send-preprocess/main";
import manifest from "../../packages/plugin-sdk/examples/reference-send-preprocess/manifest.json" with { type: "json" };
import { validateNodePackageManifest } from "../../packages/contracts/src/generated/validators.mjs";
import { repeatEnterAfterTab } from "./keyboard";
import { seedWorkbenchFixture } from "./workbench.fixture";

for (const [width, language] of [
  [420, "zh"],
  [1240, "en"],
] as const) {
  test(`send preprocessing previews the exact final bytes at ${width}px`, async ({
    page,
  }, info) => {
    const zh = language === "zh";
    const text = {
      open: zh ? "打开 Virtual serial" : "Open Virtual serial",
      send: zh ? "发送" : "Send",
      ending: zh ? "行尾" : "Line ending",
      checksum: zh ? "发送校验" : "Send checksum",
      algorithm: zh ? "算法" : "Algorithm",
      title: zh ? "发送前预处理" : "Send preprocessing",
      enable: zh ? "启用预处理" : "Enable preprocessing",
      example: zh ? "载入 JSON 示例" : "Load JSON example",
      definition: zh ? "步骤定义" : "Step definition",
      preview: zh ? "生成预览" : "Generate preview",
      error: zh ? "请检查步骤定义" : "Check the step definition",
      final: zh ? "最终 HEX · 18 字节" : "Final HEX · 18 bytes",
    };
    await page.setViewportSize({ width, height: 640 });
    await seedWorkbenchFixture(page, { language, sidebarCollapsed: true });
    await page.goto("./#/");
    await page.getByRole("button", { name: text.open, exact: true }).click();

    const sender = page.getByRole("region", { name: text.send, exact: true });
    const draft = sender.locator("textarea.workbench-draft");
    const send = sender.getByRole("button", { name: text.send, exact: true });
    await draft.fill("A你");
    await sender.getByRole("combobox", { name: text.ending }).click();
    await page.getByRole("option", { name: "CRLF", exact: true }).click();
    await sender
      .getByRole("button", { name: text.checksum, exact: true })
      .click();
    const checksum = page.getByRole("dialog", {
      name: text.checksum,
      exact: true,
    });
    await checksum
      .getByRole("combobox", { name: text.algorithm, exact: true })
      .click();
    await page.getByRole("option", { name: "Sum-8", exact: true }).click();
    await page.keyboard.press("Escape");

    const trigger = sender.getByRole("button", {
      name: text.title,
      exact: true,
    });
    const dialog = page.getByRole("dialog", { name: text.title, exact: true });
    const definition = dialog.getByRole("textbox", {
      name: text.definition,
      exact: true,
    });
    const generate = dialog.getByRole("button", {
      name: text.preview,
      exact: true,
    });
    const sent = () => page.evaluate(() => window.workbenchFixture.sentBytes);
    await trigger.click();
    await expect(definition).toBeFocused();
    await dialog
      .getByRole("switch", { name: text.enable, exact: true })
      .click();
    await definition.fill('[{"kind":"json","field":"data","format":"bad"}]');
    await generate.click();
    await expect(dialog.getByRole("status")).toContainText(text.error);
    await expect(send).toBeDisabled();
    expect(await sent()).toEqual([]);

    await dialog
      .getByRole("button", { name: text.example, exact: true })
      .click();
    await generate.click();
    await expect(
      dialog.getByRole("region", { name: text.final }),
    ).toContainText("0D 0A D6");
    const bounds = await dialog.boundingBox();
    expect(bounds).not.toBeNull();
    if (!bounds) throw new Error("Missing preprocessing layout");
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
    const resultBounds = await dialog
      .getByRole("region", { name: text.final })
      .boundingBox();
    expect(resultBounds).not.toBeNull();
    if (!resultBounds) throw new Error("Missing final byte region");
    expect(resultBounds.y + resultBounds.height).toBeLessThanOrEqual(
      bounds.y + bounds.height,
    );
    await dialog.screenshot({ path: info.outputPath("send-preprocess.png") });
    const original = await definition.inputValue();
    await definition.fill(original.padEnd(16384) + "!");
    await expect(definition).toHaveAccessibleDescription(/16384/);
    await expect(dialog.getByRole("region", { name: text.final })).toHaveCount(
      0,
    );
    await expect(generate).toBeDisabled();
    await expect(send).toBeDisabled();
    await dialog.screenshot({
      path: info.outputPath("definition-limit-" + language + ".png"),
    });
    await definition.fill(original);
    await expect(generate).toBeEnabled();
    await expect(send).toBeDisabled();
    await expect(dialog.getByRole("region", { name: text.final })).toHaveCount(
      0,
    );
    await generate.click();
    await expect(
      dialog.getByRole("region", { name: text.final }),
    ).toContainText("0D 0A D6");
    expect(await sent()).toEqual([]);
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();

    await sender
      .getByRole("button", { name: text.checksum, exact: true })
      .click();
    await expect(checksum).toContainText("[0, 15)");
    await expect(checksum).toContainText("[0, 18) / 18");
    await expect(checksum).toContainText("0D 0A D6");
    await page.keyboard.press("Escape");
    await draft.fill("B你");
    await expect(send).toBeDisabled();
    expect(await sent()).toEqual([]);
    await trigger.click();
    await generate.click();
    await expect(
      dialog.getByRole("region", { name: text.final }),
    ).toContainText("0D 0A D7");
    await page.keyboard.press("Escape");
    await send.click();
    const bytes = Buffer.concat([
      Buffer.from('{"data":"B你"}\r\n'),
      Buffer.of(0xd7),
    ]);
    await expect.poll(sent).toEqual([bytes.toString("base64")]);
  });
}

test("send preprocessing uses the current session query and sends only its preview", async ({
  page,
}) => {
  const actionId = "test.preprocess.transform";
  const deniedId = "test.preprocess.writes";
  const revealTarget = { pageId: "workbench", panelId: "send" };
  const action: ActionSpec = {
    actionId,
    kind: "query",
    inputSchema: {},
    outputSchema: {},
    targetKinds: ["session"],
    executionLocation: "resource_host",
    permissions: ["content.read"],
    stateScopes: [],
    eventTypes: [],
    cancellation: "none",
    revealTarget,
  };
  await page.setViewportSize({ width: 1240, height: 720 });
  await seedWorkbenchFixture(page, {
    sidebarCollapsed: true,
    extraActions: [
      action,
      {
        ...action,
        actionId: deniedId,
        permissions: ["device.modify"],
      },
    ],
    extensionQueryResults: {
      [actionId]: { kind: "extension", value: { output: "QgA=" } },
    },
  });
  await page.goto("./#/");
  await page.getByRole("button", { name: "Open Virtual serial" }).click();
  const sender = page.getByRole("region", { name: "Send", exact: true });
  const send = sender.getByRole("button", { name: "Send", exact: true });
  const dialog = page.getByRole("dialog", { name: "Send preprocessing" });
  const definition = dialog.getByRole("textbox", { name: "Step definition" });
  const generate = dialog.getByRole("button", { name: "Generate preview" });
  const requests = () =>
    page.evaluate(
      ([allowed, denied]) => ({
        queries: window.workbenchFixture.queryInputs.filter(
          (query) => query.actionId === allowed || query.actionId === denied,
        ),
        sent: window.workbenchFixture.sentBytes,
      }),
      [actionId, deniedId],
    );
  const step = (id: string) =>
    JSON.stringify([
      {
        kind: "query",
        actionId: id,
        input: "payload",
        output: "output",
        params: { mode: "fixture" },
      },
    ]);

  await sender.locator("textarea.workbench-draft").fill("A");
  await sender.getByRole("button", { name: "Send preprocessing" }).click();
  await dialog.getByRole("switch", { name: "Enable preprocessing" }).click();
  await definition.fill(step(deniedId));
  await generate.click();
  await expect(dialog.getByRole("status")).toContainText("Step 1");
  await expect(send).toBeDisabled();
  expect(await requests()).toEqual({ queries: [], sent: [] });

  const exact = step(actionId).padEnd(16384);
  await definition.selectText();
  await page.keyboard.insertText(exact + "X");
  await expect(generate).toBeDisabled({ timeout: 1600 });
  expect((await definition.inputValue()).length).toBe(16385);
  await expect(definition).toHaveAccessibleDescription(/16384/);
  await expect(send).toBeDisabled();
  expect(await requests()).toEqual({ queries: [], sent: [] });
  await definition.fill(exact);
  await generate.click();
  await expect(
    dialog.getByRole("region", { name: "Final HEX · 2 bytes" }),
  ).toHaveText(/42 00/);
  expect(await requests()).toEqual({
    queries: [
      expect.objectContaining({
        actionId,
        revealTarget,
        params: { mode: "fixture", payload: "QQ==" },
        target: expect.objectContaining({
          kind: "session",
          id: "session",
          sessionId: "session",
          sessionEpoch: "1",
        }),
      }),
    ],
    sent: [],
  });
  await page.keyboard.press("Escape");
  await send.click();
  await expect.poll(async () => (await requests()).sent).toEqual(["QgA="]);

  const now = Date.now();
  await page.clock.install({ time: now });
  await page.clock.pauseAt(now + 1000);
  await send.focus();
  await page.keyboard.down("Space");
  await page.clock.runFor(350);
  await page.keyboard.up("Space");
  await expect
    .poll(async () => (await requests()).sent)
    .toEqual(["QgA=", "QgA="]);
  expect((await requests()).queries).toHaveLength(1);
});

test("held Enter cannot replace the step definition or generate a preview", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, { language: "en", sidebarCollapsed: true });
  await page.goto("./#/");
  await page.getByRole("button", { name: "Open Virtual serial" }).click();
  const sender = page.getByRole("region", { name: "Send", exact: true });
  const send = sender.getByRole("button", { name: "Send", exact: true });
  const trigger = sender.getByRole("button", { name: "Send preprocessing" });
  await sender.locator("textarea.workbench-draft").fill("A");
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "Send preprocessing" });
  const field = dialog.getByRole("textbox", { name: "Step definition" });
  const example = dialog.getByRole("button", { name: "Load JSON example" });
  const generate = dialog.getByRole("button", { name: "Generate preview" });
  await dialog.getByRole("switch", { name: "Enable preprocessing" }).click();
  const original = '[{"kind":"json","field":"x","format":"text"}]';
  await field.fill(original);
  await page.keyboard.down("Enter");
  try {
    await page.keyboard.press("Shift+Tab");
    await expect(example).toBeFocused();
    await page.keyboard.down("Enter");
  } finally {
    await page.keyboard.up("Enter");
  }
  await expect(field).toHaveValue(original + "\n", { timeout: 1800 });
  await repeatEnterAfterTab(page, field, generate);
  await expect(field).toHaveValue(original + "\n\n");
  await expect(send).toBeDisabled();
  await expect(dialog.getByRole("region")).toHaveCount(0);
  await example.click();
  const restore = dialog.getByRole("button", {
    name: "Restore previous definition",
  });
  await expect(restore).toBeFocused();
  await expect(field).not.toHaveValue(original + "\n\n");
  await page.keyboard.press("Escape");
  await trigger.click();
  await restore.click();
  await expect(field).toHaveValue(original + "\n\n");
  await expect(send).toBeDisabled();
  await generate.click();
  await expect(dialog.getByRole("region")).toContainText(
    "7B 22 78 22 3A 22 41 22 7D",
  );
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("the two market queries compose one preview and an encryption failure sends nothing", async ({
  page,
}) => {
  const packageManifest: unknown = manifest;
  if (!validateNodePackageManifest(packageManifest))
    throw new Error("Invalid preprocessing manifest");
  const extraActions = packageManifest.contributes.queries;
  const compress = "swb.reference.send-preprocess.compressZlib";
  const encrypt = "swb.reference.send-preprocess.encryptJwe";
  const handlers = new Map<string, NodeQueryHandler>();
  const unexpected = (): never => {
    throw new Error("Preprocessing requires only the query registrar");
  };
  const dispose = await register({
    onDispose: unexpected,
    actions: { register: unexpected },
    parsers: { register: unexpected },
    contributions: { register: unexpected },
    configuration: { registerQuery: unexpected, registerAction: unexpected },
    transports: { register: unexpected },
    workers: { runConfirmedScript: unexpected, start: unexpected },
    queries: {
      register: (id, handler) => {
        handlers.set(id, handler);
      },
    },
  });
  const run = async (actionId: string, params: Query["params"]) => {
    const handler = handlers.get(actionId);
    if (!handler) throw new Error("Missing registered transform");
    const result = await handler({
      protocolVersion: "1.0",
      hostId: "fixture",
      instanceEpoch: "1",
      actorId: "fixture",
      requestId: crypto.randomUUID(),
      actionId,
      target: {
        hostId: "fixture",
        kind: "session",
        id: "session",
        sessionId: "session",
        sessionEpoch: "1",
      },
      params,
      revealTarget: { pageId: "workbench" },
    });
    if (
      typeof result !== "object" ||
      result === null ||
      Array.isArray(result) ||
      typeof result.output !== "string"
    )
      throw new Error("Missing SDK output");
    return { output: result.output };
  };
  const digest = generateKeyPairSync("rsa", { modulusLength: 2048 }).publicKey;
  const recipientPublicKey = digest
    .export({ format: "der", type: "spki" })
    .toString("base64");
  const initial = "QQ==";
  const compressed = await run(compress, { payload: initial });
  await expect(
    run(encrypt, { payload: compressed.output, recipientPublicKey: "AAAA" }),
  ).rejects.toThrow("RSA SPKI");
  const encrypted = await run(encrypt, {
    payload: compressed.output,
    recipientPublicKey,
  });
  await dispose();
  const definitionFor = (key: string) =>
    JSON.stringify([
      { kind: "query", actionId: compress, input: "payload", output: "output" },
      {
        kind: "query",
        actionId: encrypt,
        input: "payload",
        output: "output",
        params: { recipientPublicKey: key },
      },
    ]);
  await seedWorkbenchFixture(page, {
    sidebarCollapsed: true,
    extraActions,
    extensionQueryResults: {
      [compress]: { kind: "extension", value: compressed },
      [encrypt]: {
        error: {
          code: "NODE_QUERY_FAILED",
          message: "Query failed",
          retryable: false,
        },
      },
    },
  });
  await page.goto("./#/");
  await page.getByRole("button", { name: "Open Virtual serial" }).click();
  await expect(
    page.getByRole("button", { name: "Close session", exact: true }),
  ).toBeEnabled();
  const sender = page.getByRole("region", { name: "Send", exact: true });
  const send = sender.getByRole("button", { name: "Send", exact: true });
  await sender.locator("textarea.workbench-draft").fill("A");
  await expect(send).toBeEnabled();
  await sender.getByRole("button", { name: "Send preprocessing" }).click();
  const dialog = page.getByRole("dialog", { name: "Send preprocessing" });
  await dialog.getByRole("switch", { name: "Enable preprocessing" }).click();
  const definition = dialog.getByRole("textbox", { name: "Step definition" });
  const generate = dialog.getByRole("button", { name: "Generate preview" });
  const observed = () =>
    page.evaluate(
      (actions) => ({
        queries: window.workbenchFixture.queryInputs.filter(({ actionId }) =>
          actions.includes(actionId),
        ),
        sent: window.workbenchFixture.sentBytes,
      }),
      [compress, encrypt],
    );
  await definition.fill(definitionFor("AAAA"));
  await generate.click();
  await expect(dialog.getByRole("status")).toContainText("Step 2");
  await expect(send).toBeDisabled();
  expect((await observed()).sent).toEqual([]);
  await page.evaluate(
    ({ actionId, value }) => {
      window.workbenchFixture.setExtensionQueryReply(actionId, {
        kind: "extension",
        value,
      });
    },
    { actionId: encrypt, value: encrypted },
  );
  await definition.fill(definitionFor(recipientPublicKey));
  await generate.click();
  const length = Buffer.from(encrypted.output, "base64").length;
  await expect(
    dialog.getByRole("region", { name: "Final HEX · " + length + " bytes" }),
  ).toContainText("65 79 4A");
  const result = await observed();
  expect(
    result.queries.map(({ actionId, params }) => ({ actionId, params })),
  ).toEqual([
    { actionId: compress, params: { payload: initial } },
    {
      actionId: encrypt,
      params: { payload: compressed.output, recipientPublicKey: "AAAA" },
    },
    { actionId: compress, params: { payload: initial } },
    {
      actionId: encrypt,
      params: { payload: compressed.output, recipientPublicKey },
    },
  ]);
  expect(result.sent).toEqual([]);
  await page.keyboard.press("Escape");
  await send.click();
  await expect
    .poll(async () => (await observed()).sent)
    .toEqual([encrypted.output]);
});
