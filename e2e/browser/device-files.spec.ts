/// <reference lib="dom" />
import { releaseAfterChange, releaseAfterEdit } from "./schedule-activation";
import { pasteLines } from "./automation-hex";
import { confirmWhilePressed, withComposition } from "./keyboard";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { validateNodePackageManifest } from "../../packages/contracts/src/generated/validators.mjs";
import { operation } from "../../src/features/workbench/test-fixtures";
import {
  publishSessionChange,
  seedWorkbenchFixture,
} from "./workbench.fixture";

async function rejectSplitPath(
  page: Page,
  input: Locator,
  consent: Locator,
  submit: Locator,
  path: string,
) {
  const split = path.slice(0, -2) + "\r\n" + path.slice(-2);
  await expect(submit).toBeEnabled();
  await input.selectText();
  await page.keyboard.insertText(split);
  await expect(submit).toBeDisabled({ timeout: 1800 });
  await expect(input).toHaveValue("");
  await expect(input).toHaveAccessibleDescription(/single line|单行/);
  await expect(consent).not.toBeChecked();
  await input.fill(path);
  await consent.press("Space");
  await pasteLines(input, split);
  await expect(input).toHaveValue("");
  await expect(consent).not.toBeChecked();
  await input.fill(path);
  await consent.press("Space");
  expect(
    await input.evaluate((field, text) => {
      const dataTransfer = new DataTransfer();
      dataTransfer.setData("text/plain", text);
      const event = new DragEvent("drop", {
        dataTransfer,
        bubbles: true,
        cancelable: true,
      });
      field.dispatchEvent(event);
      return event.defaultPrevented;
    }, split),
  ).toBe(true);
  await expect(submit).toBeDisabled();
  await expect(input).toHaveValue("");
  await expect(consent).not.toBeChecked();
  await input.fill(path);
  await expect(submit).toBeDisabled();
  await consent.press("Space");
  await expect(submit).toBeEnabled();
}

async function holdAcrossFocus(page: Page, input: Locator, button: Locator) {
  await input.focus();
  await page.keyboard.down("Enter");
  await button.focus();
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
}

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
const create = "swb.reference.device-files.micropython.create";
const remove = "swb.reference.device-files.micropython.delete";
const creationPath = "/flash/wave-new.bin";

async function inspectHostDetails(
  tool: Locator,
  id: string,
  chinese: boolean,
  activity?: { acceptedAt: string; screenshot: string },
) {
  const page = tool.page();
  const name = chinese ? "主机任务详情" : "Host operation details";
  const trigger = tool.getByRole("button", { name, exact: true });
  const details = page.getByRole("dialog", { name, exact: true });
  await expect(tool.getByText(id, { exact: true })).toHaveCount(0);
  await trigger.press("Enter");
  await expect(
    details.getByText(chinese ? "主机任务状态" : "Host task status", {
      exact: true,
    }),
  ).toBeVisible();
  if (activity) {
    const time = details.locator("time").first();
    await expect(time).toHaveAttribute("datetime", activity.acceptedAt);
    await expect(time).toHaveText("2026-11-08 00:01:02.003");
  }
  const value = details.getByText(id, { exact: true });
  await expect(value).toBeInViewport();
  await expect(value).toHaveCSS("user-select", "text");
  await expect(
    details.getByText(chinese ? "操作 ID" : "Operation ID"),
  ).toBeVisible();
  expect(
    await details.evaluate((node) => node.scrollWidth <= node.clientWidth),
  ).toBe(true);
  if (activity)
    await page.screenshot({
      path: activity.screenshot,
      animations: "disabled",
    });
  await page.keyboard.press("Escape");
  await expect(details).toHaveCount(0);
  await expect(trigger).toBeFocused();
}

