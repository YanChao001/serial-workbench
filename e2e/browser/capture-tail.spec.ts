/// <reference lib="dom" />
import {
  observeTerminalEffects,
  expectNoTerminalEffects,
  recordedRequests,
} from "./terminal-effects";
import { holdWorkbenchChunk } from "./hold-workbench-chunk";
import { defaults } from "./json-fixtures";
import { readFile, writeFile } from "node:fs/promises";
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import type {
  CaptureTailResult,
  ObjectRef,
  Query,
  TimePrecision,
  WorkspaceDocument,
} from "@serial-workbench/contracts";
import {
  validateCaptureTailResult,
  validateU64,
  validateWorkspaceSnapshot,
} from "../../packages/contracts/src/generated/validators.mjs";
import { seedWorkbenchFixture } from "./workbench.fixture";

// Explicit verified-history replies. They are UI evidence, never real Host/hardware recordings.
const refA: ObjectRef = {
  hostId: "workbench-gui-host",
  kind: "file",
  id: "recording-a",
  revision: "3",
};
const refB: ObjectRef = {
  hostId: "workbench-gui-host",
  kind: "capture",
  id: "recording-b",
};
function tail(
  reference: ObjectRef,
  text: string,
  precision: TimePrecision = {
    source: "host_read",
    resolutionNs: "1",
    syncMethod: "none",
  },
): CaptureTailResult {
  const historical = {
    hostId: "original-host",
    instanceEpoch: "9",
    sessionId: "old-device",
    sessionEpoch: "7",
  };
  const bytes = Buffer.from(text);
  return {
    captureRef: reference.revision
      ? reference
      : { ...reference, revision: "8" },
    sourceFingerprint: "a".repeat(64),
    state: "incomplete",
    verifiedPrefix: "45",
    containerComplete: false,
    sourceContinuous: false,
    firstRecord: "41",
    records: [
      {
        kind: "inline",
        record: {
          recordOrdinal: "41",
          entry: {
            kind: "event",
            value: {
              ...historical,
              eventSeq: "1",
              configurationRevision: "1",
              time: {
                clockId: "old-clock",
                sourceMonoNs: "123",
                receivedWallTime: "2026-11-08T00:00:00Z",
                precision,
              },
              kind: "rx",
              payload: {
                bytesBase64: bytes.toString("base64"),
                byteStart: "0",
                byteEnd: String(bytes.length),
              },
            },
          },
        },
      },
      {
        kind: "inline",
        record: {
          recordOrdinal: "42",
          entry: {
            kind: "reader_gap",
            value: {
              ...historical,
              reason: "reader_overflow",
              missingEventRange: { start: "2", end: "3" },
            },
          },
        },
      },
      {
        kind: "inline",
        record: {
          recordOrdinal: "43",
          entry: {
            kind: "tx_settlement",
            value: {
              hostId: historical.hostId,
              instanceEpoch: historical.instanceEpoch,
              receipt: {
                operationId: "unknown-write",
                sessionId: historical.sessionId,
                sessionEpoch: historical.sessionEpoch,
                outcome: "unknown",
                bytesBase64: "QQ==",
                byteStart: "0",
                byteEnd: "1",
                acceptedRanges: [],
                unknownRanges: [{ start: "0", end: "1" }],
                peerAcknowledged: false,
              },
            },
          },
        },
      },
      {
        kind: "reference",
        recordOrdinal: "44",
        jsonBytes: "999999",
        jsonSha256: "d".repeat(64),
        recordRef: {
          hostId: reference.hostId,
          kind: "capture_record",
          id: "large-record",
          revision: "1",
        },
      },
    ],
  };
}
const workspace: WorkspaceDocument = {
  ...defaults.workspace,
  name: "Saved recordings",
  captures: [refA, refB],
};
const record = new WeakMap<
  Page,
  { errors: string[]; console: { type: string; text: string }[] }
>();
const restoredAuthority = new WeakMap<
  Page,
  Pick<Query, "hostId" | "instanceEpoch">
>();
test.beforeEach(async ({ page }) => {
  const value = {
    errors: [] as string[],
    console: [] as { type: string; text: string }[],
  };
  record.set(page, value);
  page.on("pageerror", (e) => value.errors.push(e.message));
  page.on("console", (m) => {
    value.console.push({ type: m.type(), text: m.text() });
    if (m.type() === "error") value.errors.push(m.text());
  });
  page.on("response", (r) => {
    if (r.url().includes("/assets/") && r.status() >= 400)
      value.errors.push(`${r.status()} ${r.url()}`);
  });
});
test.afterEach(async ({ page }, info) => {
  if (info.status === "skipped") return;
  const authority = restoredAuthority.get(page) ?? {
    hostId: "workbench-gui-host",
    instanceEpoch: "1",
  };
  const fixture = await page.evaluate(() => window.workbenchFixture);
  await writeFile(
    info.outputPath("runtime-and-ipc.json"),
    JSON.stringify({ ...record.get(page), fixture }, null, 2),
  );
  expect(record.get(page)?.errors).toEqual([]);
  expect(fixture.unexpectedCommands).toEqual([]);
  for (const request of fixture.captureTailRequests) {
    expect(request.transport).toBe("raw");
    expect(request.query).toMatchObject({
      protocolVersion: "1.0",
      ...authority,
      actorId: "workbench-gui-actor",
      actionId: "capture.tail",
      params: { maxRecords: "100", maxBytes: "262144" },
    });
    expect(request.query.target.id).toBe(
      (request.query.params.captureRef as ObjectRef).id,
    );
  }
  expect(fixture.hostQueries).not.toContain("file.read");
  expect(
    fixture.invocations.filter((c) =>
      ["session.tx", "replay.open", "capture.stop", "capture.recover"].includes(
        c.actionId,
      ),
    ),
  ).toEqual([]);
});
function recording(
  page: Page,
  n: number,
  reference = workspace.captures[n - 1],
) {
  const version = reference?.revision ? ` v${reference.revision}` : "";
  return page.getByRole("tab", {
    name: `Recording ${n} · Read only${version}`,
    exact: true,
  });
}
function panel(page: Page) {
  return page.getByRole("region", { name: "Recording", exact: true });
}
async function captureEvidence(page: Page, info: TestInfo, name: string) {
  await expect(page.locator("html")).toHaveAttribute(
    "data-accent",
    defaults.settings.accent,
  );
  await page.screenshot({ path: info.outputPath(`${name}.png`) });
  const axe = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  await writeFile(
    info.outputPath(`${name}-axe.json`),
    JSON.stringify(axe, null, 2),
  );
  expect(axe.violations).toEqual([]);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
}
async function openTool(page: Page, name: string) {
  const direct = page.getByRole("button", { name, exact: true });
  if (await direct.isVisible()) await direct.click();
  else {
    await page
      .getByRole("button", { name: "Workspace menu", exact: true })
      .click();
    await page.getByRole("menuitem", { name, exact: true }).click();
  }
  const dialog = page.getByRole("dialog", { name, exact: true });
  await expect(dialog).toBeVisible();
  return dialog;
}
async function waitAnotherPermissionObservation(page: Page) {
  const before = await page.evaluate(
    () => window.workbenchFixture.capturePermissionChecks.length,
  );
  await expect
    .poll(() =>
      page.evaluate(
        () => window.workbenchFixture.capturePermissionChecks.length,
      ),
    )
    .toBeGreaterThan(before);
}

