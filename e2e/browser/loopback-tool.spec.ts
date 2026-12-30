import { pasteLines } from "./automation-hex";
import { expect, test, type Page } from "@playwright/test";
import { validateActionSpec } from "../../packages/contracts/src/generated/validators.mjs";
import { session } from "../../src/features/workbench/test-fixtures";
import { builtinAutomation } from "./json-fixtures";
import {
  observations,
  seedWorkbenchFixture,
  waitForAutomationCancellation,
} from "./workbench.fixture";

const actionId = "swb.builtin.automation.loopback";
const spec = builtinAutomation.contributes.actions.find(
  (entry) => entry.actionId === actionId,
);
if (!validateActionSpec(spec))
  throw new Error("Missing signed loopback action");
const capabilities = session().capabilities;
const virtualParams = {
  source: "virtual_echo",
  frameBytes: 64,
  count: 4,
  seed: 1,
  timeoutMs: 500,
  wired: false,
  startEventSeq: expect.any(String),
  configurationRevision: "1",
  sessionRevision: expect.any(String),
};

async function openLoopback(page: Page, title: string) {
  const menu = page.getByRole("button", {
    name: /^(Workspace menu|工作区菜单)$/,
  });
  await menu.press("ArrowDown");
  await page.getByRole("menuitem", { name: title, exact: true }).click();
  const dialog = page.getByRole("dialog", { name: title, exact: true });
  await expect(dialog).toBeVisible();
  return { dialog, menu };
}

const exportRounds = (page: Page) =>
  page.getByRole("button", { name: "Export rounds (JSON)", exact: true });

async function downloadSeries(page: Page) {
  await exportRounds(page).click();
  return savedSeries(page);
}

async function savedSeries(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.savedTextExports.length),
    )
    .toBe(1);
  const files = await page.evaluate(
    () => window.workbenchFixture.savedTextExports,
  );
  expect(files[0]!.name).toBe("loopback-series.json");
  return JSON.parse(files[0]!.content) as unknown;
}

const starts = (page: Page) =>
  page.evaluate(
    (id) =>
      window.workbenchFixture.invocations.filter(
        (call) => call.actionId === id,
      ),
    actionId,
  );

const hostSamples = (page: Page) =>
  page.evaluate(() =>
    window.workbenchFixture.queryInputs.filter(
      (query) => query.actionId === "host.metrics",
    ),
  );

const openVirtualLoopback = async (
  page: Page,
  delayAutomationCheck?: number,
  shortLoopbackRound?: number,
  bitErrorRound?: number,
) => {
  await seedWorkbenchFixture(page, {
    device: {
      deviceId: "virtual:echo",
      systemName: "Virtual Echo",
      hostId: "workbench-gui-host",
      fingerprint: { transport: "virtual", evidence: "unreliable" },
      capabilities,
    },
    observations,
    automation: {
      action: spec,
      state: "ready",
      delayAutomationCheck,
      shortLoopbackRound,
      bitErrorRound,
    },
  });
  await page.goto("./#/");
  await page
    .getByRole("button", { name: "Open Virtual Echo", exact: true })
    .click();
  return openLoopback(page, "Loopback self-test");
};

