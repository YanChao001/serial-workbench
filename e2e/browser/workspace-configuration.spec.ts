/// <reference lib="dom" />
import { expect, test } from "@playwright/test";
import type {
  CommandLibraryReadResult,
  Operation,
  WorkspaceConfiguration,
} from "@serial-workbench/contracts";
import { operation } from "../../src/features/workbench/test-fixtures";
import { defaults } from "./json-fixtures";
import { seedWorkbenchFixture } from "./workbench.fixture";
import { xyCaptureFixture } from "./xy-capture.fixture";

declare global {
  interface Window {
    configurationFixture: {
      status?: string;
      apply: unknown[];
      exports: unknown[];
    };
  }
}

const configuration: WorkspaceConfiguration = {
  format: "serial-workbench-configuration",
  version: 1,
  workspace: { ...defaults.workspace, name: "Imported bench" },
  groups: [{ id: "register", name: "Registers" }],
  commands: [
    {
      summary: {
        id: "read",
        groupId: "register",
        name: "Read holding registers",
        note: "",
      },
      mode: "hex",
      encoding: "utf-8",
      body: "01 03 00 00",
    },
  ],
  scripts: [
    {
      packageId: "org.example.modbus",
      version: "1.2.0",
      archiveSha256: "1".repeat(64),
      actionId: "org.example.modbus.read",
    },
  ],
  credentialRefs: [
    { slot: "gateway", hostId: "other-host", referenceId: "opaque-reference" },
  ],
};