test("a real crash receipt restores the verified recording without reopening the port", async ({
  page,
}, info) => {
  const path = process.env.SWB_TEST_SESSION_CRASH_RECEIPT;
  if (!path) {
    test.skip(true, "Requires a receipt from the isolated Host crash test");
    return;
  }
  const receipt: unknown = JSON.parse(await readFile(path, "utf8"));
  if (
    !receipt ||
    typeof receipt !== "object" ||
    !("newInstanceEpoch" in receipt) ||
    !validateU64(receipt.newInstanceEpoch) ||
    !("captureRecovery" in receipt) ||
    !receipt.captureRecovery ||
    typeof receipt.captureRecovery !== "object"
  )
    throw new Error("Invalid crash receipt");
  const { captureRecovery } = receipt;
  if (
    !("workspace" in captureRecovery) ||
    !validateWorkspaceSnapshot(captureRecovery.workspace) ||
    !("verifiedTail" in captureRecovery) ||
    !validateCaptureTailResult(captureRecovery.verifiedTail)
  )
    throw new Error("Missing recovered workspace or verified recording");

  const { workspace, verifiedTail } = captureRecovery;
  expect(verifiedTail.state).toBe("incomplete");
  expect(verifiedTail.containerComplete).toBe(true);
  const [reference] = workspace.value.captures;
  if (!reference) throw new Error("Restored workspace has no recording");
  expect(verifiedTail.captureRef.id).toBe(reference.id);
  for (const record of verifiedTail.records) {
    if (record.kind === "inline" && record.record.entry.kind === "event") {
      const event = record.record.entry.value;
      expect(event.hostId).toBe(reference.hostId);
      expect(BigInt(event.instanceEpoch)).toBeLessThan(
        BigInt(receipt.newInstanceEpoch),
      );
    }
  }

  await page.setViewportSize({ width: 1120, height: 744 });
  const authority = {
    hostId: reference.hostId,
    instanceEpoch: receipt.newInstanceEpoch,
  };
  restoredAuthority.set(page, authority);
  await seedWorkbenchFixture(page, {
    hostIdentity: authority,
    workspace: workspace.value,
    drafts: { unconnected: "Retained workbench draft" },
    captureTails: { results: { [reference.id]: verifiedTail } },
  });
  await page.goto("./#/");
  await recording(page, 1, reference).click();
  const receive = panel(page);
  await expect(
    receive.getByText("Recording incomplete", { exact: true }),
  ).toBeVisible();
  await receive.getByRole("radio", { name: "HEX", exact: true }).click();
  const log = receive.getByRole("log", { name: "Receive", exact: true });
  const rxHex = log.locator('[data-direction="rx"] [data-hex-source]');
  await expect
    .poll(async () =>
      (await rxHex.allTextContents()).join("").replace(/\s+/g, ""),
    )
    .toBe("00FF52580D0A");
  await expect(
    page.getByRole("textbox", { name: "Send draft", exact: true }),
  ).toHaveValue("Retained workbench draft");
  await expect(
    page.getByRole("button", { name: "Send", exact: true }),
  ).toBeDisabled();
  const deviceCalls = await page.evaluate(() => ({
    opens: window.workbenchFixture.connectCalls,
    actions: window.workbenchFixture.invocations.filter(({ actionId }) =>
      [
        "device.open",
        "session.reconnect",
        "session.tx",
        "capture.recover",
      ].includes(actionId),
    ),
  }));
  expect(deviceCalls).toEqual({ opens: [], actions: [] });
  await captureEvidence(page, info, "crash-recovered-recording");
});

async function fixedWorkbenchBounds(page: Page) {
  return page.locator(".workbench").evaluate((surface) =>
    [
      ".workbench-connection",
      ".workbench-receive-toolbar",
      ".workbench-receive-frame",
      ".workbench-compose-toolbar",
    ].map((selector) => {
      const element = surface.querySelector(selector);
      if (!element) throw new Error("Missing layout element " + selector);
      const { x, y, width, height } = element.getBoundingClientRect();
      return { x, y, width, height };
    }),
  );
}

async function verifyRecordingDetailsStayOverlaid(page: Page) {
  const trigger = panel(page).getByRole("button", {
    name: "Recording · Expand",
    exact: true,
  });
  await expect(trigger).toBeVisible();
  await expect(
    panel(page).locator(".workbench-receive-toolbar").getByRole("status", {
      name: "Verified prefix of a partial recording",
    }),
  ).toHaveCount(1);
  const receiveToolbarInset = await panel(page).evaluate((surface) => {
    const toolbar = surface.querySelector(".workbench-receive-toolbar");
    if (!toolbar) throw new Error("Missing receive toolbar");
    return (
      toolbar.getBoundingClientRect().top - surface.getBoundingClientRect().top
    );
  });
  expect(receiveToolbarInset).toBe(0);
  const before = await fixedWorkbenchBounds(page);
  await trigger.focus();
  await trigger.press("Enter");
  const details = page.getByRole("dialog", { name: "Recording", exact: true });
  await expect(details).toBeVisible();
  expect(await fixedWorkbenchBounds(page)).toEqual(before);
  await details.press("Escape");
  await expect(details).toHaveCount(0);
  await expect(trigger).toBeFocused();
  expect(await fixedWorkbenchBounds(page)).toEqual(before);
}

test("recording tail renders OSC 8 labels and colors as inert data in a narrow window", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 420, height: 640 });
  const label = "Recorded device manual";
  const text =
    "\x1b]8;;https://example.invalid/tail\x07\x1b[32m" +
    label +
    "\x1b[0m\x1b]8;;\x07" +
    recordedRequests;
  const saved = tail(refA, text);
  saved.records = saved.records.slice(0, 1);
  await seedWorkbenchFixture(page, {
    workspace,
    language: "en",
    sidebarCollapsed: true,
    captureTails: { results: { [refA.id]: saved } },
  });
  await page.goto("./#/");
  await observeTerminalEffects(page);
  await recording(page, 1).click();
  const view = panel(page);
  await expect(view.getByRole("log")).toContainText(label);
  await verifyRecordingDetailsStayOverlaid(page);
  await view.getByRole("radio", { name: "HEX", exact: true }).click();
  await expect(view.getByRole("log")).toContainText(/1B 5D 38/i);
  await view
    .getByRole("button", {
      name: "Switch to HEX to inspect original bytes",
    })
    .click();
  await page
    .getByRole("button", { name: "ANSI terminal", exact: true })
    .click();
  await page.keyboard.press("Escape");
  const ansi = view.getByRole("region", { name: "ANSI terminal" });
  const cell = ansi.locator(".xterm-rows .xterm-fg-2");
  await expect(cell).toHaveText(label);
  await page.evaluate((id) => {
    window.workbenchFixture.holdCaptureTail(id);
    window.workbenchFixture.setCapturePermission("unknown");
  }, refA.id);
  await expect(ansi).toHaveCount(0);
  await expect(view.getByText(label)).toHaveCount(0);
  const readsBefore = await page.evaluate(
    () => window.workbenchFixture.captureTailRequests.length,
  );
  await page.evaluate(() =>
    window.workbenchFixture.setCapturePermission("allow"),
  );
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.captureTailRequests.length),
    )
    .toBeGreaterThan(readsBefore);
  await expect(ansi).toHaveCount(0);
  await page.evaluate(
    (id) => window.workbenchFixture.releaseCaptureTail(id),
    refA.id,
  );
  await expect(cell).toHaveText(label);
  await expect(ansi.getByText("Terminal links", { exact: true })).toHaveCount(
    0,
  );
  const bounds = await cell.boundingBox();
  if (!bounds) throw new Error("Missing recorded terminal cell");
  await page.mouse.click(bounds.x + 3, bounds.y + 4);
  await expectNoTerminalEffects(page);
  await ansi.screenshot({ path: info.outputPath("recorded-ansi.png") });
});