test("virtual loopback uses shared wide form and renders scoped real-result fields", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1240, height: 760 });
  const { dialog, menu } = await openVirtualLoopback(page);
  await expect(
    dialog.getByTitle("Virtual Echo", { exact: true }),
  ).toBeVisible();
  await expect(
    dialog.getByText("Virtual loopback", { exact: true }),
  ).toBeVisible();
  const size = dialog.getByRole("spinbutton", { name: "Bytes per frame" });
  const count = dialog.getByRole("spinbutton", { name: "Frame count" });
  await expect(size).toBeFocused();
  expect((await size.boundingBox())?.height).toBe(
    (await count.boundingBox())?.height,
  );
  expect((await size.boundingBox())?.y).toBe((await count.boundingBox())?.y);
  await size.press("Enter");
  expect(await starts(page)).toHaveLength(0);
  await pasteLines(size, "6\n4");
  await expect(size).toHaveAccessibleDescription(/Bytes per frame.*24.*256/);
  await expect(
    dialog.getByRole("button", { name: "Run self-test" }),
  ).toBeDisabled();
  expect(await starts(page)).toHaveLength(0);
  await size.fill("10");
  const start = dialog.getByRole("button", { name: "Run self-test" });
  await expect(start).toBeDisabled();
  await expect(size).toHaveAccessibleDescription(/Bytes per frame.*24.*256/);
  await expect(dialog.getByText(/Bytes per frame.*24.*256/)).toBeInViewport();
  await size.fill("64");
  await expect(dialog.getByText("Planned transfer of 256 B.")).toBeVisible();
  await page.evaluate(() => {
    window.workbenchFixture.automationProtocolLease = "revoking";
  });
  await start.click();
  await expect(
    dialog.getByText(/file protocol took exclusive control/),
  ).toBeVisible();
  expect(await starts(page)).toHaveLength(0);
  await page.evaluate(() => {
    window.workbenchFixture.automationProtocolLease = undefined;
  });
  await start.click();
  await expect(dialog.getByText("Loopback measurement complete")).toBeVisible();
  await expect(dialog.getByText("0 / 1,536")).toBeVisible();
  await expect(dialog.getByText("12,800 B/s")).toBeVisible();
  await expect(dialog.getByText("5 ms", { exact: true })).toBeVisible();
  await dialog.getByText("Show frame details").click();
  await expect(
    dialog.getByText("Errors / compared bits 0 / 384 · Round-trip 5 ms", {
      exact: true,
    }),
  ).toHaveCount(4);
  await expect(
    dialog.getByText("Run ab1234567890cdef · Seed 1 · 64 B per frame"),
  ).toBeVisible();
  await expect(
    dialog.getByText("RX bytes [10, 74)", { exact: false }),
  ).toBeVisible();
  await expect(
    dialog.getByText("Insufficient raw data to check the full frame"),
  ).toHaveCount(4);
  expect(await hostSamples(page)).toHaveLength(0);
  await dialog.screenshot({ path: info.outputPath("loopback-wide.png") });
  expect(await starts(page)).toEqual([
    expect.objectContaining({
      executionMode: "independent",
      params: expect.objectContaining({
        source: "virtual_echo",
        frameBytes: 64,
        count: 4,
        wired: false,
        configurationRevision: "1",
        sessionRevision: "1",
      }),
    }),
  ]);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(menu).toBeFocused();
});

test("a verified bit error stops subsequent rounds and preserves the original policy", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 390, height: 680 });
  const { dialog } = await openVirtualLoopback(page, undefined, undefined, 2);
  const option = dialog.getByRole("checkbox", {
    name: "Stop after the first round with bit errors",
  });
  await expect(option).toHaveCount(0);
  await dialog.getByRole("spinbutton", { name: "Test rounds" }).fill("3");
  await option.press("Space");
  await expect(
    dialog.getByText("Planned transfer of up to 768 B."),
  ).toBeVisible();
  await dialog.getByRole("button", { name: "Run self-test" }).click();
  const message = dialog.getByText(
    "Stopped after round 2 due to bit errors (2).",
  );
  await expect(message).toBeVisible();
  await expect(
    dialog.getByText(
      "Affected rounds 1 · First bit error in round 2 · Frame 1",
    ),
  ).toBeVisible();
  await message.scrollIntoViewIfNeeded();
  await dialog.screenshot({
    path: info.outputPath("loopback-stop-on-error.png"),
  });
  await option.press("Space");
  const report = await downloadSeries(page);
  expect(report).toMatchObject({
    complete: false,
    completedRounds: 2,
    plannedRounds: 3,
    frameCounts: {
      planned: 12,
      confirmed: 8,
      compared: 8,
      uncompared: 0,
      unconfirmed: 0,
      unreported: 4,
    },
    settings: { stopOnBitError: true },
    stopReason: "bit_errors",
    totals: {
      sentBytes: 512,
      comparedBits: 3072,
      bitErrors: 2,
      errorRounds: 1,
      firstErrorRound: 2,
      firstErrorSequence: 1,
    },
    rounds: [
      { bitErrors: 0, firstErrorSequence: null },
      { bitErrors: 2, firstErrorSequence: 1 },
    ],
  });
  expect(report).not.toHaveProperty("interruptedRound");
  expect(await starts(page)).toHaveLength(2);
});

