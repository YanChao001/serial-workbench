import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { operation } from "../../src/features/workbench/test-fixtures";
import { en } from "../../src/i18n/en";
import { zhCN } from "../../src/i18n/zh-CN";
import { seedWorkbenchFixture } from "./workbench.fixture";

for (const language of ["en", "zh"] as const) {
  const t = language === "zh" ? zhCN : en;
  test(`locates a completed peer protocol draft, previews its sample and adopts without sending (${language})`, async ({
    page,
  }, info) => {
    const hostId = "workbench-gui-host";
    const operationId = "peer-decode";
    const definition = JSON.stringify({
      version: "1",
      byteLength: 2,
      fields: [
        {
          id: "rpm",
          kind: "integer",
          byteOffset: 0,
          width: 2,
          order: "big",
          signed: false,
        },
      ],
    });
    await seedWorkbenchFixture(page, {
      language,
      theme: language === "zh" ? "dark" : "light",
      existingSessionEpoch: "1",
      peerReceipt: {
        operation: {
          ...operation(operationId),
          requestId: randomUUID(),
          executionHostId: hostId,
          actionId: "swb.reference.fields.decode",
          owner: { kind: "plugin", id: "swb.reference.fields" },
          target: {
            hostId,
            kind: "session",
            id: "session",
            sessionId: "session",
            sessionEpoch: "1",
          },
          revealTarget: { pageId: "workbench", sessionId: "session" },
        },
        input: {
          kind: "protocol_draft",
          value: { definition, bytesBase64: "ACo=" },
        },
      },
    });
    await page.goto("./#/");
    await page
      .getByRole("button", { name: t["workbench.activity"], exact: true })
      .click();
    await page
      .getByRole("dialog", { name: t["workbench.activity"], exact: true })
      .getByRole("button", {
        name: t["workbench.locate"] + " " + operationId,
        exact: true,
      })
      .click();
    const preview = page.getByRole("region", {
      name: t["workbench.fields.draft"],
    });
    const editor = page.getByRole("textbox", {
      name: t["workbench.fields.definition"],
      exact: true,
    });
    const row = preview.getByRole("row", { name: "rpm 42" });
    await expect(row).toBeVisible();
    await expect(preview.getByText("00 2A", { exact: true })).toBeVisible();
    await expect(editor).toHaveValue("");
    const source = preview.locator("pre");
    await expect(source).toHaveCount(0);
    const definitionToggle = preview.locator("summary");
    await expect(definitionToggle).toContainText("JSON");
    await page.screenshot({
      path: info.outputPath("protocol-draft-preview.png"),
    });
    await page.setViewportSize({
      width: language === "zh" ? 420 : 620,
      height: 640,
    });
    await definitionToggle.press("Enter");
    await expect(source).toBeVisible();
    expect(await source.textContent()).toBe(definition);
    const colors = await source.evaluate((el) =>
      ["property", "number", "string"].map(
        (kind) =>
          getComputedStyle(el.querySelector('[data-token="' + kind + '"]')!)
            .color,
      ),
    );
    expect(new Set(colors).size).toBe(3);
    await page.keyboard.press("Tab");
    await expect(source).toBeFocused();
    await expect
      .poll(() => source.evaluate((el) => el.scrollWidth <= el.clientWidth))
      .toBe(true);
    await page.screenshot({
      path: info.outputPath("protocol-draft-narrow.png"),
    });
    await definitionToggle.press("Space");
    await expect(source).toHaveCount(0);
    await page.keyboard.press("Tab");
    const apply = preview.getByRole("button", {
      name: t["workbench.fields.applyDraft"],
    });
    await expect(apply).toBeFocused();
    await apply.press("Enter");
    await expect(editor).toHaveValue(definition);
    await expect(editor).toBeFocused();
    await expect(preview).toBeHidden();
    const actions = await page.evaluate(() => ({
      inputs: window.workbenchFixture.queryInputs
        .filter((q) => q.actionId === "operation.input")
        .map((q) => q.params.operationId),
      sends: window.workbenchFixture.invocations.filter(
        (call) => call.actionId === "session.tx",
      ),
    }));
    expect(actions.inputs).toEqual([operationId, operationId]);
    expect(actions.sends).toEqual([]);
  });
}