test("saved recording refs restore readonly Raw tails, retain drafts, and persist only explicit layout changes", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1120, height: 744 });
  await seedWorkbenchFixture(page, {
    workspace,
    drafts: { unconnected: "UNBOUND ORIGINAL" },
    captureTails: {
      results: {
        [refA.id]: tail(refA, "SAVED_A_BODY", {
          source: "line_capture",
          resolutionNs: "20",
          syncMethod: "ptp",
          offsetEstimateNs: "-9007199254740993",
        }),
        [refB.id]: { ...tail(refB, "SAVED_B_BODY"), containerComplete: true },
      },
    },
  });
  await page.goto("./#/");
  await expect(recording(page, 2)).toBeVisible();
  const draft = page.getByRole("textbox", { name: "Send draft", exact: true });
  const sender = page.getByRole("region", { name: "Send", exact: true });
  const log = panel(page).getByRole("log", { name: "Receive", exact: true });
  async function readBodyGeometry() {
    return log.evaluate((element) => {
      const bounds = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      const rows = [...element.querySelectorAll(".workbench-stream-row")]
        .slice(0, 2)
        .map((row) => {
          const rect = row.getBoundingClientRect();
          return { top: rect.top, bottom: rect.bottom, height: rect.height };
        });
      const padding =
        parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
      return {
        viewport: { width: innerWidth, height: innerHeight },
        top: bounds.top,
        bottom: bounds.bottom,
        clientHeight: element.clientHeight,
        scrollHeight: element.scrollHeight,
        scrollTop: element.scrollTop,
        rows,
        requiredHeight: rows.reduce(
          (total, row) => total + row.height,
          padding,
        ),
      };
    });
  }
  async function expectReadableBody(stage: string, focusBody = true) {
    await expect(log.locator(".workbench-stream-row")).toHaveCount(2);
    if (focusBody) {
      await log.scrollIntoViewIfNeeded();
      await log.focus();
      await log.press("Control+Home");
    }
    const geometry = await readBodyGeometry();
    await writeFile(
      info.outputPath(`${stage}-geometry.json`),
      JSON.stringify(geometry, null, 2),
    );
    await page.screenshot({ path: info.outputPath(`${stage}.png`) });
    await expect
      .poll(async () => {
        const current = await readBodyGeometry();
        return current.clientHeight - current.requiredHeight;
      })
      .toBeGreaterThanOrEqual(-1);
    const final = await readBodyGeometry();
    expect(
      final.rows.every(
        (row) => row.top >= final.top - 1 && row.bottom <= final.bottom + 1,
      ),
    ).toBe(true);
    await expect(
      log.locator(".workbench-payload").filter({ hasText: "SAVED_A_BODY" }),
    ).toBeInViewport({ ratio: 1 });
    await expect(log.locator(".workbench-gap")).toBeInViewport({ ratio: 1 });
  }
  await expect(draft).toHaveValue("UNBOUND ORIGINAL");
  await draft.fill("UNBOUND EDIT KEPT");
  await recording(page, 1).click();
  await expect(panel(page)).toContainText("SAVED_A_BODY");
  await expectReadableBody("default-tail-1120");
  await verifyRecordingDetailsStayOverlaid(page);
  const healthyInformationTrigger = panel(page).getByRole("button", {
    name: "Recording · Expand",
    exact: true,
  });
  await healthyInformationTrigger.focus();
  await healthyInformationTrigger.press("Enter");
  const healthyInformation = page.getByRole("dialog", {
    name: "Recording",
    exact: true,
  });
  await expect(healthyInformation).toContainText(
    "Verified prefix of a partial recording",
  );
  await expect(healthyInformation).not.toContainText("a".repeat(64));
  const healthyBaseline = await page.evaluate(
    (reference) => ({
      checks: window.workbenchFixture.capturePermissionChecks.filter(
        (check) => check.id === reference.id && check.decision === "allow",
      ).length,
      rawReads: window.workbenchFixture.captureTailRequests.filter(
        (request) =>
          JSON.stringify(request.query.params.captureRef) ===
          JSON.stringify(reference),
      ).length,
    }),
    refA,
  );
  // Checks are sequential. Starting a third same-ref check proves the first two
  // completed; the explicit allow fixture returns synchronously without deferral.
  await expect
    .poll(() =>
      page.evaluate(
        (id) =>
          window.workbenchFixture.capturePermissionChecks.filter(
            (check) => check.id === id && check.decision === "allow",
          ).length,
        refA.id,
      ),
    )
    .toBeGreaterThanOrEqual(healthyBaseline.checks + 3);
  const healthyAfter = await page.evaluate(
    (reference) => ({
      checks: window.workbenchFixture.capturePermissionChecks.filter(
        (check) => check.id === reference.id && check.decision === "allow",
      ).length,
      rawReads: window.workbenchFixture.captureTailRequests.filter(
        (request) =>
          JSON.stringify(request.query.params.captureRef) ===
          JSON.stringify(reference),
      ).length,
    }),
    refA,
  );
  const popupSurvived = await healthyInformation.isVisible();
  await writeFile(
    info.outputPath("healthy-permission-cycles.json"),
    JSON.stringify(
      {
        reference: refA,
        baseline: healthyBaseline,
        after: healthyAfter,
        popupSurvived,
      },
      null,
      2,
    ),
  );
  await page.screenshot({
    path: info.outputPath("healthy-permission-cycles.png"),
  });
  expect({ popupSurvived, rawReads: healthyAfter.rawReads }).toEqual({
    popupSurvived: true,
    rawReads: healthyBaseline.rawReads,
  });
  await expect(healthyInformation).toContainText(
    "Verified prefix of a partial recording",
  );
  await expect(healthyInformation).not.toContainText("a".repeat(64));
  await healthyInformation.press("Escape");
  await expect(healthyInformation).toHaveCount(0);
  await expect(healthyInformationTrigger).toBeFocused();
  await page.setViewportSize({ width: 880, height: 600 });
  await expectReadableBody("default-tail-880");
  const draftInformationTrigger = sender.getByRole("button", {
    name: "Unconnected draft · Save current layout · Expand",
    exact: true,
  });
  for (const viewport of [
    { width: 1120, height: 744 },
    { width: 880, height: 600 },
  ]) {
    await page.setViewportSize(viewport);
    await expect(
      page.getByRole("button", { name: "Save current layout", exact: true }),
    ).toBeDisabled();
    await expect(
      sender.getByRole("button", { name: "Save drafts", exact: true }),
    ).toBeVisible();
    await draftInformationTrigger.focus();
    await draftInformationTrigger.press("Enter");
    const draftInformation = page.getByRole("dialog", {
      name: "Unconnected draft",
      exact: true,
    });
    await expect(draftInformation).toBeVisible();
    await expect(draftInformation).toContainText(
      "The current draft has no device binding. Connect before saving the window layout. Drafts can be saved separately.",
    );
    await expectReadableBody(`draft-information-open-${viewport.width}`, false);
    await draftInformation.press("Escape");
    await expect(draftInformation).toHaveCount(0);
    await expect(draftInformationTrigger).toBeFocused();
    await expectReadableBody(
      `draft-information-closed-${viewport.width}`,
      false,
    );
    await expect(draftInformationTrigger).toBeFocused();
  }
  await page.setViewportSize({ width: 1120, height: 744 });
  await expect(draft).toBeEditable();
  await expect(draft).toHaveValue("UNBOUND EDIT KEPT");
  await expect(draft).toHaveAccessibleDescription("Unconnected draft");
  await draft.fill("CAPTURE");
  await sender.getByRole("radio", { name: "HEX", exact: true }).click();
  await sender
    .getByRole("combobox", { name: "Line ending", exact: true })
    .click();
  await page.getByRole("option", { name: "LF", exact: true }).click();
  await recording(page, 2).click();
  await expect(panel(page)).toContainText("SAVED_B_BODY");
  await expect(
    panel(page).getByText("Recording incomplete", { exact: true }),
  ).toBeVisible();
  await expect(draft).toHaveValue("43 41 50 54 55 52 45");
  await expect(
    sender.getByRole("radio", { name: "HEX", exact: true }),
  ).toBeChecked();
  await expect(
    sender.getByRole("combobox", { name: "Line ending", exact: true }),
  ).toHaveText("LF");
  await page.getByRole("tab", { name: "Send draft", exact: true }).click();
  await expect(draft).toHaveValue("43 41 50 54 55 52 45");
  await expect(
    sender.getByRole("radio", { name: "HEX", exact: true }),
  ).toBeChecked();
  await expect(
    sender.getByRole("combobox", { name: "Line ending", exact: true }),
  ).toHaveText("LF");
  await sender.getByRole("radio", { name: "Text", exact: true }).click();
  await sender
    .getByRole("combobox", { name: "Line ending", exact: true })
    .click();
  await page.getByRole("option", { name: "None", exact: true }).click();
  await page
    .getByRole("button", { name: "Open Virtual serial", exact: true })
    .click();
  const deviceTab = page.getByRole("tab", {
    name: "Virtual serial",
    exact: true,
  });
  await expect(deviceTab).toHaveAttribute("aria-selected", "true");
  await expect(draft).toHaveValue("CAPTURE");
  await draft.fill("DEVICE EDIT KEPT");
  await page.getByRole("button", { name: "Save drafts", exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.workbenchFixture.clientStateWrites.some((s) =>
          Object.values(s.drafts).includes("DEVICE EDIT KEPT"),
        ),
      ),
    )
    .toBe(true);
  await recording(page, 1).click();
  await expect(panel(page)).toContainText("SAVED_A_BODY");
  await expect(
    page.getByRole("combobox", { name: "Choose device", exact: true }),
  ).toBeDisabled();
  await expect(
    page.getByRole("button", { name: /^Connection parameters/ }),
  ).toBeDisabled();
  await expect(
    page.getByRole("button", {
      name: /^(Open(?: Virtual serial)?|Close session)$/,
    }),
  ).toBeDisabled();
  for (const name of ["Send", "Send file", "New view"])
    await expect(
      page.getByRole("button", { name, exact: true }),
    ).toBeDisabled();
  await expect(draft).toBeEditable();
  await expect(draft).toHaveValue("");
  await expect(draft).toHaveAccessibleDescription("Unconnected draft");
  await draft.fill("CAPTURE UNBOUND SAVED");
  const saveCaptureDraft = sender.getByRole("button", {
    name: "Save drafts",
    exact: true,
  });
  await saveCaptureDraft.focus();
  await saveCaptureDraft.press("Enter");
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.workbenchFixture.clientStateWrites.some(
          (s) =>
            s.drafts.unconnected === "CAPTURE UNBOUND SAVED" &&
            Object.values(s.drafts).includes("DEVICE EDIT KEPT"),
        ),
      ),
    )
    .toBe(true);
  const persistedDrafts = await page.evaluate(
    () => window.workbenchFixture.clientStateWrites.at(-1)?.drafts,
  );
  expect(Object.values(persistedDrafts ?? {}).sort()).toEqual([
    "CAPTURE UNBOUND SAVED",
    "DEVICE EDIT KEPT",
  ]);
  await expect(panel(page)).toContainText(
    "Reader queue overflow · Missing source events [2, 3) · Byte range Unknown",
  );
  const informationTrigger = panel(page).getByRole("button", {
    name: "Recording · Expand",
    exact: true,
  });
  for (const viewport of [
    { width: 1120, height: 744 },
    { width: 880, height: 600 },
  ]) {
    await page.setViewportSize(viewport);
    await informationTrigger.focus();
    await informationTrigger.press("Enter");
    const information = page.getByRole("dialog", {
      name: "Recording",
      exact: true,
    });
    await expect(information).toBeVisible();
    await expectReadableBody(`information-open-${viewport.width}`, false);
    await expect(information).toContainText(
      "Verified prefix of a partial recording",
    );
    await expect(information).toContainText("Outcome unknown [0, 1)");
    await expect(information).not.toContainText("unknown-write");
    await expect(information).toContainText("Large record summary #44");
    await expect(information).toContainText("999999");
    await expect(information).not.toContainText("d".repeat(64));
    await expect(information).not.toContainText("a".repeat(64));
    await expect(information).toContainText("First displayed record: 41");
    for (const name of ["Container complete", "Source continuous"])
      await expect(
        information
          .getByText(name, { exact: true })
          .locator("..")
          .locator("dd"),
      ).toHaveText("No");
    const sources = information
      .locator("summary")
      .filter({ hasText: "Recorded sources" });
    await sources.focus();
    await sources.press("Enter");
    await expect(sources.locator("..")).toHaveAttribute("open", "");
    await expect(
      information.getByText("original-host @ 9", { exact: true }),
    ).toBeVisible();
    await expect(
      information.getByText("old-device @ 7", { exact: true }),
    ).toBeVisible();
    const clock = information.locator("summary").filter({
      hasText: "Source clock · Line capture",
    });
    await clock.press("Enter");
    const clockValue = (label: string) =>
      clock
        .locator("..")
        .getByText(label, { exact: true })
        .locator("..")
        .locator("dd");
    await expect(clockValue("Offset uncertainty")).toBeVisible();
    await expect(clockValue("Estimated offset")).toHaveText(
      "-9007199254740993 ns",
    );
    await expect(clockValue("Offset uncertainty")).toHaveText("Unknown");
    await clock.press("Enter");
    await expect(clock).toBeFocused();
    const picker = information.getByRole("combobox", {
      name: "Record",
      exact: true,
    });
    await expect(picker).toContainText("#41 · Received bytes");
    await picker.click();
    const options = page.getByRole("listbox");
    await expect(options.getByRole("option")).toHaveText([
      "#41 · Received bytes",
      "#42 · Reader gap",
      "#43 · Transmit receipt",
      "#44 · Body not loaded",
    ]);
    await options.screenshot({
      path: info.outputPath(`record-selector-${viewport.width}.png`),
    });
    await options
      .getByRole("option", { name: "#42 · Reader gap" })
      .press("Enter");
    await expect(picker).toBeFocused();
    const evidence = sources.locator("..");
    await expect(evidence).toContainText("Reader queue overflow");
    await expect(evidence).toContainText("[2, 3)");
    await expect(clock).toHaveCount(0);
    await picker.click();
    await options
      .getByRole("option", { name: "#43 · Transmit receipt" })
      .click();
    await expect(evidence).toContainText("Bytes with unknown outcome: [0, 1)");
    await expect(evidence).not.toContainText("Reader queue overflow");
    await expect(evidence).not.toContainText("unknown-write");
    await picker.click();
    await options
      .getByRole("option", { name: "#44 · Body not loaded" })
      .click();
    await expect(evidence).not.toContainText("Bytes with unknown outcome");
    await expect(evidence).not.toContainText("original-host");
    await expect(
      evidence.getByRole("button", { name: "Load record" }),
    ).toHaveCount(0);
    const largeRecord = information.getByText(/Large record summary #44/);
    await largeRecord.scrollIntoViewIfNeeded();
    await expect(largeRecord).toBeInViewport({ ratio: 1 });
    await writeFile(
      info.outputPath(`information-scroll-${viewport.width}.json`),
      JSON.stringify(
        await information.evaluate((element) => ({
          clientHeight: element.clientHeight,
          scrollHeight: element.scrollHeight,
          scrollTop: element.scrollTop,
          pageScroll: scrollY,
          pageWidth: document.documentElement.scrollWidth,
          viewport: innerWidth,
        })),
        null,
        2,
      ),
    );
    await page.screenshot({
      path: info.outputPath(`recording-information-${viewport.width}.png`),
    });
    await information.press("Escape");
    await expect(information).toHaveCount(0);
    await expect(informationTrigger).toBeFocused();
    await expectReadableBody(`information-closed-${viewport.width}`, false);
    await expect(informationTrigger).toBeFocused();
  }
  await page.setViewportSize({ width: 1120, height: 744 });
  await captureEvidence(page, info, "readonly-saved-tail-1120");
  await deviceTab.click();
  await expect(draft).toHaveValue("DEVICE EDIT KEPT");
  await recording(page, 2).click();
  await expect(draft).toHaveValue("CAPTURE UNBOUND SAVED");
  await expect(draft).toBeEditable();
  await page.getByRole("button", { name: "Close view", exact: true }).click();
  await expect(recording(page, 2)).toHaveCount(0);
  expect(
    await page.evaluate(() => window.workbenchFixture.workspaceWrites),
  ).toEqual([]);
  await page
    .getByRole("button", { name: "Save current layout", exact: true })
    .click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.workspaceWrites.length),
    )
    .toBe(1);
  const saved = await page.evaluate(
    () => window.workbenchFixture.workspaceWrites[0],
  );
  expect(saved?.captures).toEqual([refA]);
  expect(saved?.views).toHaveLength(1);
  expect(saved?.views[0]?.id).toBe("session-session");
  expect(
    await page.evaluate(() => window.workbenchFixture.connectCalls),
  ).toEqual(["device"]);
  await page.reload();
  await expect(recording(page, 1)).toBeVisible();
  await expect(recording(page, 2)).toHaveCount(0);
  await recording(page, 1).click();
  await expect(panel(page)).toContainText("SAVED_A_BODY");
  await expect(draft).toHaveValue("CAPTURE UNBOUND SAVED");
  await expect(draft).toBeEditable();
  await expect(draft).toHaveAccessibleDescription("Unconnected draft");
  await page.getByRole("tab", { name: "Virtual serial", exact: true }).click();
  await expect(draft).toHaveValue("DEVICE EDIT KEPT");
  await recording(page, 1).click();
  await expect(draft).toHaveValue("CAPTURE UNBOUND SAVED");
  const calls = await page.evaluate(
    () => window.workbenchFixture.captureTailRequests,
  );
  expect(
    calls.some(
      (c) => JSON.stringify(c.query.params.captureRef) === JSON.stringify(refA),
    ),
  ).toBe(true);
  expect(
    await page.evaluate(() => window.workbenchFixture.connectCalls),
  ).toEqual([]);
  await captureEvidence(page, info, "explicit-ref-reopened-1120");
});