test("a short response stops the series and exports the interrupted round separately", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 390, height: 680 });
  const { dialog } = await openVirtualLoopback(page, undefined, 2);
  await dialog.getByRole("spinbutton", { name: "Test rounds" }).fill("3");
  await dialog.getByRole("button", { name: "Run self-test" }).click();
  const message = dialog.getByText(/Round 2 interrupted/);
  await expect(message).toContainText(
    "Confirmed frames 1 · Compared 0 · Last response short by 7 B",
  );
  await expect(dialog.getByText("Rounds completed 1 / 3")).toBeVisible();
  await expect(
    dialog.getByText(
      "Frames planned 12 · Confirmed 5 · Compared 4 · Confirmed without comparison 1 · No frame report 7",
    ),
  ).toBeVisible();
  await message.scrollIntoViewIfNeeded();
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
    true,
  );
  await dialog.screenshot({
    path: info.outputPath("loopback-interrupted.png"),
  });
  expect(await downloadSeries(page)).toMatchObject({
    complete: false,
    completedRounds: 1,
    stopReason: "round_interrupted",
    frameCounts: {
      planned: 12,
      confirmed: 5,
      compared: 4,
      uncompared: 1,
      unconfirmed: 0,
      unreported: 7,
    },
    totals: { sentBytes: 256, comparedBits: 1536 },
    interruptedRound: {
      operationId: "fixture-loopback-2",
      outcome: "missing_bytes",
      missingBytes: 7,
      lastFrame: {
        sequence: 1,
        operationId: "fixture-loopback-2-tx-1",
        receivedBytes: 57,
      },
    },
  });
  expect(await starts(page)).toHaveLength(2);
});

test("virtual loopback runs three independent rounds from one explicit start", async ({
  page,
}) => {
  const { dialog } = await openVirtualLoopback(page);
  const rounds = dialog.getByRole("spinbutton", { name: "Test rounds" });
  await expect(rounds).toHaveValue("1");
  await rounds.fill("3");
  await expect(dialog.getByText("Planned transfer of 768 B.")).toBeVisible();
  expect(await hostSamples(page)).toHaveLength(0);
  expect(await starts(page)).toHaveLength(0);
  await dialog.getByRole("button", { name: "Run self-test" }).click();
  await expect(dialog.getByText(/Rounds completed 3 \/ 3/)).toBeVisible();
  await expect(
    dialog.getByText(/Host RSS.*rounds sampled.*104\.86 MB/),
  ).toBeVisible();
  const samples = await hostSamples(page);
  expect(samples.length).toBeGreaterThan(0);
  expect(samples.length).toBeLessThanOrEqual(3);
  for (const { target } of samples)
    expect(target).toEqual({
      hostId: observations.hostMetrics.hostId,
      kind: "host",
      id: observations.hostMetrics.hostId,
    });
  await dialog
    .getByText("Completed rounds · 768 B sent · 0 / 4608 bit errors")
    .click();
  const history = dialog.locator("details[open] li");
  await expect(history).toHaveCount(3);
  const trend = dialog.getByRole("slider", { name: "Host RSS by round" });
  await expect(trend).toHaveAttribute(
    "aria-valuetext",
    /Round 1 .*104857600 B/,
  );
  await trend.press("End");
  await expect(trend).toHaveValue("3");
  await expect(trend).toHaveAttribute("aria-valuetext", /^Round 3 /);
  await trend.press("ArrowLeft");
  await expect(trend).toHaveValue("2");
  expect(await starts(page)).toHaveLength(3);
  await expect(history.first()).toContainText("ab1234567890cdef");
  await expect(history.first().getByText("Host RSS 104.86 MB")).toHaveAttribute(
    "title",
    observations.hostMetrics.rssBytes,
  );
  await expect(history.last()).toContainText("ab1234567890cdf1");
  await expect(
    dialog.getByText("Run ab1234567890cdf1 · Seed 1 · 64 B per frame"),
  ).toBeVisible();
  await expect(dialog.getByText("0 ms (3 adjacent frame pairs)")).toBeVisible();
  await expect(
    dialog.getByText(
      "Completed round trips (12/12 frames) · P50 5 / P95 5 / P99 5 ms · Slowest 5 ms (round 1, frame 1)",
    ),
  ).toBeVisible();
  await rounds.fill("5");
  await dialog.getByRole("spinbutton", { name: "Frame count" }).fill("2");
  const exported = await downloadSeries(page);
  expect(exported).toMatchObject({
    schemaVersion: 1,
    source: "virtual_echo",
    plannedRounds: 3,
    completedRounds: 3,
    complete: true,
    settings: {
      frameBytes: 64,
      count: 4,
      seed: 1,
      timeoutMs: 500,
      intervalSeconds: 0,
    },
    memory: { peak: { round: 1, bytes: observations.hostMetrics.rssBytes } },
    totals: {
      latency: {
        samples: 12,
        frames: 12,
        p50Ns: 5000000,
        p95Ns: 5000000,
        p99Ns: 5000000,
        peak: { ns: 5000000, round: 1, sequence: 1 },
      },
      sentBytes: 768,
      bitErrors: 0,
      comparedBits: 4608,
      errorRounds: 0,
      firstErrorRound: null,
      firstErrorSequence: null,
    },
    rounds: ["ab1234567890cdef", "ab1234567890cdf0", "ab1234567890cdf1"].map(
      (runTag, index) => ({
        operationId:
          index === 0 ? "fixture-loopback" : "fixture-loopback-" + (index + 1),
        runTag,
        elapsedMs: expect.any(Number),
        sentBytes: 256,
        bitErrors: 0,
        comparedBits: 1536,
        frameLatencyNs: [5000000, 5000000, 5000000, 5000000],
        latencyMs: 5,
        roundTripVariation: { pairs: 3, meanAbsoluteDeltaMs: 0 },
        throughputBytesPerSecond: 12800,
      }),
    ),
  });
  expect(exported).toHaveProperty(
    "rounds.0.rssBytes",
    observations.hostMetrics.rssBytes,
  );
  const calls = await starts(page);
  expect(calls).toHaveLength(3);
  const { hostId, sessionId, sessionEpoch } = calls[0]!.target;
  expect(exported).toHaveProperty("origin", {
    hostId,
    instanceEpoch: observations.hostMetrics.instanceEpoch,
    sessionId,
    sessionEpoch,
    configurationRevision: virtualParams.configurationRevision,
  });
  expect(new Set(calls.map((call) => call.requestId)).size).toBe(3);
  for (const [round, call] of calls.entries()) {
    expect(call.target).toEqual(calls[0]!.target);
    expect(call.executionMode).toBe("independent");
    expect(call.params).toEqual({
      ...virtualParams,
      sessionRevision: String(1 + 3 * round),
    });
  }
});

