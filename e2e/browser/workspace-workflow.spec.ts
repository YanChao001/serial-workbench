/// <reference lib="dom" />
import { expectVisibleValue, tailVisible } from "./visible-label";
import { pasteLines } from "./automation-hex";
import { en } from "../../src/i18n/en";
import { zhCN } from "../../src/i18n/zh-CN";
import { quickActions } from "./quick-actions";
import { defaults } from "./json-fixtures";
import { writeFile } from "node:fs/promises";
import {
  expect,
  test,
  type Locator,
  type Page,
  type TestInfo,
} from "@playwright/test";
import { fixtureDevice, seedWorkbenchFixture } from "./workbench.fixture";
import { workbenchStreamItems } from "./workbench-stream.fixture";
import type {
  DeviceDescriptor,
  DeviceFingerprint,
  SessionSnapshot,
  WorkspaceDocument,
  WorkspaceScriptReference,
} from "@serial-workbench/contracts";
import { operation, session } from "../../src/features/workbench/test-fixtures";

declare global {
  interface Window {
    workspaceWorkflowGate?: {
      defaultReadStarted: boolean;
      releaseDefault: () => void;
      events: string[];
    };
  }
}

async function evidence(page: Page, info: TestInfo, stage: string) {
  await page.screenshot({ path: info.outputPath(`${stage}.png`) });
  await writeFile(
    info.outputPath(`${stage}.txt`),
    await page.locator("body").ariaSnapshot(),
  );
}

async function checkHeldEnter(page: Page, dialog: Locator, action: Locator) {
  await action.focus();
  expect(
    await action.evaluate((button) =>
      button.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          isComposing: true,
          bubbles: true,
          cancelable: true,
        }),
      ),
    ),
  ).toBe(false);
  await expect(dialog).toBeVisible();
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(dialog).toBeVisible();
}

async function openWorkspace(page: Page) {
  await page.getByRole("button", { name: "Workspace", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "Workspace", exact: true });
  await expect(editor).toBeVisible();
  return editor;
}

function preset(name: string): WorkspaceDocument {
  return {
    ...defaults.workspace,
    name,
    bindings: [
      {
        bindingId: "shared-binding",
        hostId: "workbench-gui-host",
        deviceId: "device",
        fingerprint: { transport: "virtual", evidence: "unreliable" },
        configuration: session().configuration,
        reconnect: { enabled: false, maxDelayMs: "1000", maxAttempts: "3" },
      },
    ],
    views: [
      {
        id: "shared-view",
        bindingId: "shared-binding",
        name: "Controller",
        color: "#2266AA",
        icon: "terminal",
        pinned: false,
        receiveMode: "text",
        sendMode: "text",
      },
    ],
  };
}

for (const language of ["en", "zh"] as const) {
  test(`workspace view removal keeps the adjacent target and unrelated edits (${language})`, async ({
    page,
  }, info) => {
    const zh = language === "zh";
    const t = zh ? zhCN : en;
    const shared = zh ? "温度采集" : "Thermal probe";
    const workspace = preset("Bench");
    const first = workspace.views[0]!;
    workspace.views.push(
      { ...first, id: "middle", name: shared },
      { ...first, id: "last", name: shared },
    );
    await page.setViewportSize({
      width: zh ? 400 : 1040,
      height: zh ? 680 : 760,
    });
    await seedWorkbenchFixture(page, {
      workspace,
      language,
      theme: zh ? "light" : "dark",
      sidebarCollapsed: true,
    });
    await page.goto("./#/");
    const title = t["workbench.tools.workspace"];
    await page.getByRole("button", { name: title, exact: true }).click();
    const editor = page.getByRole("dialog", { name: title, exact: true });
    const name = editor.getByRole("textbox", {
      name: t["workbench.tools.viewName"],
      exact: true,
    });
    const views = editor.getByRole("combobox", {
      name: t["workbench.tools.views"],
      exact: true,
    });
    const actions = editor.getByRole("button", {
      name: t["workbench.tools.viewActions"],
      exact: true,
    });
    const remove = t["workbench.tools.removeView"];
    const openRemoval = async () => {
      await actions.press("Enter");
      await page
        .getByRole("menuitem", { name: remove, exact: true })
        .press("Enter");
    };
    await name.fill("Controller draft");
    await views.click();
    await page
      .getByRole("option", { name: shared + " (1)", exact: true })
      .click();
    const review = page.getByRole("dialog", {
      name: t["workbench.tools.removeViewTitle"],
      exact: true,
    });
    const confirm = review.getByRole("button", { name: remove, exact: true });
    const cancel = review.getByRole("button", {
      name: t["common.cancel"],
      exact: true,
    });
    await actions.press("Enter");
    await page.getByRole("menuitem", { name: remove, exact: true }).focus();
    await page.keyboard.down("Enter");
    await expect(review).toContainText(shared + " (1)");
    await expect(cancel).toBeFocused();
    await evidence(page, info, "remove-view");
    await checkHeldEnter(page, review, confirm);
    await page.keyboard.press("Escape");
    await expect(actions).toBeFocused();
    await expect(views).toHaveText(shared + " (1)");
    await openRemoval();
    await confirm.click();
    await expect(actions).toBeFocused();
    await expect(name).toHaveValue(shared);
    await expect(views).toHaveText(shared);
    expect(
      await page.evaluate(() => window.workbenchFixture.workspaceWrites),
    ).toEqual([]);
    await name.fill("Remaining");
    await editor
      .getByRole("button", { name: t["workbench.tools.save"], exact: true })
      .click();
    await expect
      .poll(() =>
        page.evaluate(() =>
          window.workbenchFixture.workspaceWrites.map((doc) =>
            doc.views.map((v) => [v.id, v.name]),
          ),
        ),
      )
      .toEqual([
        [
          ["shared-view", "Controller draft"],
          ["last", "Remaining"],
        ],
      ]);
    expect(
      await page.evaluate(() => window.workbenchFixture.connectRequests),
    ).toEqual([]);
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });

  test(`workspace import requires explicit confirmation (${language})`, async ({
    page,
  }, info) => {
    const zh = language === "zh";
    const t = zh ? zhCN : en;
    const incoming = preset("Station B");
    const json = JSON.stringify({ formatVersion: "0.1", value: incoming });
    await page.setViewportSize({
      width: zh ? 400 : 1120,
      height: zh ? 660 : 760,
    });
    await seedWorkbenchFixture(page, {
      language,
      theme: zh ? "dark" : "light",
      sidebarCollapsed: true,
      workspace: preset("Station A"),
      extensionQueryResults: {
        "workspace.importPreview": {
          kind: "workspace_import_preview",
          value: incoming,
        },
      },
    });
    await page.goto("./#/");
    const title = t["workbench.tools.workspace"];
    await page.getByRole("button", { name: title, exact: true }).click();
    const editor = page.getByRole("dialog", { name: title, exact: true });
    const button = (name: string) =>
      editor.getByRole("button", { name, exact: true });
    const name = editor.getByRole("textbox", {
      name: t["workbench.tools.workspaceName"],
      exact: true,
    });
    await name.fill("Draft A");
    const files = button(t["workbench.tools.workspaceFileActions"]);
    await files.click();
    await page
      .getByRole("button", { name: t["workbench.tools.import"], exact: true })
      .click();
    await editor
      .getByRole("radio", { name: t["workbench.tools.pasteJson"] })
      .click();
    const input = editor.getByRole("textbox", {
      name: t["workbench.tools.importJson"],
    });
    await input.fill(json);
    const preview = button(t["workbench.tools.previewImport"]);
    await preview.click();
    const apply = button(t["workbench.tools.apply"]);
    await expect(apply).toBeEnabled();
    await evidence(page, info, "draft-preview");
    await page.keyboard.press("Escape");
    const review = page.getByRole("dialog", { name: t["lifecycle.title"] });
    await expect(review).toBeVisible();
    await evidence(page, info, "pending-import");
    const writes = () =>
      page.evaluate(() =>
        window.workbenchFixture.workspaceWrites.map((item) => item.name),
      );
    const save = review.getByRole("button", { name: t["lifecycle.save"] });
    await expect(save).toHaveCount(0);
    await expect(review).toHaveAccessibleDescription(
      t["lifecycle.resolveDescription"],
    );
    await expect(
      review.getByText(t["workbench.tools.pendingImportWithEdits"]),
    ).toBeVisible();
    const cancel = review.getByRole("button", {
      name: t["common.cancel"],
      exact: true,
    });
    await expect(cancel).toBeFocused();
    await cancel.press("Enter");
    await expect(review).toBeHidden();
    await expect(apply).toHaveAccessibleDescription(
      t["workbench.tools.importReplacesDraft"],
    );
    await button(t["workbench.tools.changeImportSource"]).press("Enter");
    await expect(input).toBeFocused();
    await expect(input).toHaveValue(json);
    await editor
      .getByRole("radio", {
        name: t["workbench.tools.importFromFile"],
        exact: true,
      })
      .click();
    await expect(preview).toBeDisabled();
    await editor.locator('input[type="file"]').setInputFiles({
      name: "alternate.json",
      mimeType: "application/json",
      buffer: Buffer.from("{}"),
    });
    await expect(preview).toBeEnabled();
    await editor
      .getByRole("radio", { name: t["workbench.tools.pasteJson"] })
      .click();
    await expect(input).toHaveValue(json);
    await preview.click();
    await expect(apply).toBeEnabled();
    expect(await writes()).toEqual([]);
    if (zh) {
      await button(t["workbench.tools.cancelImport"]).click();
      await expect(files).toBeFocused();
      await expect(name).toHaveValue("Draft A");
      await page.keyboard.press("Escape");
      await review.getByRole("button", { name: t["lifecycle.save"] }).click();
      // 未完成工作弹窗仍在时，后方编辑器已从无障碍树隐藏。
      await expect(review).toBeHidden();
      await expect(editor).toBeHidden();
      expect(await writes()).toEqual(["Draft A"]);
    } else {
      await apply.click();
      await expect(name).toHaveValue("Station B");
      expect(await writes()).toEqual(["Station B"]);
    }
    expect(
      await page.evaluate(() => window.workbenchFixture.connectRequests),
    ).toEqual([]);
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });

  test(`workspace revert protects edits and export uses the saved version (${language})`, async ({
    page,
  }, info) => {
    const zh = language === "zh";
    const t = zh ? zhCN : en;
    await page.setViewportSize({
      width: zh ? 390 : 980,
      height: zh ? 660 : 710,
    });
    const workspace = preset("Bench A");
    await seedWorkbenchFixture(page, {
      language,
      theme: zh ? "light" : "dark",
      sidebarCollapsed: true,
      workspace,
    });
    await page.goto("./#/");
    const title = t["workbench.tools.workspace"];
    await page.getByRole("button", { name: title, exact: true }).click();
    const editor = page.getByRole("dialog", { name: title, exact: true });
    const name = editor.getByRole("textbox", {
      name: t["workbench.tools.workspaceName"],
      exact: true,
    });
    const view = editor.getByRole("textbox", {
      name: t["workbench.tools.viewName"],
      exact: true,
    });
    const filesName = t["workbench.tools.workspaceFileActions"];
    const trigger = editor.getByRole("button", {
      name: filesName,
      exact: true,
    });
    const files = page.getByRole("dialog", { name: filesName, exact: true });
    const revert = editor.getByRole("button", {
      name: t["workbench.tools.discard"],
      exact: true,
    });
    const outputs = () =>
      page.evaluate(() => window.workbenchFixture.savedTextExports);
    await expect(name).toHaveValue("Bench A");
    await name.fill("Unpublished");
    await view.fill("Draft Motor");
    await trigger.press("Enter");
    const action = files.getByRole("button", {
      name: t["workbench.tools.exportWorkspaceFile"],
      exact: true,
    });
    await expect(action).toBeVisible();
    await page.screenshot({
      path: info.outputPath("files-" + language + ".png"),
    });
    const hint = t["workbench.tools.savedExportHint"];
    await expect(files.getByText(hint, { exact: true })).toBeVisible();
    await expect(action).toHaveAccessibleDescription(hint);
    await expect(
      files.getByRole("button", {
        name: t["workbench.configuration.export"],
        exact: true,
      }),
    ).toHaveAccessibleDescription(hint);
    if (zh) {
      await page.evaluate(() => {
        const fixture = window.workbenchFixture;
        fixture.textExportGate = new Promise((resolve) => {
          fixture.releaseTextExport = resolve;
        });
      });
    }
    await action.press("Enter");
    if (zh) {
      await expect(files).toBeHidden();
      await expect(trigger).toBeDisabled();
      await expect(trigger).toBeFocused({ timeout: 1600 });
      await page.keyboard.press("Enter");
      await expect(files).toBeHidden();
      expect(await outputs()).toEqual([]);
      await view.focus();
      await page.evaluate(() => window.workbenchFixture.releaseTextExport?.());
    }
    await expect.poll(outputs).toHaveLength(1);
    const [output] = await outputs();
    expect(output?.content).toContain("Bench A");
    expect(output?.content).toContain("Controller");
    expect(output?.content).not.toMatch(/Unpublished|Draft Motor/);
    await expect(zh ? view : trigger).toBeFocused();
    await expect(name).toHaveValue("Unpublished");
    await expect(view).toHaveValue("Draft Motor");
    await revert.focus();
    await page.keyboard.down("Enter");
    const confirm = page.getByRole("dialog", {
      name: t["workbench.tools.revertTitle"],
    });
    await expect(confirm).toBeVisible();
    await confirm.screenshot({
      path: info.outputPath("revert-" + language + ".png"),
    });
    const cancel = confirm.getByRole("button", {
      name: t["common.cancel"],
      exact: true,
    });
    await expect(cancel).toBeFocused();
    await expect(confirm).toContainText("Bench A");
    const discard = confirm.getByRole("button", {
      name: t["workbench.tools.confirmRevert"],
      exact: true,
    });
    await checkHeldEnter(page, confirm, discard);
    await discard.press("Escape");
    await expect(revert).toBeFocused();
    await expect(name).toHaveValue("Unpublished");
    await expect(view).toHaveValue("Draft Motor");
    await revert.click();
    await expect(cancel).toBeFocused();
    await discard.press("Enter");
    await expect(confirm).toBeHidden();
    await expect(name).toHaveValue("Bench A");
    await expect(view).toHaveValue("Controller");
    await expect(revert).toBeDisabled();
    await expect(trigger).toBeFocused();
    await trigger.press("Enter");
    await expect(action).toBeVisible();
    await expect(action).toHaveAccessibleDescription("");
    await page.keyboard.press("Escape");
    expect(await outputs()).toHaveLength(1);
    expect(
      await page.evaluate(() => window.workbenchFixture.workspaceWrites),
    ).toEqual([]);
    expect(
      await page.evaluate(() => window.workbenchFixture.connectRequests),
    ).toEqual([]);
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
    expect(
      await page.evaluate(() =>
        window.workbenchFixture.hostQueries.filter(
          (id) => id === "workspace.export",
        ),
      ),
    ).toHaveLength(1);
  });
}

const savedConfiguration = {
  ...session().configuration,
  baudRate: "19200",
  dataBits: "7",
  parity: "even",
  flowControl: "xonXoff",
  readWaitMs: "30",
} as const;