test("delayed Chinese crash recovery enables HEX on the recording before inspecting original RX", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1008, height: 752 });
  const sample = tail(refA, "RX\r\n");
  await seedWorkbenchFixture(page, {
    language: "zh",
    workspace: { ...workspace, captures: [refA] },
    captureTails: {
      results: { [refA.id]: { ...sample, containerComplete: true } },
    },
  });
  const { release } = await holdWorkbenchChunk(page, "capture-tail-panel");
  const tab = page.getByRole("tab", { name: "录制 1 · 只读 v3", exact: true });
  const view = page.getByRole("region", { name: "录制", exact: true });
  try {
    await page.goto("./#/");
    await tab.click();
    await expect(tab).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("tabpanel").getByRole("status")).toBeVisible();
    await expect(view).toHaveCount(0);
  } finally {
    release();
  }
  await expect(view.getByText("录制未完成", { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 420, height: 640 });
  const trigger = view.getByRole("button", {
    name: "录制 · 展开",
    exact: true,
  });
  await expect(trigger).toHaveAccessibleDescription("录制未完成");
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
  await expect(trigger).toBeInViewport();
  await trigger.click();
  await expect(trigger).toHaveAttribute("aria-expanded", "true");
  const details = page.getByRole("dialog", { name: "录制", exact: true });
  await expect(details.getByText("录制未完成", { exact: true })).toBeVisible();
  await details.press("Escape");
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
  await expect(trigger).toBeFocused();
  const hex = view
    .locator('[data-panel-id="terminal"]')
    .getByRole("radio", { name: "HEX", exact: true });
  await expect(hex).toBeEnabled();
  await hex.click();
  await expect(hex).toBeChecked();
  await expect
    .poll(async () =>
      (
        await view
          .locator('[data-direction="rx"] [data-hex-source]')
          .allTextContents()
      )
        .join("")
        .replace(/\s+/g, ""),
    )
    .toBe("52580D0A");
  const gap = view.getByRole("log").locator('[data-direction="gap"]');
  await expect(gap).toContainText(
    "读取队列溢出 · 缺失事件序号 [2, 3) · 字节范围 未知",
  );
  await expect(
    page.getByText("检查读取或录制队列限制", { exact: true }),
  ).toHaveCount(0);
  await gap.scrollIntoViewIfNeeded();
  expect(
    await gap.evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
  await view.screenshot({ path: info.outputPath("gap-tail-zh.png") });
  await expect(
    page.getByRole("button", { name: "发送", exact: true }),
  ).toBeDisabled();
});