test("saving a loopback snapshot leaves the interval and stop control active", async ({
  page,
}, info) => {
  const { dialog } = await openVirtualLoopback(page);
  await page.setViewportSize({ width: 420, height: 570 });
  await dialog.getByRole("spinbutton", { name: "Test rounds" }).fill("3");
  await dialog
    .getByRole("spinbutton", { name: "Round interval (s)" })
    .fill("60");
  await dialog.getByRole("button", { name: "Run self-test" }).click();
  const snapshot = dialog.getByRole("button", {
    name: "Export snapshot (JSON)",
  });
  await snapshot.press("Enter");
  const receipt = dialog.getByText("Snapshot saved through round 1.");
  await expect(receipt).toBeVisible();
  await expect(dialog.getByRole("timer")).toBeVisible();
  const stop = dialog.getByRole("button", { name: "Stop", exact: true });
  await expect(stop).toBeEnabled();
  const files = await page.evaluate(
    () => window.workbenchFixture.savedTextExports,
  );
  expect(files).toHaveLength(1);
  expect(files[0]!.name).toBe("loopback-snapshot-1.json");
  const report: unknown = JSON.parse(files[0]!.content);
  expect(report).toMatchObject({
    inProgress: true,
    complete: false,
    plannedRounds: 3,
    completedRounds: 1,
    rounds: [{ operationId: "fixture-loopback" }],
    totals: { sentBytes: 256, comparedBits: 1536 },
  });
  expect(report).not.toHaveProperty("stopReason");
  await receipt.scrollIntoViewIfNeeded();
  await dialog.screenshot({ path: info.outputPath("progress-export.png") });
  await stop.click();
  await expect(snapshot).toHaveCount(0);
  await expect(exportRounds(page)).toBeEnabled();
  expect(await starts(page)).toHaveLength(1);
});