for (const mode of ["saved", "recent"] as const) {
  test(`connection picker restores ${mode} parameters and waits for an explicit open`, async ({
    page,
  }, info) => {
    const saved = mode === "saved";
    const port = {
      deviceId: "device",
      hostId: "workbench-gui-host",
      systemName: "COM7",
      fingerprint: { transport: "serial", evidence: "unreliable" },
      capabilities: session().capabilities,
    } satisfies DeviceDescriptor;
    const workspace = preset("Bench");
    const recentConfiguration = {
      ...session().configuration,
      baudRate: "57600",
      stopBits: "two",
      parity: "odd",
      writeWaitMs: "725",
    } as const;
    workspace.bindings = workspace.bindings.flatMap((binding) => [
      { ...binding, fingerprint: port.fingerprint },
      {
        ...binding,
        bindingId: "diagnostic-binding",
        fingerprint: port.fingerprint,
        configuration: savedConfiguration,
      },
    ]);
    workspace.views = workspace.views.flatMap((view) => [
      view,
      {
        ...view,
        id: "diagnostic-view",
        bindingId: "diagnostic-binding",
        name: "Diagnostics",
      },
    ]);
    workspace.favoriteBindingIds = ["diagnostic-binding"];
    await page.setViewportSize({ width: saved ? 1050 : 420, height: 760 });
    await seedWorkbenchFixture(page, {
      device: port,
      workspace,
      language: saved ? "en" : "zh",
      theme: saved ? "dark" : "light",
      openedConfiguration: saved ? savedConfiguration : recentConfiguration,
      recentConnections: {
        revision: "1",
        entries: [
          {
            deviceId: port.deviceId,
            portName: "COM7",
            fingerprint: port.fingerprint,
            configuration: { ...recentConfiguration, writeWaitMs: "123" },
            openedAt: "2026-11-10T06:15:00Z",
          },
        ],
      },
    });
    await page.goto("/");
    const choose = page.getByRole("combobox", {
      name: saved ? "Choose device" : "选择设备",
    });
    await expect(choose).toHaveText("COM7");
    const bounds = await choose.boundingBox();
    await choose.press("ArrowDown");
    const menu = page.getByRole("listbox");
    const savedOption = menu.getByRole("option", {
      name: /Diagnostics.*COM7.*19200/,
    });
    const recentOption = menu.getByRole("option", { name: /COM7.*57600/ });
    const plain = menu.getByRole("option", { name: "COM7", exact: true });
    await expect(savedOption).toBeVisible();
    await expect(recentOption).toBeVisible();
    const options = await menu.getByRole("option").allTextContents();
    expect(options).toEqual([
      expect.stringContaining("19200"),
      expect.stringContaining("57600"),
      "COM7",
    ]);
    expect(
      await page.locator(".workbench-device-select").boundingBox(),
    ).toEqual(bounds);
    const menuBounds = await menu.boundingBox();
    expect(menuBounds!.x + menuBounds!.width).toBeLessThanOrEqual(
      saved ? 1050 : 420,
    );
    await evidence(page, info, `connection-picker-${mode}`);
    // 重新展开时先看见旧项。新历史只改变摘要中未显示的等待时间。
    await page.keyboard.press("Escape");
    await expect(choose).toBeFocused();
    await page.evaluate(() => {
      window.workbenchFixture.holdRecentList = true;
    });
    await choose.press("ArrowDown");
    await expect
      .poll(() =>
        page.evaluate(() => !!window.workbenchFixture.resumeRecentList),
      )
      .toBe(true);
    await recentOption.focus();
    const oldText = await recentOption.innerText();
    await page.evaluate(
      ({ port, configuration }) =>
        window.workbenchFixture.resumeRecentList?.({
          revision: "2",
          entries: [
            {
              deviceId: port.deviceId,
              portName: port.systemName,
              fingerprint: port.fingerprint,
              configuration,
              openedAt: "2026-11-10T07:15:00Z",
            },
          ],
        }),
      { port, configuration: recentConfiguration },
    );
    await expect
      .poll(() =>
        page.evaluate(() => !!window.workbenchFixture.resumeRecentList),
      )
      .toBe(false);
    await expect(recentOption).toBeDisabled();
    await expect(menu).toContainText(
      (saved ? en : zhCN)["workbench.presetChanged"],
    );
    await expect(recentOption).toBeFocused();
    expect(await recentOption.innerText()).toBe(oldText);
    await expect(savedOption).toBeEnabled();
    await expect(plain).toBeEnabled();
    await menu.screenshot({
      path: info.outputPath("refreshed-preset-" + mode + ".png"),
    });
    await page.keyboard.press("Enter");
    await expect(menu).toBeVisible();
    await page.keyboard.press("End");
    await expect(plain).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await expect(savedOption).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(choose).toBeFocused();
    await choose.press("ArrowDown");
    await expect(recentOption).toBeEnabled();
    await expect(menu).not.toContainText(
      (saved ? en : zhCN)["workbench.presetChanged"],
    );
    const presetOption = saved ? savedOption : recentOption;
    await presetOption.press("Enter");
    await expect(choose).toHaveText("COM7");
    await expect(menu).toBeHidden();
    await choose.click();
    await plain.click();
    await choose.click();
    await presetOption.click();

    const parameters = page.getByRole("button", {
      name: saved ? "Connection parameters" : "连接参数",
      exact: true,
    });
    await parameters.click();
    const baud = page.getByRole("combobox", {
      name: saved ? "Baud rate" : "波特率",
      exact: true,
    });
    await expect(baud).toHaveValue(saved ? "19200" : "57600");
    await baud.fill("38400");
    await baud.press("Escape");
    await choose.click();
    await expect(presetOption).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await expect(parameters).toHaveAccessibleDescription(/^38400 /);
    await choose.click();
    await presetOption.click();
    await expect(parameters).toHaveAccessibleDescription(
      saved ? /^19200 / : /^57600 /,
    );
    expect(
      await page.evaluate(() => ({
        opens: window.workbenchFixture.connectRequests,
        writes: window.workbenchFixture.workspaceWrites,
      })),
    ).toEqual({ opens: [], writes: [] });
    await page
      .getByRole("button", {
        name: saved ? "Open COM7" : "打开 COM7",
        exact: true,
      })
      .click();
    await expect
      .poll(() => page.evaluate(() => window.workbenchFixture.connectRequests))
      .toEqual([
        {
          deviceId: port.deviceId,
          params: {
            configuration: saved ? savedConfiguration : recentConfiguration,
          },
        },
      ]);
  });
}

for (const language of ["zh", "en"] as const) {
  test(
    "device evidence separates the old port from a fresh match (" +
      language +
      ")",
    async ({ page }, info) => {
      const zh = language === "zh";
      const t = zh ? zhCN : en;
      const workspace = preset("Controller");
      const binding = workspace.bindings[0]!;
      const board: DeviceDescriptor = {
        hostId: binding.hostId,
        deviceId: binding.deviceId,
        systemName: "COM7",
        fingerprint: {
          transport: "serial",
          evidence: "serialNumber",
          serialNumber: "ADAPTER-A",
        },
        capabilities: session().capabilities,
      };
      const moved = { ...board, deviceId: "moved", systemName: "COM9" };
      const replacement = {
        ...board,
        deviceId: "spare",
        fingerprint: { ...board.fingerprint, serialNumber: "ADAPTER-B" },
      };
      const other = { ...board, deviceId: "other", systemName: "COM15" };
      Object.assign(binding, {
        portName: board.systemName,
        fingerprint: board.fingerprint,
        configuration: savedConfiguration,
      });
      workspace.favoriteBindingIds = [binding.bindingId];
      await page.setViewportSize({ width: zh ? 420 : 1024, height: 640 });
      await seedWorkbenchFixture(page, {
        workspace,
        language,
        theme: zh ? "dark" : "light",
        sidebarCollapsed: true,
        watchDeviceDirectory: true,
        device: moved,
        secondDevice: replacement,
        recentConnections: {
          revision: "1",
          entries: [
            {
              deviceId: board.deviceId,
              portName: board.systemName,
              fingerprint: board.fingerprint,
              configuration: { ...session().configuration, baudRate: "57600" },
              openedAt: "2026-11-10T06:15:00Z",
            },
          ],
        },
      });
      await page.goto("./#/");
      const publish = async (devices: DeviceDescriptor[], stale = false) =>
        expect(
          await page.evaluate(
            ({ devices, stale }) =>
              window.workbenchFixture.publishDeviceDirectory(devices, stale),
            { devices, stale },
          ),
        ).toBe(1);
      const choose = page.getByRole("combobox", {
        name: zh ? "选择设备" : "Choose device",
        exact: true,
      });
      await expect(choose).toHaveText("COM9");
      await choose.press("ArrowDown");
      await expect(
        page.getByRole("option", { name: /COM9.*57600/ }),
      ).toBeVisible();
      await expect(
        page.getByRole("option", { name: /Controller.*COM9.*19200/ }),
      ).toBeVisible();
      await page.keyboard.press("Escape");
      const title = t["workbench.tools.devices"];
      const trigger = page.getByRole("button", { name: title, exact: true });
      if (await trigger.isVisible()) await trigger.click();
      else {
        await page
          .getByRole("button", { name: t["workbench.tools.more"], exact: true })
          .press("ArrowDown");
        await page.getByRole("menuitem", { name: title, exact: true }).click();
      }
      const dialog = page.getByRole("dialog", { name: title, exact: true });
      const history = dialog.getByRole("tab", {
        name: t["workbench.tools.recentConnections"],
        exact: true,
      });
      const favorites = dialog.getByRole("tab", {
        name: t["workbench.tools.favorites"],
        exact: true,
      });
      await history.click();
      const entry = dialog.getByRole("listitem").filter({ hasText: "57600" });
      await expect(entry).toBeVisible();
      await dialog.screenshot({
        path: info.outputPath("recent-" + language + ".png"),
      });
      const match = t["workbench.tools.serialMatch"];
      for (const text of ["COM7", match, "COM9"])
        await expect(entry).toContainText(text);
      await favorites.click();
      const saved = dialog.getByRole("region", {
        name: t["workbench.tools.originalBinding"],
      });
      await expect(saved).toContainText("ADAPTER-A");
      await dialog.screenshot({
        path: info.outputPath("saved-" + language + ".png"),
      });
      for (const text of ["COM7", match, "COM9"])
        await expect(saved).toContainText(text);
      await publish([moved, replacement], true);
      await expect(saved).toContainText(
        t["workbench.tools.deviceAvailabilityUnknown"],
      );
      await expect(saved).not.toContainText("COM9");
      await history.click();
      await expect(entry).toContainText("COM7");
      await expect(entry).not.toContainText("COM9");
      await expect(entry).toContainText(
        t["workbench.tools.deviceAvailabilityUnknown"],
      );
      await publish([moved, other]);
      await expect(
        dialog.getByText(t["workbench.tools.deviceListStale"]),
      ).toBeHidden();
      const unmatched = t["workbench.bindingUnmatched"];
      await expect(entry).toContainText(unmatched);
      await publish([{ ...replacement, deviceId: board.deviceId }]);
      await favorites.click();
      await expect(saved).toContainText("ADAPTER-A");
      await expect(saved).toContainText(unmatched);
      await history.click();
      await expect(entry).toContainText(unmatched);
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await choose.press("ArrowDown");
      const list = page.getByRole("listbox");
      const plain = list.getByRole("option", { name: "COM7", exact: true });
      await expect(plain).toBeEnabled();
      await list.screenshot({
        path: info.outputPath("conflict-" + language + ".png"),
      });
      await expect(
        list.getByRole("option", { disabled: true, name: /Controller/ }),
      ).toContainText(unmatched);
      await expect(list.getByRole("option", { disabled: false })).toHaveCount(
        1,
      );
      await expect(
        list.getByRole("option", { name: /19200|57600/ }),
      ).toHaveCount(0);
      await plain.press("Enter");
      await expect(choose).toBeFocused();
      const result = await page.evaluate(() => {
        const f = window.workbenchFixture;
        return [f.connectRequests, f.workspaceWrites, f.sentBytes];
      });
      expect(result).toEqual([[], [], []]);
    },
  );
}

