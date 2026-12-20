import { repeatEnterAfterTab } from "./keyboard";
import { expect, test } from "@playwright/test";
import { operation, session } from "../../src/features/workbench/test-fixtures";
import { seedWorkbenchFixture } from "./workbench.fixture";

test("previews recorded TX before allowing confirmed transmission to the chosen session", async ({
  page,
}, info) => {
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
    ({ revision, configurationJson, operationJson }) => {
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
          )
            return {
              reference: source,
              name: "controller.swbc",
              length: "1024",
              mime: "application/octet-stream",
            };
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
                return {
                  ok: true,
                  result: {
                    kind: "replay_transmit_preview",
                    value: {
                      captureRef: source,
                      target,
                      targetRevision:
                        target.sessionEpoch === "2" ? "2" : revision,
                      configuration,
                      direction: "tx",
                      bytesPerSecond: params.bytesPerSecond,
                      bytesBase64: "AQID",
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
      revision: session().revision,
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