test("virtual loopback pauses the countdown and stops from the keyboard without starting round two", async ({
  page,
}, info) => {
  const { dialog } = await openVirtualLoopback(page);
  await page.setViewportSize({ width: 420, height: 570 });
  await dialog.getByRole("spinbutton", { name: "Test rounds" }).fill("2");
  await dialog
    .getByRole("spinbutton", { name: "Round interval (s)" })
    .fill("60");
  const start = dialog.getByRole("button", { name: "Run self-test" });
  const stop = dialog.getByRole("button", { name: "Stop", exact: true });
  const pause = dialog.getByRole("button", { name: "Pause countdown" });
  const resume = dialog.getByRole("button", { name: "Resume countdown" });
  const timer = dialog.getByRole("timer");
  await start.press("Enter");
  await expect(timer).toBeVisible();
  await expect(start).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(stop).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(pause).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(resume).toBeFocused();
  await expect(resume).toBeInViewport();
  await expect(
    dialog.getByText("Countdown paused before round 2"),
  ).toBeVisible();
  await expect(timer).toHaveText(/00:(01:00|00:\d{2})/);
  expect(await starts(page)).toHaveLength(1);
  await dialog.screenshot({ path: info.outputPath("interval-paused.png") });

  await page.keyboard.press("Shift+Tab");
  await expect(stop).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dialog.getByText(/Series ended early/)).toBeVisible();
  await expect(stop).toBeFocused();
  await expect(timer).toHaveCount(0);
  await expect(resume).toHaveCount(0);
  await exportRounds(page).press("Enter");
  expect(await savedSeries(page)).toMatchObject({
    plannedRounds: 2,
    completedRounds: 1,
    complete: false,
    stopReason: "user_stop",
    settings: { intervalSeconds: 60 },
    rounds: [{ operationId: "fixture-loopback", runTag: "ab1234567890cdef" }],
  });
  expect(await starts(page)).toHaveLength(1);
});

test("virtual loopback stops between rounds and can restart with a shorter interval", async ({
  page,
}, info) => {
  const { dialog } = await openVirtualLoopback(page);
  await page.setViewportSize({ width: 420, height: 570 });
  const rounds = dialog.getByRole("spinbutton", { name: "Test rounds" });
  const interval = dialog.getByRole("spinbutton", {
    name: "Round interval (s)",
  });
  const start = dialog.getByRole("button", { name: "Run self-test" });
  await expect(interval).toBeHidden();
  await rounds.fill("2");
  await expect(interval).toHaveValue("0");
  for (const invalid of ["-1", "0.5", "3601"]) {
    await interval.fill(invalid);
    await expect(start).toBeDisabled();
  }
  await interval.fill("3600");
  await expect(start).toBeEnabled();
  await interval.fill("60");
  const stop = dialog.getByRole("button", { name: "Stop", exact: true });
  await start.focus();
  await page.keyboard.press("Enter");
  await expect(dialog.getByText("Time until round 2")).toBeInViewport();
  const timer = dialog.getByRole("timer");
  await expect(timer).toHaveText(/00:00:5\d/);
  await expect(exportRounds(page)).toBeHidden();
  await expect(start).toBeFocused();
  await expect(start).toBeDisabled();
  await page.keyboard.press("Space");
  await page.keyboard.press("Tab");
  await expect(stop).toBeFocused();
  await expect(stop).toBeInViewport();
  const complete = dialog.getByText("Loopback measurement complete");
  await expect(complete).toBeHidden();
  await dialog.screenshot({ path: info.outputPath("interval.png") });
  expect(await starts(page)).toHaveLength(1);
  await page.keyboard.press("Enter");
  await expect(start).toBeEnabled({ timeout: 2000 });
  await expect(timer).toHaveCount(0);
  await expect(stop).toBeFocused();
  await expect(stop).toBeDisabled();
  await page.keyboard.press("Space");
  await page.keyboard.press("Shift+Tab");
  await expect(start).toBeFocused();
  await expect(dialog.getByText(/Series ended early/)).toBeVisible();
  expect(await starts(page)).toHaveLength(1);

  await expect(complete).toBeHidden();
  await interval.fill("1");
  await exportRounds(page).scrollIntoViewIfNeeded();
  await expect(exportRounds(page)).toBeInViewport();
  await dialog.screenshot({ path: info.outputPath("partial-series.png") });
  expect(await downloadSeries(page)).toMatchObject({
    plannedRounds: 2,
    completedRounds: 1,
    complete: false,
    stopReason: "user_stop",
    settings: { intervalSeconds: 60 },
    totals: { sentBytes: 256, bitErrors: 0, comparedBits: 1536 },
    rounds: [{ operationId: "fixture-loopback", runTag: "ab1234567890cdef" }],
  });
  await start.click();
  await expect(dialog.getByText(/Rounds completed 2 \/ 2/)).toBeVisible();
  await expect(complete).toBeVisible();
  const calls = await starts(page);
  expect(calls).toHaveLength(3);
  for (const [index, call] of calls.entries())
    expect(call.params).toEqual({
      ...virtualParams,
      sessionRevision: String(1 + 3 * index),
    });
});