test("a favorite requires explicit rebinding when another adapter takes its port", async ({
  page,
}) => {
  const workspace = preset("Bench");
  const binding = workspace.bindings[0]!;
  const original = {
    hostId: binding.hostId,
    deviceId: binding.deviceId,
    systemName: "COM7",
    fingerprint: {
      transport: "serial",
      evidence: "serialNumber",
      serialNumber: "ADAPTER-A",
    },
    capabilities: session().capabilities,
  } satisfies DeviceDescriptor;
  const replacement = {
    ...original,
    deviceId: "replacement",
    fingerprint: { ...original.fingerprint, serialNumber: "ADAPTER-B" },
  };
  workspace.bindings[0] = {
    ...binding,
    portName: original.systemName,
    fingerprint: original.fingerprint,
    configuration: savedConfiguration,
  };
  workspace.favoriteBindingIds = [binding.bindingId];
  // 打开回执属于 B。先在首次附着前发布 A，随后只通过目录订阅换设备。
  await seedWorkbenchFixture(page, {
    language: "en",
    hostStart: "pending",
    watchDeviceDirectory: true,
    device: replacement,
    openedConfiguration: savedConfiguration,
    workspace,
  });
  await page.goto("./#/");
  await page.evaluate((device) => {
    window.workbenchFixture.publishDeviceDirectory([device]);
    window.workbenchFixture.releaseHost();
  }, original);
  const choose = page.getByRole("combobox", { name: "Choose device" });
  const favorite = page.getByRole("option", {
    name: /Controller.*COM7.*19200/,
  });
  const selectFavorite = async () => {
    await choose.click();
    await favorite.click();
    await expect(page.getByRole("listbox")).toBeHidden();
    await expect(choose).toHaveText("COM7");
    await expect(
      page.getByRole("button", { name: "Connection parameters", exact: true }),
    ).toHaveAccessibleDescription(/^19200 /);
  };
  await expect(choose).toHaveText("COM7");
  await selectFavorite();
  expect(
    await page.evaluate(
      (device) => window.workbenchFixture.publishDeviceDirectory([device]),
      replacement,
    ),
  ).toBe(1);
  await expect(choose).toHaveText("COM7 · Unmatched");
  await expect(
    page.getByRole("button", { name: "Open", exact: true }),
  ).toBeDisabled();
  await choose.click();
  await expect(
    page.getByRole("option", { name: "COM7", exact: true }),
  ).toBeEnabled();
  await expect(favorite).toHaveCount(0);
  await page.keyboard.press("Escape");
  const requests = () =>
    page.evaluate(() => window.workbenchFixture.connectRequests);
  const writes = () =>
    page.evaluate(() => window.workbenchFixture.workspaceWrites);
  expect(await requests()).toEqual([]);
  expect(await writes()).toEqual([]);

  await page.getByRole("button", { name: "Devices", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Devices", exact: true });
  await dialog.getByRole("tab", { name: "Saved", exact: true }).click();
  const saved = dialog.getByRole("region", { name: "Saved device" });
  await expect(saved).toContainText("ADAPTER-A");
  await dialog
    .getByRole("region", { name: "New device" })
    .getByRole("combobox")
    .click();
  await page.getByRole("option", { name: "COM7 · ADAPTER-B" }).click();
  await dialog.getByRole("button", { name: /^Save binding/ }).click();
  await expect(saved).toContainText("ADAPTER-B");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await selectFavorite();
  expect(await requests()).toEqual([]);
  expect(await writes()).toEqual([
    {
      ...workspace,
      bindings: [
        {
          ...workspace.bindings[0]!,
          deviceId: replacement.deviceId,
          fingerprint: replacement.fingerprint,
        },
      ],
    },
  ]);
  await page.getByRole("button", { name: "Open COM7", exact: true }).click();
  await expect.poll(requests).toEqual([
    {
      deviceId: replacement.deviceId,
      params: { configuration: savedConfiguration },
    },
  ]);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("a cloned live view can rebind to another device without opening it or changing the source", async ({
  page,
}) => {
  const workspace = preset("Parallel probes");
  const binding = workspace.bindings[0]!;
  const first = {
    hostId: binding.hostId,
    deviceId: binding.deviceId,
    systemName: "COM5",
    fingerprint: {
      transport: "serial",
      evidence: "serialNumber",
      serialNumber: "PROBE-A",
    },
    capabilities: session().capabilities,
  } satisfies DeviceDescriptor;
  const second = {
    ...first,
    deviceId: "probe-b",
    systemName: "COM14",
    fingerprint: { ...first.fingerprint, serialNumber: "PROBE-B" },
  };
  workspace.bindings[0] = {
    ...binding,
    portName: first.systemName,
    fingerprint: first.fingerprint,
    configuration: savedConfiguration,
  };
  await seedWorkbenchFixture(page, {
    language: "en",
    workspace,
    device: first,
    secondDevice: second,
    openedConfiguration: savedConfiguration,
  });
  await page.goto("./#/");
  const requests = () =>
    page.evaluate(() => window.workbenchFixture.connectRequests);
  const saved = () =>
    page.evaluate(() => window.workbenchFixture.workspaceWrites.at(-1));
  const source = page.getByRole("tab", { name: "Controller", exact: true });
  const clone = page.getByRole("tab", { name: "Sensor", exact: true });
  await page.getByRole("button", { name: "Open COM5", exact: true }).click();
  await expect(source).toHaveAccessibleDescription("Connected");
  const editor = await openWorkspace(page);
  await editor.getByRole("button", { name: "View actions" }).click();
  await page.getByRole("menuitem", { name: "Copy view", exact: true }).click();
  await editor
    .getByRole("textbox", { name: "View name", exact: true })
    .fill("Sensor");
  await saveWorkspace(page);
  await editor.press("Escape");
  await clone.click();
  await expect(clone).toHaveAccessibleDescription("Connected");
  const original = await saved();
  const cloneId = original!.views[1]!.bindingId;
  expect(cloneId).not.toBe(binding.bindingId);
  expect(original!.bindings[1]).toEqual({
    ...original!.bindings[0],
    bindingId: cloneId,
  });
  await page.getByRole("button", { name: "Devices", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Devices", exact: true });
  await dialog.getByRole("tab", { name: "Saved", exact: true }).click();
  await expect(
    dialog.getByRole("combobox", { name: "Device binding", exact: true }),
  ).toHaveText("Sensor");
  await dialog
    .getByRole("region", { name: "New device" })
    .getByRole("combobox")
    .click();
  await page.getByRole("option", { name: "COM14 · PROBE-B" }).click();
  await dialog.getByRole("button", { name: "Save binding Sensor" }).click();
  await expect(
    dialog.getByRole("region", { name: "Saved device" }),
  ).toContainText("PROBE-B");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  expect(await saved()).toEqual({
    ...original,
    bindings: [
      original!.bindings[0],
      {
        ...original!.bindings[1],
        deviceId: second.deviceId,
        portName: second.systemName,
        fingerprint: second.fingerprint,
      },
    ],
  });
  await expect(source).toHaveAccessibleDescription("Connected");
  await expect(clone).toHaveAccessibleDescription("Not connected");
  const params = { configuration: savedConfiguration };
  expect(await requests()).toEqual([{ deviceId: first.deviceId, params }]);
  await page.getByRole("button", { name: "Open COM14", exact: true }).click();
  await expect(clone).toHaveAccessibleDescription("Connected");
  await expect(source).toHaveAccessibleDescription("Connected");
  expect(await requests()).toEqual([
    { deviceId: first.deviceId, params },
    { deviceId: second.deviceId, params },
  ]);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("reconnect settings stay discoverable after switching to a different device view", async ({
  page,
}, info) => {
  const workspace = preset("Review timing");
  workspace.bindings[0]!.fingerprint = {
    transport: "serial",
    evidence: "unreliable",
  };
  workspace.bindings.push({
    ...workspace.bindings[0]!,
    bindingId: "other",
    deviceId: "second",
  });
  workspace.views.push({
    ...workspace.views[0]!,
    id: "sensor",
    bindingId: "other",
    name: "Sensor",
  });
  await page.setViewportSize({ width: 400, height: 640 });
  await seedWorkbenchFixture(page, { workspace });
  await page.goto("./#/");
  const editor = await openWorkspace(page);
  const choose = async (name: string) => {
    await editor.getByRole("combobox", { name: "Views", exact: true }).click();
    await page.getByRole("option", { name, exact: true }).click();
  };
  const save = editor.getByRole("button", { name: "Save", exact: true });
  const trigger = editor.getByRole("button", {
    name: "Auto reconnect",
    exact: true,
  });
  await trigger.click();
  const options = page.getByRole("dialog", { name: "Auto reconnect" });
  await options.getByRole("switch").click();
  const first = options.getByRole("textbox", { name: "First delay (ms)" });
  await pasteLines(first, "1\n2");
  await page.keyboard.press("Escape");
  await choose("Sensor");
  await expect(trigger).not.toHaveAttribute("aria-invalid", "true");
  await expect(save).toBeDisabled();
  await expect(
    editor.getByText(/Check serial and reconnect settings for Controller/),
  ).toBeVisible();
  await evidence(page, info, "reconnect-other-view");
  await choose("Controller");
  await trigger.click();
  await expect(first).toBeFocused();
  await expect(first).toHaveValue("1 2");
  await first.fill("200");
  await page.keyboard.press("Escape");
  await expect(save).toBeEnabled();
  expect(
    await page.evaluate(() => window.workbenchFixture.workspaceWrites),
  ).toEqual([]);
});

test("the reconnect settings stay in an overlay and the saved policy reaches an explicit open", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 440, height: 740 });
  const device = {
    deviceId: "device",
    hostId: "workbench-gui-host",
    systemName: "COM5",
    fingerprint: { transport: "serial", evidence: "unreliable" },
    capabilities: session().capabilities,
  } satisfies DeviceDescriptor;
  const workspace = preset("Reconnect bench");
  workspace.bindings = workspace.bindings.map((binding) => ({
    ...binding,
    fingerprint: device.fingerprint,
  }));
  await seedWorkbenchFixture(page, { device, workspace });
  await page.goto("./#/");
  const editor = await openWorkspace(page);
  await expect(editor.getByText("COM5", { exact: true })).toBeVisible();
  // 首次可见时弹窗可能还在从 95% 放大，等入场完成再测浮层是否改变布局。
  await editor.evaluate(async (element) => {
    await Promise.allSettled(
      element.getAnimations().map((animation) => animation.finished),
    );
  });
  const bounds = await editor.boundingBox();
  await editor
    .getByRole("button", { name: "Auto reconnect", exact: true })
    .click();
  const options = page.getByRole("dialog", { name: "Auto reconnect" });
  const enabled = options.getByRole("switch", { name: "Enable reconnect" });
  const initial = options.getByRole("textbox", { name: "First delay (ms)" });
  const maximum = options.getByRole("textbox", { name: "Maximum delay (ms)" });
  await expect(initial).toBeDisabled();
  await enabled.click();
  await initial.fill("350");
  await maximum.fill("200");
  await expect(maximum).toHaveAttribute("aria-invalid", "true");
  await expect(maximum).toHaveAccessibleDescription(/at least the first delay/);
  await maximum.fill("2000");
  const attempts = options.getByRole("textbox", { name: "Maximum attempts" });
  await attempts.fill("18446744073709551616");
  await enabled.click();
  await evidence(page, info, "reconnect-disabled-invalid");
  await expect(attempts).toHaveAccessibleDescription(/18446744073709551615/);
  await page.keyboard.press("Escape");
  const trigger = editor.getByRole("button", {
    name: "Auto reconnect",
    exact: true,
  });
  await expect(trigger).toBeFocused();
  await expect(trigger).toHaveAttribute("aria-invalid", "true");
  await expect(
    editor.getByRole("button", { name: "Save", exact: true }),
  ).toBeDisabled();
  await expect(
    editor.getByRole("button", { name: "Save copy", exact: true }),
  ).toBeDisabled();
  await trigger.click();
  await expect(attempts).toBeFocused();
  await attempts.clear();
  await attempts.pressSequentially("12");
  await expect(attempts).toHaveValue("12");
  await enabled.click();
  await attempts.fill("0");
  await expect(attempts).toHaveAttribute("aria-invalid", "true");
  await attempts.fill("4");
  for (const [field, value] of [
    [initial, "350"],
    [maximum, "2000"],
    [attempts, "4"],
  ] as const) {
    await pasteLines(field, "1\n0");
    await expect(field).toHaveValue("1 0");
    await expect(field).toHaveAttribute("aria-invalid", "true");
    await field.fill(value);
  }
  await expect(maximum).toHaveAttribute("aria-invalid", "false");
  expect(await editor.boundingBox()).toEqual(bounds);
  await evidence(page, info, "reconnect-settings-narrow");
  expect(
    await page.evaluate(() => ({
      updates: window.workbenchFixture.workspaceWrites,
      opens: window.workbenchFixture.connectRequests,
    })),
  ).toEqual({ updates: [], opens: [] });
  await page.keyboard.press("Escape");
  await expect(options).toBeHidden();
  const save = editor.getByRole("button", { name: "Save", exact: true });
  await save.click();
  await expect(save).toBeDisabled();
  await expect
    .poll(() =>
      page.evaluate(
        () => window.workbenchFixture.workspaceWrites.at(-1)?.bindings[0],
      ),
    )
    .toMatchObject({
      bindingId: "shared-binding",
      configuration: { reconnectBackoffMs: "350" },
      reconnect: { enabled: true, maxDelayMs: "2000", maxAttempts: "4" },
    });
  await page.keyboard.press("Escape");
  await expect(editor).toBeHidden();
  await page.getByRole("button", { name: "Open COM5", exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => window.workbenchFixture.connectRequests))
    .toEqual([
      {
        deviceId: "device",
        params: {
          configuration: {
            ...session().configuration,
            reconnectBackoffMs: "350",
          },
          binding: { workspaceId: "default", bindingId: "shared-binding" },
        },
      },
    ]);
});

test("serial tabs show their own live state and switching preserves the other port's send target", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1240, height: 800 });
  const first = {
    deviceId: "device",
    hostId: "workbench-gui-host",
    systemName: "COM5",
    fingerprint: { transport: "serial", evidence: "unreliable" },
    capabilities: session().capabilities,
  } satisfies DeviceDescriptor;
  const second = { ...first, deviceId: "peer-device", systemName: "COM14" };
  const workspace = preset("Parallel bench");
  workspace.bindings = workspace.bindings.flatMap((binding) => [
    {
      ...binding,
      fingerprint: first.fingerprint,
      configuration: { ...binding.configuration, baudRate: "9600" },
    },
    {
      ...binding,
      bindingId: "second-binding",
      deviceId: second.deviceId,
      fingerprint: second.fingerprint,
      configuration: { ...binding.configuration, baudRate: "19200" },
    },
  ]);
  workspace.views = workspace.views.flatMap((view) => [
    { ...view, name: "COM5" },
    { ...view, id: "second-view", bindingId: "second-binding", name: "COM14" },
  ]);
  await seedWorkbenchFixture(page, {
    device: first,
    secondDevice: second,
    workspace,
    watchSessionChanges: true,
    manualSendReceipts: true,
  });
  await page.goto("./#/");
  const firstTab = page.getByRole("tab", { name: "COM5", exact: true });
  const secondTab = page.getByRole("tab", { name: "COM14", exact: true });
  await expect(firstTab).toHaveAccessibleDescription("Not connected");
  await expect(secondTab).toHaveAccessibleDescription("Not connected");
  const firstBounds = await firstTab.boundingBox();
  await page.getByRole("button", { name: "Open COM5", exact: true }).click();
  await expect(firstTab).toHaveAccessibleDescription("Connected");
  await expect(secondTab).toHaveAccessibleDescription("Not connected");
  expect(await firstTab.boundingBox()).toEqual(firstBounds);
  await secondTab.click();
  await page.getByRole("button", { name: "Open COM14", exact: true }).click();
  await expect(secondTab).toHaveAccessibleDescription("Connected");
  await expect(firstTab).toHaveAccessibleDescription("Connected");
  const parameters = await page.evaluate(
    () => window.workbenchFixture.connectRequests,
  );
  expect(parameters).toEqual([
    {
      deviceId: "device",
      params: {
        configuration: { ...session().configuration, baudRate: "9600" },
      },
    },
    {
      deviceId: "peer-device",
      params: {
        configuration: { ...session().configuration, baudRate: "19200" },
      },
    },
  ]);
  await evidence(page, info, "parallel-ports-wide");

  const send = page.getByRole("region", { name: "Send", exact: true });
  const draft = send.getByRole("textbox", { name: "Send draft", exact: true });
  const button = send.getByRole("button", { name: "Send", exact: true });
  const details = send.getByRole("button", { name: "Receipt", exact: true });
  const receipt = page.getByRole("status", { name: "Receipt", exact: true });
  await page.evaluate(() => {
    window.workbenchFixture.manualSendState = "queued";
  });
  await draft.fill("B");
  await button.click();
  await details.click();
  await expect(receipt).toContainText("manual-tx-1");
  await expect(receipt).toContainText("Queued");
  await evidence(page, info, "receipt-queued");
  await page.keyboard.press("Escape");
  await firstTab.click();
  await expect(details).toBeDisabled();
  await page.evaluate(() => {
    delete window.workbenchFixture.manualSendState;
  });
  await draft.fill("A");
  await button.click();
  await details.click();
  await expect(receipt).toContainText("manual-tx-2");
  await expect(receipt).toContainText("Completed");
  await expect(receipt).toContainText("COM5");
  await expect(receipt).not.toContainText(/COM14|manual-tx-1/);
  await page.keyboard.press("Escape");
  await secondTab.click();
  await expect(draft).toHaveValue("B");
  await details.click();
  await expect(receipt).toContainText("manual-tx-1");
  await expect(receipt).toContainText("Completed");
  await expect(receipt).toContainText("COM14");
  await expect(receipt).not.toContainText(/COM5|manual-tx-2/);
  await evidence(page, info, "receipt-background");
  await page.keyboard.press("Escape");
  await firstTab.click();
  await expect(draft).toHaveValue("A");
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual([
    "Qg==",
    "QQ==",
  ]);
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.workbenchFixture.invocations
          .filter((item) => item.actionId === "session.tx")
          .map(({ target, params }) => [
            target.sessionId,
            target.sessionEpoch,
            params.bytesBase64,
          ]),
      ),
    )
    .toEqual([
      ["second-session", session().sessionEpoch, "Qg=="],
      ["session", session().sessionEpoch, "QQ=="],
    ]);
  await page.setViewportSize({ width: 440, height: 730 });
  await expect(firstTab).toHaveAccessibleDescription("Connected");
  await expect(secondTab).toHaveAccessibleDescription("Connected");
  await evidence(page, info, "parallel-ports-narrow");
  await page
    .getByRole("button", { name: "Close session", exact: true })
    .click();
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.workbenchFixture.invocations
          .filter((item) => item.actionId === "session.close")
          .map(({ target }) => [target.sessionId, target.sessionEpoch]),
      ),
    )
    .toEqual([["session", session().sessionEpoch]]);
  await expect(secondTab).toHaveAccessibleDescription("Connected");
});

async function provideDeviceCatalog(
  page: Page,
  devices: readonly DeviceDescriptor[],
  connectedSession?: SessionSnapshot,
) {
  // 首次附着、手动刷新和订阅快照都从同一份受控目录读取。
  await page.evaluate(
    ({ devices, sessionJson }) => {
      window.workbenchFixture.publishDeviceDirectory(devices);
      if (sessionJson) {
        const connectedSession: unknown = JSON.parse(sessionJson);
        const internals: unknown = Reflect.get(window, "__TAURI_INTERNALS__");
        if (typeof internals !== "object" || internals === null)
          throw new Error("Missing Native fixture");
        const invoke: unknown = Reflect.get(internals, "invoke");
        if (typeof invoke !== "function")
          throw new Error("Missing Native invoke");
        Reflect.set(
          internals,
          "invoke",
          async (command: string, args: Record<string, unknown> = {}) => {
            const result: unknown = await Reflect.apply(invoke, internals, [
              command,
              args,
            ]);
            return command === "host_connect_device"
              ? connectedSession
              : result;
          },
        );
      }
      window.workbenchFixture.releaseHost();
    },
    { devices: [...devices], sessionJson: JSON.stringify(connectedSession) },
  );
}

