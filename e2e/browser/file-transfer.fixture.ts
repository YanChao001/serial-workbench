import { readFileSync } from "node:fs";
import { expect, type Page } from "@playwright/test";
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
  const title = chinese ? "文件传输" : "File transfer";
  await page
    .getByRole("button", {
      name: chinese ? /Virtual serial/ : "Open Virtual serial",
    })
    .click();
  await page
    .getByRole("button", { name: chinese ? "工作区菜单" : "Workspace menu" })
    .press("ArrowDown");
  await page.getByRole("menuitem", { name: title, exact: true }).click();
  return page.getByRole("dialog", { name: title, exact: true });
}
