import { pasteLines } from "./automation-hex";
import { builtinTcp, device } from "./transport.fixture";
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { validateNodePackageManifest } from "../../packages/contracts/src/generated/validators.mjs";
import { seedWorkbenchFixture } from "./workbench.fixture";
import { session } from "../../src/features/workbench/test-fixtures";
import { en } from "../../src/i18n/en";
import { zhCN } from "../../src/i18n/zh-CN";

async function openTemplates(
  page: Page,
  labels: Record<"workbench.tools.more" | "sessionTemplate.title", string> = en,
) {
  await page
    .getByRole("button", { name: labels["workbench.tools.more"], exact: true })
    .press("ArrowDown");
  await page
    .getByRole("menuitem", {
      name: labels["sessionTemplate.title"],
      exact: true,
    })
    .click();
  return page.getByRole("dialog", {
    name: labels["sessionTemplate.title"],
    exact: true,
  });
}

async function selectTemplate(
  page: Page,
  name: string,
  label = "Session template",
) {
  const trigger = page.getByRole("combobox", { name: label, exact: true });
  await trigger.click();
  await page.getByRole("option", { name, exact: true }).click();
  await expect(page.getByRole("listbox")).toHaveCount(0);
  await expect(trigger).toBeFocused();
}

test("session templates preview locally and require an explicit serial open", async ({
  page,
}, info) => {
  await seedWorkbenchFixture(page, {});
  await page.goto("./#/");
  const dialog = await openTemplates(page);
  await expect(dialog.getByText("115200 / 8N1")).toBeVisible();
  await expect(dialog.getByText("Boot OK", { exact: true })).toBeVisible();

  await selectTemplate(page, "Modbus slave");
  const open = dialog.getByRole("button", { name: "Open with template" });
  await expect(open).toBeDisabled();
  await expect(
    dialog.getByRole("link", { name: "Manage plugins" }),
  ).toHaveAttribute("href", "#/plugins");

  await selectTemplate(page, "AT module");
  await expect(
    dialog.getByRole("textbox", { name: "Pending AT command (optional)" }),
  ).toBeVisible();
  expect(
    await page.evaluate(() => window.workbenchFixture.connectRequests),
  ).toEqual([]);
  await expect(open).toHaveAccessibleDescription(
    /Virtual serial.*115200.*8N1.*Read wait 20 ms.*Write wait 1000 ms.*Reconnect delay 500 ms/,
  );
  await page.screenshot({ path: info.outputPath("template-open.png") });
  await dialog
    .getByRole("textbox", { name: en["sessionProject.port"] })
    .focus();
  await page.keyboard.down("Enter");
  await open.focus();
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(open).toBeFocused();
  expect(
    await page.evaluate(() => window.workbenchFixture.connectRequests),
  ).toEqual([]);
  await open.press("Enter");
  await expect
    .poll(() => page.evaluate(() => window.workbenchFixture.connectRequests))
    .toEqual([
      {
        deviceId: "device",
        params: {
          configuration: expect.objectContaining({
            baudRate: "115200",
            dataBits: "8",
            parity: "none",
            stopBits: "one",
            flowControl: "none",
            readWaitMs: "20",
            writeWaitMs: "1000",
            reconnectBackoffMs: "500",
          }),
        },
      },
    ]);
  await dialog.getByRole("button", { name: "Use AT example" }).click();
  await expect(
    dialog.getByRole("textbox", { name: "Pending AT command (optional)" }),
  ).toHaveValue("AT+CREG?");
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("AT responses in session templates stay offline and preserve the sample when a template switch is cancelled", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 420, height: 600 });
  await seedWorkbenchFixture(page, { language: "zh", theme: "dark" });
  await page.goto("./#/");
  const dialog = await openTemplates(page, zhCN);
  await selectTemplate(
    page,
    zhCN["sessionTemplate.at"],
    zhCN["sessionTemplate.label"],
  );
  const pending = dialog.getByRole("textbox", {
    name: zhCN["workbench.at.command"],
  });
  const text = dialog.getByRole("textbox", { name: zhCN["workbench.at.text"] });
  const classify = dialog.getByRole("button", {
    name: zhCN["workbench.at.parse"],
  });
  await pending.fill("AT+CREG?");
  await text.fill("+CREG: 5");
  await classify.click();
  const result = dialog.getByRole("region", {
    name: zhCN["workbench.at.results"],
  });
  await expect(result.getByRole("status")).toHaveText(
    zhCN["workbench.at.state.waiting"],
  );
  await text.fill("+CREG: 5\n+CREG: 2,5\nOK");
  await expect(result).toHaveCount(0);
  await pending.press("Enter");
  await expect(result.getByRole("status")).toHaveText(
    zhCN["workbench.at.state.complete"],
  );
  await result.scrollIntoViewIfNeeded();
  await dialog.screenshot({ path: info.outputPath("at-zh.png") });
  const picker = dialog.getByRole("combobox", {
    name: zhCN["sessionTemplate.label"],
    exact: true,
  });
  for (const method of ["escape", "click"]) {
    await picker.click();
    await page
      .getByRole("option", { name: zhCN["sessionTemplate.stm32"], exact: true })
      .click();
    const cancel = page.getByRole("button", {
      name: zhCN["common.cancel"],
      exact: true,
    });
    await expect(cancel).toBeFocused();
    if (method === "escape") await page.keyboard.press("Escape");
    else await cancel.click();
    await expect(cancel).toHaveCount(0);
    await expect(picker).toBeFocused();
  }
  await expect(pending).toHaveValue("AT+CREG?");
  await expect(text).toHaveValue("+CREG: 5\n+CREG: 2,5\nOK");
  await expect(result).toBeVisible();
  expect(
    await page.evaluate(() => window.workbenchFixture.connectRequests),
  ).toEqual([]);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("an Arduino example prepares the bundled TCP client without opening or sending", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, {
    device: {
      ...device,
      deviceId: "other-provider",
      systemName: builtinTcp.systemName,
    },
    secondDevice: builtinTcp,
    openedCapabilities: builtinTcp.capabilities,
    language: "en",
  });
  await page.goto("./#/");
  const dialog = await openTemplates(page);
  await selectTemplate(page, "Arduino sample");
  const example = dialog.getByRole("region", {
    name: en["sessionProject.title"],
  });
  const port = example.getByRole("textbox", {
    name: en["sessionProject.port"],
  });
  const prepare = example.getByRole("button", {
    name: en["sessionProject.prepareTcp"],
  });
  await expect(prepare).toBeEnabled();
  await pasteLines(port, "1\n2");
  await expect(port).toHaveValue("1 2");
  await expect(prepare).toBeDisabled();
  await expect(prepare).toHaveAccessibleDescription(
    en["tcpConnection.invalidPort"],
  );
  await example.screenshot({
    path: test.info().outputPath("example-invalid-port.png"),
  });
  await port.fill("65536");
  await expect(port).toHaveAttribute("aria-invalid", "true");
  await expect(
    example.getByRole("button", {
      name: en["sessionProject.prepareTcp"],
      disabled: false,
    }),
  ).toHaveCount(0);

  await port.fill("06543");
  await prepare.click();
  await expect(dialog).toBeHidden();
  const tcp = page.getByRole("dialog", { name: en["tcpConnection.title"] });
  await expect(
    tcp.getByRole("combobox", { name: en["tcpConnection.role"] }),
  ).toHaveText(en["tcpConnection.client"]);
  await expect(
    tcp.getByRole("textbox", { name: en["tcpConnection.remoteAddress"] }),
  ).toHaveValue("127.0.0.1");
  await expect(
    tcp.getByRole("textbox", { name: en["tcpConnection.port"] }),
  ).toHaveValue("6543");
  const requests = () =>
    page.evaluate(() => window.workbenchFixture.connectRequests);
  const sent = () => page.evaluate(() => window.workbenchFixture.sentBytes);
  expect(await requests()).toEqual([]);
  expect(await sent()).toEqual([]);

  await tcp
    .getByRole("button", { name: en["tcpConnection.connect"], exact: true })
    .click();
  await expect(tcp).toBeHidden();
  expect(await requests()).toEqual([
    {
      deviceId: builtinTcp.deviceId,
      params: expect.objectContaining({
        transportParams: { role: "client", host: "127.0.0.1", port: 6543 },
      }),
    },
  ]);
  expect(await sent()).toEqual([]);
});

