/// <reference lib="dom" />
import { changeSession, writes } from "./transport.fixture";
import { quickActions } from "./quick-actions";
import { expect, test, type Locator, type Page } from "@playwright/test";
import type {
  DeviceDescriptor,
  SessionSnapshot,
  StreamItem,
} from "@serial-workbench/contracts";
import { en } from "../../src/i18n/en";
import { zhCN } from "../../src/i18n/zh-CN";
import { session } from "../../src/features/workbench/test-fixtures";
import { defaults } from "./json-fixtures";
import { rxSource, workbenchStreamItems } from "./workbench-stream.fixture";
import { seedWorkbenchFixture } from "./workbench.fixture";

test.use({ trace: "off", screenshot: "off" });

const device: DeviceDescriptor = {
  hostId: "workbench-gui-host",
  deviceId: "device",
  systemName: "COM5",
  fingerprint: {
    transport: "serial",
    evidence: "serialNumber",
    serialNumber: "TEST-ADAPTER",
    vid: 0x1a86,
    pid: 0x7523,
    topologyPath: "usb/1/5",
  },
  capabilities: session().capabilities,
};

async function openSerial(page: Page, zh = false) {
  await seedWorkbenchFixture(page, {
    language: zh ? "zh" : "en",
    theme: zh ? "dark" : "light",
    device,
    watchSessionChanges: true,
    watchDeviceDirectory: true,
    manualSendReceipts: true,
    workspace: {
      ...defaults.workspace,
      bindings: [
        {
          bindingId: "serial-binding",
          hostId: device.hostId,
          deviceId: device.deviceId,
          portName: device.systemName,
          fingerprint: device.fingerprint,
          configuration: session().configuration,
          reconnect: { enabled: true, maxDelayMs: "1000", maxAttempts: "3" },
        },
      ],
      views: [
        {
          id: "serial-view",
          bindingId: "serial-binding",
          name: "Controller",
          color: "#2266AA",
          icon: "terminal",
          pinned: false,
          receiveMode: "text",
          sendMode: "text",
        },
      ],
    },
  });
  await page.goto("./#/");
  await page
    .getByRole("button", { name: zh ? "打开 COM5" : "Open COM5" })
    .click();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const fixture = window.workbenchFixture;
        return fixture.watchingSession && fixture.rawSubscriptions.length;
      }),
    )
    .toBe(1);
  expect(
    await page.evaluate(() => window.workbenchFixture.connectRequests),
  ).toMatchObject([
    {
      deviceId: device.deviceId,
      params: {
        binding: { workspaceId: "default", bindingId: "serial-binding" },
      },
    },
  ]);
}

const disconnected: SessionSnapshot = {
  ...session(),
  state: "disconnected",
  txGate: "disconnected",
  revision: "2",
  reconnect: { state: "idle", attempts: "0" },
};
async function waitForRetry(
  page: Page,
  phase: "waiting" | "attempting" = "waiting",
  zh = false,
) {
  const words = zh ? zhCN : en;
  await changeSession(page, disconnected);
  await changeSession(page, {
    ...disconnected,
    revision: "3",
    reconnect: { state: "waiting", attempts: "0" },
  });
  const stop = page.getByRole("button", {
    name: words["workbench.reconnect.stop"],
  });
  await expect(stop).toHaveAccessibleDescription(
    words["workbench.guide.waitingReconnect"],
  );
  if (phase === "attempting") {
    await changeSession(page, {
      ...disconnected,
      revision: "4",
      reconnect: { state: "attempting", attempts: "1" },
    });
    await expect(stop).toHaveAccessibleDescription(
      words["workbench.guide.attemptingReconnect"],
    );
  }
  return stop;
}

async function openDiagnostics(page: Page) {
  await page
    .getByRole("button", { name: en["workbench.tools.more"], exact: true })
    .click();
  const name = en["workbench.tools.diagnostics"];
  await page.getByRole("menuitem", { name, exact: true }).click();
  return page.getByRole("dialog", { name, exact: true });
}

async function checkDiagnosticCode(
  page: Page,
  dialog: Locator,
  expected: string,
) {
  const details = en["workbench.diagnostics.errorCode"];
  const trigger = dialog.getByRole("button", { name: details });
  await trigger.click();
  const code = page.getByRole("textbox", { name: details });
  await expect(code).toHaveValue(expected);
  await code.press("Escape");
  await expect(code).toBeHidden();
  await expect(trigger).toBeFocused();
}

