import { expect, test } from "@playwright/test";
import { validateActionSpec } from "../../packages/contracts/src/generated/validators.mjs";
import { en } from "../../src/i18n/en";
import { zhCN } from "../../src/i18n/zh-CN";
import { referenceWaveform } from "./json-fixtures";
import { seedWorkbenchFixture } from "./workbench.fixture";

const actions = referenceWaveform.contributes.actions.map((action) => {
  const spec = {
    ...action,
    actionId: action.actionId.replace("swb.reference.", "swb.builtin."),
  };
  if (!validateActionSpec(spec)) throw new Error("Invalid waveform action");
  return spec;
});

for (const { language, width, height, strings } of [
  { language: "en", width: 1240, height: 760, strings: en },
  { language: "zh", width: 410, height: 460, strings: zhCN },
] as const) {
  test(`offline UART file selection and validation fit at ${width}px`, async ({
    page,
  }, info) => {
    const hostId = "workbench-gui-host";
    const name = "controller-".repeat(12) + "logic-export.txt";
    await page.setViewportSize({ width, height });
    await seedWorkbenchFixture(page, {
      language,
      theme: language === "zh" ? "dark" : "light",
      sidebarCollapsed: true,
      extraActions: actions,
      transferSource: {
        reference: { hostId, id: "logic-source", kind: "file", revision: "1" },
        name,
        mime: "text/plain",
        length: "32",
      },
    });
    await page.goto("./#/");
    const menu = page.getByRole("button", {
      name: strings["workbench.tools.more"],
      exact: true,
    });
    await menu.press("ArrowDown");
    await page
      .getByRole("menuitem", { name: strings["workbench.uart.title"] })
      .click();
    const dialog = page.getByRole("dialog", {
      name: strings["workbench.uart.title"],
    });
    const choose = dialog.getByRole("button", {
      name: strings["workbench.uart.choose"],
    });
    await expect(choose).toBeEnabled();
    await choose.focus();
    await choose.press("Enter");
    await expect(
      dialog.getByText(strings["workbench.uart.fileType"]),
    ).toBeVisible();
    const picked = await page.evaluate(
      () => window.workbenchFixture.filePickerCalls,
    );
    expect(picked).toMatchObject([{ role: "source" }]);
    const box = await choose.boundingBox();
    if (!box) throw new Error("Missing file chooser geometry");
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    expect(
      await dialog.evaluate(
        (element) => element.scrollWidth - element.clientWidth,
      ),
    ).toBeLessThanOrEqual(1);
    await info.attach("uart-waveform-dialog", {
      body: await dialog.screenshot(),
      contentType: "image/png",
    });
    await dialog.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(menu).toBeFocused();
  });
}
