import { pasteLines } from "./automation-hex";
import { auditAccessibility } from "./accessibility";
import {
  confirmWhilePressed,
  repeatEnterAfterTab,
  withComposition,
} from "./keyboard";
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { validateActionSpec } from "../../packages/contracts/src/generated/validators.mjs";
import { session } from "../../src/features/workbench/test-fixtures";
import { builtinAutomation } from "./json-fixtures";
import {
  publishSessionChange,
  seedWorkbenchFixture,
} from "./workbench.fixture";
import { releaseAfterGateChange } from "./schedule-activation";

test("credential fields preserve separators and require fresh review and save presses", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 412, height: 530 });
  await seedWorkbenchFixture(page, { language: "en" });
  await page.goto("./#/");
  await page
    .getByRole("button", { name: "Open Virtual serial", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Send credential", exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  const name = dialog.getByLabel("Local credential name");
  const review = dialog.getByRole("button", { name: "Review send…" });
  const timeout = dialog.getByLabel("Write timeout (ms)");
  const create = dialog.getByRole("button", {
    name: "Create local credential",
  });
  await name.focus();
  await pasteLines(name, "test\nslot");
  await expect(name).toHaveValue("test slot");
  await expect(name).toHaveAccessibleDescription(/1–64/);
  await expect(review).toBeDisabled();
  await name.fill("slot");
  await name.press("End");
  await withComposition(page, async (compose, commit) => {
    await compose("-a");
    await expect(create).toBeDisabled();
    await confirmWhilePressed(page, review, () => commit("-b"));
  });
  await expect(name).toHaveValue("slot-b");
  await expect(name).toBeFocused();
  await timeout.fill("");
  await page.keyboard.insertText("5\n0");
  await expect(timeout).toHaveValue("5 0");
  await expect(review).toBeDisabled();
  await timeout.fill("50");
  await timeout.press("End");
  await withComposition(page, async (compose) => {
    await compose("0");
    await expect(review).toBeDisabled();
    await confirmWhilePressed(page, create, () => compose(""));
  });
  await expect(timeout).toHaveValue("50");
  await create.click();
  const hex = dialog.getByLabel("Credential bytes (HEX)");
  const save = dialog.getByRole("button", { name: "Save credential" });
  await hex.fill("11");
  await hex.press("End");
  await withComposition(page, async (compose, commit) => {
    await compose("22");
    await expect(save).toBeDisabled();
    await dialog.screenshot({
      path: info.outputPath("mock-save-composing.png"),
    });
    await confirmWhilePressed(page, save, () => commit("33"));
  });
  await expect(hex).toHaveValue("1133");
  await expect(hex).toBeFocused();
  await dialog.getByRole("button", { name: "Back", exact: true }).click();
  await review.click();
  await expect(dialog.getByText("slot-b", { exact: true })).toBeVisible();
  expect(
    await page.evaluate(() => [
      window.workbenchFixture.credentialSaves,
      window.workbenchFixture.credentialSends,
      window.workbenchFixture.credentialWrites,
    ]),
  ).toEqual([[], [], []]);
});