for (const [actionId, mode] of [
  [list, "Directory"],
  [read, "File range"],
  [create, "Create"],
  [remove, "目录"],
] as const) {
  test(`activity locates the original device file action without replaying ${actionId}`, async ({
    page,
  }, info) => {
    const chinese = actionId === remove;
    if (chinese) await page.setViewportSize({ width: 375, height: 640 });
    const hostId = "workbench-gui-host";
    const id = "file-operation-" + randomUUID();
    const acceptedAt = await page.evaluate(() =>
      new Date(2026, 10, 8, 0, 1, 2, 3).toISOString(),
    );
    await seedWorkbenchFixture(page, {
      language: chinese ? "zh" : "en",
      theme: chinese ? "dark" : "light",
      existingSessionEpoch: "1",
      extraActions,
      peerReceipt: {
        operation: {
          ...operation(id),
          acceptedAt,
          requestId: randomUUID(),
          executionHostId: hostId,
          actionId,
          owner: { kind: "plugin", id: "swb.reference.device-files" },
          target: {
            hostId,
            kind: "session",
            id: "session",
            sessionId: "session",
            sessionEpoch: "1",
          },
          revealTarget: {
            pageId: "workbench",
            panelId: "deviceFiles",
            sessionId: "session",
          },
        },
        input: { kind: "redacted", value: { reason: "sensitive_path" } },
      },
    });
    await page.goto("./#/");
    await page
      .getByRole("button", { name: chinese ? "活动" : "Activity", exact: true })
      .click();
    await page
      .getByRole("button", {
        name: (chinese ? "定位 " : "Locate ") + id,
        exact: true,
      })
      .click();
    const tool = page.getByRole("tabpanel", {
      name: chinese ? "设备文件" : "Device files",
      exact: true,
    });
    await expect(tool).toBeVisible();
    const selected = page.getByRole("tab", {
      name: chinese ? "设备文件" : "Device files",
      selected: true,
      exact: true,
    });
    await expect(selected).toBeInViewport({ ratio: 0.99 });
    if (actionId === read) {
      await page.setViewportSize({ width: 375, height: 640 });
      await expect(selected).toBeInViewport({ ratio: 0.99 });
      await page.setViewportSize({ width: 1240, height: 790 });
    }
    await expect(
      tool.getByRole("radio", { name: mode, exact: true }),
    ).toBeChecked();
    await inspectHostDetails(tool, id, chinese, {
      acceptedAt,
      screenshot: info.outputPath("device-host-details.png"),
    });
    await expect(
      tool.getByRole("textbox", { name: chinese ? "设备路径" : "Device path" }),
    ).toHaveValue(actionId === read || actionId === create ? "" : "/");
    if (chinese)
      await expect(
        tool.getByText("主机活动 · 删除设备文件 · 已完成"),
      ).toBeVisible();
    if (actionId === remove || actionId === create)
      await expect(
        tool.getByText(
          chinese ? /核实设备上的文件/ : /check the file on the device/,
        ),
      ).toBeVisible();
    await expect(tool.getByRole("checkbox")).not.toBeChecked();
    await expect(page.getByRole("dialog")).toHaveCount(1);
    expect(
      await page.evaluate(() => window.workbenchFixture.invocations),
    ).toEqual([]);
    await page.getByRole("dialog").screenshot({
      path: info.outputPath("device-activity-" + mode + ".png"),
    });
  });
}

function result(value: unknown) {
  const bytes = Buffer.from(JSON.stringify(value));
  return {
    totalBytes: String(bytes.length),
    bytesBase64: bytes.toString("base64"),
    fingerprint: createHash("sha256").update(bytes).digest("hex"),
  };
}