test("only the foreground window announces a shared reconnect", async ({
  page,
  context,
}) => {
  const peer = await context.newPage();
  // 无头 Chromium 会让多个页面同时持有焦点，用受控窗口事件指定前后台。
  async function activate(view: Page, focused: boolean) {
    await view.evaluate((active) => {
      Object.defineProperty(document, "hasFocus", {
        configurable: true,
        value: () => active,
      });
      window.dispatchEvent(new Event(active ? "focus" : "blur"));
    }, focused);
  }
  const status = (view: Page) =>
    view.locator(".workbench-connection").getByRole("status");
  await openSerial(page);
  await openSerial(peer);
  await activate(page, true);
  await activate(peer, false);
  const stop = await waitForRetry(page);
  const peerStop = await waitForRetry(peer);
  await expect(status(peer)).toHaveText("Waiting to retry");
  await expect(status(peer)).toHaveAttribute("aria-live", "off");
  await expect(status(page)).toHaveAttribute("aria-live", "polite");
  await activate(page, false);
  await activate(peer, true);
  await peerStop.focus();
  for (const view of [page, peer]) {
    await changeSession(view, {
      ...disconnected,
      revision: "4",
      reconnect: { state: "attempting", attempts: "1" },
    });
    await expect(status(view)).toHaveText("Reopening the port");
    expect(await writes(view)).toEqual([]);
  }
  await expect(stop).toHaveAccessibleDescription("Reopening the port");
  await expect(status(page)).toHaveAttribute("aria-live", "off");
  await expect(status(peer)).toHaveAttribute("aria-live", "polite");
  await expect(peerStop).toBeFocused();
  await peer.close();
});

test("disconnect diagnostics follow retries without opening or writing", async ({
  page,
}) => {
  await openSerial(page);
  await waitForRetry(page);
  const dialog = await openDiagnostics(page);
  const pending = dialog.getByText(
    en["workbench.diagnostics.reconnectPendingHelp"],
  );
  await expect(pending).toBeVisible();
  await changeSession(page, {
    ...disconnected,
    revision: "4",
    reconnect: {
      state: "stopped",
      attempts: "3",
      lastError: {
        code: "RECONNECT_EXHAUSTED",
        message: "private device path",
        retryable: false,
      },
    },
  });
  await expect(
    dialog.getByText(en["workbench.diagnostics.reconnectExhausted"]),
  ).toBeVisible();
  await expect(pending).toHaveCount(0);
  await expect(dialog).not.toContainText("private device path");
  await checkDiagnosticCode(page, dialog, "RECONNECT_EXHAUSTED");
  expect(
    await page.evaluate(() => window.workbenchFixture.connectRequests),
  ).toHaveLength(1);
  expect(await writes(page)).toEqual([]);
});

test("an online session reports revoked reconnect permission without reopening", async ({
  page,
}) => {
  await openSerial(page);
  await changeSession(page, {
    ...session(),
    revision: "2",
    reconnect: {
      state: "stopped",
      attempts: "0",
      lastError: {
        code: "PERMISSION_DENIED",
        message: "private reconnect detail",
        retryable: false,
      },
    },
  });
  const dialog = await openDiagnostics(page);
  await expect(
    dialog.getByText(en["workbench.diagnostics.connected"], { exact: true }),
  ).toBeVisible();
  await expect(
    dialog.getByText(en["workbench.guide.stoppedReconnect"]),
  ).toBeVisible();
  await expect(
    dialog.getByText(en["workbench.diagnostics.reconnectPermissionDenied"]),
  ).toBeVisible();
  await expect(dialog).not.toContainText(en["workbench.diagnostics.noIssues"]);
  await expect(dialog).not.toContainText("private reconnect detail");
  await expect(
    dialog.getByRole("button", { name: en["workbench.diagnostics.retryOpen"] }),
  ).toHaveCount(0);
  await checkDiagnosticCode(page, dialog, "PERMISSION_DENIED");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  expect(
    await page.evaluate(() => window.workbenchFixture.connectRequests),
  ).toHaveLength(1);
  expect(await writes(page)).toEqual([]);
});