function restartedSerialWorkspace(fingerprint: DeviceFingerprint) {
  const workspace = preset("Serial bench");
  workspace.bindings[0] = {
    ...workspace.bindings[0]!,
    deviceId: "previous-host-com5",
    fingerprint,
  };
  workspace.views[0] = { ...workspace.views[0]!, name: "COM5" };
  workspace.bindings.push({
    ...preset("Virtual bench").bindings[0]!,
    bindingId: "virtual-binding",
  });
  workspace.views.push({
    ...workspace.views[0]!,
    id: "virtual-view",
    name: "Virtual serial",
    bindingId: "virtual-binding",
  });
  const devices: DeviceDescriptor[] = [
    {
      hostId: "workbench-gui-host",
      deviceId: "device",
      systemName: "Virtual serial",
      fingerprint: { transport: "virtual", evidence: "unreliable" },
      capabilities: session().capabilities,
    },
    {
      hostId: "workbench-gui-host",
      deviceId: "current-host-com5",
      systemName: "COM5",
      fingerprint,
      capabilities: session().capabilities,
    },
  ];
  return { workspace, devices };
}

for (const language of ["en", "zh"] as const) {
  test(`workspace picker keeps duplicate names distinct through copy, switch and delete (${language})`, async ({
    page,
  }, info) => {
    const zh = language === "zh";
    const t = zh ? zhCN : en;
    const shared = zh ? "二号测试台" : "Pump station";
    await page.setViewportSize({ width: zh ? 400 : 1080, height: 660 });
    await seedWorkbenchFixture(page, {
      language,
      theme: zh ? "dark" : "light",
      sidebarCollapsed: true,
      workspace: preset("Home"),
    });
    await page.goto("./#/");
    const title = t["workbench.tools.workspace"];
    await page.getByRole("button", { name: title, exact: true }).click();
    const dialog = (name: string) =>
      page.getByRole("dialog", { name, exact: true });
    const editor = dialog(title);
    const picker = editor.getByRole("combobox", {
      name: t["workbench.tools.chooseWorkspace"],
      exact: true,
    });
    const view = editor.getByRole("textbox", {
      name: t["workbench.tools.viewName"],
      exact: true,
    });
    const actions = editor.getByRole("button", {
      name: t["workbench.tools.manageWorkspaces"],
      exact: true,
    });
    const copy = t["workbench.tools.saveWorkspaceAs"];
    const remove = t["workbench.tools.removeWorkspace"];
    const confirm = dialog(remove);
    const cancel = confirm.getByRole("button", {
      name: t["common.cancel"],
      exact: true,
    });
    const submit = confirm.getByRole("button", { name: remove, exact: true });
    const writes = () =>
      page.evaluate(() =>
        window.workbenchFixture.workspaceWrites.map((d) => [
          d.name,
          d.views[0]?.name,
          !!d.archived,
        ]),
      );
    for (const [index, label] of ["Source A", "Source B"].entries()) {
      await view.fill(label);
      await editor
        .getByRole("button", { name: copy, exact: true })
        .press("Enter");
      const form = dialog(copy);
      const input = form.getByRole("textbox", {
        name: t["workbench.tools.workspaceName"],
      });
      await expect(input).toBeFocused();
      if (index === 0)
        await page.screenshot({
          path: info.outputPath("copy-" + language + ".png"),
        });
      await input.fill(shared);
      await input.press("Enter");
      await expect(form).toBeHidden();
      await expect(picker).toHaveText(index === 0 ? shared : shared + " (2)");
      await expect(picker).toBeFocused();
      await expect(view).toHaveValue(label);
    }
    const before = [
      [shared, "Source A", false],
      [shared, "Source B", false],
    ];
    expect(await writes()).toEqual(before);
    await picker.press("Enter");
    const first = page.getByRole("option", {
      name: shared + " (1)",
      exact: true,
    });
    await expect(first).toBeVisible();
    await first.click();
    await expect(view).toHaveValue("Source A");
    await expect(picker).toHaveText(shared + " (1)");
    await expect(picker).toBeFocused();
    const openDelete = async () => {
      await actions.press("Enter");
      const item = dialog(t["workbench.tools.manageWorkspaces"]).getByRole(
        "button",
        { name: remove, exact: true },
      );
      await item.press("Enter");
      await expect(cancel).toBeFocused();
    };
    await openDelete();
    await page.screenshot({
      path: info.outputPath("remove-" + language + ".png"),
    });
    await expect(confirm).toContainText(shared + " (1)");
    await expect(submit).toHaveAccessibleDescription(/\(1\)/);
    await cancel.focus();
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    await expect(actions).toBeFocused();
    await openDelete();
    await cancel.press("Escape");
    await expect(confirm).toBeHidden();
    await expect(actions).toBeFocused();
    expect(await writes()).toEqual(before);
    await openDelete();
    await submit.press("Enter");
    await expect(picker).toHaveText("Home");
    await expect(view).toHaveValue("Controller");
    await expect(picker).toBeFocused();
    expect(await writes()).toEqual([...before, [shared, "Source A", true]]);
    await picker.press("Enter");
    await page.getByRole("option", { name: shared, exact: true }).click();
    await expect(view).toHaveValue("Source B");
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
    expect(
      await page.evaluate(() => window.workbenchFixture.connectRequests),
    ).toEqual([]);
  });
}

async function switchWorkspace(page: Page, name: string) {
  const editor = page.getByRole("dialog", { name: "Workspace", exact: true });
  await editor
    .getByRole("combobox", { name: "Choose workspace", exact: true })
    .click();
  await page.getByRole("option", { name, exact: true }).click();
  const unfinished = page.getByRole("dialog", {
    name: en["lifecycle.title"],
    exact: true,
  });
  if (await unfinished.isVisible())
    await unfinished
      .getByRole("button", { name: "Discard and continue", exact: true })
      .click();
  await expect(
    editor.getByRole("textbox", { name: "Workspace name", exact: true }),
  ).toHaveValue(name);
  return editor;
}

async function createWorkspace(page: Page, name: string, copy = false) {
  const editor = page.getByRole("dialog", { name: "Workspace", exact: true });
  const action = copy ? "Save copy" : "New workspace";
  if (!copy)
    await editor.getByRole("button", { name: "Workspace actions" }).click();
  await page.getByRole("button", { name: action, exact: true }).click();
  const dialog = page.getByRole("dialog", { name: action, exact: true });
  await dialog
    .getByRole("textbox", { name: "Workspace name", exact: true })
    .fill(name);
  await dialog
    .getByRole("button", {
      name: copy ? action : "Create",
      exact: true,
    })
    .click();
  await expect(
    editor.getByRole("textbox", { name: "Workspace name", exact: true }),
  ).toHaveValue(name);
  return editor;
}

async function saveWorkspace(page: Page) {
  const editor = page.getByRole("dialog", { name: "Workspace", exact: true });
  const save = editor.getByRole("button", {
    name: "Save",
    exact: true,
  });
  await save.click();
  await expect(save).toBeDisabled();
}

for (const language of ["en", "zh"] as const) {
  test(`long session names keep station IDs visible across tabs and view choices (${language})`, async ({
    page,
  }, info) => {
    const zh = language === "zh";
    const t = zh ? zhCN : en;
    const workspace = preset("Stations");
    const prefix = zh
      ? "东车间温度采集控制器串口调试工位-"
      : "Production line temperature controller - Station ";
    const first = workspace.views[0]!;
    first.name = prefix + "A017";
    first.pinned = true;
    workspace.views.push(
      { ...first, id: "probe", name: prefix + "A018", pinned: false },
      { ...first, id: "monitor", name: prefix + "A018", pinned: false },
    );
    await page.setViewportSize({ width: 1360, height: 730 });
    await seedWorkbenchFixture(page, {
      workspace,
      language,
      theme: zh ? "dark" : "light",
      sidebarCollapsed: true,
    });
    await page.goto("./#/");
    const strip = page.getByRole("tablist");
    const tabs = strip.getByRole("tab");
    await expect(tabs).toHaveCount(3);
    const pinned = tabs.first();
    const last = tabs.last();
    await expect(pinned).toHaveAccessibleName(
      t["workbench.pinned"] + " " + first.name,
    );
    await expect(last).toHaveAccessibleName(prefix + "A018 (2)");
    await last.press("End");
    await expect(last).toHaveAttribute("aria-selected", "true");
    await strip.screenshot({
      path: info.outputPath("station-strip-" + language + ".png"),
    });
    expect.soft(await tailVisible(pinned, "A017")).toBe(true);
    expect.soft(await tailVisible(last, "A018")).toBe(true);
    await page.setViewportSize({ width: zh ? 420 : 680, height: 740 });
    await expect(last).toBeInViewport({ ratio: 1 });
    await expect(last.getByText("(2)", { exact: true })).toBeInViewport({
      ratio: 1,
    });
    await strip.screenshot({
      path: info.outputPath("station-compact-" + language + ".png"),
    });
    expect.soft(await tailVisible(last, "A018")).toBe(true);
    const title = t["workbench.tools.workspace"];
    await page.getByRole("button", { name: title, exact: true }).click();
    const editor = page.getByRole("dialog", { name: title, exact: true });
    const views = editor.getByRole("combobox", {
      name: t["workbench.tools.views"],
      exact: true,
    });
    await views.scrollIntoViewIfNeeded();
    await views.screenshot({
      path: info.outputPath("station-picker-" + language + ".png"),
    });
    await expectVisibleValue(views, prefix + "A018 (2)");
    await views.press("Enter");
    const option = page.getByRole("option", {
      name: prefix + "A018 (1)",
      exact: true,
    });
    await expect(option).toBeVisible();
    await page.getByRole("listbox").screenshot({
      path: info.outputPath("station-options-" + language + ".png"),
    });
    expect.soft(await tailVisible(option, "A018")).toBe(true);
    await option.press("Enter");
    await expect(views).toContainText("A018 (1)");
    await expect(views).toBeFocused();
    await expectVisibleValue(views, prefix + "A018 (1)");
    await page.keyboard.press("Escape");
    await expect(editor).toBeHidden();
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
    expect(
      await page.evaluate(() => window.workbenchFixture.connectCalls),
    ).toEqual([]);
  });
}

test("pinning a renamed view preserves its active panel and restores tab order when unpinned", async ({
  page,
}) => {
  const workspace = preset("Tab bench");
  const first = workspace.views[0]!;
  workspace.views.push(
    { ...first, id: "probe", name: "Probe" },
    { ...first, id: "monitor", name: "Monitor" },
  );
  await seedWorkbenchFixture(page, { language: "en", workspace });
  await page.goto("./#/");
  const tabs = page.getByRole("tablist", { name: "Sessions" }).getByRole("tab");
  const originalOrder = ["Controller", "Sensor", "Monitor"];
  const pinnedOrder = ["Sensor", "Controller", "Monitor"];
  async function expectActive(name: string) {
    await expect(
      page.getByRole("tab", { selected: true, name, exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("tabpanel", { name, exact: true }),
    ).toBeVisible();
  }

  await expect(tabs).toHaveText(["Controller", "Probe", "Monitor"]);
  await tabs.nth(1).click();
  const editor = await openWorkspace(page);
  const name = editor.getByRole("textbox", { name: "View name", exact: true });
  const color = editor.getByRole("textbox", { name: "Color", exact: true });
  const icon = editor.getByRole("button", { name: "Icon", exact: true });
  const pin = editor.getByRole("checkbox", { name: "Pin tab", exact: true });
  await expect(name).toHaveValue("Probe");
  await name.fill("Sensor");
  await color.fill("#C2410C");
  await icon.click();
  await page.getByRole("button", { name: "USB", exact: true }).click();
  await pin.check();
  await saveWorkspace(page);
  await editor.press("Escape");
  await expect(tabs).toHaveText(pinnedOrder);
  await expectActive("Pinned Sensor");
  const command = quickActions(page);
  await command("Previous view", true, "Shift+F8");
  await expectActive("Monitor");
  await expect(tabs.last()).toBeFocused();
  await command("Next view", true, "F8");
  await expectActive("Pinned Sensor");
  await tabs.first().press("ArrowRight");
  await expectActive("Controller");
  await tabs.nth(1).press("ArrowLeft");
  await expectActive("Pinned Sensor");

  const draft = page.getByRole("textbox", { name: "Send draft", exact: true });
  await draft.fill("SENSOR COMMAND");
  await tabs.first().press("Shift+F8");
  await expectActive("Monitor");
  await expect(tabs.last()).toBeFocused();
  await expect(draft).toHaveValue("");
  await draft.fill("MONITOR COMMAND");
  await tabs.last().press("F8");
  await expectActive("Pinned Sensor");
  await expect(tabs.first()).toBeFocused();
  await expect(draft).toHaveValue("SENSOR COMMAND");
  await page.keyboard.press("Shift+F8");
  await expect(draft).toHaveValue("MONITOR COMMAND");
  await page.keyboard.press("F8");
  await expectActive("Pinned Sensor");
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.invocations.filter(
        ({ actionId }) => actionId === "session.tx",
      ),
    ),
  ).toEqual([]);

  await page.reload();
  await expect(tabs).toHaveText(pinnedOrder);
  await expect(tabs.first().locator(".workbench-view-color")).toHaveCSS(
    "background-color",
    "rgb(194, 65, 12)",
  );
  await expectActive("Pinned Sensor");
  await openWorkspace(page);
  await expect(name).toHaveValue("Sensor");
  await expect(icon).toHaveText("USB");
  await expect(color).toHaveValue("#C2410C");
  await expect(pin).toBeChecked();
  await pin.uncheck();
  await saveWorkspace(page);
  await editor.press("Escape");
  await expect(tabs).toHaveText(originalOrder);
  await expectActive("Sensor");
  await page.reload();
  await expect(tabs).toHaveText(originalOrder);
});

test("draft byte limit follows unsaved content across workspaces with equal view ids", async ({
  page,
}, info) => {
  await seedWorkbenchFixture(page, {
    language: "en",
    theme: "dark",
    workspace: preset("Bench A"),
    captureTails: { results: {}, workspaces: { other: preset("Bench B") } },
  });
  await page.goto("./#/");
  const draft = page.getByRole("textbox", { name: "Send draft", exact: true });
  const save = page.getByRole("button", { name: "Save drafts", exact: true });
  await expect(
    page.getByRole("tab", { name: "Controller", exact: true }),
  ).toBeVisible();
  const body = "X".repeat(65537);
  await draft.fill(body);
  await expect(save).toBeDisabled();
  const editor = await openWorkspace(page);
  await switchWorkspace(page, "Bench B");
  await editor.press("Escape");
  await expect(editor).toBeHidden();
  await expect(draft).toHaveValue("");
  await draft.fill("B");
  await expect(draft).toHaveAccessibleDescription(/other views/);
  await expect(save).toBeDisabled();
  await evidence(page, info, "draft-limit-other");
  await page
    .getByRole("button", { name: "Review drafts", exact: true })
    .click();
  const review = page.getByRole("dialog", { name: "Review drafts" });
  await expect(review.getByRole("button", { pressed: true })).toContainText(
    "Bench A · Controller",
  );
  await evidence(page, info, "draft-owner");
  await review.press("Escape");
  await expect(review).toBeHidden();
  await expect(draft).toHaveValue("B");
  await openWorkspace(page);
  await switchWorkspace(page, "Bench A");
  await editor.press("Escape");
  await expect(editor).toBeHidden();
  expect((await draft.inputValue()) === body).toBe(true);
  await expect(draft).toHaveAccessibleDescription(/65536/);
  await draft.fill("A");
  await expect(save).toBeEnabled();
  await save.click();
  await expect(save).toBeDisabled();
  expect(
    await page.evaluate(() =>
      Object.values(
        window.workbenchFixture.clientStateWrites.at(-1)?.drafts ?? {},
      ).sort(),
    ),
  ).toEqual(["A", "B"]);
  expect(
    await page.evaluate(() => window.workbenchFixture.sentBytes.length),
  ).toBe(0);
});

