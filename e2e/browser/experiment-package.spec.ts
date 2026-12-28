import { writeFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { repeatEnterAfterTab } from "./keyboard";
import { pasteLines } from "./automation-hex";
import type {
  DeviceBinding,
  ExperimentInspection,
  WorkspaceDocument,
} from "@serial-workbench/contracts";
import { en } from "../../src/i18n/en";
import { zhCN } from "../../src/i18n/zh-CN";
import { session } from "../../src/features/workbench/test-fixtures";
import { defaults } from "./json-fixtures";
import { seedWorkbenchFixture } from "./workbench.fixture";

const recording = {
  hostId: "workbench-gui-host",
  kind: "file",
  id: "registered-capture",
  revision: "2",
} as const;
const localCapture = {
  hostId: recording.hostId,
  kind: "capture",
  id: "capture-7fd62051-3f6e-4ca1-a68e-f94b427bd8d0",
  revision: "1",
} as const;
const pickedRecording = {
  reference: { ...recording, id: "registered-thermal-pass" },
  name: "Thermal pass 2.swbc",
  mime: "application/octet-stream",
  length: "64",
};
const localBinding: DeviceBinding = {
  bindingId: "local-device",
  hostId: recording.hostId,
  deviceId: "device",
  portName: "COM71",
  fingerprint: {
    transport: "virtual",
    serialNumber: "private-serial",
    evidence: "unreliable",
  },
  configuration: session().configuration,
  reconnect: { enabled: false, maxDelayMs: "1000", maxAttempts: "3" },
};
const workspace: WorkspaceDocument = {
  ...defaults.workspace,
  name: "Modbus bench",
  bindings: [
    localBinding,
    ...Array.from({ length: 6 }, (_, index) => ({
      ...localBinding,
      bindingId: `preset-${index + 2}`,
      deviceId: `device-${index + 2}`,
      portName: undefined,
      configuration: { ...localBinding.configuration, baudRate: "115200" },
    })),
  ],
  views: [
    {
      id: "live-view",
      name: "Modbus live",
      bindingId: localBinding.bindingId,
      color: "#64748b",
      icon: "terminal",
      pinned: false,
      receiveMode: "text",
      sendMode: "text",
    },
  ],
  captures: [recording, localCapture, localCapture],
};
const inspection: ExperimentInspection = {
  experiment: {
    formatVersion: "1",
    workspace: {
      ...defaults.workspace,
      bindings: [
        {
          bindingId: "experiment-device-1",
          hostId: "experiment-unbound",
          deviceId: "experiment-device-1",
          configuration: localBinding.configuration,
          fingerprint: { transport: "virtual", evidence: "unreliable" },
          reconnect: localBinding.reconnect,
        },
      ],
    },
    parsers: [
      {
        id: "swb.reference.framing",
        version: "0.1.0",
        archiveSha256: "a".repeat(64),
      },
    ],
    recordings: [
      {
        reference: { ...recording, hostId: "recording-source-host" },
        fingerprint: "b".repeat(64),
      },
    ],
    firmware: [{ binding: 1, version: "v1.4.2" }],
    runs: [],
  },
  parserStatus: ["changed"],
  recordingStatus: ["other_host"],
};

const replacement: ExperimentInspection = {
  ...inspection,
  experiment: {
    ...inspection.experiment,
    firmware: [{ binding: 1, version: "v2.5.0" }],
    workspace: {
      ...inspection.experiment.workspace,
      bindings: inspection.experiment.workspace.bindings.map((binding) => ({
        ...binding,
        configuration: { ...binding.configuration, baudRate: "38400" },
      })),
    },
  },
};

const exportPackage: ExperimentInspection["experiment"] = {
  ...inspection.experiment,
  recordings: [
    { reference: localCapture, fingerprint: "b".repeat(64) },
    { reference: pickedRecording.reference, fingerprint: "c".repeat(64) },
  ],
};

for (const { width, height, columns, language, theme, dictionary } of [
  {
    width: 420,
    height: 460,
    columns: 1,
    language: "zh",
    theme: "dark",
    dictionary: zhCN,
  },
  {
    width: 1240,
    height: 760,
    columns: 2,
    language: "en",
    theme: "light",
    dictionary: en,
  },
] as const) {
  test(`experiment evidence and confirmed import fit at ${width}px`, async ({
    page,
  }, info) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await page.setViewportSize({ width, height });
    await seedWorkbenchFixture(page, {
      workspace,
      experiment: inspection,
      experimentExport: exportPackage,
      captureSource: pickedRecording,
      fileMetadata: {
        fileRef: recording,
        purpose: "capture_source",
        length: "512",
        fingerprint: "b".repeat(64),
      },
      language,
      theme,
    });
    await page.goto("./#/");
    const workspaceTitle = dictionary["workbench.tools.workspace"];
    const menu = page.getByRole("button", {
      name: dictionary["workbench.tools.more"],
      exact: true,
    });
    await expect(menu).toBeVisible();
    const direct = page.getByRole("button", {
      name: workspaceTitle,
      exact: true,
    });
    if (await direct.isVisible()) await direct.click();
    else {
      await menu.press("ArrowDown");
      await page
        .getByRole("menuitem", { name: workspaceTitle, exact: true })
        .click();
    }
    const dialog = page.getByRole("dialog", {
      name: workspaceTitle,
      exact: true,
    });
    const entry = dialog.getByRole("button", {
      name: dictionary["workbench.tools.workspaceFileActions"],
    });
    const bounds = async () => ({
      frame: await dialog.boundingBox(),
      footer: await dialog
        .locator(".workbench-workspace-actions")
        .boundingBox(),
    });
    const stable = await bounds();
    await entry.click();
    await page
      .getByRole("button", {
        name: dictionary["workbench.tools.manageExperimentPackages"],
      })
      .click();
    const tool = dialog.getByRole("region", {
      name: dictionary["workbench.experiment.title"],
    });
    await expect(
      tool.getByRole("radio", {
        name: dictionary["workbench.experiment.export"],
      }),
    ).toBeFocused();
    await expect(tool.locator(".workbench-experiment-columns")).toBeVisible();
    expect(await bounds()).toEqual(stable);
    expect(
      await tool
        .locator(".workbench-experiment-columns")
        .evaluate(
          (node) =>
            getComputedStyle(node).gridTemplateColumns.split(" ").length,
        ),
    ).toBe(columns);
    if (columns === 2) {
      const groups = tool.locator(".workbench-experiment-columns > section");
      const section = (name: string) =>
        groups.filter({
          has: page.getByRole("heading", { name, exact: true }),
        });
      const evidence = (await section(
        dictionary["workbench.experiment.evidence"],
      ).boundingBox())!;
      const configuration = (await section(
        dictionary["workbench.experiment.configuration"],
      ).boundingBox())!;
      expect(
        configuration.x - evidence.x - evidence.width,
      ).toBeGreaterThanOrEqual(8);
    }
    const recordingLabel = (number: number) =>
      dictionary["workbench.experiment.recordingNumber"].replace(
        "{number}",
        String(number),
      );
    await expect(
      tool.getByRole("checkbox", { name: recordingLabel(1), exact: true }),
    ).toBeInViewport({ ratio: 0.75 });
    await dialog.screenshot({
      path: info.outputPath("experiment-export-evidence.png"),
    });
    await tool.getByRole("checkbox", { name: "swb.reference.framing" }).check();
    const capture = tool.getByRole("checkbox", {
      name: recordingLabel(2),
      exact: true,
    });
    await expect(capture).toBeVisible();
    await expect(
      tool.getByRole("checkbox", { name: recordingLabel(3), exact: true }),
    ).toHaveCount(0);
    await expect(tool).not.toContainText(localCapture.id);
    await expect(tool).not.toContainText(recording.id);
    await capture.check();
    await tool
      .getByRole("button", {
        name: dictionary["workbench.experiment.chooseRecording"],
      })
      .click();
    await expect(
      tool.getByRole("checkbox", { name: pickedRecording.name, exact: true }),
    ).toBeChecked();
    const firmware = tool.getByRole("textbox", {
      name: new RegExp(dictionary["workbench.experiment.firmware"]),
    });
    await expect(firmware).toHaveCount(7);
    const previewExport = tool.getByRole("button", {
      name: dictionary["workbench.experiment.preview"],
    });
    const version = firmware.first();
    const limit = "a".repeat(64);
    await version.focus();
    await page.keyboard.insertText(limit + "Z");
    await expect(version).toHaveValue(limit + "Z");
    await expect(previewExport).toBeDisabled();
    await expect(version).toHaveAccessibleDescription(
      dictionary["workbench.experiment.invalidFirmware"],
    );
    await expect(firmware.nth(1)).not.toHaveAttribute("aria-invalid", "true");
    await version.scrollIntoViewIfNeeded();
    await dialog.screenshot({
      path: info.outputPath("experiment-firmware-limit.png"),
    });
    await version.fill(limit);
    await expect(previewExport).toBeEnabled();
    await pasteLines(version, "v1.4\r\n.2");
    await expect(version).toHaveValue("v1.4 .2");
    await expect(previewExport).toBeDisabled();
    expect(
      await page.evaluate(() =>
        window.workbenchFixture.queryInputs.filter(
          ({ actionId }) => actionId === "workspace.experiment.export",
        ),
      ),
    ).toEqual([]);
    await version.fill("v1.4.2");
    await expect(version).toHaveAccessibleDescription("");
    await expect(previewExport).toBeEnabled();
    const first = (await firmware.first().boundingBox())!;
    const second = (await firmware.nth(1).boundingBox())!;
    expect(Math.abs(first.x - second.x)).toBeLessThan(1);
    expect(second.y - first.y).toBeLessThan(52);
    await dialog.screenshot({
      path: info.outputPath("experiment-export-presets.png"),
    });
    await tool
      .getByRole("button", { name: dictionary["workbench.experiment.preview"] })
      .click();
    await expect(
      tool.getByText(dictionary["workbench.experiment.redactions"]),
    ).toBeVisible();
    expect(await bounds()).toEqual(stable);
    await expect(
      tool.getByText(recordingLabel(2), { exact: true }),
    ).toBeVisible();
    await expect(
      tool.getByText(pickedRecording.name, { exact: true }),
    ).toBeVisible();
    await expect(tool).not.toContainText(localCapture.id);
    await expect(tool).not.toContainText(pickedRecording.reference.id);
    await expect(tool).not.toContainText("COM71");
    await expect(tool).not.toContainText("private-serial");
    await expect(tool.getByText("a".repeat(64), { exact: true })).toHaveCount(
      0,
    );
    await expect(tool.getByText("b".repeat(64), { exact: true })).toHaveCount(
      0,
    );
    const exportReview = tool
      .locator('.workbench-workspace-content > div[tabindex="-1"]')
      .first();
    const savePackage = tool.getByRole("button", {
      name: dictionary["workbench.experiment.save"],
      exact: true,
    });
    await expect(exportReview).toBeFocused();
    await repeatEnterAfterTab(page, exportReview, savePackage);
    await expect(savePackage).toBeFocused();
    expect(
      await page.evaluate(() => window.workbenchFixture.savedTextExports),
    ).toEqual([]);
    if (columns === 1) {
      await test.step("recording revocation invalidates the current preview without reconnecting", async () => {
        const save = tool.getByRole("button", {
          name: dictionary["workbench.experiment.save"],
        });
        const preview = tool.getByRole("button", {
          name: dictionary["workbench.experiment.preview"],
        });
        await page.evaluate(() =>
          window.workbenchFixture.setExperimentRecordingReadable(false, false),
        );
        await save.click();
        await expect(tool.getByRole("alert")).toBeVisible();
        await expect(save).toHaveCount(0);
        expect(
          await page.evaluate(() => window.workbenchFixture.savedTextExports),
        ).toEqual([]);
        await page.evaluate(() =>
          window.workbenchFixture.setExperimentRecordingReadable(true, false),
        );
        await preview.click();
        await expect(save).toBeVisible();
        await page.evaluate(() =>
          window.workbenchFixture.setExperimentRecordingReadable(false, true),
        );
        await expect(save).toHaveCount(0);
        await expect(preview).toBeEnabled();
        expect(
          await page.evaluate(() => window.workbenchFixture.savedTextExports),
        ).toEqual([]);
        await page.evaluate(() =>
          window.workbenchFixture.setExperimentRecordingReadable(true, false),
        );
        await preview.click();
        await expect(save).toBeVisible();
      });
    }
    await tool
      .getByRole("button", { name: dictionary["workbench.experiment.save"] })
      .click();
    await expect(
      tool.getByText(dictionary["workbench.experiment.saved"]),
    ).toBeVisible();
    const exported = await page.evaluate(() => ({
      input: window.workbenchFixture.queryInputs.find(
        (query) => query.actionId === "workspace.experiment.export",
      ),
      files: window.workbenchFixture.savedTextExports,
    }));
    expect(exported.input?.params).toMatchObject({
      parsers: ["swb.reference.framing"],
      recordings: [localCapture, pickedRecording.reference],
      firmware: [{ binding: 1, version: "v1.4.2" }],
    });
    expect(exported.files).toEqual([
      {
        name: dictionary["workbench.experiment.fileName"],
        content: JSON.stringify(exportPackage),
      },
    ]);

    await tool
      .getByRole("radio", { name: dictionary["workbench.experiment.import"] })
      .click();
    await dialog.screenshot({
      path: info.outputPath("experiment-import-empty.png"),
    });
    expect(await bounds()).toEqual(stable);
    const file = `Modbus-${"long-experiment-plan-".repeat(8)}.json`;
    await tool.locator('input[type="file"]').setInputFiles({
      name: file,
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(inspection.experiment)),
    });
    await expect(
      tool.getByRole("textbox", {
        name: dictionary["workbench.experiment.packageFile"],
      }),
    ).toHaveValue(file);
    await expect(
      tool.getByText(dictionary["workbench.experiment.changed"], {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      tool.getByText(dictionary["workbench.experiment.otherHost"], {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      tool.getByText(recordingLabel(1), { exact: true }),
    ).toBeVisible();
    await expect(tool).not.toContainText(recording.id);
    await expect(
      tool.getByText(dictionary["workbench.experiment.verifyFirmware"], {
        exact: true,
      }),
    ).toBeVisible();
    expect(
      await page.evaluate(() => window.workbenchFixture.workspaceWrites),
    ).toEqual([]);
    expect(
      await tool
        .locator(".workbench-workspace-content")
        .evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
    ).toBe(true);
    expect(pageErrors).toEqual([]);
    expect(
      await page
        .getByText(
          language === "zh"
            ? "应用发生错误，请查看诊断信息"
            : "Application error. See diagnostics.",
          { exact: true },
        )
        .isVisible(),
    ).toBe(false);
    expect(await bounds()).toEqual(stable);
    await dialog.screenshot({
      path: info.outputPath("experiment-preview.png"),
    });
    const confirm = tool.getByRole("button", {
      name: dictionary["workbench.experiment.confirmImport"],
      exact: true,
    });
    const review = tool
      .locator('.workbench-experiment-import div[tabindex="-1"]')
      .first();
    await expect(review).toBeFocused();
    await repeatEnterAfterTab(page, review, confirm);
    expect(
      await page.evaluate(() => window.workbenchFixture.workspaceWrites.length),
    ).toBe(0);
    await expect(confirm).toBeFocused();
    const picker = tool.locator('input[type="file"]');
    const archive = info.outputPath("bench.json");
    await writeFile(archive, JSON.stringify(inspection.experiment));
    await picker.setInputFiles(archive);
    await expect(review).toBeFocused();
    await expect(tool.getByText("v1.4.2", { exact: true })).toBeVisible();
    await writeFile(archive, JSON.stringify(replacement.experiment, null, 2));
    await confirm.press("Enter");
    await expect(confirm).toHaveCount(0);
    expect(
      await page.evaluate(() => window.workbenchFixture.workspaceWrites),
    ).toEqual([]);
    await expect(tool.getByRole("alert")).toHaveText(
      dictionary["workbench.experiment.fileChanged"],
    );
    await expect(
      tool.getByRole("button", {
        name: dictionary["workbench.experiment.chooseFile"],
      }),
    ).toBeFocused();
    await dialog.screenshot({
      path: info.outputPath("experiment-reselect.png"),
    });

    // 同名重选也要重新检查，直到再次确认才替换工作区。
    await picker.setInputFiles({
      name: "bench.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(inspection.experiment)),
    });
    await expect(tool.getByText("v1.4.2", { exact: true })).toBeVisible();
    await page.evaluate(
      (value) =>
        window.workbenchFixture.setExtensionQueryReply(
          "workspace.experiment.inspect",
          { kind: "experiment_inspection", value },
        ),
      replacement,
    );
    await picker.setInputFiles(archive);
    await expect(tool.getByText("v2.5.0", { exact: true })).toBeVisible();
    await expect(tool).not.toContainText("v1.4.2");
    await expect(tool).toContainText("38400");
    await expect(review).toBeFocused();
    await expect(
      tool.getByText(dictionary["workbench.experiment.replaceNotice"]),
    ).toBeInViewport();
    await dialog.screenshot({
      path: info.outputPath("experiment-replaced.png"),
    });
    expect(
      await page.evaluate(() => window.workbenchFixture.workspaceWrites),
    ).toEqual([]);
    await confirm.press("Enter");
    await expect(
      tool.getByText(dictionary["workbench.experiment.imported"]),
    ).toBeVisible();
    expect(
      await page.evaluate(() => window.workbenchFixture.workspaceWrites),
    ).toEqual([
      {
        ...replacement.experiment.workspace,
        name: workspace.name,
        captures: workspace.captures,
      },
    ]);
    await tool
      .getByRole("radio", { name: dictionary["workbench.experiment.export"] })
      .click();
    await expect(
      tool
        .getByRole("group", {
          name: dictionary["workbench.experiment.recordings"],
        })
        .getByRole("checkbox")
        .first(),
    ).toBeVisible();
    await tool
      .getByRole("button", { name: dictionary["workbench.experiment.back"] })
      .click();
    await expect(entry).toBeFocused();
    expect(
      await page.evaluate(() => window.workbenchFixture.unexpectedCommands),
    ).toEqual([]);
  });
}