test("examples preview and copy complete wire bytes without connecting or sending", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, { language: "en" });
  await page.goto("./#/");
  const dialog = await openTemplates(page);
  await selectTemplate(page, "Arduino sample");
  const example = dialog.getByRole("region", {
    name: en["sessionProject.title"],
  });
  await expect(
    example.getByRole("button", { name: en["sessionProject.prepareTcp"] }),
  ).toHaveCount(0);
  const wire = example.getByRole("checkbox", {
    name: en["sessionProject.wire"],
  });
  const value = (text: string) => example.getByText(text, { exact: true });
  const copyRequest = example.getByRole("button", {
    name: en["sessionProject.copyRequest"],
  });
  const copyResponse = example.getByRole("button", {
    name: en["sessionProject.copyResponse"],
  });
  await copyRequest.press("Enter");
  await expect(wire).not.toBeChecked();
  await wire.press("Space");
  await expect(value("52 45 41 44 0D 0A")).toBeVisible();
  await expect(value("33 2E 32 35 30 0D 0A")).toBeVisible();
  await expect(value("READ")).toHaveCount(0);
  await copyResponse.click();
  await wire.press("Space");
  await expect(value("READ")).toBeVisible();
  await expect(value("3.250")).toBeVisible();
  await wire.click();
  await expect(wire).toBeChecked();
  await selectTemplate(page, "AT module");
  await expect(wire).not.toBeChecked();
  await expect(value("AT+CREG?")).toBeVisible();
  await wire.click();
  await expect(value("41 54 2B 43 52 45 47 3F 0D 0A")).toBeVisible();
  const atReply =
    "41 54 2B 43 52 45 47 3F 0D 0A 2B 43 52 45 47 3A 20 30 2C 31 0D 0A 4F 4B 0D 0A";
  await expect(value(atReply)).toBeVisible();
  await copyResponse.click();
  await selectTemplate(page, "Modbus RTU register read");
  await expect(wire).toHaveCount(0);
  const modbusRequest = "01 03 00 00 00 02 C4 0B";
  await expect(value(modbusRequest)).toBeVisible();
  await copyRequest.click();
  await copyResponse.click();
  await expect
    .poll(() => page.evaluate(() => window.workbenchFixture.copiedLanInfo))
    .toEqual([
      "52 45 41 44 0D 0A",
      "33 2E 32 35 30 0D 0A",
      atReply,
      modbusRequest,
      "01 03 04 12 34 00 2A 3F 5A",
    ]);
  expect(
    await page.evaluate(() => window.workbenchFixture.connectRequests),
  ).toEqual([]);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("the three runnable examples preview and save fixed artifacts without opening or writing to a device", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1240, height: 780 });
  await seedWorkbenchFixture(page, { language: "en" });
  await page.goto("./#/");
  const dialog = await openTemplates(page);
  await selectTemplate(page, "Arduino sample");
  const example = dialog.getByRole("region", { name: "Run the example" });
  await expect(example.getByText("READ", { exact: true })).toBeVisible();
  await expect(example.getByText("3.250", { exact: true })).toBeVisible();
  await expect(
    example.getByText("node swb-example-peer.mjs arduino"),
  ).toBeVisible();
  const port = example.getByRole("textbox", { name: "Simulator port" });
  await expect(port).toHaveValue("7411");
  await expect(example.getByText(/127\.0\.0\.1:7411/)).toBeVisible();
  const copyCommand = example.getByRole("button", {
    name: en["sessionProject.copyCommand"],
  });
  for (const invalid of ["", "0", "65536", "12e3", "7411 extra"]) {
    await port.fill(invalid);
    await expect(copyCommand).toHaveCount(0);
    await expect(port).toHaveAttribute("aria-invalid", "true");
    await expect(port).toHaveAccessibleDescription(
      en["tcpConnection.invalidPort"],
    );
    await expect(example.getByText(/node swb-example-peer\.mjs/)).toHaveCount(
      0,
    );
    await expect(example.getByText(/127\.0\.0\.1:/)).toHaveCount(0);
  }
  await port.fill("06543");
  await expect(example.getByText(/127\.0\.0\.1:6543/)).toBeVisible();
  await expect(
    example.getByText("node swb-example-peer.mjs arduino 6543", {
      exact: true,
    }),
  ).toBeVisible();
  await copyCommand.click();
  await port.fill("7411");
  await expect(
    example.getByText("node swb-example-peer.mjs arduino", { exact: true }),
  ).toBeVisible();
  await copyCommand.click();
  await expect
    .poll(() => page.evaluate(() => window.workbenchFixture.copiedLanInfo))
    .toEqual([
      "node swb-example-peer.mjs arduino 6543",
      "node swb-example-peer.mjs arduino",
    ]);
  const savePeer = example.getByRole("button", { name: "Save simulator" });
  const saveSketch = example.getByRole("button", {
    name: "Save Arduino sketch",
  });
  await page.evaluate(() => {
    window.workbenchFixture.holdNextSampleProjectExport = true;
  });
  await savePeer.press("Space");
  await expect(savePeer).toBeDisabled();
  await expect(saveSketch).toBeDisabled();
  await expect(savePeer).toBeFocused();
  await savePeer.press("Space");
  await page.waitForFunction(() => {
    const cancel = window.workbenchFixture.cancelSampleProjectExport;
    if (!cancel) return false;
    cancel();
    return true;
  });
  await expect(savePeer).toBeEnabled();
  await expect(savePeer).toBeFocused();
  await expect(example.getByRole("status")).toHaveCount(0);
  // WebKit can activate a button without moving focus from the previous control.
  await saveSketch.evaluate((button: HTMLButtonElement) => button.click());
  await expect(saveSketch).toBeFocused();
  await expect(example.getByRole("status")).toHaveText("Example file saved.");
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.sampleProjectExports),
    )
    .toEqual(["peer", "arduinoSketch"]);
  await example.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("sample-project-wide.png") });
  await expect(example.getByText(/runtime\/node\//)).toBeVisible();

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    savePeer.evaluate((button) => {
      if (!(button instanceof HTMLButtonElement))
        throw new Error("Expected save button");
      const key = "__TAURI_INTERNALS__";
      const native = Object.getOwnPropertyDescriptor(window, key);
      Reflect.deleteProperty(window, key);
      try {
        button.click();
      } finally {
        if (native) Object.defineProperty(window, key, native);
      }
    }),
  ]);
  expect(download.suggestedFilename()).toBe("swb-example-peer.mjs");
  const downloaded = await download.path();
  if (!downloaded)
    throw new Error("Expected the browser to download the simulator");
  expect(readFileSync(downloaded)).toEqual(
    readFileSync(
      new URL(
        "../../resources/examples/workbench/swb-example-peer.mjs",
        import.meta.url,
      ),
    ),
  );
  await expect(example.getByRole("status")).toHaveText(
    "Example download started.",
  );
  expect(
    await page.evaluate(() => window.workbenchFixture.sampleProjectExports),
  ).toEqual(["peer", "arduinoSketch"]);

  await port.fill("65535");
  await expect(example.getByText(/127\.0\.0\.1:65535/)).toBeVisible();
  await selectTemplate(page, "AT module");
  await expect(port).toHaveValue("7411");
  await expect(example.getByText("AT+CREG?", { exact: true })).toBeVisible();
  await expect(example.getByText(/\+CREG: 0,1\s+OK/)).toBeVisible();
  await expect(example.getByText("node swb-example-peer.mjs at")).toBeVisible();
  await expect(saveSketch).toHaveCount(0);
  await expect(
    dialog.getByRole("textbox", { name: "Pending AT command (optional)" }),
  ).toBeVisible();

  await page.setViewportSize({ width: 420, height: 600 });
  await selectTemplate(page, "Modbus RTU register read");
  await expect(
    example.getByText("01 03 00 00 00 02 C4 0B", { exact: true }),
  ).toBeVisible();
  await expect(
    example.getByText("01 03 04 12 34 00 2A 3F 5A", { exact: true }),
  ).toBeVisible();
  await expect(
    example.getByText("node swb-example-peer.mjs modbus"),
  ).toBeVisible();
  expect(
    await example.evaluate(
      (element) => element.scrollWidth <= element.clientWidth + 1,
    ),
  ).toBe(true);
  await example.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("sample-project-narrow.png") });

  const workbenchActions = () =>
    page.evaluate(() => ({
      connections: window.workbenchFixture.connectRequests,
      sends: window.workbenchFixture.sentBytes,
    }));
  expect(await workbenchActions()).toEqual({ connections: [], sends: [] });
  await dialog.getByRole("button", { name: "Open with template" }).click();
  await expect.poll(workbenchActions).toMatchObject({
    connections: [
      { params: { configuration: { baudRate: "19200", parity: "even" } } },
    ],
    sends: [],
  });
});