test("switching imported workspaces with equal view ids keeps their saved send drafts independent", async ({
  page,
}, info) => {
  await seedWorkbenchFixture(page, {
    language: "en",
    theme: "dark",
    workspace: preset("Bench A"),
    captureTails: { results: {}, workspaces: { other: preset("Bench B") } },
  });
  await page.goto("./#/");
  const draft = page.getByRole("textbox", { name: "Send draft", exact: true });
  await expect(
    page.getByRole("tab", { name: "Controller", exact: true }),
  ).toBeVisible();
  await draft.fill("COMMAND FOR BENCH A");
  await page.getByRole("button", { name: "Save drafts", exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.workbenchFixture.clientStateWrites.some((state) =>
          Object.values(state.drafts).includes("COMMAND FOR BENCH A"),
        ),
      ),
    )
    .toBe(true);
  const editor = await openWorkspace(page);
  await switchWorkspace(page, "Bench B");
  await editor.press("Escape");
  await expect(editor).toBeHidden();
  await evidence(page, info, "bench-b-before-edit");
  expect
    .soft(
      await draft.inputValue(),
      "Bench B must not inherit a command intended for Bench A",
    )
    .toBe("");
  await draft.fill("COMMAND FOR BENCH B");
  await page.getByRole("button", { name: "Save drafts", exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.workbenchFixture.clientStateWrites.some((state) =>
          Object.values(state.drafts).includes("COMMAND FOR BENCH B"),
        ),
      ),
    )
    .toBe(true);
  await openWorkspace(page);
  await switchWorkspace(page, "Bench A");
  await editor.press("Escape");
  await expect(editor).toBeHidden();
  await evidence(page, info, "bench-a-after-b-edit");
  expect
    .soft(
      await draft.inputValue(),
      "Bench A must retain its own saved command after editing Bench B",
    )
    .toBe("COMMAND FOR BENCH A");
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("workspace format edits replace the temporary toolbar choice and expose the encoding used by each view", async ({
  page,
}, info) => {
  await seedWorkbenchFixture(page, {
    language: "en",
    theme: "dark",
    workspace: preset("Format bench"),
  });
  await page.goto("./#/");
  const receive = page.getByRole("region", { name: "Receive", exact: true });
  await expect(
    page.getByRole("tab", { name: "Controller", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("combobox", { name: "Choose device", exact: true }),
  ).toBeEnabled();
  await receive.getByRole("radio", { name: "HEX", exact: true }).click();
  await expect(
    receive.getByRole("radio", { name: "HEX", exact: true }),
  ).toBeChecked();
  const editor = await openWorkspace(page);
  expect
    .soft(
      await editor
        .getByRole("combobox", { name: "Receive format", exact: true })
        .textContent(),
      "The workspace editor must reflect the format currently shown in the workbench",
    )
    .toBe("HEX");
  await editor
    .getByRole("combobox", { name: "Receive format", exact: true })
    .click();
  await page.getByRole("option", { name: "Text", exact: true }).click();
  const save = editor.getByRole("button", {
    name: "Save",
    exact: true,
  });
  if (await save.isEnabled()) {
    await save.click();
    await expect(save).toBeDisabled();
  }
  await evidence(page, info, "saved-text-mode-in-workspace");
  expect
    .soft(
      await editor
        .getByRole("combobox", { name: "Receive encoding", exact: true })
        .count(),
      "Receive encoding belongs beside the saved view format",
    )
    .toBe(1);
  expect
    .soft(
      await editor
        .getByRole("combobox", { name: "Send encoding", exact: true })
        .count(),
      "Send encoding belongs beside the saved view format",
    )
    .toBe(1);
  const receiveEncoding = editor.getByRole("combobox", {
    name: "Receive encoding",
    exact: true,
  });
  const sendEncoding = editor.getByRole("combobox", {
    name: "Send encoding",
    exact: true,
  });
  const encodingControls =
    (await receiveEncoding.count()) === 1 && (await sendEncoding.count()) === 1;
  if (encodingControls) {
    await receiveEncoding.click();
    await page.getByRole("option", { name: "GBK", exact: true }).click();
    await sendEncoding.click();
    await page.getByRole("option", { name: "GBK", exact: true }).click();
    await saveWorkspace(page);
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            window.workbenchFixture.workspaceWrites.at(-1)?.views[0]
              ?.receiveEncoding,
        ),
      )
      .toBe("gbk");
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            window.workbenchFixture.workspaceWrites.at(-1)?.views[0]
              ?.sendEncoding,
        ),
      )
      .toBe("gbk");
    await evidence(page, info, "workspace-saved-gbk-encodings");
    await writeFile(
      info.outputPath("saved-workspace-encodings.json"),
      JSON.stringify(
        await page.evaluate(() =>
          window.workbenchFixture.workspaceWrites.at(-1),
        ),
        null,
        2,
      ),
    );
  }
  await editor.press("Escape");
  await expect(editor).toBeHidden();
  await evidence(page, info, "toolbar-after-saved-text-mode");
  expect
    .soft(
      await receive
        .getByRole("radio", { name: "Text", exact: true })
        .isChecked(),
      "The saved Text choice must apply to the current view immediately",
    )
    .toBe(true);
  if (encodingControls) {
    await expect(
      receive.getByRole("combobox", { name: "Receive encoding", exact: true }),
    ).toHaveText("GBK");
    await expect(
      page
        .getByRole("region", { name: "Send", exact: true })
        .getByRole("combobox", { name: "Send encoding", exact: true }),
    ).toHaveText("GBK");
  }
});

