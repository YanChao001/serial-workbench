import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { operation } from "../../src/features/workbench/test-fixtures";
import { en } from "../../src/i18n/en";
import { seedWorkbenchFixture } from "./workbench.fixture";

test("locates a completed peer protocol draft, previews its sample and adopts without sending", async ({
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
    language: "en",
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
  await page.getByRole("button", { name: "Activity", exact: true }).click();
  await page
    .getByRole("dialog", { name: "Activity", exact: true })
    .getByRole("button", {
      name: en["workbench.locate"] + " " + operationId,
      exact: true,
    })
    .click();
  const preview = page.getByRole("region", {
    name: en["workbench.fields.draft"],
  });
  const editor = page.getByRole("textbox", {
    name: en["workbench.fields.definition"],
    exact: true,
  });
  await expect(preview.getByText("rpm", { exact: true })).toBeVisible();
  await expect(preview.getByText("42", { exact: true })).toBeVisible();
  await expect(editor).toHaveValue("");
  await page.screenshot({
    path: info.outputPath("protocol-draft-preview.png"),
  });
  await page.setViewportSize({ width: 620, height: 640 });
  const source = preview.locator("pre");
  await expect(source).toHaveText(definition);
  await expect
    .poll(() => source.evaluate((el) => el.scrollWidth <= el.clientWidth))
    .toBe(true);
  await page.screenshot({ path: info.outputPath("protocol-draft-narrow.png") });
  await preview
    .getByRole("button", { name: en["workbench.fields.applyDraft"] })
    .click();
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