test("a single test can stop from the keyboard before the Host permission check completes", async ({
  page,
}) => {
  const { dialog } = await openVirtualLoopback(page, 1);
  const start = dialog.getByRole("button", { name: "Run self-test" });
  const stop = dialog.getByRole("button", { name: "Stop", exact: true });
  await start.press("Enter");
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.automationCheckHeld),
    )
    .toBe(true);
  await page.keyboard.press("Tab");
  await expect(stop).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(stop).toBeDisabled();
  await expect(
    dialog.getByText("Stop requested. Checking whether the test was accepted."),
  ).toBeInViewport({ ratio: 1 });
  await dialog.screenshot({ path: test.info().outputPath("stop-pending.png") });
  await page.evaluate(() => window.workbenchFixture.releaseAutomationCheck());
  await expect(
    dialog.getByText("Stopped before the test was submitted."),
  ).toBeVisible();
  await expect(start).toBeEnabled();
  expect(await starts(page)).toHaveLength(0);
  await start.press("Enter");
  await expect.poll(() => starts(page)).toHaveLength(1);
});

for (const interrupt of ["stop", "configuration", "revision"] as const) {
  test(`loopback prevents a second write after ${interrupt} during permission check`, async ({
    page,
  }) => {
    const { dialog } = await openVirtualLoopback(page, 2);
    await dialog.getByRole("spinbutton", { name: "Test rounds" }).fill("3");
    await dialog.getByRole("button", { name: "Run self-test" }).click();
    await expect
      .poll(() =>
        page.evaluate(() => window.workbenchFixture.automationCheckHeld),
      )
      .toBe(true);
    await expect(dialog.getByText("Rounds completed 1 / 3")).toBeVisible();
    if (interrupt === "stop")
      await dialog.getByRole("button", { name: "Stop", exact: true }).click();
    await page.evaluate((reason) => {
      const fixture = window.workbenchFixture;
      if (reason === "configuration") fixture.suiteConfigurationRevision = "2";
      if (reason === "revision") fixture.calendarSessionRevision = "5";
      fixture.releaseAutomationCheck();
    }, interrupt);
    await expect(dialog.getByText(/Series ended early/)).toBeVisible();
    if (interrupt !== "stop")
      await expect(
        dialog.getByText(/The next round was not submitted/),
      ).toBeVisible();
    await expect(
      dialog.getByRole("button", { name: "Run self-test" }),
    ).toBeEnabled();
    expect(await starts(page)).toHaveLength(1);
    expect(await downloadSeries(page)).toMatchObject({
      completedRounds: 1,
      stopReason: interrupt === "stop" ? "user_stop" : "session_changed",
    });
  });
}