test("saved recording tab identity survives closing the preceding tab", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 880, height: 600 });
  await seedWorkbenchFixture(page, {
    workspace,
    sharedSettings: { fontSize: "lg" },
    sidebarCollapsed: true,
    theme: "dark",
    drafts: { unconnected: "DO NOT SEND" },
    captureTails: {
      results: {
        [refA.id]: tail(refA, "FIRST_RX"),
        [refB.id]: tail(refB, "SECOND_RX"),
      },
    },
  });
  await page.goto("./#/");
  const first = recording(page, 1);
  const second = recording(page, 2);
  await second.click();
  await expect(panel(page)).toContainText("SECOND_RX");
  await page.screenshot({ path: info.outputPath("saved-before-close.png") });
  await second.press("ArrowLeft");
  await expect(first).toBeFocused();
  await expect(page.getByRole("tooltip")).toContainText(
    "File ID recording-a · Version 3",
  );
  await expect(panel(page)).toContainText("FIRST_RX");
  await first.press("Delete");
  await expect(panel(page)).toContainText("SECOND_RX");
  await expect(panel(page)).not.toContainText("FIRST_RX");
  await page.screenshot({ path: info.outputPath("saved-after-close.png") });
  await expect(second).toBeFocused({ timeout: 2000 });
  await expect(second).toHaveAttribute("aria-selected", "true");
  await expect(first).toHaveCount(0);
  await expect(second).toHaveAccessibleDescription(
    /workbench-gui-host.*recording-b.*not pinned/,
  );
  await second.hover();
  await expect(page.getByRole("tooltip")).toContainText("recording-b");
  await page.keyboard.press("Escape");
  const expand = panel(page).getByRole("button", {
    name: "Recording · Expand",
  });
  await expand.press("Enter");
  const details = page.getByRole("dialog", { name: "Recording", exact: true });
  await expect(details.getByText(refB.hostId, { exact: true })).toBeVisible();
  await expect(details.getByText(refB.id, { exact: true })).toBeVisible();
  await expect(details.getByText("Version 8", { exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath("saved-details.png") });
  await page.keyboard.press("Escape");
  await expect(expand).toBeFocused();
  await second.press("ArrowLeft");
  await expect(
    page.getByRole("tab", { name: "Send draft", exact: true }),
  ).toBeFocused();
  await expect(
    page.getByRole("textbox", { name: "Send draft", exact: true }),
  ).toHaveValue("DO NOT SEND");
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("closing a recording before its panel loads only reads the remaining tab", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, {
    workspace,
    captureTails: {
      results: {
        [refA.id]: tail(refA, "REMAINING_BODY"),
        [refB.id]: tail(refB, "CLOSED_BODY"),
      },
    },
  });
  const { release } = await holdWorkbenchChunk(page, "capture-tail-panel");
  const draft = page.getByRole("textbox", { name: "Send draft", exact: true });
  try {
    await page.goto("./#/");
    await recording(page, 2).click();
    await expect(page.getByRole("tabpanel").getByRole("status")).toHaveText(
      "Loading…",
    );
    await page.getByRole("button", { name: "Close view", exact: true }).click();
    await expect(recording(page, 1)).toHaveAttribute("aria-selected", "true");
    await draft.fill("KEEP EDITING");
    expect(
      await page.evaluate(() => window.workbenchFixture.captureTailRequests),
    ).toEqual([]);
  } finally {
    release();
  }
  await expect(panel(page)).toContainText("REMAINING_BODY");
  await expect(draft).toBeFocused();
  await expect(draft).toHaveValue("KEEP EDITING");
  const reads = await page.evaluate(
    () => window.workbenchFixture.captureTailRequests,
  );
  expect(reads.length).toBeGreaterThan(0);
  for (const read of reads) expect(read.query.target.id).toBe(refA.id);
});