test("the short dark Chinese example keeps the AT transfer and bundled runtime instructions readable", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 420, height: 610 });
  await seedWorkbenchFixture(page, { language: "zh", theme: "dark" });
  await page.goto("./#/");
  await expect(page.locator("html")).toHaveClass(/\bdark\b/);
  const dialog = await openTemplates(page, zhCN);
  await selectTemplate(
    page,
    zhCN["sessionTemplate.at"],
    zhCN["sessionTemplate.label"],
  );
  const open = dialog.getByRole("button", {
    name: zhCN["sessionTemplate.open"],
  });
  await expect(open).toBeInViewport({ ratio: 1 });
  await expect(open).toHaveAccessibleDescription(
    /Virtual serial.*115200.*读取等待.*写入等待.*重连间隔/,
  );
  await page.screenshot({ path: info.outputPath("template-open-zh.png") });
  const example = dialog.getByRole("region", {
    name: zhCN["sessionProject.title"],
  });
  const port = example.getByRole("textbox", {
    name: zhCN["sessionProject.port"],
  });
  await port.fill("0");
  await expect(port).toHaveAccessibleDescription(
    zhCN["tcpConnection.invalidPort"],
  );
  await port.fill("7422");
  await expect(
    example.getByText("node swb-example-peer.mjs at 7422", { exact: true }),
  ).toBeVisible();
  await expect(example.getByText(/127\.0\.0\.1:7422/)).toBeVisible();
  await expect(
    example.getByText(zhCN["sessionProject.request"], { exact: true }),
  ).toBeVisible();
  await expect(
    example.getByText(zhCN["sessionProject.crlf"]).first(),
  ).toBeVisible();
  await expect(
    example.getByText(zhCN["sessionProject.runtime"], { exact: true }),
  ).toBeVisible();
  await expect(
    example.getByRole("button", { name: zhCN["sessionProject.savePeer"] }),
  ).toBeEnabled();
  expect(
    await example.evaluate(
      (element) => element.scrollWidth <= element.clientWidth + 1,
    ),
  ).toBe(true);
  await example.scrollIntoViewIfNeeded();
  await page.screenshot({
    path: info.outputPath("sample-project-zh-dark.png"),
  });
});