test("exports a selected command and previews a configuration package before applying it", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 420, height: 610 });
  const { action, plugin } = xyCaptureFixture();
  const { manifest, archiveSha256 } = plugin.installation;
  const otherPackageId = "swb.reference.statistics.other";
  const exported = {
    ...configuration,
    workspace: { ...configuration.workspace, name: "Existing bench" },
    scripts: [
      {
        actionId: action.actionId,
        packageId: manifest.id,
        version: manifest.version,
        archiveSha256,
      },
    ],
  } satisfies WorkspaceConfiguration;
  await seedWorkbenchFixture(page, {
    language: "en",
    workspace: exported.workspace,
    plugin: {
      ...plugin,
      additionalInstalled: [
        {
          id: otherPackageId,
          displayName: manifest.displayName,
          version: manifest.version,
          archiveSha256: "a".repeat(64),
          enabled: true,
          sourceVerified: true,
          executionApproved: true,
        },
      ],
    },
  });
  await page.goto("./#/");
  await page.getByRole("button", { name: "Workspace", exact: true }).click();
  const workspace = page.getByRole("dialog", {
    name: "Workspace",
    exact: true,
  });
  await expect(
    workspace.getByRole("textbox", { name: "Workspace name" }),
  ).toHaveValue("Existing bench");

  await page.evaluate(
    ({ configuration, receiptJson, packed }) => {
      const receipt = JSON.parse(receiptJson) as Operation;
      const native: unknown = Reflect.get(window, "__TAURI_INTERNALS__");
      const object = (value: unknown): value is Record<string, unknown> =>
        typeof value === "object" && value !== null;
      if (!object(native) || typeof native.invoke !== "function")
        throw new Error("Native fixture is missing");
      const invoke = native.invoke;
      window.configurationFixture = { apply: [], exports: [] };
      const groups: CommandLibraryReadResult = {
        revision: "7",
        records: { view: "groups", groups: configuration.groups },
      };
      const commands: CommandLibraryReadResult = {
        revision: "7",
        records: {
          view: "commands",
          commands: configuration.commands.map((item) => item.summary),
        },
      };
      let commandRevision = "7";
      const target = {
        hostId: "workbench-gui-host",
        kind: "workspace",
        id: "default",
      };
      const saved: Operation = {
        ...receipt,
        executionHostId: target.hostId,
        actionId: "workspace.configuration.import",
        target,
        owner: { kind: "host", id: target.hostId },
        result: {
          kind: "workspace_configuration_import",
          value: {
            workspace: {
              scope: { scopeId: "workspace.default", target },
              document: { revision: "2", value: configuration.workspace },
            },
            commandRevision: "9",
          },
        },
      };
      Reflect.set(
        native,
        "invoke",
        async (command: string, args: Record<string, unknown> = {}) => {
          if (command === "host_open_command_library") return groups;
          const intent = args.intent;
          if (
            command === "host_apply_document_intent" &&
            object(intent) &&
            intent.kind === "workspaceConfigurationImport"
          ) {
            window.configurationFixture.apply.push(intent);
            if (commandRevision === "7") {
              commandRevision = "8";
              throw { code: "REVISION_CONFLICT" };
            }
            return saved;
          }
          const request = args.request;
          if (
            command === "host_request" &&
            object(request) &&
            object(request.params) &&
            request.method === "action.query"
          ) {
            const query = request.params;
            switch (query.actionId) {
              case "workspace.commands.read":
                return {
                  ok: true,
                  result: { kind: "command_library", value: commands },
                };
              case "workspace.configuration.export":
                window.configurationFixture.exports.push(query.params);
                return {
                  ok: true,
                  result: { kind: "document_json", value: { json: packed } },
                };
              case "workspace.importPreview":
                if (
                  !object(query.params) ||
                  query.params.json !==
                    JSON.stringify({
                      formatVersion: "0.1",
                      value: configuration.workspace,
                    })
                )
                  throw new Error("Unexpected document preview");
                return {
                  ok: true,
                  result: {
                    kind: "workspace_import_preview",
                    value: configuration.workspace,
                  },
                };
              case "workspace.configuration.inspect":
                if (
                  !object(query.params) ||
                  typeof query.params.json !== "string"
                )
                  throw new Error("Missing configuration");
                return {
                  ok: true,
                  result: {
                    kind: "workspace_configuration_inspection",
                    value: {
                      configuration: JSON.parse(query.params.json),
                      workspaceRevision: "1",
                      commandRevision,
                      scriptStatuses: [
                        query.params.json === packed
                          ? "matched"
                          : (window.configurationFixture.status ?? "missing"),
                      ],
                    },
                  },
                };
            }
          }
          return Reflect.apply(invoke, native, [command, args]);
        },
      );
    },
    {
      configuration,
      packed: JSON.stringify(exported),
      receiptJson: JSON.stringify(operation(crypto.randomUUID())),
    },
  );

  const readFrame = async () => ({
    frame: await workspace.boundingBox(),
    footer: await workspace
      .locator(".workbench-workspace-actions")
      .boundingBox(),
  });
  const narrow = await readFrame();
  const files = workspace.getByRole("button", {
    name: "Files",
  });
  await files.click();
  expect(await readFrame()).toEqual(narrow);
  const fileMenu = page.getByRole("dialog", { name: "Files", exact: true });
  await expect(
    fileMenu.getByRole("button", {
      name: "Export workspace file",
      exact: true,
    }),
  ).toBeVisible();
  await fileMenu
    .getByRole("button", { name: "Export configuration package", exact: true })
    .click();
  await expect(fileMenu).toHaveCount(0);
  await expect(
    workspace.getByRole("heading", { name: "Export configuration package" }),
  ).toBeFocused();
  expect(await readFrame()).toEqual(narrow);
  await page.getByRole("button", { name: "Choose quick commands" }).click();
  await page.getByRole("combobox", { name: "Command group" }).click();
  await page.getByRole("option", { name: "Registers" }).click();
  await page.getByRole("checkbox", { name: "Read holding registers" }).check();
  await expect(page.getByText("Command bodies to include (1)")).toBeVisible();
  await workspace
    .getByRole("button", { name: "Choose signed scripts" })
    .click();
  await workspace.getByRole("combobox", { name: "Signed package" }).click();
  const packageOption = (id: string) =>
    page.getByRole("option", {
      name: `${manifest.displayName} · ${id} · v${manifest.version}`,
      exact: true,
    });
  await expect(packageOption(otherPackageId)).toBeVisible();
  await packageOption(manifest.id).click();
  await workspace.getByRole("checkbox", { name: action.actionId }).check();
  expect(
    await page.evaluate(() => window.workbenchFixture.savedTextExports),
  ).toEqual([]);
  await page
    .getByRole("button", { name: "Preview configuration package" })
    .click();
  await expect(
    page.getByRole("heading", { name: "Configuration package contents" }),
  ).toBeVisible();
  await expect(
    page.getByText("Read holding registers", { exact: true }).last(),
  ).toBeVisible();
  await expect(page.getByText("Export from Existing bench")).toBeInViewport();
  await expect(
    page.getByRole("combobox", { name: "Command group" }),
  ).toHaveCount(0);
  expect(await readFrame()).toEqual(narrow);
  const savedFile = page.getByRole("button", {
    name: "Save configuration package",
  });
  const contents = workspace.getByRole("region", {
    name: "Configuration package contents",
  });
  const digest = contents.getByText(archiveSha256, { exact: true });
  await expect(digest).toBeHidden();
  await contents
    .getByText(`${manifest.id} v${manifest.version} · Package archive SHA-256`)
    .click();
  await expect(digest).toBeVisible();
  await digest.scrollIntoViewIfNeeded();
  await expect(digest).toBeInViewport({ ratio: 1 });
  expect(
    await digest.evaluate(
      (element) => element.scrollWidth <= element.clientWidth,
    ),
  ).toBe(true);
  expect(await readFrame()).toEqual(narrow);
  expect(
    await page.evaluate(() => window.workbenchFixture.savedTextExports),
  ).toEqual([]);
  await expect(savedFile).toBeInViewport();
  await page.screenshot({
    path: info.outputPath("narrow-configuration-export.png"),
  });
  await savedFile.click();
  await expect(savedFile).toHaveCount(0);
  expect(
    await page.evaluate(() => window.configurationFixture.exports),
  ).toEqual([
    {
      workspaceRevision: "1",
      commandRevision: "7",
      commandIds: ["read"],
      scripts: exported.scripts,
    },
  ]);
  expect(
    await page.evaluate(() => window.workbenchFixture.savedTextExports),
  ).toEqual([
    {
      name: "workspace.swb-config.json",
      content: JSON.stringify(exported),
    },
  ]);

  await page.setViewportSize({ width: 1240, height: 800 });
  await expect(files).toBeFocused();
  const wide = await readFrame();
  await files.click();
  await page.getByRole("button", { name: "Import configuration" }).click();
  await expect(
    workspace.getByRole("combobox", { name: "Choose workspace" }),
  ).toHaveCount(0);
  expect(await readFrame()).toEqual(wide);
  await page.screenshot({
    path: info.outputPath("workspace-import-empty.png"),
  });
  await workspace.getByRole("radio", { name: "Paste JSON" }).click();
  const content = workspace.getByRole("textbox", {
    name: "Configuration JSON",
  });
  await expect(content).toBeVisible();
  await content.fill(
    JSON.stringify({ formatVersion: "0.1", value: configuration.workspace }),
  );
  expect(await readFrame()).toEqual(wide);
  await page.screenshot({
    path: info.outputPath("workspace-import-inline.png"),
  });
  await workspace.getByRole("button", { name: "Preview changes" }).click();
  const scope = workspace.getByText(/Workspace JSON 0\.1/);
  await expect(scope).toContainText("SWB_PROFILE and SWB_LOG_LEVEL");
  await page.setViewportSize({ width: 420, height: 720 });
  await expect(scope).toBeVisible();
  expect(
    await scope.evaluate((node) => node.scrollWidth <= node.clientWidth),
  ).toBe(true);
  await workspace.getByRole("button", { name: "Change input" }).click();
  await expect(scope).toHaveCount(0);
  await page.setViewportSize({ width: 1240, height: 800 });
  await workspace.getByRole("radio", { name: "File", exact: true }).click();
  await expect(
    workspace.getByRole("button", { name: "Preview changes" }),
  ).toBeDisabled();
  await workspace.locator('input[type="file"]').setInputFiles({
    name: "workspace.swb-config.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(configuration)),
  });
  await workspace.getByRole("button", { name: "Preview changes" }).click();
  await expect(workspace.getByText("Quick commands to add (1)")).toBeVisible();
  await expect(
    workspace.getByRole("button", { name: "Change input" }),
  ).toBeVisible();
  await expect(
    workspace.getByRole("radio", { name: "Paste JSON" }),
  ).toHaveCount(0);
  await expect(workspace.locator("textarea")).toHaveCount(0);
  await expect(
    workspace.getByText(/Workspace revision|Command library revision/),
  ).toHaveCount(0);
  expect(await readFrame()).toEqual(wide);
  await expect(
    workspace.getByText(/SWB_PROFILE and SWB_LOG_LEVEL/),
  ).toBeVisible();
  await expect(workspace.getByText(/Workspace JSON 0/)).toHaveCount(0);
  await expect(workspace.getByText("Install the signed package")).toBeVisible();
  await expect(
    workspace.getByText("Bind a credential on the current host"),
  ).toBeVisible();
  const dependency = configuration.scripts[0]!;
  await contents
    .getByText(
      `${dependency.packageId} v${dependency.version} · Package archive SHA-256`,
    )
    .click();
  await expect(
    contents.getByText(dependency.archiveSha256, { exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(() => window.workbenchFixture.pluginIntents),
  ).toEqual([]);
  expect(await page.evaluate(() => window.configurationFixture.apply)).toEqual(
    [],
  );
  await page.screenshot({
    path: info.outputPath("wide-configuration-preview.png"),
  });
  const recheck = workspace.getByRole("button", {
    name: "Recheck dependencies",
  });
  for (const [status, message] of [
    ["changed", "Check the package version or action"],
    ["unavailable", "Check access and execution trust"],
    ["matched", "Installed and trusted"],
  ] as const) {
    await page.evaluate((value) => {
      window.configurationFixture.status = value;
    }, status);
    await recheck.click();
    await expect(workspace.getByText(message, { exact: true })).toBeVisible();
    await expect(workspace.getByText("Install the signed package")).toHaveCount(
      0,
    );
  }
  expect(await page.evaluate(() => window.configurationFixture.apply)).toEqual(
    [],
  );
  expect(
    await page.evaluate(() => window.workbenchFixture.pluginIntents),
  ).toEqual([]);

  await workspace.getByRole("button", { name: "Import", exact: true }).click();
  await expect(
    workspace.getByRole("button", { name: "Preview changes" }),
  ).toBeVisible();
  await expect(
    workspace.getByRole("textbox", { name: "Configuration file" }),
  ).toHaveValue("workspace.swb-config.json");
  await workspace.getByRole("button", { name: "Preview changes" }).click();
  await expect(workspace.getByText("Quick commands to add (1)")).toBeVisible();
  await workspace.getByRole("button", { name: "Import", exact: true }).click();
  await expect(
    workspace.getByRole("textbox", { name: "Workspace name" }),
  ).toHaveValue("Imported bench");
  expect(await page.evaluate(() => window.configurationFixture.apply)).toEqual([
    {
      kind: "workspaceConfigurationImport",
      workspaceId: "default",
      expectedRevision: "1",
      params: { json: JSON.stringify(configuration), commandRevision: "7" },
    },
    {
      kind: "workspaceConfigurationImport",
      workspaceId: "default",
      expectedRevision: "1",
      params: { json: JSON.stringify(configuration), commandRevision: "8" },
    },
  ]);
  expect(
    await page.evaluate(() => window.workbenchFixture.connectCalls),
  ).toEqual([]);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});