function reopenedStream(): StreamItem[] {
  const event = { ...rxSource(), sessionEpoch: "2" };
  return [
    {
      kind: "source",
      event: {
        ...event,
        eventSeq: "1",
        kind: "lifecycle",
        payload: { state: "open" },
      },
    },
    {
      kind: "source",
      event: {
        ...event,
        eventSeq: "2",
        kind: "rx",
        payload: { bytesBase64: "UkVBRFkNCg==", byteStart: "0", byteEnd: "7" },
      },
    },
  ];
}

async function restoreSession(page: Page, previousReader: string | undefined) {
  const restored = { ...session(), sessionEpoch: "2", revision: "5" };
  await changeSession(page, restored);
  await expect
    .poll(() =>
      page.evaluate((old) => {
        const { watchingSession, rawSubscriptions } = window.workbenchFixture;
        return (
          watchingSession &&
          rawSubscriptions.length === 1 &&
          rawSubscriptions[0] !== old
        );
      }, previousReader),
    )
    .toBe(true);
  return restored;
}

test("saving the layout uses the live configuration after same-device recovery", async ({
  page,
}) => {
  await openSerial(page);
  const parameters = page.getByRole("button", {
    name: "Connection parameters",
    exact: true,
  });
  await expect(parameters).toHaveAccessibleDescription(/^115200 /);
  const previousReader = await page.evaluate(
    () => window.workbenchFixture.rawSubscriptions[0],
  );
  await waitForRetry(page, "attempting");
  const restored = await restoreSession(page, previousReader);
  const configuration = { ...restored.configuration, baudRate: "57600" };
  await changeSession(page, {
    ...restored,
    revision: "6",
    configurationRevision: "2",
    configuration,
  });
  await expect(parameters).toHaveAccessibleDescription(/^57600 /);
  await page
    .getByRole("button", { name: "Save current layout", exact: true })
    .click();
  await expect
    .poll(() =>
      page.evaluate(
        () => window.workbenchFixture.workspaceWrites.at(-1)?.bindings,
      ),
    )
    .toMatchObject([
      {
        bindingId: "serial-binding",
        deviceId: device.deviceId,
        configuration,
      },
    ]);
  expect(await writes(page)).toEqual([]);
  expect(
    await page.evaluate(() => window.workbenchFixture.connectCalls),
  ).toEqual(["device"]);
});