test("an available Modbus slave action permits opening with the template without starting the slave", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1240, height: 800 });
  const manifest: unknown = JSON.parse(
    readFileSync(
      new URL(
        "../../packages/plugin-sdk/examples/reference-modbus-slave/manifest.json",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  if (!validateNodePackageManifest(manifest))
    throw new Error("Invalid Modbus slave manifest");
  const action = manifest.contributes.actions.find(
    (entry) =>
      entry.actionId === "swb.reference.modbus.slave.serve" &&
      entry.targetKinds.includes("session"),
  );
  if (!action) throw new Error("Missing Modbus slave action");

  await seedWorkbenchFixture(page, {
    openedConfiguration: {
      ...session().configuration,
      baudRate: "19200",
      parity: "even",
    },
    plugin: {
      sessionAction: action.actionId,
      archive: {
        reference: {
          kind: "file",
          id: "reference-modbus-slave",
          hostId: "workbench-gui-host",
        },
        name: "modbus-slave.zip",
        length: "4096",
        mime: "application/zip",
      },
      source: {
        source: "Workbench",
        keyId: "modbus-signing",
        publicKey: [
          1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20,
          21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32,
        ],
        publicKeySha256: "b".repeat(64),
        approved: true,
      },
      installation: {
        manifest,
        archiveSha256: "a".repeat(64),
        verifiedSource: {
          source: "Workbench",
          keyId: "modbus-signing",
          publicKeySha256: "b".repeat(64),
        },
        enabled: false,
        executionTrust: null,
      },
    },
  });
  await page.goto("./#/");
  const dialog = await openTemplates(page);
  await selectTemplate(page, "Modbus slave");
  const open = dialog.getByRole("button", { name: "Open with template" });
  await expect(open).toBeDisabled();
  await dialog.getByRole("link", { name: "Manage plugins" }).click();
  await expect(page).toHaveURL(/#\/plugins$/);
  await expect(
    page.getByRole("heading", { name: "Plugins", exact: true }),
  ).toBeVisible();
  await expect(dialog).toBeHidden();
  const back = page.getByRole("button", { name: "Return to Modbus slave" });
  await expect(back).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/#\/$/);
  await expect(
    dialog.getByRole("combobox", { name: "Session template", exact: true }),
  ).toHaveText("Modbus slave");
  await expect(open).toBeDisabled();
  await dialog.getByRole("link", { name: "Manage plugins" }).click();
  await page
    .getByRole("button", { name: "Install plugin", exact: true })
    .click();
  const installer = page.getByRole("dialog", { name: "Install plugin" });
  await installer.getByRole("combobox", { name: "Plugin source" }).click();
  await page.getByRole("option", { name: "Workbench", exact: true }).click();
  await installer.getByRole("button", { name: "Choose plugin file" }).click();
  await installer.getByRole("button", { name: "Install plugin" }).click();
  await page
    .getByRole("button", { name: "Trust this plugin", exact: true })
    .click();
  await page
    .getByRole("dialog", { name: "Trust this plugin" })
    .getByRole("button", { name: "Trust this plugin" })
    .click();
  await page.getByRole("button", { name: "Enable", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Enable", exact: true }),
  ).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("button", { name: /Modbus Slave.*Enabled/ }),
  ).toBeVisible();
  expect(
    await page.evaluate(() => window.workbenchFixture.pluginIntents),
  ).toMatchObject([
    {
      kind: "install",
      expectedRevision: "0",
      params: {
        source: {
          kind: "trusted",
          source: "Workbench",
          keyId: "modbus-signing",
        },
      },
    },
    {
      kind: "confirmExecutionTrust",
      expectedRevision: "1",
      params: { id: manifest.id },
    },
    {
      kind: "setEnabled",
      expectedRevision: "2",
      params: { id: manifest.id, enabled: true },
    },
  ]);
  await page.getByRole("button", { name: "Modbus slave details" }).click();
  await expect(
    page.getByRole("dialog", { name: "Modbus Slave" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await page.screenshot({
    path: info.outputPath("template-plugin-enabled.png"),
  });
  await back.click();
  await expect(page).toHaveURL(/#\/$/);
  await expect(
    dialog.getByRole("combobox", { name: "Session template", exact: true }),
  ).toHaveText("Modbus slave");
  expect(
    await page.evaluate(() => window.workbenchFixture.connectRequests),
  ).toEqual([]);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
  await expect(dialog.getByText("19200 / 8E1")).toBeVisible();
  await expect(open).toBeEnabled();
  const start = page.getByRole("button", { name: "Start slave" });
  const slavePage = dialog.getByRole("button", {
    name: en["nav.modbusSlave"],
    exact: true,
  });
  await expect(slavePage).toHaveCount(0);
  await expect(start).toHaveCount(0);
  await dialog.getByRole("button", { name: "Open with template" }).click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.connectRequests[0]?.params),
    )
    .toMatchObject({
      configuration: {
        baudRate: "19200",
        dataBits: "8",
        parity: "even",
        stopBits: "one",
        flowControl: "none",
      },
    });
  await expect(slavePage).toBeEnabled();
  await expect(start).toHaveCount(0);
  await selectTemplate(page, "AT module");
  await expect(
    dialog.getByText(
      "Close the open session before applying these line settings.",
    ),
  ).toBeVisible();
  await expect(open).toBeDisabled();
  const preview = dialog
    .getByText("Template line settings", { exact: true })
    .locator("..");
  const current = dialog
    .getByText("Current connection", { exact: true })
    .locator("..");
  await expect(
    preview.getByText("115200 / 8N1", { exact: true }),
  ).toBeVisible();
  await expect(current.getByText("19200 / 8E1", { exact: true })).toBeVisible();
  const widePreview = await preview.boundingBox();
  const wideCurrent = await current.boundingBox();
  if (!widePreview || !wideCurrent)
    throw new Error("Missing line settings bounds");
  expect(wideCurrent.y).toBe(widePreview.y);
  expect(wideCurrent.x).toBeGreaterThan(widePreview.x + widePreview.width);

  await page.setViewportSize({ width: 436, height: 650 });
  const narrowPreview = await preview.boundingBox();
  const narrowCurrent = await current.boundingBox();
  if (!narrowPreview || !narrowCurrent)
    throw new Error("Missing narrow line settings bounds");
  expect(narrowCurrent.x).toBe(narrowPreview.x);
  expect(narrowCurrent.y).toBeGreaterThanOrEqual(
    narrowPreview.y + narrowPreview.height,
  );
  await preview
    .locator("..")
    .screenshot({ path: info.outputPath("session-lines-narrow.png") });

  await selectTemplate(page, "Modbus slave");
  await expect(open).toBeDisabled();
  await slavePage.press("Enter");
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(/#\/modbus\/slave$/);
  await expect(start).toBeDisabled();
  await page.getByRole("button", { name: "Use server example" }).click();
  await expect(start).toBeEnabled();
  await start.click();
  const review = page.getByRole("dialog", {
    name: en["workbench.modbusServer.live.review"],
  });
  await expect(
    review.getByRole("button", { name: en["common.cancel"] }),
  ).toBeFocused();
  await expect(review).toContainText("Virtual serial");
  await expect(review).toContainText(
    en["workbench.modbusServer.live.serial"].replace("{unit}", "1"),
  );
  await review.screenshot({
    path: info.outputPath("template-slave-review.png"),
  });
  await page.keyboard.press("Escape");
  await expect(start).toBeFocused();
  expect(
    await page.evaluate(() => window.workbenchFixture.connectRequests),
  ).toHaveLength(1);
  expect(
    await page.evaluate(
      (id) =>
        window.workbenchFixture.invocations.filter(
          (call) => call.actionId === id,
        ),
      action.actionId,
    ),
  ).toEqual([]);
});
