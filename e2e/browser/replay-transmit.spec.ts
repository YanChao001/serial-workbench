import { auditAccessibility } from "./accessibility";
import { en } from "../../src/i18n/en";
import { zhCN } from "../../src/i18n/zh-CN";
import { repeatEnterAfterTab } from "./keyboard";
import { releaseAfterChange } from "./schedule-activation";
import { pasteLines } from "./automation-hex";
import { expect, test, type Page } from "@playwright/test";
import { operation, session } from "../../src/features/workbench/test-fixtures";
import { holdNextFile, seedWorkbenchFixture } from "./workbench.fixture";

async function openTransmit(page: Page) {
  await page.setViewportSize({ width: 420, height: 660 });
  await seedWorkbenchFixture(page, {
    sidebarCollapsed: true,
    watchSessionChanges: true,
  });
  await page.goto("./#/");
  await expect(page.locator(".workbench")).toBeVisible();
  await page
    .getByRole("button", { name: "Open Virtual serial", exact: true })
    .click();
  await expect(
    page.getByRole("tab", { name: "Virtual serial", exact: true }),
  ).toBeVisible();
  await page.evaluate(
    ({ configurationJson, operationJson }) => {
      const native: unknown = Reflect.get(window, "__TAURI_INTERNALS__");
      const object = (value: unknown): value is Record<string, unknown> =>
        typeof value === "object" && value !== null;
      if (!object(native) || typeof native.invoke !== "function")
        throw new Error("Missing native workbench bridge");
      const invoke = native.invoke;
      const open: unknown = JSON.parse(operationJson);
      const configuration: unknown = JSON.parse(configurationJson);
      if (!object(open) || !object(configuration))
        throw new Error("Missing replay transmission fixture");
      const fixture = {
        previews: [] as unknown[],
        transmissions: [] as unknown[],
        allowed: true,
        readAllowed: true,
        cancelPicker: false,
        holdPreview: false,
        releasePreview: undefined as (() => void) | undefined,
        rejectTransmit: false,
        oldRevision: false,
      };
      Reflect.set(window, "transmitReplayFixture", fixture);
      const source = {
        hostId: "workbench-gui-host",
        kind: "file",
        id: "recorded-source",
        revision: "1",
      };
      const digest = "a".repeat(64);
      Reflect.set(
        native,
        "invoke",
        async (command: string, args: Record<string, unknown> = {}) => {
          if (
            command === "choose_file_resource" &&
            args.role === "capturePeerSource"
          ) {
            if (window.workbenchFixture.holdFile)
              return window.workbenchFixture.holdFile();
            return fixture.cancelPicker
              ? null
              : {
                  reference: source,
                  name: "controller.swbc",
                  length: "1024",
                  mime: "application/octet-stream",
                };
          }
          const rpc = args.request;
          if (command === "host_request" && object(rpc) && object(rpc.params)) {
            const call = rpc.params;
            const target = call.target;
            const params = call.params;
            if (rpc.method === "action.query" && object(target)) {
              if (
                call.actionId === "replay.transmit.preview" &&
                object(params)
              ) {
                fixture.previews.push({ target, params });
                const held = fixture.holdPreview;
                const revision = window.workbenchFixture.manualSendRevision;
                if (held) {
                  fixture.holdPreview = false;
                  await new Promise<void>((done) => {
                    fixture.releasePreview = () => {
                      fixture.releasePreview = undefined;
                      done();
                    };
                  });
                }
                return {
                  ok: true,
                  result: {
                    kind: "replay_transmit_preview",
                    value: {
                      captureRef: source,
                      target,
                      targetRevision: fixture.oldRevision ? "91" : revision,
                      configuration,
                      direction: "tx",
                      bytesPerSecond: params.bytesPerSecond,
                      bytesBase64: held ? "3q2+" : "AQID",
                      spans: [
                        {
                          recordOrdinal: "4",
                          outputOffset: "0",
                          source: {
                            hostId: "recording-host",
                            sessionId: "recorded-session",
                            sessionEpoch: "1",
                            eventStart: "2",
                            eventEnd: "3",
                            byteStart: "0",
                            byteEnd: "3",
                            direction: "tx",
                          },
                        },
                      ],
                      previewDigest: digest,
                    },
                  },
                };
              }
              if (
                call.actionId === "action.check" &&
                object(params) &&
                (params.actionId === "replay.transmit" ||
                  params.actionId === "replay.transmit.preview")
              )
                return {
                  ok: true,
                  result: {
                    kind: "action_check",
                    value: {
                      actionId: params.actionId,
                      target,
                      allowed:
                        params.actionId === "replay.transmit"
                          ? fixture.allowed
                          : fixture.readAllowed,
                    },
                  },
                };
            }
            if (
              rpc.method === "action.invoke" &&
              call.actionId === "replay.transmit" &&
              object(target)
            ) {
              fixture.transmissions.push({
                target,
                params,
                revision: call.expectedRevision,
                mode: call.executionMode,
              });
              if (fixture.rejectTransmit)
                return {
                  ok: false,
                  error: {
                    code: "PERMISSION_DENIED",
                    message: "Transmission refused",
                    retryable: false,
                  },
                };
              const operationId = crypto.randomUUID();
              return {
                ok: true,
                result: {
                  operation: {
                    ...open,
                    operationId,
                    rootOperationId: operationId,
                    requestId: call.requestId,
                    actorId: call.actorId,
                    executionHostId: call.hostId,
                    actionId: "replay.transmit",
                    target,
                    executionMode: "independent",
                    owner: { kind: "host", id: call.hostId },
                    state: "succeeded",
                    revealTarget: { pageId: "workbench", sessionId: target.id },
                    result: {
                      kind: "file_transfer",
                      value: {
                        requested: "3",
                        accepted: "3",
                        unknown: "0",
                        peerAcknowledged: false,
                        receiptsRef: {
                          hostId: call.hostId,
                          kind: "transfer_receipts",
                          id: operationId,
                          revision: "1",
                        },
                      },
                    },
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
      configurationJson: JSON.stringify(session().configuration),
      operationJson: JSON.stringify(operation(crypto.randomUUID())),
    },
  );

  await page
    .getByRole("button", { name: "Workspace menu", exact: true })
    .click();
  await expect(
    page.getByRole("menuitem", { name: "Open replay", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("menuitem", { name: "Simulate recorded peer", exact: true }),
  ).toBeVisible();
  await page.getByRole("menuitem", { name: "Transmit recorded TX" }).click();
  const tool = page.getByRole("dialog", { name: "Transmit recorded TX" });
  const send = tool.getByRole("button", { name: "Confirm and transmit" });
  const preview = tool.getByRole("button", { name: "Generate preview" });
  await expect(send).toBeDisabled();
  const recording = tool.getByRole("textbox", { name: "Recording" });
  const picker = tool.locator(".workbench-file-selection");
  const browse = tool.getByRole("button", { name: "Choose recording" });
  const destination = tool.getByRole("combobox", { name: "Writable session" });
  const rate = tool.getByRole("textbox", { name: "Speed (bytes/s)" });

  return { tool, recording, picker, browse, destination, rate, preview, send };
}
async function chooseTarget(page: Page) {
  const ui = await openTransmit(page);
  await ui.browse.click();
  await ui.destination.click();
  await page.getByRole("option").filter({ hasText: "115200" }).first().click();
  return ui;
}
async function counts(page: Page) {
  return page.evaluate(() => {
    const fixture = Reflect.get(window, "transmitReplayFixture");
    return [
      Reflect.get(fixture, "previews").length,
      Reflect.get(fixture, "transmissions").length,
    ];
  });
}
function holdRecording(page: Page) {
  return holdNextFile(page, {
    reference: {
      hostId: "workbench-gui-host",
      kind: "file",
      id: "other",
      revision: "1",
    },
    name: "late.swbc",
    length: "8",
    mime: "application/octet-stream",
  });
}
for (const language of ["zh", "en"] as const) {
  test(`transmit destination with no writable stream explains how to start (${language})`, async ({
    page,
  }, info) => {
    const t = language === "en" ? en : zhCN;
    await page.setViewportSize({ width: 420, height: 660 });
    await seedWorkbenchFixture(page, {
      language,
      theme: language === "en" ? "light" : "dark",
      sidebarCollapsed: true,
    });
    await page.goto("./#/");
    await page
      .getByRole("button", { name: t["workbench.tools.more"], exact: true })
      .click();
    const title = t["workbench.replayTransmit.title"];
    await page.getByRole("menuitem", { name: title, exact: true }).click();
    const dialog = page.getByRole("dialog", { name: title });
    const destination = dialog.getByRole("combobox", {
      name: t["workbench.replayTransmit.target"],
    });
    await expect(destination).toBeVisible();
    await page.screenshot({
      path: info.outputPath("tx-empty.png"),
      animations: "disabled",
    });
    await expect(destination).toBeDisabled();
    await expect(destination).toHaveText(
      t["workbench.replayTransmit.noTargets"],
    );
    await expect(destination).toHaveAccessibleDescription(
      t["workbench.replayTransmit.openStream"],
    );
    await destination.focus();
    await page.keyboard.press("ArrowDown");
    await expect(page.getByRole("listbox")).toHaveCount(0);
    await expect(destination).toBeFocused();
    await auditAccessibility(page, info, "replay-no-target");
    const browse = dialog.getByRole("button", {
      name: t["workbench.replayTransmit.pick"],
    });
    await expect(browse).toBeEnabled();
    const hold = await holdRecording(page);
    await browse.press("Enter");
    await hold.started();
    const stop = dialog.getByRole("button", {
      name: t["workbench.stopWaiting"],
    });
    await expect(stop).toHaveAccessibleDescription(
      t["workbench.replayTransmit.picking"],
    );
    await dialog.screenshot({ path: info.outputPath("tx-empty-choosing.png") });
    await stop.press("Space");
    await expect(browse).toBeFocused();
    await hold.release();
    await expect(
      dialog.getByText(t["workbench.fileWaitStopped"]),
    ).toBeVisible();
    await expect(
      dialog.getByRole("textbox", {
        name: t["workbench.replayTransmit.source"],
      }),
    ).toHaveValue("");
    await dialog.screenshot({ path: info.outputPath("tx-empty-stopped.png") });
    await expect(
      dialog.getByRole("button", {
        name: t["workbench.replayTransmit.preview"],
      }),
    ).toBeDisabled();
    await expect(
      dialog.getByRole("button", { name: t["workbench.replayTransmit.send"] }),
    ).toBeDisabled();
    expect(
      await page.evaluate(() => window.workbenchFixture.connectCalls),
    ).toEqual([]);
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });
}

async function publishTarget(page: Page, readOnly: boolean, revision: string) {
  await expect
    .poll(() => page.evaluate(() => window.workbenchFixture.watchingSession))
    .toBeTruthy();
  expect(
    await page.evaluate(
      (value) =>
        window.workbenchFixture.publishSession(
          JSON.parse(value) as ReturnType<typeof session>,
        ),
      JSON.stringify({ ...session(), readOnly, revision }),
    ),
  ).toBe(1);
}
async function deferPreview(page: Page) {
  await page.evaluate(() =>
    Reflect.set(
      Reflect.get(window, "transmitReplayFixture"),
      "holdPreview",
      true,
    ),
  );
  return async () =>
    page.evaluate(() => {
      const release: unknown = Reflect.get(
        Reflect.get(window, "transmitReplayFixture"),
        "releasePreview",
      );
      if (typeof release !== "function")
        throw Error("Expected a pending preview");
      release();
    });
}
test("pending replay preview releases inputs when the destination becomes read-only", async ({
  page,
}, info) => {
  const { tool, preview, send, rate, destination, recording } =
    await chooseTarget(page);
  const release = await deferPreview(page);
  await preview.press("Enter");
  await expect.poll(() => counts(page)).toEqual([1, 0]);
  await publishTarget(page, true, "2");
  await expect(
    tool.getByText(en["workbench.replayTransmit.openStream"]),
  ).toBeVisible();
  await expect(rate).toBeEnabled();
  await expect(destination).toBeFocused();
  await tool.screenshot({ path: info.outputPath("preview-lost.png") });
  await expect(send).toBeDisabled();
  await publishTarget(page, false, "3");
  await expect(destination).toBeEnabled();
  await expect(preview).toBeDisabled();
  await destination.press("Enter");
  await page
    .getByRole("option")
    .filter({ hasText: "115200" })
    .first()
    .press("Enter");
  await expect(send).toBeDisabled();
  await expect(recording).toHaveValue("controller.swbc");
  await preview.click();
  await expect(send).toBeEnabled();
  await release();
  await expect(tool.getByText("01 02 03", { exact: true })).toBeVisible();
  await expect(tool.getByText("DE AD BE")).toHaveCount(0);
  await expect(send).toBeEnabled();
  expect(await counts(page)).toEqual([2, 0]);
});
test("pending replay file and preview waits can be stopped without confirmation", async ({
  page,
}, info) => {
  const { tool, preview, send, browse, recording } = await chooseTarget(page);
  const stop = tool.getByRole("button", { name: en["workbench.stopWaiting"] });
  await preview.click();
  await expect(send).toBeEnabled();
  const hold = await holdRecording(page);
  await browse.press("Enter");
  await hold.started();
  await expect(send).toBeDisabled();
  await tool.screenshot({ path: info.outputPath("replay-choosing.png") });
  await expect(stop).toBeVisible();
  await expect(browse).toBeFocused();
  await stop.press("Space");
  await expect(browse).toBeFocused();
  await expect(send).toBeDisabled();
  const release = await deferPreview(page);
  await preview.press("Enter");
  await expect.poll(() => counts(page)).toEqual([2, 0]);
  await preview.press("Enter");
  await hold.release();
  await expect(recording).toHaveValue("controller.swbc");
  await expect(stop).toBeVisible();
  await tool.screenshot({ path: info.outputPath("replay-preparing.png") });
  await stop.press("Space");
  await expect(preview).toBeFocused();
  await expect(send).toBeDisabled();
  await release();
  await tool.screenshot({ path: info.outputPath("replay-stopped.png") });
  await expect(tool.getByText("DE AD BE")).toHaveCount(0);
  await expect(send).toBeDisabled();
  await preview.press("Enter");
  await expect(send).toBeEnabled();
  await expect(recording).toHaveValue("controller.swbc");
  expect(await counts(page)).toEqual([3, 0]);
});
test("transmit destination needs a new choice after the same session becomes writable again", async ({
  page,
}, info) => {
  const { tool, destination, preview, send, rate, recording } =
    await chooseTarget(page);
  await rate.fill("2048");
  await preview.click();
  await expect(send).toBeEnabled();
  await destination.press("Enter");
  await expect(page.getByRole("listbox")).toBeVisible();
  await publishTarget(page, true, "2");
  await expect(page.getByRole("listbox")).toHaveCount(0);
  await expect(destination).toBeDisabled();
  await expect(destination).toBeFocused();
  await expect(send).toBeDisabled();
  await expect(preview).toBeDisabled();
  await page.screenshot({
    path: info.outputPath("tx-replaced.png"),
    animations: "disabled",
  });
  await publishTarget(page, false, "3");
  await expect(destination).toBeEnabled();
  await expect(destination).toHaveText(
    en["workbench.replayTransmit.chooseTarget"],
  );
  await expect(
    tool.getByText(en["workbench.replayTransmit.reselect"]),
  ).toBeVisible();
  await expect(preview).toBeDisabled();
  await expect(send).toBeDisabled();
  await expect(recording).toHaveValue("controller.swbc");
  await expect(rate).toHaveValue("2048");
  await destination.press("Enter");
  await page
    .getByRole("option")
    .filter({ hasText: "115200" })
    .first()
    .press("Enter");
  await expect(preview).toBeEnabled();
  await expect(send).toBeDisabled();
  expect(await counts(page)).toEqual([1, 0]);
  await preview.click();
  await expect(send).toBeEnabled();
  expect(await counts(page)).toEqual([2, 0]);
});

for (const input of ["pointer", "Space"] as const) {
  test(`replay confirmation press expires across write permission changes (${input})`, async ({
    page,
  }, info) => {
    const { tool, preview, send } = await chooseTarget(page);
    const bytes = tool.getByRole("region", { name: "Final bytes" });
    const interrupted = tool.getByText(
      "Not sent. Check the target and data, then confirm.",
      { exact: true },
    );
    await preview.click();
    await releaseAfterChange(page, send, input, async () => {
      await page.evaluate(() =>
        Reflect.set(
          Reflect.get(window, "transmitReplayFixture"),
          "allowed",
          false,
        ),
      );
      await expect(send).toBeDisabled();
      await expect(tool.getByText(/Preview only/)).toBeVisible();
      await page.evaluate(() =>
        Reflect.set(
          Reflect.get(window, "transmitReplayFixture"),
          "allowed",
          true,
        ),
      );
    });
    await page.screenshot({
      path: info.outputPath(`replay-${input}-released.png`),
    });
    expect(await counts(page)).toEqual([1, 0]);
    await expect(bytes).toBeFocused();
    await expect(send).toHaveAccessibleDescription(
      /Virtual serial .*Epoch 1.*3 bytes at 1024 B\/s/,
    );
    await expect(bytes.getByText("01 02 03", { exact: true })).toBeVisible();
    await expect(interrupted).toBeVisible();
    await expect(send).toBeInViewport({ ratio: 1 });

    await send.press("Enter");
    await expect(tool.getByRole("status")).toContainText(
      "Accepted 3 of 3 bytes",
    );
    expect(await counts(page)).toEqual([1, 1]);
    await expect(interrupted).toHaveCount(0);
  });
}

test("changing a recording retires confirmation even when the file chooser is cancelled", async ({
  page,
}) => {
  const { preview, send, browse, recording } = await chooseTarget(page);
  await preview.click();
  await expect(send).toBeEnabled();
  await page.evaluate(() =>
    Reflect.set(
      Reflect.get(window, "transmitReplayFixture"),
      "cancelPicker",
      true,
    ),
  );
  await browse.press("Enter");
  await expect(browse).toBeFocused();
  await expect(recording).toHaveValue("controller.swbc");
  expect(await counts(page)).toEqual([1, 0]);
  await expect(send).toBeDisabled();
  await expect(preview).toBeEnabled();
  await page.evaluate(() =>
    Reflect.set(
      Reflect.get(window, "transmitReplayFixture"),
      "oldRevision",
      true,
    ),
  );
  await preview.press("Enter");
  await expect(page.getByRole("alert")).toContainText("preview is stale");
  await expect(send).toBeDisabled();
  await expect(preview).toBeFocused();
  expect(await counts(page)).toEqual([2, 0]);
});
test("a refused replay transmission consumes confirmation and leaves a fresh preview usable", async ({
  page,
}) => {
  const { preview, send, tool } = await chooseTarget(page);
  await preview.click();
  await page.evaluate(() =>
    Reflect.set(
      Reflect.get(window, "transmitReplayFixture"),
      "rejectTransmit",
      true,
    ),
  );
  await send.click();
  await expect(tool.getByRole("alert")).toBeVisible();
  expect(await counts(page)).toEqual([1, 1]);
  await expect(send).toBeDisabled();
  await preview.click();
  await expect(send).toBeEnabled();
  await expect(tool.getByRole("alert")).toHaveCount(0);
  expect(await counts(page)).toEqual([2, 1]);
});
test("speed and source range changes never join lines or leave a hidden invalid selection", async ({
  page,
}, info) => {
  const { preview, send, rate, tool } = await chooseTarget(page);
  await preview.click();
  await expect(send).toBeEnabled();
  await pasteLines(rate, "20\n48");
  await expect(rate).toHaveValue("20 48");
  await expect(rate).toHaveAccessibleDescription(/16777216/);
  await expect(preview).toBeDisabled();
  await expect(send).toBeDisabled();
  await rate.fill("16777217");
  await expect(preview).toBeDisabled();
  await rate.fill("16777216");
  await expect(preview).toBeEnabled();
  const range = tool.getByText("Recorded source range", { exact: true });
  await range.click();
  const field = (name: string) =>
    tool.getByRole("textbox", { name, exact: true });
  await field("Source Host ID").fill("recording-host");
  await field("Source session ID").fill("recorded-session");
  await field("Source session epoch").fill("1");
  await field("First source event").fill("2");
  const end = field("End event (exclusive)");
  await end.fill("3");
  await expect(preview).toBeEnabled();
  await pasteLines(end, "3\n4");
  await expect(end).toHaveValue("3 4");
  await expect(end).toHaveAttribute("aria-invalid", "true");
  await end.fill("2");
  await expect(end).toHaveAccessibleDescription(/greater/);
  await range.click();
  await expect(tool.getByText(/greater/)).toBeVisible();
  await expect(preview).toBeDisabled();
  await page.screenshot({ path: info.outputPath("range-error.png") });
  await range.click();
  await end.fill("3");
  await range.click();
  await expect(preview).toBeEnabled();
  await repeatEnterAfterTab(page, rate, preview);
  await expect(send).toBeDisabled();
  expect(await counts(page)).toEqual([1, 0]);
  await preview.press("Enter");
  await expect(send).toBeEnabled();
  await expect(preview).toBeFocused();
  expect(await counts(page)).toEqual([2, 0]);
});
test("previews recorded TX before allowing confirmed transmission to the chosen session", async ({
  page,
}, info) => {
  const { tool, recording, picker, browse, destination, rate, preview, send } =
    await openTransmit(page);
  async function expectAlignedFields() {
    const [file, label, target, speed, folder, chevron] = await Promise.all([
      picker.boundingBox(),
      tool.getByText("Recording", { exact: true }).boundingBox(),
      destination.boundingBox(),
      rate.boundingBox(),
      browse.locator("svg").boundingBox(),
      destination.locator("svg").boundingBox(),
    ]);
    if (!file || !label || !target || !speed || !folder || !chevron)
      throw new Error("Missing replay transmit field bounds");
    expect(label.x + label.width).toBeLessThan(file.x);
    expect(
      Math.abs(label.y + label.height / 2 - file.y - file.height / 2),
    ).toBeLessThan(2);
    for (const field of [target, speed]) {
      expect(field.x).toBe(file.x);
      expect(field.width).toBe(file.width);
      expect(field.height).toBe(file.height);
    }
    expect(
      Math.abs(folder.x + folder.width / 2 - chevron.x - chevron.width / 2),
    ).toBeLessThanOrEqual(2);
  }

  await expectAlignedFields();
  await tool.getByText("Recorded source range", { exact: true }).click();
  const sourceBounds = await Promise.all(
    [
      "Source Host ID",
      "Source session ID",
      "Source session epoch",
      "First source event",
      "End event (exclusive)",
    ].map((name) =>
      tool.getByRole("textbox", { name, exact: true }).boundingBox(),
    ),
  );
  const firstSource = sourceBounds[0];
  if (!firstSource) throw new Error("Missing replay source range");
  for (const field of sourceBounds) {
    expect(field).toMatchObject({
      x: firstSource.x,
      width: firstSource.width,
      height: firstSource.height,
    });
  }
  const hostLabel = await tool
    .getByText("Source Host ID", { exact: true })
    .boundingBox();
  expect(hostLabel?.x).toBeLessThan(firstSource.x);
  await tool.getByText("Recorded source range", { exact: true }).click();
  await page.setViewportSize({ width: 320, height: 660 });
  await expect(picker.locator("..")).toHaveCSS(
    "grid-template-columns",
    /^\d+(\.\d+)?px$/,
  );
  await expect(browse).toBeInViewport();
  await page.setViewportSize({ width: 420, height: 660 });
  await browse.focus();
  await browse.press("Enter");
  await expect(recording).toHaveValue("controller.swbc");
  await expect(browse).toBeFocused();
  await destination.click();
  await page.getByRole("option").filter({ hasText: "115200" }).first().click();
  await preview.click();
  const bytes = tool.getByRole("region", { name: "Final bytes" });
  await expect(bytes.getByText("01 02 03", { exact: true })).toBeVisible();
  await expect(bytes.getByText("TX · 3 bytes at 1024 B/s")).toBeVisible();
  await expect(send).toBeEnabled();

  await tool.getByRole("textbox", { name: "Speed (bytes/s)" }).fill("2048");
  await expect(bytes).toBeHidden();
  await expect(send).toBeDisabled();
  await preview.click();
  await expect(bytes.getByText("TX · 3 bytes at 2048 B/s")).toBeVisible();
  const invocations = () =>
    page.evaluate(() =>
      Reflect.get(
        Reflect.get(window, "transmitReplayFixture"),
        "transmissions",
      ),
    );
  expect(await invocations()).toEqual([]);
  await expect(send).toBeInViewport({ ratio: 1 });
  await page.screenshot({
    path: info.outputPath("replay-transmit-narrow.png"),
  });
  await page.setViewportSize({ width: 1240, height: 800 });
  await expectAlignedFields();
  await expect(send).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath("replay-transmit-wide.png") });

  await page.evaluate(() =>
    Reflect.set(Reflect.get(window, "transmitReplayFixture"), "allowed", false),
  );
  await expect(send).toBeDisabled();
  await expect(tool.getByText(/Preview only/)).toBeVisible();
  expect(await invocations()).toEqual([]);
  await page.evaluate(() =>
    Reflect.set(Reflect.get(window, "transmitReplayFixture"), "allowed", true),
  );
  await expect(send).toBeEnabled();
  await page.evaluate(() =>
    Reflect.set(
      Reflect.get(window, "transmitReplayFixture"),
      "readAllowed",
      false,
    ),
  );
  await expect(bytes).toBeHidden();
  await expect(send).toBeDisabled();
  await page.evaluate(() =>
    Reflect.set(
      Reflect.get(window, "transmitReplayFixture"),
      "readAllowed",
      true,
    ),
  );
  await expect(send).toBeDisabled();
  await preview.click();
  await expect(send).toBeEnabled();
  // The same session ID may be reused on reconnect. A matching device name and
  // line configuration do not carry the user's choice into the next epoch.
  await expect
    .poll(() => page.evaluate(() => window.workbenchFixture.watchingSession))
    .toBeTruthy();
  expect(
    await page.evaluate(
      (value) =>
        window.workbenchFixture.publishSession(
          JSON.parse(value) as ReturnType<typeof session>,
        ),
      JSON.stringify({ ...session(), sessionEpoch: "2", revision: "2" }),
    ),
  ).toBe(1);
  await expect(bytes).toBeHidden();
  await expect(send).toBeDisabled();
  await expect(destination).toHaveText("Select a writable session");
  await expect(tool.getByRole("status")).toContainText(
    "The selected connection has changed",
  );
  await expect(preview).toBeDisabled();
  await expect(recording).toHaveValue("controller.swbc");
  await expect(rate).toHaveValue("2048");
  expect(await invocations()).toEqual([]);
  await destination.click();
  await page.getByRole("option").filter({ hasText: "115200" }).first().click();
  await expect(send).toBeDisabled();
  await preview.click();
  await expect(
    bytes.getByText("Target · Virtual serial · Session session · Epoch 2", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(send).toBeEnabled();
  expect(await invocations()).toEqual([]);
  await repeatEnterAfterTab(page, rate, send);
  expect(await invocations()).toEqual([]);
  await expect(send).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(tool.getByRole("status")).toContainText("Accepted 3 of 3 bytes");

  const menu = page.getByRole("button", {
    name: "Workspace menu",
    exact: true,
  });
  await page.keyboard.press("Escape");
  await expect(tool).toBeHidden();
  await menu.click();
  await page.getByRole("menuitem", { name: "Tasks", exact: true }).click();
  const tasks = page.getByRole("dialog", { name: "Tasks", exact: true });
  await expect(
    tasks.getByText("Transmit recorded TX", { exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(tasks).toBeHidden();
  await menu.click();
  await page.getByRole("menuitem", { name: "Transmit recorded TX" }).click();
  await expect(tool.getByRole("status")).toContainText("Accepted 3 of 3 bytes");

  expect(await invocations()).toEqual([
    {
      target: {
        hostId: "workbench-gui-host",
        kind: "session",
        id: "session",
        sessionId: "session",
        sessionEpoch: "2",
      },
      params: {
        selection: {
          captureRef: {
            hostId: "workbench-gui-host",
            kind: "file",
            id: "recorded-source",
            revision: "1",
          },
          direction: "tx",
          bytesPerSecond: "2048",
        },
        previewDigest: "a".repeat(64),
      },
      revision: "2",
      mode: "independent",
    },
  ]);
});