for (const language of ["zh", "en"] as const) {
  test(`recording diagnosis retains focus and verifies one exact sample at a time (${language})`, async ({
    page,
  }, info) => {
    const zh = language === "zh";
    const result = tail(refA, "TRACE");
    await page.setViewportSize({ width: 390, height: 520 });
    await seedWorkbenchFixture(page, {
      workspace: { ...workspace, captures: [refA] },
      language,
      theme: zh ? "light" : "dark",
      sidebarCollapsed: true,
      sharedSettings: { fontSize: "lg" },
      captureTails: { results: { [refA.id]: result } },
    });
    await page.goto("./#/");
    const name = zh ? "日志诊断" : "Log diagnosis";
    const trigger = page.getByRole("button", { name, exact: true });
    await trigger.click();
    const dialog = page.getByRole("dialog", { name });
    const verify = dialog.getByRole("button", {
      name: zh ? "核对样本" : "Verify sample",
    });
    const input = dialog.getByRole("textbox", {
      name: zh ? "诊断 JSON" : "Diagnosis JSON",
    });
    const cause = zh ? "答复出现异常" : "Unexpected reply";
    const evidence = {
      captureRef: refA,
      mode: "raw",
      sourceFingerprint: result.sourceFingerprint,
      recordOrdinal: "41",
      cause,
      steps: [
        zh ? "检查波特率" : "Check baud rate",
        zh ? "核对传输格式" : "Check framing",
      ],
    };
    const count = () =>
      page.evaluate(() => window.workbenchFixture.captureTailRequests.length);
    const before = await count();
    const exact = JSON.stringify(evidence).padEnd(4096);
    await input.fill(exact + " ");
    await expect(input).toHaveValue(exact + " ");
    await expect(input).toHaveAccessibleDescription(/4096/);
    await expect(input).toHaveAttribute("aria-invalid", "true");
    await expect(verify).toBeDisabled();
    await page.screenshot({ path: info.outputPath("limit.png") });
    await input.fill("{");
    await verify.press("Enter");
    await expect(dialog.getByRole("alert")).toContainText("JSON");
    await expect(input).toHaveAccessibleDescription(/JSON/);
    expect(await count()).toBe(before);
    await input.fill(exact);
    await page.evaluate(
      (id) => window.workbenchFixture.holdCaptureTail(id),
      refA.id,
    );
    await verify.press("Enter");
    await expect.poll(count).toBe(before + 1);
    await expect(verify).toBeFocused();
    await expect(verify).toHaveAttribute("aria-busy", "true");
    await expect(verify).toBeDisabled();
    await expect(input).not.toBeEditable();
    await page.screenshot({ path: info.outputPath("waiting.png") });
    await verify.press("Enter");
    await page.evaluate(
      (id) => window.workbenchFixture.releaseCaptureTail(id),
      refA.id,
    );
    await expect(dialog.getByText(cause, { exact: true })).toBeVisible();
    await expect(verify).toBeFocused();
    await expect(verify).toBeEnabled();
    await expect(dialog).toContainText(zh ? "版本 3" : "Version 3");
    await expect(dialog.locator("pre")).toHaveText(
      "RX [0, 5) · 54 52 41 43 45",
    );
    await captureEvidence(page, info, "done");
    await page.setViewportSize({ width: 390, height: 360 });
    const viewport = dialog.locator(".app-scroll-dialog-body");
    await expect(viewport).toHaveAttribute("tabindex", "0");
    await page.keyboard.press("Shift+Tab");
    await expect(input).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(viewport).toBeFocused();
    await page.keyboard.press("End");
    await expect(
      dialog.getByText(evidence.steps[1]!, { exact: true }),
    ).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: info.outputPath("last-step.png") });
    await page.setViewportSize({ width: 390, height: 520 });
    await verify.focus();
    expect(
      await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    ).toBe(true);
    await page.keyboard.down("Enter");
    try {
      await expect.poll(count).toBe(before + 2);
      await expect(verify).toBeEnabled();
      await page.keyboard.down("Enter");
    } finally {
      await page.keyboard.up("Enter");
    }
    await input.fill(JSON.stringify({ ...evidence, recordOrdinal: "42" }));
    await expect(dialog.locator("pre")).toHaveCount(0);
    await verify.press("Enter");
    await expect(dialog.getByRole("alert")).toBeVisible();
    expect(await count()).toBe(before + 2);
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });
}

