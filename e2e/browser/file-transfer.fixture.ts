import { readFileSync } from "node:fs";
import { pasteLines } from "./automation-hex";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { validateNodePackageManifest } from "../../packages/contracts/src/generated/validators.mjs";
import type { SelectedFileResource } from "../../src/lib/generated/bindings";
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
const fileProtocolActions = manifest.contributes.actions;

export async function changeDuringPress(
  button: Locator,
  change: () => Promise<void>,
) {
  const { mouse } = button.page();
  await button.hover();
  await mouse.down();
  try {
    await change();
    await expect(button).toBeEnabled();
    await button.hover();
  } finally {
    await mouse.up();
  }
}

export async function checkProtocolInput(
  field: Locator,
  start: Locator,
  limit: 64 | 255 | "length",
) {
  const page = field.page();
  const prefix = limit === "length" ? "67108864" : "x".repeat(limit);
  await field.fill(prefix);
  await expect(start).toBeEnabled();
  await field.press("End");
  await page.keyboard.insertText("0");
  await expect(field).toHaveValue(prefix + "0");
  await expect(field).toHaveAttribute("aria-invalid", "true");
  await expect(start).toBeDisabled();
  await expect(field).toHaveAccessibleDescription(
    limit === "length" ? /67108864/ : new RegExp(String(limit)),
  );
  await page
    .getByRole("dialog")
    .screenshot({ path: test.info().outputPath("boundary-error.png") });
  await pasteLines(field, "1\r\n2");
  await expect(field).toHaveValue("1 2");
  await expect(start).toBeDisabled();
  await field.press("Enter");
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.invocations.filter((call) =>
        call.actionId.startsWith("swb.builtin.file-protocol."),
      ),
    ),
  ).toEqual([]);
}

export function transferFile(
  id: string,
  name: string,
  length: string,
  mime = "application/octet-stream",
): SelectedFileResource {
  return {
    reference: {
      hostId: "workbench-gui-host",
      kind: "file",
      id,
      revision: "1",
    },
    name,
    length,
    mime,
  };
}

export async function openProtocolTransfer(
  page: Page,
  options: {
    language?: "en" | "zh";
    theme?: "light" | "dark";
    watchSessionChanges?: boolean;
    watchOperations?: boolean;
    cancelPublished?: boolean;
    transferSource?: SelectedFileResource;
    transferSourceContent?: { bytesBase64: string; fingerprint: string };
    captureTarget?: SelectedFileResource;
    batchSources?: SelectedFileResource[];
    batchDirectory?: SelectedFileResource;
  },
) {
  await seedWorkbenchFixture(page, {
    ...options,
    extraActions: fileProtocolActions,
  });
  await page.goto("./#/");
  if (options.theme === "dark")
    await expect(page.locator("html")).toHaveClass(/\bdark\b/);
  const chinese = options.language === "zh";
  await page
    .getByRole("button", {
      name: chinese ? /Virtual serial/ : "Open Virtual serial",
    })
    .click();
  return showProtocolTransfer(page, chinese);
}

export async function showProtocolTransfer(page: Page, chinese: boolean) {
  const title = chinese ? "文件传输" : "File transfer";
  await page
    .getByRole("button", { name: chinese ? "工作区菜单" : "Workspace menu" })
    .press("ArrowDown");
  await page.getByRole("menuitem", { name: title, exact: true }).click();
  return page.getByRole("dialog", { name: title, exact: true });
}