async function openDeviceFiles(
  page: Page,
  language: "en" | "zh",
  {
    withSource,
    watchSessionChanges,
    fileName = "wave.bin",
  }: {
    withSource?: boolean;
    watchSessionChanges?: boolean;
    fileName?: string;
  } = {},
) {
  const chinese = language === "zh";
  const dialogName = chinese ? "文件传输" : "File transfer";
  const tabName = chinese ? "设备文件" : "Device files";
  const transferSource = {
    reference: {
      hostId: "workbench-gui-host",
      kind: "file" as const,
      id: "device-create-source",
      revision: "1",
    },
    name: chinese
      ? "高采样率设备完整测试数据_capture_previous_run.bin"
      : "wave-source.bin",
    mime: "application/octet-stream",
    length: "4",
  };
  const bytes = Buffer.of(0, 4, 255, 10);
  const fingerprint = createHash("sha256").update(bytes).digest("hex");
  await seedWorkbenchFixture(page, {
    language,
    theme: chinese ? "dark" : "light",
    extraActions,
    ...(withSource && {
      transferSource,
      transferSourceContent: {
        bytesBase64: bytes.toString("base64"),
        fingerprint,
      },
      fileMetadata: {
        fileRef: transferSource.reference,
        purpose: "read_file" as const,
        length: transferSource.length,
        fingerprint,
      },
    }),
    watchSessionChanges,
    deviceFilesReports: {
      [list]: result({
        outcome: "completed",
        console: "restored",
        path: "/flash",
        entries: [
          { name: "logs", kind: "directory" },
          { name: fileName, kind: "file", size: "4" },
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
      [create]: result({
        outcome: "completed",
        console: "restored",
        path: creationPath,
        ...(chinese ? { status: "conflict" } : { status: "created", bytes: 4 }),
      }),
      [remove]: result({
        outcome: "completed",
        console: "restored",
        path: `/flash/${fileName}`,
        status: chinese ? "missing" : "deleted",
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
  const tool = dialog.getByRole("tabpanel", { name: tabName, exact: true });
  const destination = chinese
    ? "目标 · Virtual serial · 会话 session · 代次 1"
    : "Target · Virtual serial · Session session · Epoch 1";
  await expect(tool.getByText(destination, { exact: true })).toBeVisible();
  return { dialog, tool, destination };
}

async function visibleModes(tabs: Locator) {
  return tabs.evaluateAll((nodes) => {
    const list = nodes[0]!.closest('[role="tablist"]')!.getBoundingClientRect();
    return nodes.flatMap((tab) => {
      const rect = tab.getBoundingClientRect();
      const text = document.createRange();
      text.selectNodeContents(tab);
      const name = text.getBoundingClientRect();
      return rect.left >= list.left &&
        rect.right <= list.right &&
        name.left >= list.left + 1 &&
        name.right <= list.right - 1
        ? [tab.textContent]
        : [];
    });
  });
}

test("transfer tabs scroll without changing the active task or its draft", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 375, height: 640 });
  const { dialog, tool } = await openDeviceFiles(page, "zh");
  const tabs = dialog
    .getByRole("tablist", { name: "传输方式" })
    .getByRole("tab");
  const selected = tabs.filter({ hasText: "设备文件" });
  const earlier = dialog.getByRole("button", { name: "向左查看传输方式" });
  const later = dialog.getByRole("button", { name: "向右查看传输方式" });
  const path = tool.getByRole("textbox", { name: "设备路径" });
  await path.fill("/flash/data");
  await expect(selected).toBeInViewport({ ratio: 0.99 });
  await expect(earlier).toBeEnabled({ timeout: 3000 });
  await dialog.screenshot({
    path: info.outputPath("transfer-modes-device.png"),
  });
  const names = await tabs.allTextContents();
  async function scrollToEdge(button: Locator, target: string) {
    const seen = new Set(await visibleModes(tabs));
    for (let i = 0; i < names.length && !seen.has(target); i++) {
      await button.click();
      await expect
        .poll(async () =>
          (await visibleModes(tabs)).some((name) => !seen.has(name)),
        )
        .toBe(true);
      for (const name of await visibleModes(tabs)) seen.add(name);
    }
    await expect(button).toBeDisabled();
    return [...seen];
  }
  await scrollToEdge(earlier, "直接发送");
  await expect(tabs.first()).toBeInViewport({ ratio: 0.99 });
  await expect(selected).toHaveAttribute("aria-selected", "true");
  await expect(path).toBeFocused();
  await dialog.screenshot({
    path: info.outputPath("transfer-modes-first.png"),
  });
  expect(await scrollToEdge(later, "固件")).toEqual(names);
  await expect.poll(() => visibleModes(tabs)).toContain("固件");
  await expect(path).toHaveValue("/flash/data");
  await expect(path).toBeFocused();
  await selected.press("Home");
  await expect(tabs.first()).toBeFocused();
  await expect(tabs.first()).toBeInViewport({ ratio: 0.99 });
  await tabs.first().press("End");
  await expect(tabs.last()).toBeFocused();
  await expect.poll(() => visibleModes(tabs)).toContain("固件");
  await selected.click();
  await expect(path).toHaveValue("/flash/data");
  await page.setViewportSize({ width: 320, height: 610 });
  await expect(selected).toBeInViewport({ ratio: 0.99 });
  await selected.press("Home");
  await expect(earlier).toBeDisabled();
  expect(await scrollToEdge(later, "固件")).toEqual(names);
  await page.setViewportSize({ width: 1240, height: 790 });
  await expect(earlier).toHaveCount(0);
  await expect(later).toHaveCount(0);
  await expect(tabs.first()).toBeInViewport({ ratio: 0.99 });
  await expect.poll(() => visibleModes(tabs)).toContain("固件");
  expect(
    await page.evaluate(() => window.workbenchFixture.invocations),
  ).toEqual([]);
});

test("device files release the form before an obsolete cursor returns", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 390, height: 540 });
  const { dialog, tool } = await openDeviceFiles(page, "zh", {
    watchSessionChanges: true,
  });
  const path = tool.getByRole("textbox", { name: "设备路径" });
  await path.fill("/flash");
  const idle = tool.getByRole("checkbox", { name: /MicroPython/ });
  await idle.click();
  const listButton = tool.getByRole("button", { name: "列目录" });
  const initial = await page.evaluate(() => {
    const fixture = window.workbenchFixture;
    fixture.rawCursorGate = new Promise((resolve) => {
      fixture.releaseRawCursor = resolve;
    });
    return fixture.hostQueries.filter((x) => x === "stream.cursor").length;
  });
  await listButton.press("Enter");
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          window.workbenchFixture.hostQueries.filter(
            (x) => x === "stream.cursor",
          ).length,
      ),
    )
    .toBeGreaterThan(initial);
  await expect(listButton).toBeDisabled();
  const cancel = tool.getByRole("button", { name: "取消", exact: true });
  await expect(cancel).toHaveAccessibleDescription(/正在读取传输起点/);
  await dialog.screenshot({ path: info.outputPath("list-pending.png") });
  await cancel.press("Enter");
  await expect(path).toBeFocused();
  await expect(idle).not.toBeChecked();
  await idle.press("Space");
  await listButton.press("Enter");
  await expect(cancel).toBeEnabled();
  await publishSessionChange(page, 2, { readOnly: true });
  await expect(tool.getByText(/需要可写的字节流/)).toBeVisible();
  await publishSessionChange(page, 3);
  await expect(idle).toBeEnabled({ timeout: 3000 });
  await expect(idle).not.toBeChecked();
  await expect(path).toHaveValue("/flash");
  await expect(tool.getByText("未发送文件命令。")).toBeInViewport();
  await dialog.screenshot({ path: info.outputPath("list-interrupted.png") });
  await page.evaluate(() => window.workbenchFixture.releaseRawCursor?.());
  const calls = () =>
    page.evaluate(() =>
      window.workbenchFixture.invocations
        .map((x) => x.actionId)
        .filter((x) => x.startsWith("swb.reference.device-files.")),
    );
  expect(await calls()).toEqual([]);
  await idle.press("Space");
  await listButton.press("Enter");
  await expect(
    tool.getByRole("button", { name: "wave.bin", exact: true }),
  ).toBeVisible();
  expect(await calls()).toEqual([list]);
});