test("raw log diagnosis binds the published revision and rejects gaps, settlements and large record references", async ({
  page,
}) => {
  await page.setViewportSize({ width: 640, height: 600 });
  const result = tail(refB, "OK");
  await seedWorkbenchFixture(page, {
    workspace: { ...workspace, captures: [refB] },
    captureTails: { results: { [refB.id]: result } },
  });
  await page.goto("./#/");
  const trigger = panel(page).getByRole("button", { name: "Log diagnosis" });
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "Log diagnosis" });
  const draft = {
    captureRef: result.captureRef,
    mode: "raw",
    sourceFingerprint: result.sourceFingerprint,
    recordOrdinal: "41",
    cause: "Unexpected acknowledgement",
    steps: ["Inspect the expected response"],
  };
  const input = dialog.getByRole("textbox", { name: "Diagnosis JSON" });
  const verify = dialog.getByRole("button", { name: "Verify sample" });
  for (const patch of [
    { captureRef: refB },
    { mode: "redacted" },
    { recordOrdinal: "42" },
    { recordOrdinal: "43" },
    { recordOrdinal: "44" },
    { steps: [] },
    { action: "send" },
  ]) {
    await input.fill(JSON.stringify({ ...draft, ...patch }));
    await verify.click();
    await expect(dialog.getByRole("alert")).toBeVisible();
  }
  await input.fill(JSON.stringify(draft));
  await verify.click();
  await expect(dialog.locator("pre")).toHaveText("RX [0, 2) · 4F 4B");
  await expect(dialog.getByText(draft.cause, { exact: true })).toBeVisible();
  await expect(dialog.getByText(/Recording incomplete/)).toBeVisible();
  // 未固定版本的工作区引用只用于打开录制，诊断始终核对已经读到的版本。
  await page.evaluate((id) => {
    const recording = window.workbenchFixture.captureTailResults[id];
    if (!recording) throw new Error("Missing recording");
    // 替换下一次响应，已展示的样本仍属于上次读取。
    window.workbenchFixture.captureTailResults[id] = {
      ...recording,
      captureRef: { ...recording.captureRef, revision: "9" },
    };
  }, refB.id);
  await verify.press("Enter");
  await expect(dialog.getByRole("alert")).toContainText("Cannot reread");
  await expect(verify).toBeFocused();
  await expect(verify).toHaveAccessibleDescription(/Cannot reread/);
  await expect(input).not.toHaveAttribute("aria-invalid", "true");
  await expect(dialog.locator("pre")).toHaveCount(0);
  const count = await page.evaluate((ref) => {
    const fixture = window.workbenchFixture;
    const recording = fixture.captureTailResults[ref.id];
    if (!recording) throw new Error("Missing recording");
    fixture.captureTailResults[ref.id] = { ...recording, captureRef: ref };
    fixture.holdCaptureTail(ref.id);
    return fixture.captureTailRequests.length;
  }, result.captureRef);
  await verify.press("Enter");
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.captureTailRequests.length),
    )
    .toBe(count + 1);
  expect(
    await page.evaluate(
      () =>
        window.workbenchFixture.captureTailRequests.at(-1)?.query.params
          .captureRef,
    ),
  ).toEqual(result.captureRef);
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await trigger.press("Enter");
  await expect(input).toHaveValue("");
  await page.evaluate(
    (id) => window.workbenchFixture.releaseCaptureTail(id),
    refB.id,
  );
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.captureTailResponses.length),
    )
    .toBe(count + 1);
  await expect(dialog.getByText(draft.cause, { exact: true })).toHaveCount(0);
  await expect(verify).toBeDisabled();
  await input.fill(JSON.stringify(draft));
  await verify.press("Enter");
  await expect(dialog.getByText(draft.cause, { exact: true })).toBeVisible();
  expect(
    await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  ).toBe(true);
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("log diagnosis verifies the redacted record and rejects stale or unrelated evidence", async ({
  page,
}) => {
  const result = tail(refA, "");
  result.mode = "redacted";
  result.records = [
    {
      kind: "inline",
      record: {
        recordOrdinal: "41",
        entry: {
          kind: "redacted",
          value: {
            hostId: "original-host",
            instanceEpoch: "9",
            sessionId: "old-device",
            sessionEpoch: "7",
            eventStart: "1",
            eventEnd: "2",
            timestamp: "2026-11-08T00:00:00Z",
            byteRange: { direction: "rx", start: "0", end: "11" },
            result: { kind: "text", text: "ID=[hidden]", replacements: "1" },
          },
        },
      },
    },
  ];
  result.verifiedPrefix = "42";
  expect(validateCaptureTailResult(result)).toBe(true);
  await seedWorkbenchFixture(page, {
    workspace: { ...workspace, captures: [refA] },
    captureTails: { results: { [refA.id]: result } },
  });
  await page.goto("./#/");
  await panel(page).getByRole("button", { name: "Log diagnosis" }).click();
  const dialog = page.getByRole("dialog", { name: "Log diagnosis" });
  const diagnosis = {
    captureRef: refA,
    sourceFingerprint: result.sourceFingerprint,
    mode: result.mode,
    recordOrdinal: "41",
    cause: "Unexpected identifier",
    steps: ["Compare the RX prefix"] as const,
  };
  async function verify(overrides: Partial<typeof diagnosis> = {}) {
    await dialog
      .getByRole("textbox", { name: "Diagnosis JSON" })
      .fill(JSON.stringify({ ...diagnosis, ...overrides }));
    await dialog.getByRole("button", { name: "Verify sample" }).click();
  }
  await verify();
  await expect(
    dialog.getByText(diagnosis.cause, { exact: true }),
  ).toBeVisible();
  await expect(dialog).toContainText(diagnosis.steps[0]);
  await expect(dialog).toContainText("ID=[hidden]");
  await expect(dialog).toContainText("41");
  for (const invalid of [{ captureRef: refB }, { recordOrdinal: "40" }]) {
    await verify(invalid);
    await expect(dialog.getByRole("alert")).toBeVisible();
    await expect(
      dialog.getByText(diagnosis.cause, { exact: true }),
    ).toHaveCount(0);
  }
  await page.evaluate((id) => {
    const recording = window.workbenchFixture.captureTailResults[id];
    if (!recording) throw new Error("Missing recording");
    window.workbenchFixture.captureTailResults[id] = {
      ...recording,
      sourceFingerprint: "b".repeat(64),
    };
  }, refA.id);
  await verify();
  await expect(dialog.getByRole("alert")).toContainText("sample changed");
  await expect(dialog.getByText(diagnosis.cause, { exact: true })).toHaveCount(
    0,
  );
  const before = await page.evaluate((id) => {
    const fixture = window.workbenchFixture;
    const recording = fixture.captureTailResults[id];
    if (!recording) throw new Error("Missing recording");
    fixture.captureTailResults[id] = {
      ...recording,
      sourceFingerprint: "a".repeat(64),
    };
    fixture.holdCaptureTail(id);
    return fixture.captureTailRequests.length;
  }, refA.id);
  await verify();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.captureTailRequests.length),
    )
    .toBeGreaterThan(before);
  await page.evaluate(() =>
    window.workbenchFixture.setCapturePermission("deny"),
  );
  await expect(dialog).toHaveCount(0);
  await page.evaluate(
    (id) => window.workbenchFixture.releaseCaptureTail(id),
    refA.id,
  );
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.captureTailResponses.length),
    )
    .toBeGreaterThan(before);
  await expect(page.locator("body")).not.toContainText("ID=[hidden]");
  await expect(page.locator("body")).not.toContainText(diagnosis.cause);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("permission loss hides delivered and late recording bodies until a fresh allowed Raw read", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 880, height: 600 });
  const late = tail(refA, "LATE_DENIED_BODY");
  const fresh = tail(refA, "FRESH_ALLOWED_BODY");
  await seedWorkbenchFixture(page, {
    theme: "dark",
    workspace: { ...workspace, captures: [refA] },
    captureTails: { results: { [refA.id]: late }, deferred: [refA.id] },
  });
  await page.goto("./#/");
  await expect(recording(page, 1)).toHaveAttribute("aria-selected", "true");
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.captureTailRequests.length),
    )
    .toBeGreaterThan(0);
  await page.evaluate(() =>
    window.workbenchFixture.setCapturePermission("deny"),
  );
  await expect(panel(page)).toContainText(
    "Recording content requires permission",
  );
  await page.evaluate(
    (id) => window.workbenchFixture.releaseCaptureTail(id),
    refA.id,
  );
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.captureTailResponses.length),
    )
    .toBeGreaterThan(0);
  await waitAnotherPermissionObservation(page);
  await expect(page.locator("body")).not.toContainText("LATE_DENIED_BODY");
  await page.evaluate(
    (payload: string) => {
      const { id, result } = JSON.parse(payload) as {
        id: string;
        result: CaptureTailResult;
      };
      window.workbenchFixture.captureTailResults[id] = result;
      window.workbenchFixture.setCapturePermission("allow");
    },
    JSON.stringify({ id: refA.id, result: fresh }),
  );
  await expect(panel(page)).toContainText("FRESH_ALLOWED_BODY");
  await page.evaluate(() =>
    window.workbenchFixture.setCapturePermission("unknown"),
  );
  await expect(panel(page)).toContainText(
    "Recording content requires permission",
  );
  await expect(page.locator("body")).not.toContainText("FRESH_ALLOWED_BODY");
  await captureEvidence(page, info, "permission-hidden-recording-880");
  expect(
    await page.evaluate(() => window.workbenchFixture.connectCalls),
  ).toEqual([]);
  expect(
    await page.evaluate(() => window.workbenchFixture.filePickerCalls),
  ).toEqual([]);
});

