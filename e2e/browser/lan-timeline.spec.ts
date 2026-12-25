import { expect, test } from "@playwright/test";
import { observations, seedWorkbenchFixture } from "./workbench.fixture";
import { workbenchStreamItems } from "./workbench-stream.fixture";

test("desktop LAN route aligns remote and local RX via separate session metrics and releases the local reader", async ({
  page,
}, info) => {
  const owner = { hostId: "paired-owner", address: "192.168.1.8:8022" };
  await page.setViewportSize({ width: 1240, height: 800 });
  await seedWorkbenchFixture(page, {
    lanOwner: { ...owner, observedMonoNs: "2223456789" },
    observations,
    theme: "dark",
  });
  await page.goto("./#/");
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const readers = () =>
    page.evaluate(() => window.workbenchFixture.rawSubscriptions.length);
  await button("Open Virtual serial").click();
  await expect.poll(readers).toBe(1);
  await button("Workspace menu").click();
  await page.getByRole("menuitem", { name: "LAN connection" }).click();
  const panel = page.getByRole("dialog", { name: "LAN connection" });
  await panel
    .getByLabel("Connection information")
    .fill(JSON.stringify({ ...owner, fingerprint: "b".repeat(64) }));
  await panel.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(panel).toHaveCount(0);
  await button("Open Shared UART").click();
  await expect(
    page.getByRole("tab", { name: "Shared UART", exact: true }),
  ).toBeVisible();
  await expect.poll(readers).toBe(1);
  await button("Workspace menu").press("ArrowDown");
  await page
    .getByRole("menuitem", { name: "Compare live sessions", exact: true })
    .click();
  const dialog = page.getByRole("dialog", { name: "Compare live sessions" });
  await button("Device timeline").click();
  const local = button("Local · Virtual serial");
  await local.click();
  await expect.poll(readers).toBe(2);
  const rx = workbenchStreamItems().find(
    (item) => item.kind === "source" && item.event.kind === "rx",
  );
  if (rx?.kind !== "source" || rx.event.kind !== "rx")
    throw Error("Missing RX");
  const template = rx.event;
  for (const [sessionId, hostId, start] of [
    ["session", "workbench-gui-host", 200000000],
    ["shared-session", owner.hostId, 2200000000],
  ] as const) {
    const items = [0, 1, 2].map((index) => ({
      kind: "source",
      event: {
        ...template,
        hostId,
        sessionId,
        eventSeq: String(index + 1),
        time: {
          ...template.time,
          receivedWallTime:
            hostId === owner.hostId
              ? "2026-11-10T11:22:3" + (5 - index) + "Z"
              : template.time.receivedWallTime,
          clockId: "clock-1",
          sourceMonoNs: String(start + index * 10000000),
          precision: {
            source: "host_read",
            resolutionNs: "1000000",
            syncMethod: "host_suspend_inclusive_quantized",
          },
        },
        payload: {
          bytesBase64: "T0s=",
          byteStart: String(index * 2),
          byteEnd: String(index * 2 + 2),
        },
      },
    }));
    expect(
      await page.evaluate(
        ({ items, sessionId }) =>
          window.workbenchFixture.emitRaw(items, sessionId),
        { items, sessionId },
      ),
    ).toBe(1);
  }
  const peer = dialog.getByRole("group", { name: "Shared UART", exact: true });
  const here = dialog.getByRole("group", {
    name: "Local · Virtual serial",
    exact: true,
  });
  await expect(here.getByRole("slider")).toHaveAttribute("aria-valuenow", "2");
  await peer.getByRole("slider").press("Home");
  await expect(here.getByText("No matching RX")).toBeVisible();
  await button("Calibrate clocks").click();
  await expect(button("Clear calibration")).toBeVisible();
  await expect(dialog.getByText(/Local − remote -2 s/)).toBeVisible();
  await expect(here.getByRole("slider")).toHaveAttribute("aria-valuenow", "0");
  await expect(here).toContainText("200000000 ns · Δ 0 ns");
  await expect(peer).toContainText("2200000000 ns · Δ 0 ns");
  await peer.getByRole("slider").press("End");
  await expect(peer).toContainText("Event 3");
  await expect(peer).toContainText("2220000000 ns · Δ 0 ns");
  await expect(here).toContainText("220000000 ns · Δ 0 ns");
  await expect(peer).toContainText("clock-1");
  await expect(dialog).toContainText("estimated error ±1 ms");
  const queries = await page.evaluate(() =>
    window.workbenchFixture.queryInputs
      .filter((q) => q.actionId === "session.metrics")
      .map((q) => [q.target.hostId, q.target.sessionId]),
  );
  expect(queries.slice(-3)).toEqual([
    ["workbench-gui-host", "session"],
    [owner.hostId, "shared-session"],
    ["workbench-gui-host", "session"],
  ]);
  await dialog.screenshot({ path: info.outputPath("lan-clock.png") });
  await button("Clear calibration").click();
  await expect(here.getByText("No matching RX")).toBeVisible();
  await peer.getByRole("slider").press("Home");
  await expect(peer.getByRole("slider")).toHaveAttribute("aria-valuenow", "0");
  await local.click();
  await expect.poll(readers).toBe(1);
  await expect(here).toHaveCount(0);
  await expect(peer.getByRole("slider")).toBeVisible();
  await expect(peer.getByRole("slider")).toHaveAttribute("aria-valuenow", "0");
  await local.click();
  await expect.poll(readers).toBe(2);
  await expect(button("Calibrate clocks")).toBeVisible();
  await expect(peer.getByRole("slider")).toHaveAttribute("aria-valuenow", "0");
  await expect(peer.getByRole("button", { name: "Pinned" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await button("Calibrate clocks").click();
  await expect(button("Clear calibration")).toBeVisible();
  const remoteToggle = dialog.getByRole("button", {
    name: "Shared UART",
    exact: true,
  });
  await remoteToggle.click();
  await expect(peer).toHaveCount(0);
  await expect(button("Clear calibration")).toHaveCount(0);
  await expect(button("Calibrate clocks")).toHaveCount(0);
  await remoteToggle.click();
  await button("Calibrate clocks").click();
  await expect(button("Clear calibration")).toBeVisible();
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.setSharedConnectionAvailable(false),
    ),
  ).toBe(1);
  await expect(button("Clear calibration")).toHaveCount(0);
  await expect.poll(readers).toBe(0);
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.invocations.filter(
        (call) => call.actionId === "session.tx",
      ),
    ),
  ).toHaveLength(0);
});