for (const failure of ["operation", "report"] as const) {
  test(`checking an unread deletion ${failure} retrieves only the original result`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 420, height: 670 });
    const { dialog, tool } = await openDeviceFiles(page, "en");
    await tool.getByRole("textbox", { name: "Device path" }).fill("/flash");
    await tool.getByRole("checkbox", { name: /blank MicroPython/ }).click();
    await tool.getByRole("button", { name: "List directory" }).click();
    await tool.getByRole("button", { name: "Delete wave.bin" }).click();
    const popup = page.getByRole("dialog", { name: "Delete device file" });
    await popup
      .getByRole("textbox", { name: "Re-enter the device path" })
      .fill("/flash/wave.bin");
    await popup.getByRole("checkbox").click();
    await page.evaluate((which) => {
      const fixture = window.workbenchFixture;
      fixture.failDeviceFileRead = which;
      fixture.rawCursorGate = new Promise((resolve) => {
        fixture.releaseRawCursor = resolve;
      });
    }, failure);
    await popup
      .getByRole("button", { name: "Delete file", exact: true })
      .press("Enter");
    const cancel = tool.getByRole("button", { name: "Cancel", exact: true });
    await expect(cancel).toHaveAccessibleDescription(
      /Delete \/flash\/wave\.bin.*Reading the stream position/,
    );
    await dialog.screenshot({ path: info.outputPath("delete-pending.png") });
    await page.evaluate(() => window.workbenchFixture.releaseRawCursor?.());
    const check = tool.getByRole("button", {
      name: "Refresh receipt",
      exact: true,
    });
    await expect(check).toBeEnabled({ timeout: 3500 });
    await inspectHostDetails(tool, "fixture-device-file-2", false);
    await expect(check).toHaveAccessibleDescription(
      /Outcome unknown.*wave\.bin/,
    );
    await expect(tool).toContainText("/flash/wave.bin");
    await expect(tool).not.toContainText(/Queued|Deleted /);
    await check.focus();
    await expect(check).toBeInViewport({ ratio: 1 });
    await dialog.screenshot({
      path: info.outputPath(`delete-${failure}-unread.png`),
    });
    await check.press("Enter");
    await expect(
      tool.getByText("Deleted /flash/wave.bin and verified its absence."),
    ).toBeVisible();
    await expect(check).toHaveCount(0);
    await expect(
      tool.getByRole("textbox", { name: "Device path" }),
    ).toBeFocused();
    await expect(
      tool.getByRole("checkbox", { name: /blank MicroPython/ }),
    ).not.toBeChecked();
    expect(
      await page.evaluate(() =>
        window.workbenchFixture.invocations
          .map((x) => x.actionId)
          .filter((x) => x.startsWith("swb.reference.device-files.")),
      ),
    ).toEqual([list, remove]);
  });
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
  const pathField = tool.getByRole("textbox", { name: "Device path" });
  await rejectSplitPath(page, pathField, consent, start, "/flash");
  await releaseAfterEdit(page, start, pathField, "/other");
  await expect(pathField).toBeFocused();
  await pathField.fill("/flash");
  await holdAcrossFocus(page, pathField, start);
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
  await pathField.press("End");
  await withComposition(page, async (compose, commit) => {
    await compose("x");
    await expect(pathField).toHaveValue("/flashx");
    const file = tool.getByRole("button", { name: "wave.bin", exact: true });
    await expect(file).toBeVisible();
    await confirmWhilePressed(page, file, () => compose(""));
    await expect(pathField).toBeFocused();
    await expect(pathField).toHaveValue("/flash");
    await compose("x");
    await confirmWhilePressed(page, start, () => commit("2"));
    await expect(pathField).toHaveValue("/flash2");
    await expect(file).toHaveCount(0);
  });
  expect(await invocations()).toHaveLength(1);
});