test("workspace replacement and Host failure exclude late tail bodies without discarding local drafts", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 880, height: 600 });
  const other: WorkspaceDocument = {
    ...workspace,
    name: "Other saved recordings",
    captures: [refB],
  };
  await seedWorkbenchFixture(page, {
    workspace: { ...workspace, captures: [refA] },
    drafts: { unconnected: "LOCAL BEFORE SWITCH" },
    captureTails: {
      results: {
        [refA.id]: tail(refA, "LATE_OLD_WORKSPACE"),
        [refB.id]: tail(refB, "CURRENT_WORKSPACE_BODY"),
      },
      deferred: [refA.id],
      workspaces: { other },
    },
  });
  await page.goto("./#/");
  await expect(recording(page, 1)).toBeVisible();
  await recording(page, 1).click();
  const draft = page.getByRole("textbox", { name: "Send draft", exact: true });
  await expect(draft).toBeEditable();
  await expect(draft).toHaveValue("LOCAL BEFORE SWITCH");
  await expect(draft).toHaveAccessibleDescription("Unconnected draft");
  await draft.fill("LOCAL EDIT BEFORE SWITCH");
  await page.getByRole("button", { name: "Save drafts", exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.workbenchFixture.clientStateWrites.some(
          (s) => s.drafts.unconnected === "LOCAL EDIT BEFORE SWITCH",
        ),
      ),
    )
    .toBe(true);
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.captureTailRequests.length),
    )
    .toBeGreaterThan(0);
  const dialog = await openTool(page, "Workspace");
  const choice = dialog.getByRole("combobox", {
    name: "Choose workspace",
    exact: true,
  });
  await expect(choice).toBeEnabled();
  await choice.click();
  await page
    .getByRole("option", { name: "Other saved recordings", exact: true })
    .click();
  await expect(
    dialog.getByRole("textbox", { name: "Workspace name", exact: true }),
  ).toHaveValue(other.name);
  await dialog.press("Escape");
  await expect(dialog).toHaveCount(0);
  await recording(page, 1, refB).click();
  await expect(panel(page)).toContainText("CURRENT_WORKSPACE_BODY");
  await expect(draft).toHaveValue("LOCAL EDIT BEFORE SWITCH");
  await draft.fill("LOCAL EDIT IN OTHER WORKSPACE");
  await page.getByRole("button", { name: "Save drafts", exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.workbenchFixture.clientStateWrites.some(
          (s) => s.drafts.unconnected === "LOCAL EDIT IN OTHER WORKSPACE",
        ),
      ),
    )
    .toBe(true);
  await page.evaluate(
    (id) => window.workbenchFixture.releaseCaptureTail(id),
    refA.id,
  );
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.workbenchFixture.captureTailResponses.includes("recording-a"),
      ),
    )
    .toBe(true);
  await waitAnotherPermissionObservation(page);
  await expect(panel(page)).toContainText("CURRENT_WORKSPACE_BODY");
  await expect(page.locator("body")).not.toContainText("LATE_OLD_WORKSPACE");
  await page.evaluate((id) => {
    window.workbenchFixture.holdCaptureTail(id);
    window.workbenchFixture.setCapturePermission("deny");
  }, refB.id);
  await expect(panel(page)).toContainText(
    "Recording content requires permission",
  );
  const before = await page.evaluate(
    () =>
      window.workbenchFixture.captureTailRequests.filter(
        (c) => c.query.target.id === "recording-b",
      ).length,
  );
  await page.evaluate(() =>
    window.workbenchFixture.setCapturePermission("allow"),
  );
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          window.workbenchFixture.captureTailRequests.filter(
            (c) => c.query.target.id === "recording-b",
          ).length,
      ),
    )
    .toBeGreaterThan(before);
  await expect(recording(page, 1, refB)).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(
    page.getByRole("combobox", { name: "Choose device", exact: true }),
  ).toBeDisabled();
  const pendingRaw = await page.evaluate(() => ({
    requests: window.workbenchFixture.captureTailRequests.filter(
      (request) => request.query.target.id === "recording-b",
    ).length,
    responses: window.workbenchFixture.captureTailResponses.filter(
      (id) => id === "recording-b",
    ).length,
  }));
  expect(pendingRaw.requests).toBeGreaterThan(pendingRaw.responses);
  expect(
    await page.evaluate(() => window.workbenchFixture.failHost()),
  ).toBeGreaterThan(0);
  await expect(
    page.getByRole("alert").filter({
      hasText: "The local service could not connect. Please retry.",
    }),
  ).toBeVisible();
  expect(await page.evaluate(() => window.workbenchFixture.failHost())).toBe(0);
  const deliveredBeforeLoss = await page.evaluate(
    () =>
      window.workbenchFixture.captureTailResponses.filter(
        (id) => id === "recording-b",
      ).length,
  );
  await page.evaluate(
    (id) => window.workbenchFixture.releaseCaptureTail(id),
    refB.id,
  );
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          window.workbenchFixture.captureTailResponses.filter(
            (id) => id === "recording-b",
          ).length,
      ),
    )
    .toBeGreaterThan(deliveredBeforeLoss);
  await expect(page.locator("body")).not.toContainText(
    "CURRENT_WORKSPACE_BODY",
  );
  await expect(page.locator("body")).not.toContainText("LATE_OLD_WORKSPACE");
  await expect(draft).toHaveValue("LOCAL EDIT IN OTHER WORKSPACE");
  await expect(draft).toBeEditable();
  await expect(draft).toHaveAccessibleDescription("Unconnected draft");
  await draft.fill("OFFLINE UNBOUND SAVED");
  await page.getByRole("button", { name: "Save drafts", exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.workbenchFixture.clientStateWrites.some(
          (s) => s.drafts.unconnected === "OFFLINE UNBOUND SAVED",
        ),
      ),
    )
    .toBe(true);
  await page.getByRole("button", { name: "Close view", exact: true }).click();
  await expect(
    page.getByRole("textbox", { name: "Send draft", exact: true }),
  ).toHaveValue("OFFLINE UNBOUND SAVED");
  await expect(
    page.getByRole("button", { name: "Send", exact: true }),
  ).toBeDisabled();
  await captureEvidence(
    page,
    info,
    "host-failed-tail-hidden-draft-retained-880",
  );
  await page.reload();
  await expect(draft).toHaveValue("OFFLINE UNBOUND SAVED");
  await recording(page, 1).click();
  await expect(draft).toHaveValue("OFFLINE UNBOUND SAVED");
  await expect(draft).toBeEditable();
  await expect(draft).toHaveAccessibleDescription("Unconnected draft");
  await expect(
    page.getByRole("button", { name: "Send", exact: true }),
  ).toBeDisabled();
});