test("switching loopback targets keeps wiring visible and never carries it to another port", async ({
  page,
}, info) => {
  const name = "Bench-42 · " + "USB-UART-Engineering-".repeat(7) + "Station-08";
  const virtual = "A Virtual Echo";
  const hostId = "workbench-gui-host";
  await seedWorkbenchFixture(page, {
    sidebarCollapsed: true,
    language: "en",
    theme: "light",
    device: {
      deviceId: "virtual:echo",
      systemName: virtual,
      hostId,
      fingerprint: { transport: "virtual", evidence: "unreliable" },
      capabilities,
    },
    secondDevice: {
      deviceId: "fixture-serial",
      systemName: name,
      hostId,
      fingerprint: { transport: "serial", evidence: "unreliable" },
      capabilities,
    },
    automation: { action: spec, state: "held" },
  });
  await page.setViewportSize({ width: 860, height: 600 });
  await page.goto("./#/");
  const open = async (port: string) => {
    await page
      .getByRole("button", { name: "Open " + port, exact: true })
      .click();
    await expect(
      page.getByRole("tab", { name: port, exact: true }),
    ).toHaveAttribute("aria-selected", "true");
  };
  const tool = async () =>
    (await openLoopback(page, "Loopback self-test")).dialog;
  await open(virtual);
  const dialog = await tool();
  const start = dialog.getByRole("button", { name: "Run self-test" });
  const wiring = dialog.getByRole("checkbox", { name: /wired together/ });
  await expect(dialog.getByText(/Virtual loopback/)).toBeVisible();
  await expect(wiring).toHaveCount(0);
  await expect(start).toBeEnabled();
  await page.keyboard.press("Escape");
  await page
    .getByRole("combobox", { name: "Choose device", exact: true })
    .click();
  await page.getByRole("option").filter({ hasText: "Bench-42" }).click();
  await open(name);
  await page.setViewportSize({ width: 390, height: 340 });
  await tool();
  await expect(wiring).not.toBeChecked();
  await expect(start).toBeDisabled();
  await dialog.screenshot({ path: info.outputPath("physical-first.png") });
  await expect(wiring).toBeInViewport({ ratio: 1 });
  await expect(wiring).toHaveAccessibleName(
    "TX and RX on this port are wired together " + name,
  );
  await expect(
    dialog.getByText("Physical serial port", { exact: true }),
  ).toBeInViewport({ ratio: 1 });
  await expect(dialog.getByRole("spinbutton").last()).toBeInViewport({
    ratio: 1,
  });
  await expect(start).toBeInViewport({ ratio: 1 });
  await wiring.press("Space");
  await expect(start).toBeEnabled();
  await page.keyboard.press("Escape");
  await page.getByRole("tab", { name: virtual, exact: true }).click();
  await tool();
  await expect(wiring).toHaveCount(0);
  await expect(start).toBeEnabled();
  await dialog.screenshot({ path: info.outputPath("virtual-return.png") });
  await page.keyboard.press("Escape");
  await page.getByRole("tab", { name, exact: true }).click();
  await tool();
  await expect(wiring).not.toBeChecked();
  await expect(start).toBeDisabled();
  expect(await starts(page)).toHaveLength(0);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("short physical-port tool requires wiring and waits for cancelled terminal state", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 420, height: 460 });
  const name = "COM7 USB UART Engineering Bench";
  await seedWorkbenchFixture(page, {
    language: "zh",
    theme: "dark",
    device: {
      deviceId: "device",
      hostId: "workbench-gui-host",
      systemName: name,
      fingerprint: { transport: "serial", evidence: "unreliable" },
      capabilities,
    },
    automation: { action: spec, state: "held" },
  });
  await page.goto("./#/");
  await page.getByRole("button", { name: "打开 " + name, exact: true }).click();
  const { dialog } = await openLoopback(page, "环回自检");
  const start = dialog.getByRole("button", { name: "启动自检" });
  await expect(dialog.getByRole("spinbutton")).toHaveCount(4);
  const confirmation = dialog.getByRole("checkbox", { name: /已短接/ });
  await expect(confirmation).toHaveAccessibleName(
    "已短接此端口的 TX 和 RX " + name,
  );
  await expect(start).toBeDisabled();
  expect(await starts(page)).toHaveLength(0);
  await confirmation.check();
  const count = dialog.getByRole("spinbutton", { name: "帧数", exact: true });
  const timeout = dialog.getByRole("spinbutton", { name: /每帧等待/ });
  await timeout.fill("5000");
  await expect(start).toBeDisabled();
  await expect(timeout).toHaveAccessibleDescription(/15 秒/);
  await expect(count).toHaveAccessibleDescription(/15 秒/);
  expect(await starts(page)).toHaveLength(0);
  await timeout.fill("500");
  await expect(dialog.getByText("计划发送 256 B。")).toBeInViewport();
  await expect(count).not.toHaveAttribute("aria-invalid", "true");
  await expect(start).toBeInViewport();
  await dialog.screenshot({ path: info.outputPath("loopback-narrow.png") });
  await start.click();
  await expect(dialog.getByText(/运行中，已比较/)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await openLoopback(page, "环回自检");
  await dialog.getByRole("button", { name: "停止", exact: true }).click();
  await expect(dialog.getByText("等待任务停止。")).toBeVisible();
  await waitForAutomationCancellation(page, "fixture-loopback");
  await expect(dialog.getByText("环回自检已取消。")).toBeHidden();
  await page.evaluate(() =>
    window.workbenchFixture.finishAutomationCancellation(),
  );
  await expect(dialog.getByText("环回自检已取消。")).toBeVisible();
  expect(await starts(page)).toEqual([
    expect.objectContaining({
      params: expect.objectContaining({
        source: "serial_loopback",
        wired: true,
      }),
    }),
  ]);
});