for (const language of ["en", "zh"] as const) {
  const chinese = language === "zh";
  test(`device file creation confirms selection and the actual reply in ${language}`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize(
      chinese ? { width: 375, height: 640 } : { width: 1240, height: 790 },
    );
    const { dialog, tool } = await openDeviceFiles(page, language, {
      withSource: true,
    });
    await tool
      .getByRole("radio", { name: chinese ? "新建" : "Create", exact: true })
      .click();
    const submit = tool.getByRole("button", {
      name: chinese ? "新建设备文件" : "Create device file",
      exact: true,
    });
    await tool
      .getByRole("textbox", { name: chinese ? "设备路径" : "Device path" })
      .fill(creationPath);
    await expect(submit).toBeDisabled();
    const choose = tool.getByRole("button", {
      name: chinese ? "选择源文件" : "Select source file",
      exact: true,
    });
    await choose.press("Enter");
    await expect(
      tool.getByRole("textbox", {
        name: chinese ? "本地源文件" : "Local source file",
      }),
    ).toHaveValue(/\.bin$/u);
    await expect(tool.getByText("4 B", { exact: true })).toBeVisible();
    await expect(choose).toBeFocused();
    await expect(submit).toBeDisabled();
    const consent = tool.getByRole("checkbox", {
      name: chinese ? /空白的 MicroPython/u : /blank MicroPython/u,
    });
    await consent.press("Space");
    const invocations = () =>
      page.evaluate(() =>
        window.workbenchFixture.invocations
          .filter(
            ({ actionId }) =>
              actionId === "swb.reference.device-files.micropython.create",
          )
          .map(({ params }) => params),
      );
    expect(await invocations()).toEqual([]);
    const pathField = tool.getByRole("textbox", {
      name: chinese ? "设备路径" : "Device path",
    });
    await rejectSplitPath(page, pathField, consent, submit, creationPath);
    await pathField.press("End");
    await withComposition(page, async (compose, commit) => {
      await compose("x");
      await expect(pathField).toHaveValue(creationPath + "x");
      await expect(consent).toBeChecked();
      await confirmWhilePressed(page, choose, () => compose(""));
      await expect(pathField).toBeFocused();
      await compose("x");
      await submit.scrollIntoViewIfNeeded();
      await confirmWhilePressed(page, submit, () => compose(""));
      await expect(pathField).toBeFocused();
      await expect(pathField).toHaveValue(creationPath);
      await expect(consent).toBeChecked();
      await compose("er");
      await commit("2");
      await expect(pathField).toHaveValue(creationPath + "2");
      await expect(consent).not.toBeChecked();
      await expect(submit).toBeDisabled();
    });
    await pathField.fill(creationPath);
    await expect(submit).toBeDisabled();
    await consent.press("Space");
    await expect(
      tool.getByRole("textbox", {
        name: chinese ? "本地源文件" : "Local source file",
      }),
    ).toHaveValue(/\.bin$/u);
    await holdAcrossFocus(page, pathField, submit);
    expect(await invocations()).toEqual([]);
    await submit.press("Enter");
    const feedback = tool.getByText(
      chinese
        ? "该设备路径已存在。请选择新的目标路径。"
        : "Created and verified 4 B.",
      { exact: true },
    );
    await expect(feedback).toBeVisible();
    expect(
      await feedback.evaluate((element) => {
        const box = element.getBoundingClientRect();
        return element.contains(
          document.elementFromPoint(
            box.left + box.width / 2,
            box.top + box.height / 2,
          ),
        );
      }),
    ).toBe(true);
    await expect(consent).not.toBeChecked();
    await expect(submit).toBeDisabled();
    expect(await invocations()).toEqual([
      {
        path: creationPath,
        bytesBase64: "AAT/Cg==",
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
      path: testInfo.outputPath(`device-create-${language}.png`),
    });
  });
}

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
  const offset = tool.getByRole("textbox", { name: "字节偏移" });
  const length = tool.getByRole("textbox", { name: "读取字节数" });
  for (const [field, value] of [
    [offset, "19"],
    [length, "4"],
  ] as const) {
    await pasteLines(field, "1\n2");
    await expect(field).toHaveValue("1 2");
    await expect(field).toHaveAccessibleDescription(/4096/);
    await expect(start).toBeDisabled();
    await field.fill(value);
  }
  await offset.fill("2147483645");
  await expect(length).toHaveAccessibleDescription(/2147483647/);
  await expect(start).toBeDisabled();
  await dialog.screenshot({
    path: testInfo.outputPath("file-range-invalid.png"),
  });
  await offset.fill("19");
  await expect(start).toBeEnabled();
  await releaseAfterEdit(page, start, offset, "20");
  await expect(offset).toBeFocused();
  await offset.fill("19");
  await holdAcrossFocus(
    page,
    tool.getByRole("textbox", { name: "读取字节数" }),
    start,
  );
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.invocations.some(
        ({ actionId }) =>
          actionId === "swb.reference.device-files.micropython.read",
      ),
    ),
  ).toBe(false);
  await start.click();
  const bytes = tool.getByText("00 04 FF 0A", { exact: true });
  await expect(bytes).toBeVisible();
  await expect(tool.getByText("偏移 19 · 4 B")).toBeVisible();
  const pathField = tool.getByRole("textbox", { name: "设备路径" });
  await withComposition(page, async (compose) => {
    await pathField.press("End");
    await compose("x");
    await expect(pathField).toHaveValue("/flash/wave.binx");
    await expect(offset).toHaveValue("19");
    await expect(bytes).toBeVisible();
    await dialog.screenshot({
      path: testInfo.outputPath("read-candidate.png"),
    });
    await confirmWhilePressed(page, start, () => compose(""));
    await expect(pathField).toBeFocused();
    for (const field of [offset, length]) {
      await field.press("End");
      await compose("1");
      await expect(bytes).toBeVisible();
      await confirmWhilePressed(page, start, () => compose(""));
      await expect(field).toBeFocused();
    }
    await expect(offset).toHaveValue("19");
    await expect(length).toHaveValue("4");
    await expect(bytes).toBeVisible();
  });
  const [resultBox, actionBox] = await Promise.all([
    bytes.boundingBox(),
    start.boundingBox(),
  ]);
  expect(resultBox).not.toBeNull();
  expect(actionBox).not.toBeNull();
  expect((resultBox?.y ?? 0) + (resultBox?.height ?? 0)).toBeLessThan(
    actionBox?.y ?? 0,
  );
  const calls = () =>
    page.evaluate(() =>
      window.workbenchFixture.invocations
        .filter(
          ({ actionId }) =>
            actionId === "swb.reference.device-files.micropython.read",
        )
        .map(({ params }) => params),
    );
  expect(await calls()).toEqual([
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
  const idle = tool.getByRole("checkbox", { name: /空白的 MicroPython/u });
  await expect(idle).toBeChecked();
  await pathField.press("End");
  await withComposition(page, async (compose, commit) => {
    await compose("er");
    await confirmWhilePressed(page, start, () => commit("2"));
  });
  await expect(pathField).toHaveValue("/flash/wave.bin2");
  await expect(offset).toHaveValue("0");
  await expect(bytes).toHaveCount(0);
  expect(await calls()).toHaveLength(1);
  await tool.getByRole("radio", { name: "目录", exact: true }).click();
  await tool.getByRole("textbox", { name: "设备路径" }).fill("/flash");
  await expect(idle).toBeChecked();
  await expect(tool.getByRole("button", { name: "列目录" })).toBeEnabled();
});

