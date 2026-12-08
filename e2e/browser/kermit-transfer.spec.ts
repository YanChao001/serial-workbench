/// <reference lib="dom" />
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { validateNodePackageManifest } from "../../packages/contracts/src/generated/validators.mjs";
import { seedWorkbenchFixture } from "./workbench.fixture";

const manifest: unknown = JSON.parse(
  readFileSync(
    new URL(
      "../../packages/plugin-sdk/examples/reference-file-protocol/manifest.json",
      import.meta.url,
    ),
    "utf8",
  ),
);
if (!validateNodePackageManifest(manifest))
  throw new Error("Invalid file protocol manifest");

function file(id: string, name: string, length: string) {
  return {
    reference: {
      hostId: "workbench-gui-host",
      kind: "file",
      id,
      revision: "1",
    },
    name,
    length,
    mime: "application/octet-stream",
  };
}

test("Kermit starts with a selected file and a checked single peer name", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1240, height: 780 });
  const source = file("kermit-source", "测量文件.bin", "1025");
  await seedWorkbenchFixture(page, {
    extraActions: manifest.contributes.actions,
    transferSource: source,
  });
  await page.goto("./#/");
  await page.getByRole("button", { name: "Open Virtual serial" }).click();
  await page.getByRole("button", { name: "Workspace menu" }).press("ArrowDown");
  await page
    .getByRole("menuitem", { name: "File transfer", exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "File transfer",
    exact: true,
  });
  await dialog.getByRole("tab", { name: "Raw stream" }).press("End");
  await expect(dialog.getByRole("tab").last()).toBeFocused();
  await dialog.getByRole("tab", { name: "ASCII" }).press("ArrowLeft");
  await expect(dialog.getByRole("tab", { name: "Kermit" })).toBeFocused();
  const panel = dialog.getByRole("tabpanel", { name: "Kermit" });
  const start = panel.getByRole("button", { name: "Send with Kermit" });
  await expect(start).toBeDisabled();
  const pick = panel.getByRole("button", { name: "Select source file" });
  await pick.press("Enter");
  await expect(panel.getByRole("textbox", { name: "Source file" })).toHaveValue(
    source.name,
  );
  await expect(pick).toBeFocused();
  const peerName = panel.getByRole("textbox", { name: "Name on peer" });
  await expect(peerName).toHaveAttribute("aria-invalid", "true");
  await expect(peerName).toHaveAttribute("maxlength", "64");
  await expect(start).toBeDisabled();
  await peerName.fill("PORT.BIN");
  await expect(start).toBeEnabled();
  const sends = () =>
    page.evaluate(() =>
      window.workbenchFixture.invocations
        .filter(({ actionId }) => actionId.endsWith(".kermit-send"))
        .map(({ params }) => params),
    );
  expect(await sends()).toEqual([]);
  await dialog.screenshot({ path: testInfo.outputPath("kermit-wide.png") });
  await start.click();
  await expect
    .poll(sends)
    .toEqual([
      { sourceRef: source.reference, name: "PORT.BIN", startEventSeq: "1" },
    ]);
});

test("Kermit receives into the explicitly chosen target in a narrow window", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 375, height: 540 });
  const target = file("kermit-target", "capture.bin", "0");
  await seedWorkbenchFixture(page, {
    extraActions: manifest.contributes.actions,
    language: "zh",
    theme: "dark",
    captureTarget: target,
  });
  await page.goto("./#/");
  await expect(page.locator("html")).toHaveClass(/\bdark\b/);
  await page.getByRole("button", { name: /Virtual serial/ }).click();
  await page.getByRole("button", { name: "工作区菜单" }).press("ArrowDown");
  await page.getByRole("menuitem", { name: "文件传输", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "文件传输", exact: true });
  await dialog.getByRole("tab", { name: "Kermit" }).click();
  const panel = dialog.getByRole("tabpanel", { name: "Kermit" });
  await panel
    .getByRole("radio", { name: "发送", exact: true })
    .press("ArrowRight");
  await expect(
    panel.getByRole("radio", { name: "接收", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Space");
  const start = panel.getByRole("button", { name: "用 Kermit 接收" });
  await expect(start).toBeDisabled();
  const pick = panel.getByRole("button", { name: "选择保存位置" });
  await page.evaluate(() => {
    window.workbenchFixture.holdNextProtocolTarget = true;
  });
  await pick.click();
  await expect(pick).toBeDisabled();
  await expect(pick).toBeFocused();
  await page.evaluate(() => window.workbenchFixture.releaseProtocolTarget?.());
  await expect(panel.getByRole("textbox", { name: "保存位置" })).toHaveValue(
    target.name,
  );
  await expect(pick).toBeFocused();
  expect(
    await page.evaluate(
      () => window.workbenchFixture.filePickerCalls.at(-1)?.role,
    ),
  ).toBe("protocolReadbackTarget");
  await expect(start).toBeInViewport({ ratio: 1 });
  expect(
    await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth),
  ).toBe(true);
  const receives = () =>
    page.evaluate(() =>
      window.workbenchFixture.invocations
        .filter(({ actionId }) => actionId.endsWith(".kermit-receive"))
        .map(({ params }) => params),
    );
  expect(await receives()).toEqual([]);
  await dialog.screenshot({
    path: testInfo.outputPath("kermit-zh-dark-narrow.png"),
  });
  await start.click();
  await expect
    .poll(receives)
    .toEqual([{ targetRef: target.reference, startEventSeq: "1" }]);
});
