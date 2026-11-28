import { expect, test } from "@playwright/test";
import { validateActionSpec } from "../../packages/contracts/src/generated/validators.mjs";
import { session } from "../../src/features/workbench/test-fixtures";
import { builtinAutomation } from "./json-fixtures";
import { seedWorkbenchFixture } from "./workbench.fixture";

for (const narrow of [false, true]) {
  test(
    narrow
      ? "credential send retries the same confirmed request in a narrow window"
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
      await save.click();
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
      await confirmation
        .getByRole("button", {
          name: label("Confirm credential send", "确认发送凭据"),
          exact: true,
        })
        .click();
      if (narrow) {
        await expect(confirmation.getByRole("alert")).toContainText(
          "Host 尚未确认是否接纳",
        );
        await confirmation
          .getByRole("button", { name: "重查原请求", exact: true })
          .press("Enter");
      }
      await expect(dialog.getByRole("status")).toHaveText(
        label("2 bytes accepted.", "已接纳 2 字节。"),
      );
      const sends = await page.evaluate(() => ({
        intents: window.workbenchFixture.credentialSends,
        writes: window.workbenchFixture.credentialWrites,
        generic: window.workbenchFixture.invocations.filter(
          ({ actionId }) =>
            actionId === "session.tx" || actionId === "session.txCredential",
        ),
      }));
      expect(sends.generic).toEqual([]);
      expect(sends.intents).toHaveLength(narrow ? 2 : 1);
      const original = sends.intents[0];
      if (!original) throw new Error("Credential send was not submitted");
      expect(sends.writes).toEqual([original.requestId]);
      if (narrow) expect(sends.intents[1]).toEqual(original);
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
      await dialog.screenshot({
        path: info.outputPath(
          narrow ? "credential-send-narrow.png" : "credential-send-wide.png",
        ),
      });
      await page.keyboard.press("Escape");
      await expect(trigger).toBeFocused();
    },
  );
}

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

  await credential.click();
  await dialog.getByRole("button", { name: "Review send…" }).click();
  await page
    .getByRole("button", { name: "Confirm credential send", exact: true })
    .click();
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
    sequence.getByRole("button", { name: "Run sequence" }),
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