test("same-device recovery keeps prior traffic read-only and sends only explicit writes to the new epoch", async ({
  page,
}) => {
  await openSerial(page);
  const previousReader = await page.evaluate(
    () => window.workbenchFixture.rawSubscriptions[0],
  );
  const draft = page.getByRole("textbox", { name: "Send draft", exact: true });
  const send = page.getByRole("button", { name: "Send", exact: true });
  await draft.fill("STATUS?");
  await send.click();
  const first = ["session", "1", "U1RBVFVTPw=="];
  await expect.poll(() => writes(page)).toEqual([first]);
  const gap = {
    kind: "reader_gap",
    gap: {
      hostId: device.hostId,
      instanceEpoch: "1",
      sessionId: "session",
      sessionEpoch: "1",
      reason: "reader_overflow",
      missingEventRange: { start: "4", end: "5" },
      missingByteRanges: [],
    },
  } satisfies StreamItem;
  expect(
    await page.evaluate<number, unknown[]>(
      (items) => window.workbenchFixture.emitRaw(items),
      [...workbenchStreamItems(), gap],
    ),
  ).toBe(1);
  const log = page.getByRole("log");
  await expect(log).toContainText("OK");
  const late = {
    kind: "source",
    event: {
      ...rxSource(),
      kind: "rx",
      eventSeq: "5",
      payload: { bytesBase64: "TEFURQ==", byteStart: "4", byteEnd: "8" },
    },
  } satisfies StreamItem;
  expect(
    await page.evaluate<number, unknown[]>(
      (items) =>
        window.workbenchFixture.emitRaw(items, "session", undefined, true),
      [late],
    ),
  ).toBe(1);
  await waitForRetry(page, "attempting");
  await expect(send).toBeDisabled();
  await expect(log).toContainText("OK");
  const before = await page.evaluate(
    () => window.workbenchFixture.queryInputs.length,
  );
  const restored = await restoreSession(page, previousReader);
  const recovery = await page.evaluate(
    (offset) =>
      window.workbenchFixture.queryInputs
        .slice(offset)
        .filter(({ actionId }) =>
          [
            "state.scopes",
            "state.snapshot",
            "state.subscribe",
            "stream.cursor",
            "stream.subscribe",
          ].includes(actionId),
        )
        .map(({ actionId, target, params }) => ({
          actionId,
          epoch: target.sessionEpoch,
          after: params.after,
        })),
    before,
  );
  expect(recovery[0]?.actionId).toBe("state.scopes");
  expect(
    recovery.filter(({ actionId }) => actionId.startsWith("state.")),
  ).toMatchObject([
    { actionId: "state.scopes" },
    { actionId: "state.snapshot", epoch: "2" },
    { actionId: "state.subscribe", epoch: "2", after: { position: "5" } },
  ]);
  expect(
    recovery.filter(({ actionId }) => actionId.startsWith("stream.")),
  ).toMatchObject([
    { actionId: "stream.cursor", epoch: "2" },
    { actionId: "stream.subscribe", epoch: "2", after: { position: "0" } },
  ]);
  await changeSession(page, {
    ...restored,
    revision: "6",
    reconnect: { state: "idle", attempts: "0" },
  });
  await page.evaluate(() => window.workbenchFixture.releaseRawBatch!());
  expect(
    await page.evaluate<number, unknown[]>(
      (items) => window.workbenchFixture.emitRaw(items),
      reopenedStream(),
    ),
  ).toBe(1);
  await expect(log).toContainText("READY");
  await expect(log).not.toContainText(/OK|LATE/);
  const history = page.getByRole("button", {
    name: "History before disconnect",
  });
  await history.click();
  const dialog = page.getByRole("dialog", {
    name: /History before disconnect.*Read only/,
  });
  await expect(dialog.getByRole("log")).toContainText("OK");
  await expect(dialog.getByRole("log")).not.toContainText(/READY|LATE/);
  await expect(
    dialog.getByRole("log").locator('[data-direction="gap"]'),
  ).toContainText("Missing source events [4, 5) · Byte range 0 B");
  await expect(
    dialog.getByRole("button", { name: "Send", exact: true }),
  ).toHaveCount(0);
  const exportRx = dialog.getByRole("button", {
    name: "Export previous RX",
    exact: true,
  });
  await expect(exportRx).toBeEnabled();
  await dialog.screenshot({ path: test.info().outputPath("previous-rx.png") });
  await exportRx.focus();
  await page.keyboard.down("Enter");
  const savedFiles = () =>
    page.evaluate(() => window.workbenchFixture.savedTextExports);
  await expect.poll(savedFiles).toHaveLength(1);
  await expect(dialog.getByText("Saved", { exact: true })).toBeVisible();
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(exportRx).toBeFocused();
  const originalSize = page.viewportSize();
  await page.setViewportSize({ width: 420, height: 600 });
  await expect(exportRx).toBeInViewport();
  await expect
    .poll(() =>
      dialog.evaluate((element) => element.scrollWidth - element.clientWidth),
    )
    .toBeLessThanOrEqual(1);
  await dialog.screenshot({
    path: test.info().outputPath("previous-rx-saved.png"),
  });
  if (originalSize) await page.setViewportSize(originalSize);
  const file = (await savedFiles())[0]!;
  expect(file.name).toBe("previous-rx.json");
  expect(JSON.parse(file.content)).toEqual({
    schemaVersion: 1,
    sessionEpoch: "1",
    trimmed: false,
    items: [{ kind: "source", event: rxSource() }, gap],
  });
  await expect(exportRx).toBeEnabled();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(history).toBeFocused();
  expect(await savedFiles()).toHaveLength(1);
  expect(await writes(page)).toEqual([first]);
  expect(
    await page.evaluate(() => window.workbenchFixture.connectCalls),
  ).toEqual(["device"]);
  await draft.fill("B");
  await send.click();
  await expect
    .poll(() => writes(page))
    .toEqual([first, ["session", "2", "Qg=="]]);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual([
    first[2],
    "Qg==",
  ]);
  await page.getByRole("button", { name: "Freeze", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Resume", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(log).toContainText("READY");
  await history.click();
  await expect(dialog).toBeVisible();
  expect(
    await page.evaluate(() => {
      const fixture = window.workbenchFixture;
      fixture.deniedRawSessions.push("session");
      return fixture.endRaw(
        { code: "PERMISSION_DENIED", message: "Revoked", retryable: false },
        "session",
      );
    }),
  ).toBe(1);
  await expect(dialog).toBeHidden();
  await expect(history).toHaveCount(0);
  await expect(log).toBeVisible();
  await expect(log).not.toContainText(/OK|LATE|READY/);
  await expect(
    page.getByRole("button", { name: "Freeze", exact: true }),
  ).toBeVisible();
  const opens = () => page.evaluate(() => window.workbenchFixture.connectCalls);
  const beforeRestore = await opens();
  await quickActions(page)(
    "Focus: Workspace menu · Restore connection access COM5",
  );
  await expect(
    page.getByRole("button", { name: "Workspace menu" }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  expect(await opens()).toEqual(beforeRestore);
  await expect(
    page.getByRole("menuitem", { name: "Restore connection access" }),
  ).toBeVisible();
  expect(await writes(page)).toEqual([first, ["session", "2", "Qg=="]]);
});

const closeTargets = (page: Page) =>
  page.evaluate(() =>
    window.workbenchFixture.invocations
      .filter((call) => call.actionId === "session.close")
      .map((call) => call.target),
  );

for (const input of ["Space", "pointer"] as const) {
  test(`recovery between press and release cannot close the new epoch (${input})`, async ({
    page,
  }, info) => {
    const zh = input === "pointer";
    const words = zh ? zhCN : en;
    await openSerial(page, zh);
    const reader = await page.evaluate(
      () => window.workbenchFixture.rawSubscriptions[0],
    );
    const draft = page.getByRole("textbox", {
      name: words["workbench.draft"],
      exact: true,
    });
    await draft.fill("NOT SENT");
    const stop = await waitForRetry(page, "waiting", zh);
    if (zh) await page.setViewportSize({ width: 450, height: 560 });
    if (zh) await stop.focus();
    else await quickActions(page)("Focus: Stop reconnecting COM5");
    await expect(stop).toBeFocused();
    const status = page.locator(".workbench-connection").getByRole("status");
    await expect(status).toHaveText(words["workbench.guide.waitingReconnect"]);
    await expect(status).toBeInViewport({ ratio: 1 });
    const buttonBefore = await stop.boundingBox();
    await changeSession(page, {
      ...disconnected,
      revision: "4",
      reconnect: { state: "attempting", attempts: "1" },
    });
    await expect(stop).toHaveAccessibleDescription(
      words["workbench.guide.attemptingReconnect"],
    );
    await expect(stop).toBeFocused();
    await expect(status).toHaveText(
      words["workbench.guide.attemptingReconnect"],
    );
    await expect(status).toBeInViewport({ ratio: 1 });
    await expect(page.locator(".workbench-reconnect-status")).toContainText(
      words["workbench.guide.attemptCount"] + " 1",
    );
    expect(await stop.boundingBox()).toEqual(buttonBefore);
    await page.screenshot({ path: info.outputPath("attempt.png") });
    if (input === "Space") await page.keyboard.down("Space");
    else {
      await stop.hover();
      await page.mouse.down();
    }
    try {
      await restoreSession(page, reader);
      await expect(
        page.getByRole("button", {
          name: words["workbench.closeSession"],
          exact: true,
        }),
      ).toBeEnabled();
      await expect(status).toHaveCount(0);
      await page.screenshot({ path: info.outputPath("recovered.png") });
    } finally {
      if (input === "Space") await page.keyboard.up("Space");
      else await page.mouse.up();
    }
    await expect(page.locator(".workbench-device-select")).toBeFocused();
    await expect(
      page.getByRole("button", {
        name: words["workbench.closeSession"],
        exact: true,
      }),
    ).toBeEnabled();
    expect(await closeTargets(page)).toEqual([]);
    await expect(draft).toHaveValue("NOT SENT");
    expect(await writes(page)).toEqual([]);
    expect(
      await page.evaluate(() => window.workbenchFixture.connectCalls),
    ).toEqual(["device"]);
  });
}

test("reconnect phase changes do not take focus from an edited draft", async ({
  page,
}) => {
  await openSerial(page);
  const reader = await page.evaluate(
    () => window.workbenchFixture.rawSubscriptions[0],
  );
  await waitForRetry(page);
  const draft = page.getByRole("textbox", { name: "Send draft", exact: true });
  await draft.fill("KEEP");
  await restoreSession(page, reader);
  await expect(draft).toBeFocused();
  await expect(draft).toHaveValue("KEEP");
  expect(await closeTargets(page)).toEqual([]);
  expect(await writes(page)).toEqual([]);
});

for (const zh of [true, false]) {
  test(`port lookup finds the reconnect focus command without executing it (${zh ? "zh" : "en"})`, async ({
    page,
  }, info) => {
    const words = zh ? zhCN : en;
    await openSerial(page, zh);
    const stop = await waitForRetry(page, "waiting", zh);
    await page.setViewportSize({ width: zh ? 360 : 740, height: 590 });
    if (!zh) {
      // 同一块板换号后选择器能识别新端口，停止按钮仍然针对原会话。
      const moved = { ...device, deviceId: "new-id", systemName: "COM9" };
      expect(
        await page.evaluate(
          (moved) => window.workbenchFixture.publishDeviceDirectory([moved]),
          moved,
        ),
      ).toBe(1);
      await expect(page.locator(".workbench-device-select")).toHaveText("COM9");
      await expect(stop).toBeEnabled();
      const bar = page.locator(".workbench-reconnect-status");
      await page.screenshot({ path: info.outputPath("moved-en.png") });
      await expect(bar).toContainText("Original port COM5");
      await expect(bar).not.toContainText("COM9");
    }
    const action = words["workbench.reconnect.stop"];
    const draft = page.getByRole("textbox", {
      name: words["workbench.draft"],
      exact: true,
    });
    await draft.fill("KEEP");
    await page.keyboard.press("Control+k");
    const palette = page
      .getByRole("dialog")
      .filter({ has: page.getByRole("combobox") });
    const input = palette.getByRole("combobox");
    await expect(input).toBeFocused();
    const item = palette.getByRole("option").filter({ hasText: action });
    if (!zh) {
      await input.fill("COM9");
      await expect(item).toHaveCount(0);
    }
    await input.fill(device.systemName);
    await expect(item).toContainText(device.systemName);
    await page.screenshot({
      path: info.outputPath("lookup-" + (zh ? "zh" : "en") + ".png"),
    });
    await expect(item).toBeInViewport();
    await input.fill(action + " " + device.systemName);
    await expect(item).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Enter");
    await expect(palette).toBeHidden();
    await expect(stop).toBeFocused();
    await expect(draft).toHaveValue("KEEP");
    expect(await closeTargets(page)).toEqual([]);
    expect(await writes(page)).toEqual([]);
    expect(
      await page.evaluate(() => window.workbenchFixture.connectCalls),
    ).toEqual([device.deviceId]);
    if (!zh) {
      await page.keyboard.press("Enter");
      await expect
        .poll(() => closeTargets(page))
        .toMatchObject([{ sessionId: "session", sessionEpoch: "1" }]);
      await page.evaluate(() => window.workbenchFixture.finishSessionClose!());
      await expect(stop).toHaveCount(0);
      await expect(draft).toHaveValue("KEEP");
      expect(await writes(page)).toEqual([]);
      expect(
        await page.evaluate(() => window.workbenchFixture.connectCalls),
      ).toEqual([device.deviceId]);
    }
  });
}

for (const phase of ["waiting", "attempting"] as const) {
  test(`stopping reconnect while ${phase} closes the original epoch once and never writes`, async ({
    page,
  }) => {
    await openSerial(page);
    const stop = await waitForRetry(page, phase);
    await quickActions(page)("Focus: Stop reconnecting COM5");
    await expect(stop).toBeFocused();
    expect(
      await page.evaluate(() =>
        window.workbenchFixture.invocations.filter(
          ({ actionId }) => actionId === "session.close",
        ),
      ),
    ).toEqual([]);
    const chooser = page.locator(".workbench-device-select");
    const draft = page.getByRole("textbox", {
      name: "Send draft",
      exact: true,
    });
    if (phase === "waiting") await page.keyboard.down("Enter");
    else await stop.click();
    const stopping = page.getByRole("button", { name: "Stopping reconnect" });
    await expect(stopping).toBeDisabled();
    await expect(stopping).toHaveAttribute("aria-busy", "true");
    await page.screenshot({
      path: test.info().outputPath("stop-" + phase + ".png"),
    });
    await expect(
      page.locator(".workbench-connection").getByRole("status"),
    ).toHaveText("Stopping reconnect");
    await expect(chooser).toBeFocused();
    if (phase === "waiting") {
      await page.keyboard.down("Enter");
      await page.keyboard.up("Enter");
      await expect(chooser).toHaveAttribute("aria-expanded", "false");
    } else {
      await draft.fill("KEEP");
    }
    await expect
      .poll(() =>
        page.evaluate(() => !!window.workbenchFixture.finishSessionClose),
      )
      .toBe(true);
    await page.evaluate(() => window.workbenchFixture.finishSessionClose!());
    await expect(page.getByRole("button", { name: "Open COM5" })).toBeEnabled();
    await expect(stop).toHaveCount(0);
    await expect(phase === "waiting" ? chooser : draft).toBeFocused();
    if (phase === "attempting") await expect(draft).toHaveValue("KEEP");
    expect(
      await page.evaluate(() =>
        window.workbenchFixture.invocations
          .filter(({ actionId }) => actionId === "session.close")
          .map(({ target }) => target),
      ),
    ).toMatchObject([{ sessionId: "session", sessionEpoch: "1" }]);
    expect(await writes(page)).toEqual([]);
    expect(
      await page.evaluate(() => window.workbenchFixture.connectCalls),
    ).toEqual(["device"]);
  });
}

async function requireBindingReview(page: Page) {
  await openSerial(page);
  const previousReader = await page.evaluate(
    () => window.workbenchFixture.rawSubscriptions[0],
  );
  await waitForRetry(page);
  const duplicate = {
    ...device,
    deviceId: "duplicate",
    systemName: "COM9",
    fingerprint: { ...device.fingerprint, topologyPath: "usb/1/9" },
  };
  expect(
    await page.evaluate(
      (devices) => window.workbenchFixture.publishDeviceDirectory(devices),
      [device, duplicate],
    ),
  ).toBe(1);
  await changeSession(page, {
    ...disconnected,
    revision: "4",
    reconnect: {
      state: "requires_rebind",
      attempts: "0",
      lastError: {
        code: "REQUIRES_REBIND",
        message: "Ambiguous identity",
        retryable: false,
      },
    },
  });
  return previousReader;
}

async function saveOriginalBinding(page: Page) {
  const dialog = page.getByRole("dialog", { name: "Devices", exact: true });
  const save = dialog.getByRole("button", { name: /^Save binding/ });
  await expect(save).toBeDisabled();
  await dialog
    .getByRole("region", { name: "New device" })
    .getByRole("combobox")
    .click();
  await page
    .getByRole("option", { name: "COM5 · TEST-ADAPTER", exact: true })
    .click();
  expect(
    await page.evaluate(() => window.workbenchFixture.connectCalls),
  ).toEqual([device.deviceId]);
  expect(await writes(page)).toEqual([]);
  await save.click();
  await expect
    .poll(() => page.evaluate(() => window.workbenchFixture.workspaceWrites))
    .toMatchObject([
      {
        bindings: [
          {
            bindingId: "serial-binding",
            deviceId: device.deviceId,
            fingerprint: device.fingerprint,
            portName: "COM5",
          },
        ],
      },
    ]);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
}

test("duplicate serial numbers keep TX disconnected until a matching binding is explicitly confirmed", async ({
  page,
}) => {
  await requireBindingReview(page);
  async function checkStartup(needsReview: boolean) {
    await page.getByRole("button", { name: "Workspace", exact: true }).click();
    const workspace = page.getByRole("dialog", {
      name: "Workspace",
      exact: true,
    });
    const name = "Connections & scripts";
    await workspace.getByRole("button", { name }).click();
    const panel = page.getByRole("dialog", { name });
    const connect = panel.getByRole("button", { name: "Connect Controller" });
    if (needsReview) await expect(connect).toBeDisabled();
    else await expect(connect).toBeEnabled();
    await expect(connect).toHaveAccessibleDescription(
      needsReview ? "COM5 · Device identity needs confirmation" : "COM5",
    );
    expect(
      await panel.evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
    ).toBe(true);
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    await page.keyboard.press("Escape");
    await expect(workspace).toBeHidden();
  }
  const review = page.getByRole("button", {
    name: en["workbench.reconnect.reviewDevice"],
  });
  const open = page.getByRole("button", { name: "Open COM5" });
  const send = page.getByRole("button", { name: "Send", exact: true });
  await expect(review).toHaveAccessibleDescription(
    "Device identity needs confirmation",
  );
  await expect(open).toHaveCount(0);
  await page
    .getByRole("textbox", { name: "Send draft", exact: true })
    .fill("B");
  await expect(send).toBeDisabled();
  await checkStartup(true);
  await quickActions(page)(
    "Focus: " + en["workbench.reconnect.reviewDevice"] + " COM5",
  );
  await expect(review).toBeFocused();
  await page.keyboard.press("Enter");
  const devices = page.getByRole("dialog", { name: "Devices", exact: true });
  await expect(devices).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(review).toBeFocused();
  await page.keyboard.press("Enter");
  await saveOriginalBinding(page);
  await expect(open).toBeEnabled();
  await expect(page.locator(".workbench-device-select")).toBeFocused();
  await checkStartup(false);
  await expect(send).toBeDisabled();
  expect(await writes(page)).toEqual([]);
  expect(
    await page.evaluate(() => window.workbenchFixture.connectCalls),
  ).toEqual(["device"]);
});

test("disconnection diagnostics review the binding without opening or sending the draft", async ({
  page,
}) => {
  const reader = await requireBindingReview(page);
  const draft = page.getByRole("textbox", { name: "Send draft", exact: true });
  const send = page.getByRole("button", { name: "Send", exact: true });
  const open = page.getByRole("button", { name: "Open COM5" });
  await draft.fill("UNSENT");
  await expect(send).toBeDisabled();

  const guide = await openDiagnostics(page);
  await guide
    .getByRole("combobox", { name: en["workbench.guide.check"] })
    .click();
  await page
    .getByRole("option", {
      name: en["workbench.guide.disconnectProblem"],
      exact: true,
    })
    .click();
  await expect(guide.getByText("COM5", { exact: true })).toBeVisible();
  await expect(
    guide.getByText(en["workbench.guide.rebindRequired"]),
  ).toBeVisible();
  await expect(
    guide
      .getByText(en["workbench.guide.attemptCount"])
      .locator("..")
      .locator("dd"),
  ).toHaveText("0");
  await expect(guide).not.toContainText("Ambiguous identity");

  await expect(
    guide.getByText(en["workbench.guide.reviewBindingHelp"]),
  ).toBeVisible();
  await expect(
    guide.getByRole("button", {
      name: en["workbench.tools.open"],
      exact: true,
    }),
  ).toHaveCount(0);
  await page.screenshot({
    path: test.info().outputPath("disconnect-review.png"),
  });
  const review = guide.getByRole("button", {
    name: en["workbench.reconnect.reviewDevice"],
    exact: true,
  });
  const codeLabel = en["workbench.diagnostics.errorCode"];
  const details = guide.getByRole("button", { name: codeLabel });
  await details.focus();
  await page.keyboard.down("Enter");
  try {
    const code = page.getByRole("textbox", { name: codeLabel });
    await expect(code).toHaveValue("REQUIRES_REBIND");
    await code.press("Escape");
    await expect(details).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(review).toBeFocused();
    await page.keyboard.down("Enter");
    await expect(review).toBeFocused({ timeout: 1400 });
  } finally {
    await page.keyboard.up("Enter");
  }
  await review.press("Enter");
  await expect(guide).toBeHidden();
  await saveOriginalBinding(page);
  await expect(open).toBeEnabled();
  await expect(draft).toHaveValue("UNSENT");
  await expect(send).toBeDisabled();
  const connections = () =>
    page.evaluate(() => window.workbenchFixture.connectCalls);
  expect(await connections()).toEqual([device.deviceId]);
  expect(await writes(page)).toEqual([]);

  await open.click();
  await expect.poll(connections).toEqual([device.deviceId, device.deviceId]);
  await restoreSession(page, reader);
  await expect(draft).toHaveValue("UNSENT");
  await expect(send).toBeEnabled();
  expect(await connections()).toEqual([device.deviceId, device.deviceId]);
  expect(await writes(page)).toEqual([]);
});
