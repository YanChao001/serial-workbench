/// <reference lib="dom" />
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { validateNodePackageManifest } from "../../packages/contracts/src/generated/validators.mjs";
import { seedWorkbenchFixture } from "./workbench.fixture";

function actionsFromPackage(name: string) {
  const manifest: unknown = JSON.parse(
    readFileSync(
      new URL(
        `../../packages/plugin-sdk/examples/${name}/manifest.json`,
        import.meta.url,
      ),
      "utf8",
    ),
  );
  if (!validateNodePackageManifest(manifest))
    throw new Error(`Invalid fixture package ${name}`);
  return manifest.contributes.actions;
}
const extraActions = [
  ...actionsFromPackage("reference-file-protocol"),
  ...actionsFromPackage("reference-device-files"),
];
const list = "swb.reference.device-files.micropython.list";
const read = "swb.reference.device-files.micropython.read";

function result(value: unknown) {
  const bytes = Buffer.from(JSON.stringify(value));
  return {
    totalBytes: String(bytes.length),
    bytesBase64: bytes.toString("base64"),
    fingerprint: createHash("sha256").update(bytes).digest("hex"),
  };
}

async function openDeviceFiles(page: Page, language: "en" | "zh") {
  const chinese = language === "zh";
  const dialogName = chinese ? "文件传输" : "File transfer";
  const tabName = chinese ? "设备文件" : "Device files";
  await seedWorkbenchFixture(page, {
    language,
    theme: chinese ? "dark" : "light",
    extraActions,
    deviceFilesReports: {
      [list]: result({
        outcome: "completed",
        console: "restored",
        path: "/flash",
        entries: [
          { name: "logs", kind: "directory" },
          { name: "wave.bin", kind: "file", size: "4" },
        ],
      }),
      [read]: result({
        outcome: "completed",
        console: "restored",
        path: "/flash/wave.bin",
        offset: 19,
        bytesBase64: "AAT/Cg==",
        hasMore: false,
      }),
    },
  });
  await page.goto("./#/");
  await page.getByRole("button", { name: /Virtual serial/ }).click();
  await page
    .getByRole("button", { name: chinese ? "工作区菜单" : "Workspace menu" })
    .press("ArrowDown");
  await page.getByRole("menuitem", { name: dialogName, exact: true }).click();
  const dialog = page.getByRole("dialog", { name: dialogName, exact: true });
  await dialog.getByRole("tab", { name: tabName, exact: true }).click();
  return {
    dialog,
    tool: dialog.getByRole("tabpanel", { name: tabName, exact: true }),
  };
}

test("device files list is an explicit, scoped action in the wide workbench", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1240, height: 790 });
  const { dialog, tool } = await openDeviceFiles(page, "en");
  const start = tool.getByRole("button", {
    name: "List directory",
    exact: true,
  });
  await expect(start).toBeDisabled();
  await tool.getByRole("textbox", { name: "Device path" }).fill("/flash");
  const consent = tool.getByRole("checkbox", { name: /blank MicroPython/ });
  await expect(consent).not.toBeChecked();
  await consent.press("Space");
  const invocations = () =>
    page.evaluate(() =>
      window.workbenchFixture.invocations
        .filter(
          ({ actionId }) =>
            actionId === "swb.reference.device-files.micropython.list",
        )
        .map(({ params }) => params),
    );
  expect(await invocations()).toEqual([]);
  await start.click();
  await expect(
    tool.getByRole("button", { name: "logs", exact: true }),
  ).toBeVisible();
  await expect(
    tool.getByRole("button", { name: "wave.bin", exact: true }),
  ).toBeVisible();
  expect(await invocations()).toEqual([
    {
      path: "/flash",
      ordinal: 0,
      limit: 64,
      idleConfirmed: true,
      startEventSeq: "1",
    },
  ]);
  await dialog.screenshot({
    path: testInfo.outputPath("device-files-wide-en.png"),
  });
});

test("device binary read and range controls fit a narrow Chinese workbench", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 375, height: 640 });
  const { dialog, tool } = await openDeviceFiles(page, "zh");
  const start = tool.getByRole("button", { name: "读取文件", exact: true });
  await tool.getByRole("radio", { name: "文件范围", exact: true }).click();
  await expect(start).toBeDisabled();
  await tool.getByRole("textbox", { name: "设备路径" }).fill("/flash/wave.bin");
  await tool.getByRole("textbox", { name: "字节偏移" }).fill("19");
  await tool.getByRole("textbox", { name: "读取字节数" }).fill("4");
  await tool
    .getByRole("checkbox", { name: /空白的 MicroPython/ })
    .press("Space");
  await expect(start).toBeEnabled();
  await start.click();
  const bytes = tool.getByText("00 04 FF 0A", { exact: true });
  await expect(bytes).toBeVisible();
  await expect(tool.getByText("偏移 19 · 4 B")).toBeVisible();
  const [resultBox, actionBox] = await Promise.all([
    bytes.boundingBox(),
    start.boundingBox(),
  ]);
  expect(resultBox).not.toBeNull();
  expect(actionBox).not.toBeNull();
  expect((resultBox?.y ?? 0) + (resultBox?.height ?? 0)).toBeLessThan(
    actionBox?.y ?? 0,
  );
  const calls = await page.evaluate(() =>
    window.workbenchFixture.invocations
      .filter(
        ({ actionId }) =>
          actionId === "swb.reference.device-files.micropython.read",
      )
      .map(({ params }) => params),
  );
  expect(calls).toEqual([
    {
      path: "/flash/wave.bin",
      offset: 19,
      length: 4,
      idleConfirmed: true,
      startEventSeq: "1",
    },
  ]);
  expect(
    await dialog.evaluate(
      (element) => element.scrollWidth <= element.clientWidth,
    ),
  ).toBe(true);
  await dialog.screenshot({
    path: testInfo.outputPath("device-files-narrow-zh.png"),
  });
});