test("credential review keeps the whole pasted value and cancels an unsent confirmation", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 380, height: 410 });
  await seedWorkbenchFixture(page, {
    language: "en",
    device: {
      deviceId: "mock-credential",
      hostId: "workbench-gui-host",
      systemName: "TEST",
      fingerprint: { transport: "serial", evidence: "unreliable" },
      capabilities: session().capabilities,
    },
  });
  await page.goto("./#/");
  await page.getByRole("button", { name: "Open TEST", exact: true }).click();
  const trigger = page.getByRole("button", {
    name: "Send credential",
    exact: true,
  });
  await trigger.press("Enter");
  const dialog = page.getByRole("dialog");
  const name = dialog.getByLabel("Local credential name");
  const review = dialog.getByRole("button", { name: "Review send…" });
  const timeout = dialog.getByLabel("Write timeout (ms)");
  const prefix = "n".repeat(64);
  await name.fill(prefix + "b");
  await expect(name).toHaveValue(prefix + "b");
  await expect(name).toHaveAccessibleDescription(/1–64/);
  await expect(review).toBeDisabled();
  await name.fill(prefix);
  await pasteLines(timeout, "5\n00");
  await expect(timeout).toHaveValue("5 00");
  await expect(timeout).toHaveAccessibleDescription(/5000/);
  await expect(review).toBeDisabled();
  await timeout.fill("50000");
  await expect(timeout).toHaveValue("50000");
  await expect(timeout).toHaveAccessibleDescription(/5000/);
  await expect(review).toBeDisabled();
  await page.screenshot({ path: info.outputPath("credential-timeout.png") });
  await timeout.fill("5000");
  const create = dialog.getByRole("button", {
    name: "Create local credential",
  });
  await create.click();
  const hex = dialog.getByLabel("Credential bytes (HEX)");
  const save = dialog.getByRole("button", { name: "Save credential" });
  for (const invalid of [
    "0",
    "1G",
    "  ",
    "00".repeat(257),
    "00  ".repeat(256) + "AA",
  ]) {
    await hex.fill(invalid);
    await expect(hex).toHaveAttribute("aria-invalid", "true");
    await expect(save).toBeDisabled();
  }
  await expect(hex).toHaveAccessibleDescription(/256/);
  await expect(save).toBeInViewport({ ratio: 1 });
  await auditAccessibility(page, info, "credential-invalid");
  await page.screenshot({ path: info.outputPath("credential-invalid.png") });
  await hex.fill("00  ".repeat(256));
  await expect(save).toBeEnabled();
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await trigger.press("Enter");
  await expect(hex).toHaveCount(0);
  await expect(name).toBeFocused();
  await create.click();
  await expect(hex).toHaveValue("");
  await expect(save).toBeDisabled();
  await dialog.getByRole("button", { name: "Back", exact: true }).click();
  await review.click();
  await expect(
    dialog.getByRole("button", { name: "Back", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await trigger.press("Enter");
  await expect(name).toBeFocused();
  await expect(name).toHaveValue(prefix);
  await expect(timeout).toHaveValue("5000");
  expect(
    await page.evaluate(() => [
      window.workbenchFixture.credentialSaves,
      window.workbenchFixture.credentialSends,
      window.workbenchFixture.credentialWrites,
    ]),
  ).toEqual([[], [], []]);
});

for (const { narrow, unknown } of [
  { narrow: false, unknown: false },
  { narrow: true, unknown: false },
  { narrow: false, unknown: true },
]) {
  test(
    unknown
      ? "credential send displays the retained unknown write range"
      : narrow
        ? "credential send checks the receipt without resubmitting in a narrow window"
        : "credential creation and explicit send stay separate",
    async ({ page }, info) => {
      const label = (english: string, chinese: string) =>
        narrow ? chinese : english;
      await page.setViewportSize(
        narrow ? { width: 420, height: 530 } : { width: 1240, height: 760 },
      );
      await seedWorkbenchFixture(page, {
        language: narrow ? "zh" : "en",
        theme: narrow ? "dark" : "light",
        loseFirstCredentialReply: narrow,
        watchSessionChanges: narrow,
        credentialOutcomeUnknown: unknown,
        device: {
          deviceId: "com4-test",
          hostId: "workbench-gui-host",
          systemName: "COM4",
          fingerprint: { transport: "serial", evidence: "unreliable" },
          capabilities: session().capabilities,
        },
      });
      await page.goto("./#/");
      await page
        .getByRole("button", {
          name: label("Open COM4", "打开 COM4"),
          exact: true,
        })
        .click();
      const title = label("Send credential", "发送凭据");
      const trigger = page.getByRole("button", { name: title, exact: true });
      await expect(trigger).toBeEnabled();
      await trigger.press("Enter");
      const dialog = page.getByRole("dialog", { name: title });
      const name = dialog.getByLabel(
        label("Local credential name", "本机凭据名称"),
      );
      await expect(name).toBeFocused();
      await name.fill("fixture-credential");
      await dialog
        .getByRole("button", {
          name: label("Create local credential", "新建本机凭据"),
        })
        .click();
      const hex = dialog.getByLabel(
        label("Credential bytes (HEX)", "凭据字节（HEX）"),
      );
      const save = dialog.getByRole("button", {
        name: label("Save credential", "保存凭据"),
      });
      await expect(hex).toBeFocused();
      await expect(hex).toHaveAttribute("type", "password");
      await expect(save).toBeDisabled();
      await hex.fill("00 FF");
      await repeatEnterAfterTab(page, hex, save);
      await expect(hex).toHaveValue("00 FF");
      expect(
        await page.evaluate(() => window.workbenchFixture.credentialSaves),
      ).toEqual([]);
      await save.press("Enter");
      await expect(hex).toHaveCount(0);
      await expect(name).toBeFocused();
      await expect(dialog.getByRole("status")).toHaveText(
        label("Credential saved on this computer.", "已在本机保存凭据。"),
      );

      const review = dialog.getByRole("button", {
        name: label("Review send…", "核对发送…"),
      });
      await review.click();
      const confirmation = page.getByRole("dialog", {
        name: label("Confirm credential send", "确认发送凭据"),
      });
      await expect(
        confirmation.getByText("fixture-credential", { exact: true }),
      ).toBeVisible();
      const goBack = confirmation.getByRole("button", {
        name: label("Back", "返回"),
        exact: true,
      });
      await expect(goBack).toBeFocused();
      await goBack.press("Enter");
      await expect(name).toBeFocused();
      await review.click();
      expect(
        await page.evaluate(() => ({
          saves: window.workbenchFixture.credentialSaves,
          writes: window.workbenchFixture.credentialWrites,
        })),
      ).toEqual({
        saves: [
          {
            name: "fixture-credential",
            hostId: "workbench-gui-host",
            bytes: 2,
          },
        ],
        writes: [],
      });
      const send = confirmation.getByRole("button", {
        name: label("Confirm credential send", "确认发送凭据"),
        exact: true,
      });
      await repeatEnterAfterTab(page, confirmation, send);
      await expect(goBack).toBeVisible();
      expect(
        await page.evaluate(() => window.workbenchFixture.credentialSends),
      ).toEqual([]);
      await send.press("Enter");
      if (narrow) {
        const pending = page.getByRole("dialog", { name: "上次凭据发送" });
        const check = pending.getByRole("button", { name: "查询回执" });
        const later = pending.getByRole("button", { name: "稍后查看" });
        await expect(pending.getByRole("alert")).toContainText("查询不会发送");
        await expect(later).toBeFocused();
        await expect(goBack).toHaveCount(0);
        await expect(review).toHaveCount(0);
        await pending.screenshot({
          path: info.outputPath("direct-lost-zh.png"),
        });
        await later.press("Enter");
        await expect(trigger).toBeFocused();
        await trigger.press("Enter");
        await expect(later).toBeFocused();
        await expect(pending.getByRole("status")).toContainText("只读取");
        await page.evaluate(() => {
          window.workbenchFixture.credentialReceipt = "unrelated";
        });
        await check.press("Enter");
        await expect(pending.getByRole("alert")).toContainText("无法核实");
        const retry = pending.getByRole("button", { name: "重试发送" });
        await expect(retry).toHaveCount(0);
        await page.keyboard.press("Escape");
        await expect(trigger).toBeFocused();
        await publishSessionChange(page, 2, {
          readOnly: true,
          deviceId: "com4-test",
        });
        await trigger.press("Enter");
        await expect(later).toBeFocused();
        await page.evaluate(() => {
          window.workbenchFixture.credentialReceipt = "missing";
        });
        await check.press("Enter");
        await expect(retry).toBeDisabled();
        await expect(pending.getByRole("alert")).toContainText("不允许重试");
        await pending.screenshot({
          path: info.outputPath("direct-missing-zh.png"),
        });
        await page.evaluate(() => {
          window.workbenchFixture.credentialReceipt = "available";
        });
        await check.press("Enter");
        await expect(dialog.getByText("COM4", { exact: true })).toBeVisible();
        await expect(review).toBeDisabled();
      }
      await expect(dialog.getByRole("status")).toHaveText(
        unknown
          ? "1 bytes accepted, 1 bytes unconfirmed."
          : label("2 bytes accepted.", "已接纳 2 字节。"),
      );
      await expect(
        dialog.getByRole("button", { name: label("Retry send", "重试发送") }),
      ).toHaveCount(0);
      const sends = await page.evaluate(() => ({
        intents: window.workbenchFixture.credentialSends,
        writes: window.workbenchFixture.credentialWrites,
        generic: window.workbenchFixture.invocations.filter(
          ({ actionId }) =>
            actionId === "session.tx" || actionId === "session.txCredential",
        ),
      }));
      expect(sends.generic).toEqual([]);
      expect(sends.intents).toHaveLength(1);
      const original = sends.intents[0];
      if (!original) throw new Error("Credential send was not submitted");
      expect(sends.writes).toEqual([original.requestId]);
      if (narrow) {
        expect(
          await page.evaluate(() =>
            window.workbenchFixture.queryInputs.filter(
              ({ actionId, params }) =>
                actionId === "operation.get" && params.requestId,
            ),
          ),
        ).toHaveLength(3);
      }
      expect(original).toMatchObject({
        sessionRevision: "1",
        target: { kind: "session", hostId: "workbench-gui-host" },
        params: {
          credentialRef: {
            slot: "fixture-credential",
            referenceId: "fixture-credential",
            hostId: "workbench-gui-host",
          },
          configurationRevision: "1",
          writeWaitMs: "1000",
        },
      });
      expect(JSON.stringify(sends.intents)).not.toContain("00 FF");
      if (!unknown) {
        await dialog.screenshot({
          path: info.outputPath(
            narrow ? "credential-send-narrow.png" : "credential-send-wide.png",
          ),
        });
      }
      await page.keyboard.press("Escape");
      await expect(trigger).toBeFocused();
    },
  );
}

for (const language of ["en", "zh"] as const)
  test(`short direct credential receipt preserves the target and separates lookup from retry (${language})`, async ({
    page,
  }, info) => {
    const label = (en: string, zh: string) => (language === "zh" ? zh : en);
    const port = "Virtual Bench / Channel 17 / USB-Adapter-0123456789-B";
    const name = "fixture-ref-" + "x".repeat(50) + "-B";
    const hostId = "workbench-gui-host";
    await page.setViewportSize({ width: 380, height: 320 });
    await seedWorkbenchFixture(page, {
      language,
      theme: language === "zh" ? "dark" : "light",
      watchSessionChanges: true,
      loseFirstCredentialReply: true,
      device: {
        deviceId: "device",
        hostId,
        systemName: port,
        fingerprint: { transport: "serial", evidence: "unreliable" },
        capabilities: session().capabilities,
      },
    });
    await page.goto("./#/");
    await page.evaluate(
      ({ name, hostId }) => {
        window.workbenchFixture.credentialSaves.push({
          name,
          hostId,
          bytes: 1,
        });
        window.workbenchFixture.credentialReceipt = "missing";
      },
      { name, hostId },
    );
    const button = (en: string, zh: string) =>
      page.getByRole("button", { name: label(en, zh), exact: true });
    await button("Open " + port, "打开 " + port).click();
    const trigger = button("Send credential", "发送凭据");
    await trigger.press("Enter");
    const dialog = page.getByRole("dialog");
    await dialog
      .getByLabel(label("Local credential name", "本机凭据名称"))
      .fill(name);
    await button("Review send…", "核对发送…").click();
    const target = dialog.getByText(
      port + label(" · session 1", " · 会话代次 1"),
      { exact: true },
    );
    const reference = dialog.getByText(name, { exact: true });
    const send = button("Confirm credential send", "确认发送凭据");
    await expect(button("Back", "返回")).toBeFocused();
    await expect(target).toBeInViewport({ ratio: 1 });
    await send.press("Enter");
    const check = button("Check receipt", "查询回执");
    const later = button("Check later", "稍后查看");
    const retry = button("Retry send", "重试发送");
    await expect(later).toBeFocused();
    await expect(retry).toHaveCount(0);
    await check.press("Enter");
    await expect(retry).toBeEnabled();
    await expect(later).toBeFocused();
    await dialog.screenshot({ path: info.outputPath("retry.png") });
    for (const item of [
      target,
      reference,
      dialog.getByRole("status"),
      later,
      check,
      retry,
    ])
      await expect(item).toBeInViewport({ ratio: 1 });
    await expect(check).toHaveAttribute("data-variant", "default");
    await expect(retry).toHaveAttribute("data-variant", "outline");
    await retry.hover();
    await page.mouse.down();
    try {
      await publishSessionChange(page, 2, {
        readOnly: true,
        deviceId: "device",
      });
      await expect(retry).toBeDisabled();
    } finally {
      await page.mouse.up();
    }
    await expect(later).toBeFocused();
    const alert = dialog.getByRole("alert");
    await expect(alert).toContainText(
      label("does not allow a retry", "不允许重试"),
    );
    await dialog.screenshot({ path: info.outputPath("limited.png") });
    for (const item of [target, reference, alert, later, check, retry])
      await expect(item).toBeInViewport({ ratio: 1 });
    await expect(dialog).not.toContainText(
      label("Retrying will send", "重试会发送"),
    );
    await expect(alert).toContainText(
      label("No receipt found", "暂未查到回执"),
    );
    await auditAccessibility(page, info, "direct-limited");
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
    await trigger.press("Enter");
    await expect(later).toBeFocused();
    await expect(retry).toHaveCount(0);
    await page.keyboard.press("Tab");
    await expect(check).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(retry).toBeDisabled();
    await expect(later).toBeFocused();
    await later.press("Enter");
    await expect(trigger).toBeFocused();
    expect(
      await page.evaluate(() => {
        const f = window.workbenchFixture;
        return [
          f.credentialSends.length,
          f.credentialWrites.length,
          f.queryInputs.filter(
            (q) => q.actionId === "operation.get" && q.params.requestId,
          ).length,
        ];
      }),
    ).toEqual([1, 1, 2]);
  });

test("a retry can perform the first write only after an explicit check and outside a recording", async ({
  page,
}, info) => {
  const action = builtinAutomation.contributes.actions.find(
    ({ actionId }) => actionId === "swb.builtin.automation.sequence",
  );
  if (!validateActionSpec(action))
    throw new Error("Missing signed command-sequence action");
  await page.setViewportSize({ width: 445, height: 570 });
  await seedWorkbenchFixture(page, {
    automation: { action, state: "ready" },
    manualSendReceipts: true,
    device: {
      deviceId: "device",
      hostId: "workbench-gui-host",
      systemName: "TEST",
      fingerprint: { transport: "serial", evidence: "unreliable" },
      capabilities: session().capabilities,
    },
  });
  await page.goto("./#/");
  await page.evaluate(() => {
    window.workbenchFixture.credentialSaves.push({
      name: "demo",
      hostId: "workbench-gui-host",
      bytes: 2,
    });
    window.workbenchFixture.credentialReceipt = "before";
  });
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await button("Open TEST").click();
  await button("Send credential").click();
  const name = page.getByLabel("Local credential name");
  await name.fill("demo");
  await button("Review send…").click();
  await button("Confirm credential send").click();
  const check = button("Check receipt");
  const retry = button("Retry send");
  await expect(check).toBeVisible();
  await button("Check later").press("Enter");
  await button("Record manual sends").click();
  await button("Start recording").click();
  await button("Send credential").click();
  await check.press("Enter");
  await expect(retry).toBeDisabled();
  await expect(page.getByRole("alert")).toContainText("Stop recording");
  await page.keyboard.press("Escape");
  await button("Record manual sends").click();
  await button("Stop recording").click();
  await page.keyboard.press("Escape");
  await button("Send credential").click();
  await expect(retry).toHaveCount(0);
  await check.press("Enter");
  await expect(retry).toBeEnabled();
  const pending = page.getByRole("dialog", {
    name: "Previous credential send",
  });
  await expect(pending.getByRole("status")).toContainText("Retrying will send");
  await expect(retry).toBeInViewport({ ratio: 1 });
  await pending.screenshot({ path: info.outputPath("direct-retry-en.png") });
  expect(
    await page.evaluate(() => window.workbenchFixture.credentialWrites),
  ).toEqual([]);
  await retry.press("Enter");
  await expect(page.getByRole("dialog").getByRole("status")).toHaveText(
    "2 bytes accepted.",
  );
  await expect(name).toBeFocused();
  const { credentialWrites, credentialSends } = await page.evaluate(() => ({
    credentialWrites: window.workbenchFixture.credentialWrites,
    credentialSends: window.workbenchFixture.credentialSends,
  }));
  expect(credentialSends).toHaveLength(2);
  expect(credentialSends[0]).toEqual(credentialSends[1]);
  expect(credentialWrites).toEqual([credentialSends[0]!.requestId]);
});
test("records a credential as a portable slot between ordinary sends", async ({
  page,
}, info) => {
  const action = builtinAutomation.contributes.actions.find(
    ({ actionId }) => actionId === "swb.builtin.automation.sequence",
  );
  if (!validateActionSpec(action))
    throw new Error("Missing signed command-sequence action");
  await seedWorkbenchFixture(page, {
    automation: { action, state: "ready" },
    manualSendReceipts: true,
    device: {
      deviceId: "credential-recorder-test",
      hostId: "workbench-gui-host",
      systemName: "COM4",
      fingerprint: { transport: "serial", evidence: "unreliable" },
      capabilities: session().capabilities,
    },
  });
  await page.goto("./#/");
  await page.getByRole("button", { name: "Open COM4", exact: true }).click();
  const credential = page.getByRole("button", {
    name: "Send credential",
    exact: true,
  });
  const dialog = page.getByRole("dialog", {
    name: "Send credential",
    exact: true,
  });
  await credential.click();
  await dialog.getByLabel("Local credential name").fill("device-login");
  await dialog.getByRole("button", { name: "Create local credential" }).click();
  await dialog.getByLabel("Credential bytes (HEX)").fill("C0 BF");
  await dialog.getByRole("button", { name: "Save credential" }).click();
  await expect(dialog.getByRole("status")).toHaveText(
    "Credential saved on this computer.",
  );
  await page.keyboard.press("Escape");

  const sender = page.getByRole("region", { name: "Send", exact: true });
  const composer = sender.getByRole("textbox", { name: "Send draft" });
  const send = sender.getByRole("button", { name: "Send", exact: true });
  const recorder = sender.getByRole("button", {
    name: "Record manual sends",
    exact: true,
  });
  await recorder.click();
  await page
    .getByRole("button", { name: "Start recording", exact: true })
    .click();
  await composer.fill("A");
  await send.click();
  await recorder.click();
  await expect(page.getByText("Confirmed sends: 1.")).toBeVisible();
  await recorder.press("Escape");

  await page.evaluate(() => {
    window.workbenchFixture.holdCredentialReply = true;
  });
  await credential.click();
  await dialog.getByRole("button", { name: "Review send…" }).click();
  await page
    .getByRole("button", { name: "Confirm credential send", exact: true })
    .click();
  await expect
    .poll(() =>
      page.evaluate(() => !!window.workbenchFixture.releaseCredentialReply),
    )
    .toBe(true);
  await page.keyboard.press("Escape");
  await expect(credential).toBeFocused();
  await page.evaluate(() => window.workbenchFixture.releaseCredentialReply?.());
  await credential.click();
  await expect(dialog.getByRole("status")).toHaveText("2 bytes accepted.");
  await page.keyboard.press("Escape");
  await composer.fill("B");
  await send.click();
  await recorder.click();
  await page
    .getByRole("button", { name: "Stop recording", exact: true })
    .click();
  await expect(page.getByText("Confirmed sends: 3.")).toBeVisible();
  await page
    .getByRole("button", { name: "Review in command sequence" })
    .click();

  const sequence = page.getByRole("dialog", {
    name: "Command sequence",
    exact: true,
  });
  const definition = await sequence
    .getByRole("textbox", { name: "Sequence definition (JSON)" })
    .inputValue();
  expect(JSON.parse(definition)).toMatchObject({ version: 3 });
  expect(definition).toContain('"input": "recorded_credential_2"');
  expect(definition).not.toContain("device-login");
  expect(definition).not.toContain("C0 BF");
  expect(definition).not.toContain("C0BF");
  expect(definition).not.toContain("wL8=");
  await expect(sequence.getByText("Send 41", { exact: true })).toBeVisible();
  await expect(
    sequence.getByText("Send credential input recorded_credential_2", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(sequence.getByText("Send 42", { exact: true })).toBeVisible();
  await expect(
    sequence.getByRole("button", { name: "Review credential run…" }),
  ).toBeDisabled();
  await sequence.getByRole("button", { name: "Save JSON" }).click();
  await expect
    .poll(() => page.evaluate(() => window.workbenchFixture.savedTextExports))
    .toEqual([{ name: "command-sequence.json", content: definition }]);
  expect(
    await page.evaluate(
      (id) => ({
        credentialWrites: window.workbenchFixture.credentialWrites.length,
        runs: window.workbenchFixture.invocations.filter(
          (call) => call.actionId === id,
        ).length,
      }),
      action.actionId,
    ),
  ).toEqual({ credentialWrites: 1, runs: 0 });
  await sequence.screenshot({
    path: info.outputPath("credential-slot-preview.png"),
  });
});

test("Chinese narrow credential receipt lookup never retries a missing request in read-only mode", async ({
  page,
}, info) => {
  const action = builtinAutomation.contributes.actions.find(
    ({ actionId }) => actionId === "swb.builtin.automation.sequence",
  );
  if (!validateActionSpec(action))
    throw new Error("Missing signed command-sequence action");
  await page.setViewportSize({ width: 392, height: 560 });
  await seedWorkbenchFixture(page, {
    language: "zh",
    theme: "dark",
    watchSessionChanges: true,
    loseFirstCredentialReply: true,
    automation: { action, state: "ready" },
    device: {
      deviceId: "device",
      hostId: "workbench-gui-host",
      systemName: "TEST",
      fingerprint: { transport: "serial", evidence: "unreliable" },
      capabilities: session().capabilities,
    },
  });
  await page.goto("./#/");
  await page.evaluate(() => {
    window.workbenchFixture.credentialSaves.push({
      name: "demo",
      hostId: "workbench-gui-host",
      bytes: 1,
    });
  });
  await page.getByRole("button", { name: "打开 TEST", exact: true }).click();
  await page
    .getByRole("button", { name: "工作区菜单", exact: true })
    .press("ArrowDown");
  await page
    .getByRole("menuitem", { name: "命令序列", exact: true })
    .press("Enter");
  const tool = page.getByRole("dialog", { name: "命令序列", exact: true });
  await tool.getByRole("textbox", { name: "序列定义（JSON）" }).fill(
    JSON.stringify({
      version: 3,
      steps: [{ kind: "credential", input: "login", writeWaitMs: 500 }],
    }),
  );
  await tool
    .getByRole("textbox", { name: "login 的本机凭据名称" })
    .fill("demo");
  await tool.getByRole("button", { name: "核对凭据序列…" }).press("Enter");
  await page
    .getByRole("button", { name: "确认运行凭据序列", exact: true })
    .press("Enter");
  const check = page.getByRole("button", {
    name: "查询上次运行回执",
    exact: true,
  });
  await expect(check).toBeEnabled();
  await publishSessionChange(page, 2, { readOnly: true });
  await check.press("Enter");
  const retry = page.getByRole("button", { name: "重试原请求", exact: true });
  await expect(retry).toBeDisabled();
  await expect(page.getByRole("alert")).toContainText("当前会话只读，无法重试");
  await expect(
    page.getByRole("button", { name: "返回", exact: true }),
  ).toBeFocused();
  await page.screenshot({ path: info.outputPath("receipt-readonly-zh.png") });
  await page.keyboard.press("Escape");
  await expect(check).toBeFocused();
  await expect(tool.getByText("只读", { exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath("receipt-pending-zh.png") });
  await page.evaluate(() => {
    window.workbenchFixture.sequenceReceipt = "available";
  });
  await check.press("Enter");
  await expect(tool.getByText("命令序列已完成。")).toBeVisible();
  expect(
    await page.evaluate(() => window.workbenchFixture.credentialSequences),
  ).toHaveLength(1);
  await expect(
    tool.getByRole("textbox", { name: "login 的本机凭据名称" }),
  ).toHaveValue("demo");
});

for (const language of ["en", "zh"] as const)
  test(`short sequence review keeps the target, warning and back in view (${language})`, async ({
    page,
  }, info) => {
    const label = (en: string, zh: string) => (language === "en" ? en : zh);
    const action = builtinAutomation.contributes.actions.find(
      ({ actionId }) => actionId === "swb.builtin.automation.sequence",
    );
    if (!validateActionSpec(action))
      throw new Error("Missing signed command-sequence action");
    const hostId = "workbench-gui-host";
    await page.setViewportSize({ width: 380, height: 350 });
    await seedWorkbenchFixture(page, {
      language,
      theme: language === "en" ? "light" : "dark",
      automation: { action, state: "ready" },
      loseFirstCredentialReply: true,
      device: {
        deviceId: "test",
        hostId,
        systemName: "COM4",
        fingerprint: { transport: "serial", evidence: "unreliable" },
        capabilities: session().capabilities,
      },
    });
    await page.goto("./#/");
    await page
      .getByRole("button", {
        name: label("Open COM4", "打开 COM4"),
        exact: true,
      })
      .click();
    const names = Array.from(
      { length: 5 },
      (_, i) => "fixture-reference-" + "x".repeat(36) + "-" + i,
    );
    await page.evaluate(
      ({ names, hostId }) => {
        for (const name of names)
          window.workbenchFixture.credentialSaves.push({
            name,
            hostId,
            bytes: 1,
          });
      },
      { names, hostId },
    );
    await page
      .getByRole("button", {
        name: label("Workspace menu", "工作区菜单"),
        exact: true,
      })
      .press("ArrowDown");
    const title = label("Command sequence", "命令序列");
    await page.getByRole("menuitem", { name: title, exact: true }).click();
    const sequence = page.getByRole("dialog", { name: title, exact: true });
    const editor = sequence.getByRole("textbox", {
      name: label("Sequence definition (JSON)", "序列定义（JSON）"),
    });
    const definition = JSON.stringify({
      version: 3,
      steps: [
        ...names.map((_, i) => ({
          kind: "credential",
          input: "slot" + i,
          writeWaitMs: 500,
        })),
        { kind: "send", hex: "B7" },
      ],
    });
    await editor.fill(definition);
    for (const [i, name] of names.entries())
      await sequence
        .getByRole("textbox", {
          name: label(
            "Local credential name for slot" + i,
            "slot" + i + " 的本机凭据名称",
          ),
        })
        .fill(name);
    const review = sequence.getByRole("button", {
      name: label("Review credential run…", "核对凭据序列…"),
    });
    await review.click();
    const target = page.getByText(
      label("COM4 · session 1", "COM4 · 会话代次 1"),
      { exact: true },
    );
    const dialog = page.getByRole("dialog").filter({ has: target });
    const back = dialog.getByRole("button", {
      name: label("Back", "返回"),
      exact: true,
    });
    const run = dialog.getByRole("button", {
      name: label("Confirm credential sequence", "确认运行凭据序列"),
    });
    await expect(back).toBeFocused();
    const references = dialog.getByRole("definition");
    await expect(references).toHaveText(names);
    await references.last().scrollIntoViewIfNeeded();
    await dialog.screenshot({ path: info.outputPath("references.png") });
    for (const item of [target, back, run])
      await expect(item).toBeInViewport({ ratio: 1 });
    await page.keyboard.press("Escape");
    await expect(review).toBeFocused();
    expect(
      await page.evaluate(() => window.workbenchFixture.credentialSequences),
    ).toEqual([]);
    await review.press("Enter");
    await expect(back).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(run).toBeFocused();
    await run.press("Enter");
    const receipt = label("Check previous run receipt", "查询上次运行回执");
    await dialog.getByRole("button", { name: receipt }).click();
    const retry = dialog.getByRole("button", {
      name: label("Retry original request", "重试原请求"),
    });
    await expect(retry).toBeEnabled();
    await expect(back).toBeFocused();
    const summary = dialog.getByText(
      label("Original sequence preview", "原序列预览"),
    );
    await summary.press("Enter");
    await dialog.getByText("B7", { exact: true }).scrollIntoViewIfNeeded();
    await dialog.screenshot({ path: info.outputPath("preview.png") });
    for (const item of [target, dialog.getByRole("alert"), back, retry])
      await expect(item).toBeInViewport({ ratio: 1 });
    await auditAccessibility(page, info, "sequence-retry");
    await back.focus();
    await page.keyboard.press("Tab");
    await expect(retry).toBeFocused();
    const positions = await Promise.all([
      back.boundingBox(),
      retry.boundingBox(),
    ]);
    const [left, right] = positions;
    expect(
      left &&
        right &&
        left.x + left.width <= right.x &&
        Math.abs(left.y - right.y) <= 1,
    ).toBe(true);
    await page.keyboard.press("Shift+Tab");
    await expect(back).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(sequence.getByRole("button", { name: receipt })).toBeFocused();
    await expect(editor).toHaveValue(definition);
    expect(
      await page.evaluate(() => [
        window.workbenchFixture.credentialSequences.length,
        window.workbenchFixture.credentialSequenceWrites.length,
      ]),
    ).toEqual([1, 1]);
  });

for (const receipt of ["available", "missing"] as const)
  test(`requires both file and credential bindings and recovers the same confirmed sequence (${receipt})`, async ({
    page,
  }, info) => {
    await recoverSequence(page, info, receipt);
  });

async function recoverSequence(
  page: Page,
  info: TestInfo,
  receipt: "available" | "missing",
) {
  const action = builtinAutomation.contributes.actions.find(
    ({ actionId }) => actionId === "swb.builtin.automation.sequence",
  );
  if (!validateActionSpec(action))
    throw new Error("Missing signed command-sequence action");
  const sourceRef = {
    hostId: "workbench-gui-host",
    kind: "file",
    id: "mixed-sequence-file",
    revision: "2",
  };
  await page.setViewportSize({ width: 430, height: 620 });
  await seedWorkbenchFixture(page, {
    theme: receipt === "available" ? "dark" : "light",
    automation: { action, state: "ready" },
    watchSessionChanges: true,
    loseFirstCredentialReply: true,
    transferSource: {
      reference: sourceRef,
      name: "replacement.bin",
      length: "770",
      mime: "application/octet-stream",
    },
    device: {
      deviceId: "device",
      hostId: "workbench-gui-host",
      systemName: "COM4",
      fingerprint: { transport: "serial", evidence: "unreliable" },
      capabilities: session().capabilities,
    },
  });
  await page.goto("./#/");
  await page.getByRole("button", { name: "Open COM4", exact: true }).click();
  await page
    .getByRole("button", { name: "Send credential", exact: true })
    .click();
  const creation = page.getByRole("dialog", {
    name: "Send credential",
    exact: true,
  });
  await creation.getByLabel("Local credential name").fill("alternate-login");
  await creation
    .getByRole("button", { name: "Create local credential" })
    .click();
  await creation.getByLabel("Credential bytes (HEX)").fill("03 A7 DD 35");
  await creation.getByRole("button", { name: "Save credential" }).click();
  await expect(creation.getByRole("status")).toHaveText(
    "Credential saved on this computer.",
  );
  await page.keyboard.press("Escape");

  await page
    .getByRole("button", { name: "Workspace menu", exact: true })
    .press("ArrowDown");
  await page
    .getByRole("menuitem", { name: "Command sequence", exact: true })
    .click();
  const sequence = page.getByRole("dialog", {
    name: "Command sequence",
    exact: true,
  });
  const editor = sequence.getByRole("textbox", {
    name: "Sequence definition (JSON)",
  });
  const definition = JSON.stringify({
    version: 3,
    steps: [
      { kind: "send", hex: "A1" },
      { kind: "credential", input: "login", writeWaitMs: 500 },
      {
        kind: "file",
        input: "payload",
        offset: "1",
        length: "768",
        chunkBytes: "256",
        bytesPerSecond: "1048576",
        interChunkMs: "0",
        writeWaitMs: "2000",
      },
      { kind: "send", hex: "A2" },
    ],
  });
  await editor.fill(definition);
  const review = sequence.getByRole("button", {
    name: "Review credential run…",
  });
  const binding = sequence.getByRole("textbox", {
    name: "Local credential name for login",
  });
  const confirm = page.getByRole("dialog", {
    name: /^(Confirm credential sequence|Check previous run receipt|Retry credential sequence\?)$/,
  });
  const confirmRun = confirm.getByRole("button", {
    name: "Confirm credential sequence",
  });
  await expect(review).toBeDisabled();
  await binding.fill("missing-login");
  await expect(review).toBeDisabled();
  await sequence.getByRole("button", { name: "Bind file for payload" }).click();
  await expect(sequence.getByText("Bound to replacement.bin")).toBeVisible();
  const overflow = "n".repeat(65);
  await binding.fill(overflow);
  await expect(binding).toHaveValue(overflow);
  await expect(binding).toHaveAccessibleDescription(/1–64/);
  await expect(review).toBeDisabled();
  await binding.fill("missing-login");
  await binding.press("End");
  await withComposition(page, async (compose) => {
    await compose("-candidate");
    await confirmWhilePressed(page, review, () => compose(""));
  });
  await expect(binding).toBeFocused();
  await expect(binding).toHaveValue("missing-login");
  await expect(confirm).toHaveCount(0);
  await expect(sequence.getByText("Bound to replacement.bin")).toBeVisible();
  expect(
    await page.evaluate(() => window.workbenchFixture.credentialSequences),
  ).toHaveLength(0);
  const back = confirm.getByRole("button", { name: "Back", exact: true });
  await review.press("Enter");
  await expect(back).toBeFocused();
  await confirm.screenshot({
    path: info.outputPath("credential-sequence-back.png"),
  });
  await page.keyboard.press("Escape");
  await expect(confirm).toBeHidden();
  await expect(review).toBeFocused();
  await review.click();
  await confirmRun.hover();
  await page.mouse.down();
  try {
    await publishSessionChange(page, 2, { txGate: "configuration_pending" });
    await expect(confirmRun).toBeDisabled();
    await publishSessionChange(page, 3);
    await expect(confirm.getByRole("alert")).toHaveText(
      /port or configuration changed/,
    );
  } finally {
    await page.mouse.up();
  }
  await expect(confirmRun).toBeDisabled();
  await confirm.screenshot({
    path: info.outputPath("credential-sequence-stale.png"),
  });
  await expect(back).toBeFocused();
  await back.press("Enter");
  await expect(review).toBeFocused();
  await expect(binding).toHaveValue("missing-login");
  await expect(editor).toHaveValue(definition);
  await review.click();
  await expect(
    confirm.getByRole("button", { name: "Back", exact: true }),
  ).toBeFocused();
  expect(
    await page.evaluate(() => window.workbenchFixture.credentialSequences),
  ).toEqual([]);
  await confirmRun.click();
  await expect(confirm).toBeHidden();
  expect(
    await page.evaluate(() => window.workbenchFixture.credentialSequenceWrites),
  ).toEqual([]);

  await binding.fill("alternate-login");
  await expect(editor).toHaveValue(definition);
  await sequence.getByRole("button", { name: "Save JSON" }).click();
  await expect
    .poll(() => page.evaluate(() => window.workbenchFixture.savedTextExports))
    .toEqual([{ name: "command-sequence.json", content: definition }]);
  await review.click();
  await expect(
    confirm.getByText("alternate-login", { exact: true }),
  ).toBeVisible();
  await confirm.screenshot({
    path: info.outputPath("credential-sequence-narrow.png"),
  });
  await repeatEnterAfterTab(page, confirm, confirmRun);
  await expect(confirmRun).toBeEnabled();
  expect(
    await page.evaluate(() => window.workbenchFixture.credentialSequences),
  ).toHaveLength(1);
  expect(
    await page.evaluate(() => window.workbenchFixture.credentialSequenceWrites),
  ).toEqual([]);
  await confirmRun.press("Enter");
  const checkInside = confirm.getByRole("button", {
    name: "Check previous run receipt",
  });
  await expect(checkInside).toBeEnabled();
  await checkInside.click();
  await expect(confirm.getByRole("alert")).toContainText(
    "Retrying will run the original sequence",
  );
  const retry = confirm.getByRole("button", {
    name: "Retry original request",
  });
  await expect(retry).toBeEnabled();
  await releaseAfterGateChange(page, retry, "pointer", 4);
  await page.screenshot({
    path: info.outputPath("credential-sequence-release.png"),
  });
  expect(
    await page.evaluate(() => window.workbenchFixture.credentialSequences),
  ).toHaveLength(2);
  await expect(back).toBeFocused();
  await back.press("Enter");
  await expect(confirm).toBeHidden();
  const check = sequence.getByRole("button", {
    name: "Check previous run receipt",
  });
  await expect(check).toBeFocused();
  await expect(sequence.getByRole("status")).toContainText(
    "Checking the receipt sends no data",
  );
  await check.click();
  await expect(retry).toBeEnabled();
  await expect(back).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(check).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(sequence).toBeHidden();
  await page
    .getByRole("button", { name: "Workspace menu", exact: true })
    .press("ArrowDown");
  await page
    .getByRole("menuitem", { name: "Command sequence", exact: true })
    .click();
  await expect(editor).toBeVisible();
  await page.screenshot({ path: info.outputPath("receipt-reopen.png") });

  await expect(check).toBeEnabled();
  await expect(editor).toHaveValue("");
  await expect(sequence.getByRole("status")).toContainText(
    "Checking the receipt sends no data",
  );
  await expect(confirm).toBeHidden();
  expect(
    await page.evaluate(() => window.workbenchFixture.credentialSequences),
  ).toHaveLength(2);
  const lookups = () =>
    page.evaluate(
      () =>
        window.workbenchFixture.queryInputs.filter(
          (q) => q.actionId === "operation.get" && q.params.requestId,
        ).length,
    );
  expect(await lookups()).toBe(2);
  await editor.fill(definition);
  await binding.fill("next-login");
  await page.evaluate(() => {
    window.workbenchFixture.sequenceReceipt = "unrelated";
  });
  await check.press("Enter");
  await expect(checkInside).toBeEnabled();
  await expect(retry).toHaveCount(0);
  await expect(confirm.getByRole("alert")).toContainText(
    "Could not verify the original receipt",
  );
  await expect(
    confirm.getByText("alternate-login", { exact: true }),
  ).toBeVisible();
  await confirm.getByText("Original sequence preview").click();
  await expect(confirm.getByText("A1", { exact: true })).toBeVisible();
  await confirm.screenshot({
    path: info.outputPath("receipt-unrelated.png"),
  });
  await back.click();
  await expect(check).toBeFocused();
  await page.evaluate((state) => {
    window.workbenchFixture.sequenceReceipt = state;
  }, receipt);
  if (receipt === "available") {
    await publishSessionChange(page, 6, { readOnly: true });
    await expect(
      sequence.getByText("Read only", { exact: true }),
    ).toBeVisible();
    await expect(check).toBeEnabled();
  }
  await check.press("Enter");
  await expect.poll(lookups).toBe(4);
  if (receipt === "missing") {
    await expect(back).toBeFocused();
    await expect(retry).toBeEnabled();
    await expect(confirm.getByRole("alert")).toContainText(
      "Retrying will run the original sequence",
    );
    expect(
      await page.evaluate(
        () => window.workbenchFixture.credentialSequenceWrites,
      ),
    ).toHaveLength(1);
    await retry.click();
  }
  await expect(confirm).toBeHidden();
  await expect(check).toHaveCount(0);
  if (receipt === "available") await publishSessionChange(page, 7);
  const calls = await page.evaluate(() => ({
    intents: window.workbenchFixture.credentialSequences,
    writes: window.workbenchFixture.credentialSequenceWrites,
    genericCalls: window.workbenchFixture.invocations.filter(
      ({ actionId }) => actionId === "swb.builtin.automation.sequence",
    ),
  }));
  expect(calls.intents).toHaveLength(receipt === "available" ? 2 : 3);
  if (receipt === "missing") expect(calls.intents[2]).toEqual(calls.intents[1]);
  expect(calls.intents[1]).toMatchObject({
    definition,
    fileBindings: [{ input: "payload", sourceRef }],
    credentials: [
      {
        slot: "login",
        referenceId: "alternate-login",
        hostId: "workbench-gui-host",
      },
    ],
  });
  expect(calls.writes).toEqual([calls.intents[1]?.requestId]);
  await expect(binding).toHaveValue("next-login");
  await expect(review).toBeDisabled();
  await sequence.getByRole("button", { name: "Bind file for payload" }).click();
  await expect(review).toBeEnabled();
  expect(calls.genericCalls).toEqual([]);
  await expect(editor).toHaveValue(definition);
}
