import { expect, test } from "@playwright/test";
import { session } from "../../src/features/workbench/test-fixtures";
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