test("add view checks device identity across directory updates and saves only the reviewed board", async ({
  page,
}, info) => {
  const first: DeviceDescriptor = {
    ...fixtureDevice,
    deviceId: "bench-a",
    systemName: "COM5",
    fingerprint: {
      transport: "serial",
      evidence: "serialNumber",
      serialNumber: "board-A",
    },
  };
  const second = {
    ...first,
    deviceId: "bench-b",
    fingerprint: { ...first.fingerprint, serialNumber: "board-B" },
  };
  const replacement = {
    ...second,
    fingerprint: { ...second.fingerprint, serialNumber: "board-C" },
  };
  await page.setViewportSize({ width: 920, height: 680 });
  await seedWorkbenchFixture(page, {
    language: "en",
    theme: "light",
    sidebarCollapsed: true,
    watchDeviceDirectory: true,
    workspace: { ...defaults.workspace, name: "Lab" },
    device: first,
    secondDevice: second,
  });
  await page.goto("./#/");
  const editor = await openWorkspace(page);
  const add = editor.getByRole("button", { name: "Add view", exact: true });
  const ports = page.getByRole("dialog", {
    name: "Select serial port",
    exact: true,
  });
  const choices = ports.getByRole("button");
  const publish = async (devices: DeviceDescriptor[], stale = false) => {
    expect(
      await page.evaluate(
        ({ devices, stale }) =>
          window.workbenchFixture.publishDeviceDirectory(devices, stale),
        { devices, stale },
      ),
    ).toBe(1);
  };
  await add.press("Enter");
  await expect(choices).toHaveCount(2);
  await evidence(page, info, "view-device-list");
  await expect(choices.nth(0)).toContainText("bench-a");
  await expect(choices.nth(1)).toContainText("bench-b");
  await expect(choices.nth(1)).toContainText("board-B");
  await choices.nth(1).focus();
  await publish([first, replacement]);
  await expect(ports).toContainText(en["workbench.deviceChanged"]);
  await expect(choices.nth(1)).toBeDisabled();
  await expect(choices.nth(0)).toBeEnabled();
  await expect(choices.nth(1)).toBeFocused();
  await evidence(page, info, "view-device-replaced");
  await page.keyboard.press("Enter");
  await expect(ports).toBeVisible();
  await publish([], true);
  await expect(ports).not.toContainText(en["workbench.noDevices"]);
  await expect(ports).toContainText(en["workbench.deviceListOutdated"]);
  await publish([first, replacement], true);
  await expect(choices.nth(0)).toBeDisabled();
  await expect(choices.nth(1)).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(add).toBeFocused();
  expect(
    await page.evaluate(() => window.workbenchFixture.workspaceWrites),
  ).toEqual([]);
  await publish([first, replacement]);
  await expect(add).toBeFocused();
  await page.keyboard.down("Enter");
  await expect(choices.nth(1)).toBeEnabled();
  await expect(choices.nth(1)).toContainText("board-C");
  await checkHeldEnter(page, ports, choices.nth(1));
  await choices.nth(1).press("Enter");
  await expect(ports).toBeHidden();
  await expect(
    editor.getByRole("textbox", { name: "View name", exact: true }),
  ).toHaveValue("COM5");
  await evidence(page, info, "view-device-created");
  await expect(add).toBeFocused();
  await expect(
    editor.getByText("COM5 · bench-b · board-C", { exact: true }),
  ).toBeVisible();
  await add.press("Enter");
  await expect(ports).toBeVisible();
  const name = editor.getByRole("textbox", { name: "View name", exact: true });
  await name.click();
  await expect(ports).toBeHidden();
  await expect(name).toBeFocused();
  await saveWorkspace(page);
  expect(
    await page.evaluate(
      () => window.workbenchFixture.workspaceWrites.at(-1)?.bindings,
    ),
  ).toMatchObject([
    { deviceId: "bench-b", fingerprint: { serialNumber: "board-C" } },
  ]);
  await add.press("Enter");
  await choices.nth(0).press("Enter");
  const binding = editor.getByRole("combobox", {
    name: "Device binding",
    exact: true,
  });
  await expect(binding).toHaveText("COM5 · bench-a · board-A");
  await binding.press("Enter");
  await expect(
    page.getByRole("option", { name: "COM5 · bench-b · board-C", exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  expect(
    await page.evaluate(() => window.workbenchFixture.connectCalls),
  ).toEqual([]);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("a person can create two views, discard an edit, save a copy, switch between them and delete the copy", async ({
  page,
}, info) => {
  // One continuous session exercises two workspaces, live RX, saved drafts and deletion.
  test.setTimeout(60_000);
  await seedWorkbenchFixture(page, {
    language: "en",
    theme: "dark",
    sidebarCollapsed: true,
    workspace: { ...defaults.workspace, name: "Default workspace" },
  });
  await page.goto("./#/");
  const editor = await openWorkspace(page);
  await createWorkspace(page, "Lab A");
  const addView = editor.getByRole("button", { name: "Add view", exact: true });
  await addView.press("Enter");
  const ports = page.getByRole("dialog", {
    name: "Select serial port",
    exact: true,
  });
  await evidence(page, info, "workspace-add-view-ports");
  await ports
    .getByRole("button", { name: "Virtual serial", exact: true })
    .press("Enter");
  await expect(addView).toBeFocused();
  await editor
    .getByRole("textbox", { name: "View name", exact: true })
    .fill("Controller");
  await editor.getByRole("button", { name: "View actions" }).press("Enter");
  await evidence(page, info, "workspace-view-actions");
  await page
    .getByRole("menuitem", { name: "Copy view", exact: true })
    .press("Enter");
  await editor
    .getByRole("textbox", { name: "View name", exact: true })
    .fill("Sensor");
  await saveWorkspace(page);
  await evidence(page, info, "lab-a-two-saved-views");

  await editor
    .getByRole("textbox", { name: "View name", exact: true })
    .fill("Scratch edit to discard");
  await editor
    .getByRole("button", { name: en["workbench.tools.discard"], exact: true })
    .click();
  await page
    .getByRole("dialog", { name: en["workbench.tools.revertTitle"] })
    .getByRole("button", { name: en["workbench.tools.confirmRevert"] })
    .click();
  await expect(
    editor.getByRole("textbox", { name: "View name", exact: true }),
  ).toHaveValue("Sensor");
  await createWorkspace(page, "Lab B", true);
  await editor.getByRole("combobox", { name: "Views", exact: true }).click();
  await page.getByRole("option", { name: "Sensor", exact: true }).click();
  await editor.getByRole("button", { name: "View actions" }).click();
  await page
    .getByRole("menuitem", { name: "Remove view", exact: true })
    .click();
  await page
    .getByRole("dialog", { name: en["workbench.tools.removeViewTitle"] })
    .getByRole("button", {
      name: en["workbench.tools.removeView"],
      exact: true,
    })
    .click();
  await saveWorkspace(page);
  await evidence(page, info, "lab-b-copy-with-one-view");
  await switchWorkspace(page, "Lab A");
  await editor.getByRole("combobox", { name: "Views", exact: true }).click();
  await page.getByRole("option", { name: "Sensor", exact: true }).click();
  await expect(
    editor.getByRole("textbox", { name: "View name", exact: true }),
  ).toHaveValue("Sensor");
  await editor.press("Escape");
  await expect(editor).toBeHidden();

  await page.getByRole("tab", { name: "Controller", exact: true }).click();
  await page
    .getByRole("button", { name: "Open Virtual serial", exact: true })
    .click();
  const draft = page.getByRole("textbox", { name: "Send draft", exact: true });
  await draft.fill("CONTROLLER COMMAND");
  await expect(
    page.getByRole("button", { name: "Send", exact: true }),
  ).toBeEnabled();
  await page.getByRole("button", { name: "Save drafts", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Save drafts", exact: true }),
  ).toBeDisabled();
  const controller = page.getByRole("tab", { name: "Controller", exact: true });
  const sensor = page.getByRole("tab", { name: "Sensor", exact: true });
  const receive = page.getByRole("region", { name: "Receive", exact: true });
  const text = receive.getByRole("radio", { name: "Text", exact: true });
  const hex = receive.getByRole("radio", { name: "HEX", exact: true });
  const rx = receive
    .getByRole("log")
    .locator("[data-direction=rx] .workbench-payload");
  await text.click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
    )
    .toBe(1);
  const batch = workbenchStreamItems().filter(
    (item) => item.kind === "source" && item.event.kind === "rx",
  );
  await page.evaluate(
    (items: unknown[]) => window.workbenchFixture.emitRaw(items),
    batch as unknown[],
  );
  await expect(rx).toHaveText("OK");
  await controller.focus();
  await rx.evaluate((element) =>
    document.getSelection()?.selectAllChildren(element),
  );
  const selection = () =>
    page.evaluate(() => document.getSelection()?.toString().trim());
  expect(await selection()).toBe("OK");
  await controller.press("ArrowRight");
  await expect(sensor).toHaveAttribute("aria-selected", "true");
  await expect(rx).toHaveText("OK");
  expect(await selection()).toBe("");
  await hex.click();
  await expect(rx).toHaveText("4F 4B 0D 0A");
  expect(await selection()).toBe("");
  await expect(draft).toHaveValue("");
  await draft.fill("SENSOR COMMAND");
  await expect(
    page.getByRole("button", { name: "Send", exact: true }),
  ).toBeEnabled();
  await page.getByRole("button", { name: "Save drafts", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Save drafts", exact: true }),
  ).toBeDisabled();
  await evidence(page, info, "lab-a-shared-connection-independent-drafts");
  await controller.click();
  await expect(text).toBeChecked();
  await expect(rx).toHaveText("OK");
  await expect(draft).toHaveValue("CONTROLLER COMMAND");
  await sensor.click();
  await expect(hex).toBeChecked();
  await expect(rx).toHaveText("4F 4B 0D 0A");
  await expect(draft).toHaveValue("SENSOR COMMAND");
  expect(
    await page.evaluate(() => window.workbenchFixture.connectCalls),
  ).toEqual(["device"]);
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.invocations.filter(
        (call) => call.actionId === "session.tx",
      ),
    ),
  ).toEqual([]);

  await openWorkspace(page);
  await switchWorkspace(page, "Lab B");
  await editor.press("Escape");
  await expect(editor).toBeHidden();
  await expect(draft).toHaveValue("");
  await openWorkspace(page);
  await switchWorkspace(page, "Lab A");
  await editor.press("Escape");
  await expect(editor).toBeHidden();
  await page.getByRole("tab", { name: "Controller", exact: true }).click();
  await expect(draft).toHaveValue("CONTROLLER COMMAND");
  await page.getByRole("tab", { name: "Sensor", exact: true }).click();
  await expect(draft).toHaveValue("SENSOR COMMAND");
  await page.getByRole("button", { name: "Close view", exact: true }).click();
  await expect(
    page.getByRole("tab", { name: "Sensor", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("tab", { name: "Controller", exact: true }),
  ).toHaveAttribute("aria-selected", "true");

  await openWorkspace(page);
  await switchWorkspace(page, "Lab B");
  await editor.getByRole("button", { name: "Workspace actions" }).click();
  await page
    .getByRole("button", { name: "Delete workspace", exact: true })
    .click();
  await evidence(page, info, "workspace-delete-confirmation");
  await page
    .getByRole("dialog", { name: "Delete workspace", exact: true })
    .getByRole("button", { name: "Delete workspace", exact: true })
    .click();
  await expect(
    editor.getByRole("textbox", { name: "Workspace name", exact: true }),
  ).toHaveValue("Default workspace");
  await editor
    .getByRole("combobox", { name: "Choose workspace", exact: true })
    .click();
  await expect(
    page.getByRole("option", { name: "Lab B", exact: true }),
  ).toHaveCount(0);
  await page.getByRole("option", { name: "Lab A", exact: true }).click();
  await editor.press("Escape");
  await expect(editor).toBeHidden();
  await evidence(page, info, "after-copy-delete-original-retained");
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("workspace recovery keeps the draft until the latest version is explicitly loaded", async ({
  page,
}, info) => {
  const original = { ...defaults.workspace, name: "Saved bench" };
  await page.setViewportSize({ width: 1120, height: 744 });
  await seedWorkbenchFixture(page, { language: "en", workspace: original });
  await page.goto("./#/");
  const editor = await openWorkspace(page);
  const name = editor.getByRole("textbox", {
    name: "Workspace name",
    exact: true,
  });
  await expect(name).toHaveValue("Saved bench");
  await name.fill("Local edit");
  const files = editor.getByRole("button", { name: "Files", exact: true });
  await files.click();
  const fileMenu = page.getByRole("dialog", { name: "Files", exact: true });
  await expect(fileMenu).toBeVisible();
  await expect(
    fileMenu.getByRole("button", { name: "Review latest version" }),
  ).toHaveCount(0);
  await page.keyboard.press("Escape");

  await page.evaluate(
    async (value) => {
      const internals: unknown = Reflect.get(window, "__TAURI_INTERNALS__");
      if (typeof internals !== "object" || internals === null)
        throw new Error("Missing Native fixture");
      const invoke: unknown = Reflect.get(internals, "invoke");
      if (typeof invoke !== "function")
        throw new Error("Missing Native invoke");
      await Reflect.apply(invoke, internals, [
        "host_apply_document_intent",
        {
          intent: {
            kind: "workspaceSave",
            workspaceId: "default",
            expectedRevision: "1",
            params: { value },
          },
        },
      ]);
    },
    { ...original, name: "Other edit" },
  );

  await editor.getByRole("button", { name: "Save", exact: true }).click();
  const review = editor.getByRole("button", {
    name: "Review latest version",
    exact: true,
  });
  await expect(review).toBeEnabled();
  await expect(name).toHaveValue("Local edit");
  await review.click();
  const confirm = page.getByRole("dialog", {
    name: "Review latest version",
    exact: true,
  });
  await expect(
    confirm.getByText("Other edit · Revision 2", { exact: true }),
  ).toBeVisible();
  await evidence(page, info, "confirm-latest");
  await confirm.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(name).toHaveValue("Local edit");
  await review.click();
  await confirm
    .getByRole("button", { name: "Discard and load", exact: true })
    .click();
  await expect(name).toHaveValue("Other edit");
  await expect(review).toHaveCount(0);
});

test("deleting a workspace returns to an editable default after its asynchronous read completes", async ({
  page,
}, info) => {
  await seedWorkbenchFixture(page, {
    language: "en",
    theme: "dark",
    workspace: { ...defaults.workspace, name: "Default workspace" },
  });
  await page.goto("./#/");
  const editor = await openWorkspace(page);
  await editor.getByRole("button", { name: "Workspace actions" }).click();
  await page
    .getByRole("button", { name: "New workspace", exact: true })
    .click();
  const create = page.getByRole("dialog", {
    name: "New workspace",
    exact: true,
  });
  await create
    .getByRole("textbox", { name: "Workspace name", exact: true })
    .fill("Bench to delete");
  await create.getByRole("button", { name: "Create", exact: true }).click();
  await expect(
    editor.getByRole("textbox", { name: "Workspace name", exact: true }),
  ).toHaveValue("Bench to delete");
  await evidence(page, info, "before-delete");

  // 只延迟 Native 读取边界，实际删除、父级选中状态、取消和恢复均走生产代码。
  await page.evaluate(() => {
    const internals: unknown = Reflect.get(window, "__TAURI_INTERNALS__");
    if (typeof internals !== "object" || internals === null)
      throw new Error("Missing Native fixture");
    const invoke: unknown = Reflect.get(internals, "invoke");
    if (typeof invoke !== "function") throw new Error("Missing Native invoke");
    let release: (() => void) | undefined;
    const gate = {
      defaultReadStarted: false,
      releaseDefault: () => release?.(),
      events: [] as string[],
    };
    window.workspaceWorkflowGate = gate;
    const object = (value: unknown): value is Record<string, unknown> =>
      typeof value === "object" && value !== null;
    Reflect.set(
      internals,
      "invoke",
      async (command: string, args: Record<string, unknown> = {}) => {
        const request = args.request;
        if (
          command === "host_request" &&
          object(request) &&
          request.method === "action.query" &&
          object(request.params) &&
          request.params.actionId === "workspace.read" &&
          object(request.params.target) &&
          request.params.target.id === "default"
        ) {
          gate.events.push("default-read-started");
          gate.defaultReadStarted = true;
          await new Promise<void>((resolve) => {
            release = resolve;
          });
          gate.events.push("default-read-released");
        }
        return Reflect.apply(invoke, internals, [command, args]);
      },
    );
  });

  await editor.getByRole("button", { name: "Workspace actions" }).click();
  await page
    .getByRole("button", { name: "Delete workspace", exact: true })
    .click();
  const confirmation = page.getByRole("dialog", {
    name: "Delete workspace",
    exact: true,
  });
  await confirmation
    .getByRole("button", { name: "Delete workspace", exact: true })
    .click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workspaceWorkflowGate?.defaultReadStarted),
    )
    .toBe(true);
  await evidence(page, info, "default-read-pending-after-delete");
  await page.evaluate(() => window.workspaceWorkflowGate?.releaseDefault());
  await writeFile(
    info.outputPath("native-delay-events.json"),
    JSON.stringify(
      await page.evaluate(() => window.workspaceWorkflowGate?.events),
      null,
      2,
    ),
  );
  await expect(
    editor.getByRole("combobox", { name: "Choose workspace", exact: true }),
  ).toHaveText("Default workspace");
  const name = editor.getByRole("textbox", {
    name: "Workspace name",
    exact: true,
  });
  await expect(name).toBeEditable();
  await name.fill("Default workspace edited after delete");
  await expect(
    editor.getByRole("button", { name: "Save", exact: true }),
  ).toBeEnabled();
  await evidence(page, info, "default-editable-after-delete");
});

test("a narrow light workspace shows the second view and its independent text encodings in Chinese", async ({
  page,
}, info) => {
  const workspace = preset("双设备方案");
  workspace.views.push({
    ...workspace.views[0]!,
    id: "second-view",
    name: "传感器",
    receiveEncoding: "gbk",
    sendEncoding: "gb18030",
  });
  await page.setViewportSize({ width: 640, height: 720 });
  await seedWorkbenchFixture(page, {
    language: "zh",
    theme: "light",
    workspace,
  });
  await page.goto("./#/");
  await page.getByRole("button", { name: "工作区", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "工作区", exact: true });
  await editor.getByRole("combobox", { name: "视图", exact: true }).click();
  await page.getByRole("option", { name: "传感器", exact: true }).click();
  await expect(
    editor.getByRole("textbox", { name: "视图名称", exact: true }),
  ).toHaveValue("传感器");
  await expect(
    editor.getByRole("combobox", { name: "接收编码", exact: true }),
  ).toHaveText("GBK");
  await expect(
    editor.getByRole("combobox", { name: "发送编码", exact: true }),
  ).toHaveText("GB18030");
  expect(
    await editor.evaluate(
      (element) => element.scrollWidth <= element.clientWidth + 1,
    ),
  ).toBe(true);
  await evidence(page, info, "workspace-zh-light-narrow-second-view");
});

test("a saved serial identity follows the original hardware when a replacement takes its COM port", async ({
  page,
}, info) => {
  const { workspace, devices } = restartedSerialWorkspace({
    transport: "serial",
    evidence: "serialNumber",
    serialNumber: "LOOPBACK-ADAPTER-5",
    vid: 0x1a86,
    pid: 0x7523,
    topologyPath: "usb/1/5",
  });
  workspace.bindings[0]!.portName = "COM5";
  const original = devices[1]!;
  devices[1] = {
    ...original,
    deviceId: "current-host-com9",
    systemName: "COM9",
  };
  devices.push({
    ...original,
    deviceId: "replacement-com5",
    fingerprint: { ...original.fingerprint, serialNumber: "DIFFERENT-BOARD" },
  });
  await seedWorkbenchFixture(page, {
    language: "en",
    theme: "dark",
    hostStart: "pending",
    workspace,
  });
  await page.goto("./#/");
  await provideDeviceCatalog(page, devices);
  const choose = page.getByRole("combobox", {
    name: "Choose device",
    exact: true,
  });
  const serialView = page.getByRole("tab", { name: "COM5", exact: true });
  const virtualView = page.getByRole("tab", {
    name: "Virtual serial",
    exact: true,
  });
  await expect(serialView).toHaveAttribute("aria-selected", "true");
  await expect(choose).toHaveText("COM9");
  await expect(
    page.getByRole("button", { name: "Open COM9", exact: true }),
  ).toBeEnabled();

  await choose.click();
  await page
    .getByRole("option", { name: "Virtual serial", exact: true })
    .click();
  await expect(choose).toHaveText("Virtual serial");
  await virtualView.click();
  await expect(choose).toHaveText("Virtual serial");
  await serialView.click();
  await expect(choose).toHaveText("COM9");
  await virtualView.click();
  await expect(choose).toHaveText("Virtual serial");
  await serialView.click();
  await expect(choose).toHaveText("COM9");
  await choose.click();
  await expect(
    page.getByRole("option", { name: "COM5", exact: true }),
  ).toBeEnabled();
  await evidence(page, info, "restarted-serial-catalog-en-dark");
  await page.keyboard.press("Escape");
  expect(
    await page.evaluate(() => window.workbenchFixture.connectCalls),
  ).toEqual([]);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
  await evidence(page, info, "restarted-serial-selection-en-dark");
});

test("saved weak ports preselect by name across renamed views, refresh and reload, then connect only on request", async ({
  page,
}, info) => {
  const { workspace, devices } = restartedSerialWorkspace({
    transport: "serial",
    evidence: "unreliable",
  });
  workspace.bindings[0]!.configuration.baudRate = "9600";
  workspace.bindings.push({
    ...workspace.bindings[0]!,
    bindingId: "renamed-binding",
    portName: "COM5",
  });
  workspace.views.push({
    ...workspace.views[0]!,
    id: "renamed-view",
    name: "温度传感器",
    bindingId: "renamed-binding",
  });
  const connectedSession: SessionSnapshot = {
    ...session("fresh-com5-session"),
    deviceId: "current-host-com5",
    configuration: { ...workspace.bindings[0]!.configuration },
  };
  await seedWorkbenchFixture(page, {
    language: "zh",
    theme: "light",
    hostStart: "pending",
    workspace,
  });
  await page.goto("./#/");
  await provideDeviceCatalog(page, devices, connectedSession);
  const choose = page.getByRole("combobox", {
    name: "选择设备",
    exact: true,
  });
  await expect(
    page.getByRole("tab", { name: "COM5", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await expect(choose).toHaveText("COM5");
  await choose.click();
  await expect(page.getByRole("option", { name: /COM5/ })).toHaveCount(1);
  await expect(
    page.getByRole("option", { name: "COM5", exact: true }),
  ).toBeEnabled();
  await evidence(page, info, "weak-port-name-catalog-zh-light");
  await page.keyboard.press("Escape");
  expect(
    await page.evaluate(() => window.workbenchFixture.workspaceWrites),
  ).toEqual([]);
  await page.getByRole("button", { name: "工作区", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "工作区", exact: true });
  const viewName = editor.getByRole("textbox", {
    name: "视图名称",
    exact: true,
  });
  await expect(viewName).toHaveValue("COM5");
  await viewName.fill("回环串口");
  await editor.getByRole("button", { name: "保存", exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.workbenchFixture.workspaceWrites
          .at(-1)
          ?.bindings.find((binding) => binding.bindingId === "shared-binding"),
      ),
    )
    .toMatchObject({
      portName: "COM5",
      deviceId: "previous-host-com5",
      fingerprint: { transport: "serial", evidence: "unreliable" },
      configuration: { baudRate: "9600" },
    });
  expect(
    await page.evaluate(() => window.workbenchFixture.connectCalls),
  ).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("tab", { name: "回环串口", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await expect(choose).toHaveText("COM5");
  await page.getByRole("tab", { name: "温度传感器", exact: true }).click();
  await expect(choose).toHaveText("COM5");
  await expect(
    page.getByRole("button", { name: "打开 COM5", exact: true }),
  ).toBeEnabled();
  expect(
    await page.evaluate(() => window.workbenchFixture.connectCalls),
  ).toEqual([]);
  expect(
    await page.evaluate(() => window.workbenchFixture.workspaceWrites),
  ).toHaveLength(1);
  await evidence(page, info, "renamed-port-selected-zh-light");

  await page.reload();
  await provideDeviceCatalog(page, devices, connectedSession);
  await expect(
    page.getByRole("tab", { name: "回环串口", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await expect(choose).toHaveText("COM5");
  await page.getByRole("tab", { name: "温度传感器", exact: true }).click();
  await expect(choose).toHaveText("COM5");
  await page.getByRole("tab", { name: "回环串口", exact: true }).click();
  await expect(choose).toHaveText("COM5");
  expect(
    await page.evaluate(() => window.workbenchFixture.connectCalls),
  ).toEqual([]);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
  expect(
    await page.evaluate(() => window.workbenchFixture.workspaceWrites),
  ).toEqual([]);
  await page.getByRole("button", { name: "打开 COM5", exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => window.workbenchFixture.connectRequests))
    .toEqual([
      {
        deviceId: "current-host-com5",
        params: { configuration: connectedSession.configuration },
      },
    ]);
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.workbenchFixture.queryInputs.some(
          (query) =>
            query.actionId === "action.check" &&
            query.target.sessionId === "fresh-com5-session",
        ),
      ),
    )
    .toBe(true);
  await expect(
    page.getByRole("button", { name: "关闭会话", exact: true }),
  ).toBeEnabled();
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
  expect(
    await page.evaluate(() => window.workbenchFixture.workspaceWrites),
  ).toEqual([]);
  await evidence(page, info, "weak-port-explicitly-connected-zh-light");
});

for (const language of ["en", "zh"] as const) {
  test(`a long saved name keeps the unmatched state readable in the closed picker (${language})`, async ({
    page,
  }, info) => {
    const t = language === "zh" ? zhCN : en;
    const { workspace, devices } = restartedSerialWorkspace({
      transport: "serial",
      evidence: "unreliable",
    });
    const name =
      language === "zh"
        ? "组装线 · 右侧控制柜 · 温度采集器 04"
        : "Assembly station · Right cabinet · Sensor 04";
    const status = t["workbench.bindingUnmatched"];
    const label = "COM99 · " + name;
    const summary = label + " · " + status;
    workspace.bindings[0] = { ...workspace.bindings[0]!, portName: "COM99" };
    workspace.views[0] = { ...workspace.views[0]!, name };
    await seedWorkbenchFixture(page, {
      language,
      theme: language === "zh" ? "dark" : "light",
      hostStart: "pending",
      watchDeviceDirectory: true,
      sidebarCollapsed: true,
      workspace,
    });
    await page.goto("./#/");
    await provideDeviceCatalog(page, devices);
    const picker = page.getByRole("combobox", {
      name: t["workbench.tools.chooseDevice"],
      exact: true,
    });
    await expect(picker).toHaveText(summary);
    await page.keyboard.press("F4");
    await expect(picker).toBeFocused();
    const bar = page.locator(".workbench-connection");
    for (const width of [820, 520, 420, 320]) {
      await page.setViewportSize({ width, height: 640 });
      await bar.screenshot({
        path: info.outputPath(`unmatched-${language}-${width}.png`),
      });
      const result = await picker
        .locator('[data-slot="select-value"]')
        .evaluate((value, status) => {
          const walker = document.createTreeWalker(value, NodeFilter.SHOW_TEXT);
          for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            const start = node.textContent?.indexOf(status) ?? -1;
            if (start < 0) continue;
            const range = document.createRange();
            range.setStart(node, start);
            range.setEnd(node, start + status.length);
            const text = range.getBoundingClientRect();
            const box = value.getBoundingClientRect();
            return (
              text.width > 0 &&
              text.left >= box.left - 1 &&
              text.right <= box.right + 1 &&
              text.top >= box.top - 1 &&
              text.bottom <= box.bottom + 1
            );
          }
          return false;
        }, status);
      expect.soft(result, "Visible status at " + width).toBe(true);
      const tabName = bar
        .getByRole("tab", { selected: true })
        .locator(":scope > span.truncate")
        .first();
      expect
        .soft(
          await tabName.evaluate((node) => node.clientWidth),
          "Active name at " + width,
        )
        .toBeGreaterThan(55);
      expect
        .soft(await bar.evaluate((el) => el.scrollWidth - el.clientWidth))
        .toBeLessThanOrEqual(1);
    }
    await expect(picker).toHaveAttribute("title", summary);
    await expect(picker).toHaveAccessibleDescription(summary);
    const update = async (stale: boolean) =>
      expect(
        await page.evaluate(
          ({ devices, stale }) =>
            window.workbenchFixture.publishDeviceDirectory(devices, stale),
          { devices, stale },
        ),
      ).toBe(1);
    await update(true);
    const outdated = label + " · " + t["workbench.deviceListOutdated"];
    await expect(picker).toHaveText(outdated);
    await expect(picker).toHaveAccessibleDescription(
      t["workbench.tools.deviceListStale"] + " · " + outdated,
    );
    await bar.screenshot({
      path: info.outputPath("outdated-" + language + ".png"),
    });
    await update(false);
    await expect(picker).toHaveText(summary);
    await expect(picker).toBeFocused();
    await expect(
      page.getByRole("button", { name: t["workbench.open"], exact: true }),
    ).toBeDisabled();
    await picker.press("ArrowDown");
    await expect(
      page.getByRole("option", { name: summary, exact: true }),
    ).toBeDisabled();
    await page.getByRole("option", { name: "COM5", exact: true }).click();
    await expect(picker).toHaveText("COM5");
    await expect(picker).toBeFocused();
    await expect(picker).toHaveAttribute("title", "COM5");
    await expect(picker).toHaveAccessibleDescription("COM5");
    expect(
      await page.evaluate(() => [
        window.workbenchFixture.connectCalls,
        window.workbenchFixture.sentBytes,
        window.workbenchFixture.workspaceWrites,
      ]),
    ).toEqual([[], [], []]);
  });
}

test("missing saved ports and ports on another Host stay explicitly unmatched while the current local port remains selectable", async ({
  page,
}, info) => {
  const { workspace, devices } = restartedSerialWorkspace({
    transport: "serial",
    evidence: "unreliable",
  });
  workspace.bindings[0] = {
    ...workspace.bindings[0]!,
    portName: "COM99",
  };
  workspace.views[0] = { ...workspace.views[0]!, name: "COM99" };
  workspace.bindings.push({
    ...workspace.bindings[0]!,
    bindingId: "remote-binding",
    hostId: "other-host",
    portName: "COM5",
  });
  workspace.views.push({
    ...workspace.views[0]!,
    id: "remote-view",
    name: "Remote COM5",
    bindingId: "remote-binding",
  });
  await seedWorkbenchFixture(page, {
    language: "en",
    theme: "dark",
    hostStart: "pending",
    workspace,
  });
  await page.goto("./#/");
  await provideDeviceCatalog(page, devices);
  const choose = page.getByRole("combobox", {
    name: "Choose device",
    exact: true,
  });
  await expect(choose).toHaveText("COM99 · Unmatched");
  await expect(
    page.getByRole("button", { name: "Open", exact: true }),
  ).toBeDisabled();
  await page.getByRole("tab", { name: "Remote COM5", exact: true }).click();
  await expect(choose).toHaveText("Remote COM5 · Unmatched");
  await choose.click();
  await expect(
    page.getByRole("option", { name: "Remote COM5 · Unmatched", exact: true }),
  ).toBeDisabled();
  await expect(
    page.getByRole("option", { name: "COM5", exact: true }),
  ).toBeEnabled();
  await evidence(page, info, "missing-and-cross-host-ports-unmatched-en-dark");
  await page.keyboard.press("Escape");
  expect(
    await page.evaluate(() => window.workbenchFixture.connectCalls),
  ).toEqual([]);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
  expect(
    await page.evaluate(() => window.workbenchFixture.workspaceWrites),
  ).toEqual([]);
});

test("a dark workspace keeps its connection and action menus compact", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1240, height: 820 });
  const { workspace, devices } = restartedSerialWorkspace({
    transport: "serial",
    evidence: "unreliable",
  });
  workspace.views = workspace.views.slice(0, 1);
  workspace.bindings = workspace.bindings.slice(0, 1);
  const binding = workspace.bindings[0]!;
  binding.configuration = { ...binding.configuration, baudRate: "9600" };

  await seedWorkbenchFixture(page, {
    language: "zh",
    theme: "dark",
    hostStart: "pending",
    workspace,
  });
  await page.goto("./#/");
  await provideDeviceCatalog(page, devices);
  await page.getByRole("button", { name: "工作区", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "工作区", exact: true });
  const trigger = editor.getByRole("button", {
    name: "连接与脚本",
    exact: true,
  });
  const picker = editor.getByRole("combobox", { name: "选择工作区" });
  const pickerBounds = (await picker.boundingBox())!;
  const runBounds = (await trigger.boundingBox())!;
  expect(runBounds.x - pickerBounds.x - pickerBounds.width).toBeLessThanOrEqual(
    12,
  );
  const frame = await editor.boundingBox();
  const footer = await editor
    .locator(".workbench-workspace-actions")
    .boundingBox();
  await trigger.click();
  const startup = page.getByRole("dialog", { name: "连接与脚本", exact: true });
  expect(await editor.boundingBox()).toEqual(frame);
  const connections = startup.getByRole("region", { name: "连接" });
  const action = connections.getByRole("button", { name: "连接 COM5" });
  await expect(action).toBeInViewport();
  await expect(connections.getByRole("listitem")).toHaveCount(1);
  await expect(connections.getByText("COM5", { exact: true })).toHaveCount(1);
  await expect(connections.getByText("9600")).toHaveCount(0);
  expect(
    await startup.evaluate((element) => {
      const rem = Number.parseFloat(
        getComputedStyle(document.documentElement).fontSize,
      );
      return element.getBoundingClientRect().width / rem;
    }),
  ).toBeLessThanOrEqual(23.1);
  expect(
    await action.evaluate((element) => {
      const panel = element.closest('[data-slot="popover-content"]');
      if (!panel) throw new Error("Missing workspace startup popover");
      return (
        panel.getBoundingClientRect().right -
        element.getBoundingClientRect().right
      );
    }),
  ).toBeLessThan(32);
  await evidence(page, info, "workspace-startup-zh-dark-compact");
  await page.keyboard.press("Escape");
  await expect(startup).toBeHidden();
  await expect(trigger).toBeFocused();
  await expect(editor).toBeVisible();

  for (const [label, command, screenshot] of [
    ["工作区操作", "新建工作区", "workspace-action-menu-zh-dark"],
    ["文件", "导入配置", "workspace-file-menu-zh-dark"],
  ] as const) {
    const opener = editor.getByRole("button", { name: label, exact: true });
    await opener.click();
    const menu = page.getByRole("dialog", { name: label, exact: true });
    await expect(
      menu.getByRole("button", { name: command, exact: true }),
    ).toBeVisible();
    expect(
      await menu.evaluate((element) => {
        const rem = Number.parseFloat(
          getComputedStyle(document.documentElement).fontSize,
        );
        return element.getBoundingClientRect().width / rem;
      }),
    ).toBeLessThan(14);
    expect(await editor.boundingBox()).toEqual(frame);
    expect(
      await editor.locator(".workbench-workspace-actions").boundingBox(),
    ).toEqual(footer);
    await evidence(page, info, screenshot);
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await expect(opener).toBeFocused();
  }

  const workspaceSelect = editor.getByRole("combobox", { name: "选择工作区" });
  const triggerWidth = (await workspaceSelect.boundingBox())!.width;
  await workspaceSelect.click();
  const options = page.getByRole("listbox");
  await expect(
    options.getByRole("option", { name: "Serial bench", exact: true }),
  ).toBeVisible();
  expect((await options.boundingBox())!.width).toBeLessThan(triggerWidth);
  await page.keyboard.press("Escape");
  await expect(workspaceSelect).toBeFocused();
});

test("narrow workbench preserves the preferred sidebar width and a readable draft", async ({
  page,
}, info) => {
  const workspace = preset("Wide sidebar");
  workspace.layout = { sidebarWidth: 308, panelHeight: 220 };
  const text = "UNSENT 1234";
  await page.setViewportSize({ width: 420, height: 650 });
  await seedWorkbenchFixture(page, {
    language: "en",
    workspace,
    drafts: { "shared-view": text },
  });
  await page.goto("./#/");
  const sidebar = page.locator("#app-sidebar");
  const handle = page.getByRole("separator", { name: "Resize sidebar" });
  const draft = page.getByRole("textbox", { name: "Send draft", exact: true });
  const checkWidth = async (width: number, limit: number) => {
    await expect(handle).toHaveAttribute("aria-valuemax", String(limit));
    await expect(handle).toHaveAttribute("aria-valuenow", String(width));
    await expect(handle).toHaveAttribute("aria-valuetext", `${width}px`);
    await expect(sidebar).toHaveCSS("width", `${width}px`);
    await expect(page.locator(".app-main")).toHaveCSS(
      "inset-inline-start",
      `${width}px`,
    );
    await expect(draft).toHaveValue(text);
  };
  await checkWidth(144, 144);
  await expect(draft).toBeInViewport({ ratio: 1 });
  await expect
    .poll(() =>
      draft.evaluate((element) => element.scrollHeight - element.clientHeight),
    )
    .toBeLessThanOrEqual(1);
  await draft.press("Shift+Tab");
  const clear = page.getByRole("button", { name: "Clear send draft" });
  await expect(clear).toBeFocused();
  await expect(clear).toBeInViewport({ ratio: 1 });
  await clear.press("Tab");
  await expect(draft).toBeFocused();
  await evidence(page, info, "workspace-draft-narrow");

  await handle.press("End");
  await handle.press("ArrowRight");
  await handle.click();
  await page.setViewportSize({ width: 1060, height: 650 });
  await checkWidth(308, 360);
  const bounds = await handle.boundingBox();
  if (!bounds) throw new Error("Missing sidebar separator");
  const x = bounds.x + bounds.width / 2;
  const y = bounds.y + bounds.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 48, y);
  await checkWidth(260, 360);
  await page.setViewportSize({ width: 420, height: 650 });
  await checkWidth(144, 144);
  await page.mouse.up();
  await page.setViewportSize({ width: 1060, height: 650 });
  await checkWidth(308, 360);

  await page.setViewportSize({ width: 420, height: 650 });
  await checkWidth(144, 144);
  await handle.press("Enter");
  await page.setViewportSize({ width: 1060, height: 650 });
  await checkWidth(144, 360);
  await handle.press("ArrowLeft");
  await checkWidth(136, 360);
  await handle.dblclick();
  await checkWidth(144, 360);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("reopens saved views and starts only the explicitly selected connection or script", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 420, height: 650 });
  const { workspace, devices } = restartedSerialWorkspace({
    transport: "serial",
    evidence: "unreliable",
  });
  const peer = "second-adapter-with-a-long-identifier-02";
  devices.push({ ...devices[0]!, deviceId: peer });
  workspace.bindings.push({
    ...workspace.bindings[1]!,
    bindingId: "peer",
    deviceId: peer,
  });
  workspace.views.push({
    ...workspace.views[1]!,
    bindingId: "peer",
    id: "peer-view",
    name: "Monitor",
  });
  const binding = workspace.bindings[0]!;
  binding.configuration = { ...binding.configuration, baudRate: "9600" };
  workspace.bindings.push({
    ...binding,
    bindingId: "same-port",
    portName: "COM5",
  });
  workspace.views.push({
    ...workspace.views[0]!,
    id: "same-port-view",
    name: "COM5 monitor",
    bindingId: "same-port",
  });
  workspace.bindings.push({
    ...binding,
    bindingId: "different-port-identity",
    deviceId: "another-prior-device",
    portName: "COM5",
  });
  workspace.views.push({
    ...workspace.views[0]!,
    id: "different-port-view",
    name: "Independent COM5 binding",
    bindingId: "different-port-identity",
  });
  const connectedSession = {
    ...session("startup-com5"),
    deviceId: "current-host-com5",
    configuration: binding.configuration,
  };
  const reference: WorkspaceScriptReference = {
    packageId: "example.startup",
    version: "2.1.0",
    archiveSha256: "1".repeat(64),
    actionId: "example.startup.status",
  };
  const receipt = operation(crypto.randomUUID());
  const panelHeight = 220;
  workspace.layout = { sidebarWidth: 308, panelHeight };
  const drafts = {
    "shared-view": "UNSENT COM5",
    "virtual-view": "UNSENT VIRTUAL",
  };
  await seedWorkbenchFixture(page, {
    language: "en",
    hostStart: "pending",
    watchDeviceDirectory: true,
    drafts,
    workspace,
  });
  await page.goto("./#/");
  await page.reload();
  await provideDeviceCatalog(page, devices, connectedSession);
  await page.evaluate(
    ({ reference, receiptJson }) => {
      const receipt: unknown = JSON.parse(receiptJson);
      const native: unknown = Reflect.get(window, "__TAURI_INTERNALS__");
      const isObject = (value: unknown): value is Record<string, unknown> =>
        typeof value === "object" && value !== null;
      if (
        !isObject(native) ||
        typeof native.invoke !== "function" ||
        !isObject(receipt)
      )
        throw new Error("Missing Native fixture or script receipt");
      const invoke = native.invoke;
      const launches: unknown[] = [];
      Reflect.set(window, "workspaceStartupLaunches", launches);
      Reflect.set(
        native,
        "invoke",
        async (command: string, args: Record<string, unknown> = {}) => {
          const request = args.request;
          if (
            command === "host_request" &&
            isObject(request) &&
            isObject(request.params)
          ) {
            const call = request.params;
            if (request.method === "action.query" && isObject(call.params)) {
              if (call.actionId === "workspace.startupPlan") {
                return {
                  ok: true,
                  result: {
                    kind: "workspace_startup_plan",
                    value: {
                      scope: {
                        scopeId: "workspace.default",
                        target: call.target,
                      },
                      workspaceRevision: call.params.workspaceRevision,
                      scripts: [
                        {
                          reference,
                          status: "matched",
                          targetKinds: ["host", "device", "session"],
                        },
                        {
                          reference: {
                            ...reference,
                            packageId: "example.missing",
                            actionId: "example.missing.status",
                          },
                          status: "missing",
                          targetKinds: [],
                        },
                      ],
                    },
                  },
                };
              }
              if (
                call.actionId === "action.check" &&
                call.params.actionId === reference.actionId
              )
                return {
                  ok: false,
                  error: {
                    code: "UNSUPPORTED_CAPABILITY",
                    message: "Dormant",
                    retryable: false,
                  },
                };
            }
            if (
              request.method === "action.invoke" &&
              call.actionId === reference.actionId
            ) {
              launches.push(call);
              if (isObject(call.target))
                return {
                  ok: true,
                  result: {
                    operation: {
                      ...receipt,
                      executionHostId: call.hostId,
                      requestId: call.requestId,
                      actionId: call.actionId,
                      target: call.target,
                      executionMode: "independent",
                      owner: {
                        kind: "plugin",
                        id: reference.packageId,
                        version: reference.version,
                      },
                      revealTarget: { pageId: "workbench" },
                    },
                  },
                };
            }
          }
          return Reflect.apply(invoke, native, [command, args]);
        },
      );
    },
    { reference, receiptJson: JSON.stringify(receipt) },
  );
  async function checkRestoredViews() {
    const send = page.getByRole("region", { name: "Send", exact: true });
    const draft = send.getByRole("textbox", {
      name: "Send draft",
      exact: true,
    });
    await page
      .getByRole("tab", { name: "Virtual serial", exact: true })
      .click();
    await expect(draft).toHaveValue(drafts["virtual-view"]);
    await page.getByRole("tab", { name: "COM5", exact: true }).click();
    await expect(draft).toHaveValue(drafts["shared-view"]);
    // 工具栏随可用宽度换行，扣除实际占用后才是草稿框可恢复的高度。
    await expect
      .poll(() =>
        send.evaluate((panel, savedHeight) => {
          const frame = panel.querySelector(".workbench-draft-frame")!;
          const style = getComputedStyle(frame);
          const height = frame.getBoundingClientRect().height;
          const overhead = panel.getBoundingClientRect().height - height;
          const expected = Math.min(
            parseFloat(style.maxHeight),
            Math.max(parseFloat(style.minHeight), savedHeight - overhead),
          );
          return Math.abs(height - expected);
        }, panelHeight),
      )
      .toBeLessThanOrEqual(1);
    await page.setViewportSize({ width: 1060, height: 650 });
    await expect(
      page.getByRole("separator", { name: "Resize sidebar" }),
    ).toHaveAttribute("aria-valuenow", String(workspace.layout.sidebarWidth));
    await expect(page.locator("#app-sidebar")).toHaveCSS(
      "width",
      `${workspace.layout.sidebarWidth}px`,
    );
    await expect
      .poll(async () => {
        const height = await send.evaluate(
          (el) => el.getBoundingClientRect().height,
        );
        return Math.abs(height - panelHeight);
      })
      .toBeLessThanOrEqual(1);
    await page.setViewportSize({ width: 420, height: 650 });
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  }
  const startup = page.getByRole("dialog", {
    name: "Connections & scripts",
    exact: true,
  });
  async function openStartup() {
    const dialog = await openWorkspace(page);
    await dialog
      .getByRole("button", { name: "Connections & scripts", exact: true })
      .click();
  }
  async function closeStartup() {
    await startup.press("Escape");
    await expect(startup).toBeHidden();
    await page
      .getByRole("dialog", { name: "Workspace", exact: true })
      .press("Escape");
  }
  await checkRestoredViews();
  await openStartup();
  await expect(
    startup.getByText("Install the signed package", { exact: true }),
  ).toBeVisible();
  await expect(
    startup
      .getByRole("listitem")
      .filter({ hasText: "Independent COM5 binding" })
      .getByText("COM5", { exact: true }),
  ).toBeVisible();
  expect(
    await startup.evaluate(
      (element) => element.scrollWidth <= element.clientWidth + 1,
    ),
  ).toBe(true);
  expect(
    await page.evaluate(() => window.workbenchFixture.connectCalls),
  ).toEqual([]);
  expect(
    await page.evaluate(() => Reflect.get(window, "workspaceStartupLaunches")),
  ).toEqual([]);
  await startup
    .getByRole("button", {
      name: `Select script ${reference.actionId}`,
      exact: true,
    })
    .click();
  const run = startup.getByRole("button", { name: "Run script", exact: true });
  await expect(run).toBeDisabled();
  await startup.screenshot({
    path: info.outputPath("startup-connections.png"),
  });
  const target = startup.getByRole("combobox", { name: "Run target" });
  await target.click();
  await expect(
    page.getByRole("option", { name: "Current Host", exact: true }),
  ).toBeVisible();
  await page.screenshot({ path: info.outputPath("startup-targets.png") });
  await expect(
    page.getByRole("option", { name: "Virtual serial · device", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("option", { name: "Virtual serial · " + peer, exact: true })
    .click();
  await expect(target).toContainText(peer);
  await expect(target).toBeFocused();
  expect(
    await target.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  ).toBe(true);
  await expect(
    startup.getByRole("button", {
      name: "Connect Virtual serial · device",
      exact: true,
    }),
  ).toBeEnabled();
  await expect(
    startup.getByRole("button", { name: "Connect Monitor", exact: true }),
  ).toHaveAccessibleDescription("Virtual serial · " + peer);
  const params = startup.getByRole("textbox", {
    name: "Script parameters (JSON object)",
  });
  await target.click();
  await page.getByRole("option", { name: "COM5", exact: true }).click();
  await params.fill('{"channel":2}');
  await expect(run).toBeEnabled();
  const publish = async (catalog: DeviceDescriptor[]) => {
    expect(
      await page.evaluate(
        (devices) => window.workbenchFixture.publishDeviceDirectory(devices),
        catalog,
      ),
    ).toBe(1);
  };
  await publish(
    devices.map((device) =>
      device.deviceId === "current-host-com5"
        ? {
            ...device,
            fingerprint: {
              transport: "serial",
              evidence: "serialNumber",
              serialNumber: "BOARD-B",
            },
          }
        : device,
    ),
  );
  await expect(target).toHaveAccessibleDescription(
    en["workbench.startup.reviewTarget"],
  );
  await expect(params).toBeFocused();
  await expect(run).toBeDisabled();
  await run.scrollIntoViewIfNeeded();
  await expect(target).toBeInViewport({ ratio: 1 });
  await expect(params).toBeInViewport({ ratio: 1 });
  await startup.screenshot({
    path: info.outputPath("startup-script-target-changed.png"),
  });
  await publish(devices);
  await expect(params).toHaveValue('{"channel":2}');
  await expect(target).toHaveText(en["workbench.startup.selectTarget"]);
  await expect(run).toBeDisabled();
  await target.click();
  await page.getByRole("option", { name: "Current Host", exact: true }).click();
  await params.fill("[]");
  await expect(run).toBeDisabled();
  await params.fill('{"channel":2}');
  await run.scrollIntoViewIfNeeded();
  await expect(run).toBeInViewport();
  await params.focus();
  await page.keyboard.down("Enter");
  await run.focus();
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  expect(
    await page.evaluate(() => Reflect.get(window, "workspaceStartupLaunches")),
  ).toEqual([]);
  await run.press("Enter");
  const completed = startup.getByText(new RegExp(receipt.operationId));
  await expect(completed).toContainText("Completed");
  await completed.scrollIntoViewIfNeeded();
  expect(
    await page.evaluate(() => window.workbenchFixture.connectCalls),
  ).toEqual([]);
  const launches: unknown = await page.evaluate(() =>
    Reflect.get(window, "workspaceStartupLaunches"),
  );
  expect(launches).toEqual([
    expect.objectContaining({
      workspaceStartup: {
        workspaceId: "default",
        workspaceRevision: "1",
        reference,
      },
      target: {
        hostId: "workbench-gui-host",
        kind: "host",
        id: "workbench-gui-host",
      },
      params: { channel: 2 },
    }),
  ]);
  await evidence(page, info, "workspace-startup-script-narrow");
  await closeStartup();
  await checkRestoredViews();

  await openStartup();
  await startup
    .getByRole("button", { name: "Connect COM5", exact: true })
    .press("Enter");
  await expect
    .poll(() => page.evaluate(() => window.workbenchFixture.connectRequests))
    .toEqual([
      {
        deviceId: "current-host-com5",
        params: { configuration: connectedSession.configuration },
      },
    ]);
  await expect(startup.getByText("Connected", { exact: true })).toHaveCount(2);
  await expect(
    startup.getByRole("button", {
      name: "Connect Independent COM5 binding",
      exact: true,
    }),
  ).toBeEnabled();
  await expect(
    startup.getByRole("button", {
      name: "Connect Virtual serial · device",
      exact: true,
    }),
  ).toBeEnabled();
  const connectedRow = startup.getByRole("listitem").first();
  await expect(connectedRow).toBeFocused();
  await expect(connectedRow).toContainText("COM5");
  await page.keyboard.press("Tab");
  await expect(
    startup.getByRole("button", {
      name: "Connect Virtual serial · device",
      exact: true,
    }),
  ).toBeFocused();
  await startup
    .getByRole("button", {
      name: "Select script " + reference.actionId,
      exact: true,
    })
    .click();
  await target.click();
  await page.screenshot({ path: info.outputPath("startup-sessions.png") });
  await expect(
    page.getByRole("option", { name: "Session · COM5", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("option", { name: "COM5", exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(target).toBeFocused();
  expect(
    await page.evaluate(() => Reflect.get(window, "workspaceStartupLaunches")),
  ).toEqual(launches);
  await closeStartup();
  await checkRestoredViews();
});

for (const input of ["pointer", "Space"] as const) {
  test(`startup connection ignores a press carried over to another board (${input})`, async ({
    page,
  }, info) => {
    const zh = input === "Space";
    const t = zh ? zhCN : en;
    const { workspace, devices } = restartedSerialWorkspace({
      transport: "serial",
      evidence: "unreliable",
    });
    const original = devices[1]!;
    const replacement = {
      ...original,
      deviceId: zh ? original.deviceId : "new-com5",
      fingerprint: {
        transport: "serial",
        evidence: "serialNumber",
        serialNumber: "BOARD-B",
      } as const,
    };
    await page.setViewportSize({
      width: zh ? 420 : 1080,
      height: zh ? 590 : 740,
    });
    await seedWorkbenchFixture(page, {
      language: zh ? "zh" : "en",
      theme: zh ? "dark" : "light",
      sidebarCollapsed: true,
      workspace,
      device: devices[0],
      secondDevice: original,
      watchDeviceDirectory: true,
    });
    await page.goto("./#/");
    await page
      .getByRole("button", {
        name: t["workbench.tools.workspace"],
        exact: true,
      })
      .click();
    const name = t["workbench.startup.title"];
    await page.getByRole("button", { name, exact: true }).click();
    const startup = page.getByRole("dialog", { name, exact: true });
    const action = (view: string) =>
      startup.getByRole("button", {
        name: t["workbench.startup.connectView"].replace("{view}", view),
        exact: true,
      });
    const connect = action("COM5");
    const row = startup.getByRole("listitem").filter({ hasText: "COM5" });
    const publish = async (device: DeviceDescriptor) => {
      expect(
        await page.evaluate(
          (catalog) => window.workbenchFixture.publishDeviceDirectory(catalog),
          [devices[0]!, device],
        ),
      ).toBe(1);
    };
    await connect.focus();
    await publish({ ...original, description: "Updated" });
    await expect(connect).toBeFocused();
    if (zh) await page.keyboard.down("Space");
    else {
      await connect.hover();
      await page.mouse.down();
    }
    try {
      await publish(replacement);
      await startup.screenshot({ path: info.outputPath("changed.png") });
    } finally {
      if (zh) await page.keyboard.up("Space");
      else await page.mouse.up();
    }
    const calls = () =>
      page.evaluate(() => window.workbenchFixture.connectCalls);
    await startup.screenshot({ path: info.outputPath("released.png") });
    expect(await calls()).toEqual([]);
    await expect(row).toBeFocused();
    await expect(action("Virtual serial")).toBeEnabled();
    await expect(connect).toHaveAccessibleDescription(/BOARD-B/);
    await expect(row).toBeInViewport({ ratio: 1 });
    expect(
      await startup.evaluate(
        (node) => node.scrollWidth <= node.clientWidth + 1,
      ),
    ).toBe(true);
    await connect.press("Enter");
    await expect.poll(calls).toEqual([replacement.deviceId]);
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });
}

test("closing the startup panel leaves its late connection receipt with the Host", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1240, height: 820 });
  const { workspace, devices } = restartedSerialWorkspace({
    transport: "serial",
    evidence: "unreliable",
  });
  workspace.layout = { sidebarWidth: 308, panelHeight: 200 };
  await seedWorkbenchFixture(page, {
    language: "en",
    hostStart: "pending",
    workspace,
  });
  await page.goto("./#/");
  await provideDeviceCatalog(page, devices, {
    ...session("late-open"),
    deviceId: "current-host-com5",
    configuration: workspace.bindings[0]!.configuration,
  });
  await page.evaluate(() => {
    const native: unknown = Reflect.get(window, "__TAURI_INTERNALS__");
    if (typeof native !== "object" || native === null)
      throw new Error("Missing Native fixture");
    const invoke: unknown = Reflect.get(native, "invoke");
    if (typeof invoke !== "function") throw new Error("Missing invoke");
    let finishAdmission!: () => void;
    const admission = new Promise<void>((resolve) => {
      finishAdmission = resolve;
    });
    const gate = {
      started: false,
      returned: false,
      release: finishAdmission,
    };
    Reflect.set(window, "workspaceStartupConnectionGate", gate);
    Reflect.set(
      native,
      "invoke",
      async (command: string, args: Record<string, unknown> = {}) => {
        if (command !== "host_connect_device")
          return Reflect.apply(invoke, native, [command, args]);
        gate.started = true;
        await admission;
        const result: unknown = await Reflect.apply(invoke, native, [
          command,
          args,
        ]);
        gate.returned = true;
        return result;
      },
    );
  });
  await expect(
    page.getByRole("separator", { name: "Resize sidebar" }),
  ).toHaveAttribute("aria-valuenow", "308");
  await expect
    .poll(() =>
      page
        .locator(".workbench-draft-frame")
        .evaluate((frame) => frame.getBoundingClientRect().height),
    )
    .toBeGreaterThan(120);
  const virtual = page.getByRole("tab", {
    name: "Virtual serial",
    exact: true,
  });
  await virtual.click();
  const dialog = await openWorkspace(page);
  await dialog
    .getByRole("button", { name: "Connections & scripts", exact: true })
    .click();
  const startup = page.getByRole("dialog", {
    name: "Connections & scripts",
    exact: true,
  });
  await evidence(page, info, "workspace-startup-wide");
  await startup
    .getByRole("button", { name: "Connect COM5", exact: true })
    .click();
  await expect
    .poll(() =>
      page.evaluate(() =>
        Reflect.get(
          Reflect.get(window, "workspaceStartupConnectionGate"),
          "started",
        ),
      ),
    )
    .toBe(true);
  await dialog.getByRole("button", { name: "Close view", exact: true }).click();
  await expect(dialog).toBeHidden();
  await page.evaluate(() =>
    Reflect.get(
      Reflect.get(window, "workspaceStartupConnectionGate"),
      "release",
    )(),
  );
  await expect
    .poll(() =>
      page.evaluate(() =>
        Reflect.get(
          Reflect.get(window, "workspaceStartupConnectionGate"),
          "returned",
        ),
      ),
    )
    .toBe(true);
  await expect(virtual).toHaveAttribute("aria-selected", "true");
  await expect(
    page.getByRole("button", { name: "Workspace", exact: true }),
  ).toBeFocused();
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});