for (const language of ["en", "zh"] as const) {
  const chinese = language === "zh";
  test(`a listed device file needs exact deletion confirmation in ${language}`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize(
      chinese ? { width: 375, height: 640 } : { width: 1240, height: 790 },
    );
    const fileName = chinese
      ? "连续采样数据_capture_previous_session_before_calibration_2026_12_25_001_backup_before_restarting_firmware.bin"
      : "wave  data.bin";
    const path = `/flash/${fileName}`;
    const { dialog, tool, destination } = await openDeviceFiles(
      page,
      language,
      {
        fileName,
      },
    );
    await tool
      .getByRole("textbox", { name: chinese ? "设备路径" : "Device path" })
      .fill("/flash");
    await tool
      .getByRole("checkbox", {
        name: chinese ? /空白的 MicroPython/u : /blank MicroPython/u,
      })
      .press("Space");
    await tool
      .getByRole("button", {
        name: chinese ? "列目录" : "List directory",
        exact: true,
      })
      .click();
    const row = tool.getByRole("button", {
      name: chinese ? `删除 ${fileName}` : `Delete ${fileName}`,
      exact: true,
    });
    const confirm = page.getByRole("dialog", {
      name: chinese ? "删除设备文件" : "Delete device file",
      exact: true,
    });
    const input = confirm.getByRole("textbox", {
      name: chinese ? "重新输入设备路径" : "Re-enter the device path",
    });
    const submit = confirm.getByRole("button", {
      name: chinese ? "删除文件" : "Delete file",
      exact: true,
    });
    const readiness = confirm.getByRole("checkbox");
    const invocations = () =>
      page.evaluate(() =>
        window.workbenchFixture.invocations
          .filter(
            ({ actionId }) =>
              actionId === "swb.reference.device-files.micropython.delete",
          )
          .map(({ params }) => params),
      );
    await expect(
      tool.getByRole("button", {
        name: chinese ? "删除 logs" : "Delete logs",
        exact: true,
      }),
    ).toHaveCount(0);
    const entry = tool.getByRole("button", { name: fileName, exact: true });
    expect(
      await entry.evaluate(
        (node) =>
          node.scrollHeight <= node.clientHeight &&
          node.scrollWidth <= node.clientWidth,
      ),
    ).toBe(true);
    if (chinese)
      await dialog.screenshot({
        path: testInfo.outputPath("device-list-zh.png"),
      });
    await row.press("Enter");
    await expect(input).toBeFocused();
    await expect(confirm.getByText(destination, { exact: true })).toBeVisible();
    await expect(confirm.getByText(path, { exact: true })).toBeVisible();
    await input.fill("/flash/different.bin");
    await readiness.press("Space");
    await expect(submit).toBeDisabled();
    await expect(input).toHaveAccessibleDescription(
      chinese ? /空格和大小写/ : /spaces and capitalization/,
    );
    await confirm.screenshot({ path: testInfo.outputPath("mismatch.png") });
    await input.press("Escape");
    await expect(confirm).toHaveCount(0);
    await expect(row).toBeFocused();
    expect(await invocations()).toEqual([]);

    await row.press("Enter");
    await expect(input).toHaveValue("");
    await expect(readiness).not.toBeChecked();
    await input.fill(path);
    await expect(submit).toBeDisabled();
    await readiness.press("Space");
    await expect(submit).toBeEnabled();
    expect(await invocations()).toEqual([]);
    expect(
      await confirm.evaluate(
        (element) => element.scrollWidth <= element.clientWidth,
      ),
    ).toBe(true);
    if (!chinese) {
      await releaseAfterChange(page, submit, "pointer", async () => {
        await input.fill(path.replace("  ", " "));
        await expect(submit).toBeDisabled();
        await expect(input).toHaveAccessibleDescription(
          /spaces and capitalization/,
        );
        await input.fill(path);
      });
      await expect(confirm).toBeVisible();
      expect(await invocations()).toEqual([]);
      await expect(confirm.locator("code")).toHaveCSS(
        "white-space",
        /pre-wrap|break-spaces/,
      );
    }
    await expect(input).not.toHaveAttribute("aria-invalid", "true");
    await input.fill(path.slice(0, -1));
    await input.press("End");
    await withComposition(page, async (compose, commit) => {
      await compose(path.slice(-1));
      await expect(input).toHaveValue(path);
      await confirm.screenshot({
        path: testInfo.outputPath("delete-candidate.png"),
      });
      await expect(submit).toBeDisabled();
      await expect(input).not.toHaveAttribute("aria-invalid", "true");
      await expect(input).toHaveAccessibleDescription(
        /输入法选词|Finish or cancel/,
      );
      await confirmWhilePressed(page, submit, () => commit(path.slice(-1)));
      await expect(input).toBeFocused();
      await expect(input).toHaveValue(path);
      await compose("x");
      await confirmWhilePressed(page, submit, () => compose(""));
      await expect(input).toBeFocused();
      await expect(input).toHaveValue(path);
      await compose("x");
      await confirmWhilePressed(page, readiness, () => compose(""));
      await expect(readiness).toBeChecked();
      await expect(input).toBeFocused();
    });
    await expect(confirm).toBeVisible();
    expect(await invocations()).toEqual([]);
    await rejectSplitPath(page, input, readiness, submit, path);
    await confirm.screenshot({
      path: testInfo.outputPath(`device-delete-confirm-${language}.png`),
    });
    await holdAcrossFocus(page, input, submit);
    expect(await invocations()).toEqual([]);
    await expect(confirm).toBeVisible();
    await submit.press("Enter");
    await expect(confirm).toHaveCount(0);
    const feedback = tool.getByText(
      chinese
        ? `${path} 在提交时已经不存在。`
        : `Deleted ${path} and verified its absence.`,
      { exact: true },
    );
    await expect(feedback).toBeVisible();
    if (!chinese) {
      await expect(feedback).toHaveCSS("white-space", /pre-wrap|break-spaces/);
      expect(await feedback.textContent()).toContain(path);
    }
    await expect(
      tool.getByRole("checkbox", {
        name: chinese ? /空白的 MicroPython/u : /blank MicroPython/u,
      }),
    ).not.toBeChecked();
    expect(
      await feedback.evaluate((element) => {
        const box = element.getBoundingClientRect();
        return element.contains(
          document.elementFromPoint(
            box.left + box.width / 2,
            box.top + box.height / 2,
          ),
        );
      }),
    ).toBe(true);
    expect(await invocations()).toEqual([
      {
        path,
        confirmedPath: path,
        idleConfirmed: true,
        soleWriterConfirmed: true,
        startEventSeq: "1",
      },
    ]);
    await dialog.screenshot({
      path: testInfo.outputPath(`device-delete-result-${language}.png`),
    });
  });
}
