import { pasteLines } from "./automation-hex";
import { checkDisplayScale } from "./display-scale";
import { tailVisible } from "./visible-label";
import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import type {
  ActivitySummary,
  ActionSpec,
  LanAccessResult,
  ObjectRef,
  Operation,
} from "@serial-workbench/contracts";
import {
  validateActionSpec,
  validateObjectRef,
  validateOperation,
  validateReplayReadResult,
} from "../../packages/contracts/src/generated/validators.mjs";
import { repeatEnterAfterTab } from "./keyboard";
import { releaseAfterChange } from "./schedule-activation";
import { defaults, builtinAutomation } from "./json-fixtures";
import { builtinCommandSequenceAction } from "../../packages/plugin-sdk/examples/reference-automation/command-sequence-model";
import { builtinRepeatSendAction } from "../../packages/plugin-sdk/examples/reference-automation/repeat-send-settings";
import { builtinCalendarTaskAction } from "../../packages/plugin-sdk/examples/reference-automation/calendar-settings";
import { session } from "../../src/features/workbench/test-fixtures";
import { operation } from "../../src/features/workbench/test-fixtures";
import { en } from "../../src/i18n/en";
import { zhCN } from "../../src/i18n/zh-CN";
import {
  fixtureDevice,
  publishSessionChange,
  seedWorkbenchFixture,
} from "./workbench.fixture";
import { rxSource, workbenchStreamItems } from "./workbench-stream.fixture";

test("LAN session permissions track effective access and lease by epoch", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, {
    language: "en",
    existingSessionEpoch: "1",
  });
  await page.goto("./#/");
  await publishSessionChange(page, 2, {
    lease: {
      kind: "file_protocol",
      state: "active",
      leaseId: "transfer",
      actorId: "member-b",
      sessionId: "session",
      sessionEpoch: "1",
      ownerOperationId: "operation",
      executionMode: "independent",
      expiresAtMonoNs: "5000",
    },
  });
  const setStatus = (epoch?: string) =>
    page.evaluate((sessionEpoch) => {
      const hostId = "workbench-gui-host";
      window.workbenchFixture.setLanStatus(
        sessionEpoch
          ? {
              localPeer: { hostId, fingerprint: "a".repeat(64) },
              listener: { kind: "listening", address: "127.0.0.1:9000" },
              peers: [
                {
                  version: { pairingId: "live", revision: "1" },
                  peer: { hostId: "peer-live", fingerprint: "c".repeat(64) },
                  shares: [
                    {
                      target: {
                        hostId,
                        kind: "session",
                        id: "session",
                        sessionId: "session",
                        sessionEpoch: "1",
                      },
                      access: "operate",
                    },
                  ],
                  connectedActors:
                    sessionEpoch === "1" ? ["member-a", "member-b"] : [],
                  sessionClients: [
                    {
                      sessionId: "session",
                      sessionEpoch,
                      readOnly: 1,
                      operate: 1,
                    },
                  ],
                },
              ],
            }
          : undefined,
      );
    }, epoch);
  await setStatus("1");
  await page.goto("./#/settings?focus=lanAccess");
  await page.getByRole("button", { name: "Manage sharing" }).click();
  const list = page.getByRole("region", { name: "Session permissions" });
  const counts = "Connected · View only 1 · Can operate 1";
  await expect(list).toContainText(counts);
  await expect(list).toContainText("Holds lease");
  await expect(list).not.toContainText("member-b");
  await setStatus();
  await expect(list).toContainText("Live status unavailable", {
    timeout: 8000,
  });
  await expect(list).not.toContainText(counts);
  await expect(list).toContainText("View and operate");
  await setStatus("2");
  await expect(list).toContainText("No connected clients with access", {
    timeout: 8000,
  });
  await expect(list).not.toContainText("Holds lease");
  await expect(list).not.toContainText(counts);
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.lanCommands.every(
        (action) => action.kind === "status",
      ),
    ),
  ).toBe(true);
});

async function confirmUnpair(page: Page) {
  const dialog = page.getByRole("dialog", {
    name: en["lanAccess.unpairTitle"],
  });
  await dialog
    .getByRole("button", { name: en["lanAccess.confirmUnpair"] })
    .click();
}

const sharedPeer = { hostId: "paired-computer", fingerprint: "f".repeat(64) };
const sharedTarget = {
  hostId: "workbench-gui-host",
  kind: "session",
  id: "session",
  sessionId: "session",
  sessionEpoch: "1",
};

function lanClientStatus(revision?: string): LanAccessResult {
  const clients = [
    { actorId: "member-a", canOperate: true },
    {
      actorId: "member-b",
      canOperate: !revision,
      ...(revision ? { restrictionRevision: revision } : {}),
    },
  ];
  return {
    localPeer: { hostId: sharedTarget.hostId, fingerprint: "a".repeat(64) },
    listener: { kind: "listening", address: "127.0.0.1:9000" },
    peers: [
      {
        peer: sharedPeer,
        version: { pairingId: "initial", revision: "1" },
        shares: [{ target: sharedTarget, access: "operate" }],
        connectedActors: clients.map(({ actorId }) => actorId),
        sessionClients: [
          {
            sessionId: sharedTarget.sessionId,
            sessionEpoch: sharedTarget.sessionEpoch,
            readOnly: revision ? 1 : 0,
            operate: revision ? 1 : 2,
            clients,
          },
        ],
      },
    ],
  };
}

for (const language of ["en", "zh"] as const) {
  test(`LAN sharing keeps saved access visible before the session arrives (${language})`, async ({
    page,
  }, info) => {
    const t = language === "en" ? en : zhCN;
    await page.setViewportSize({ width: 400, height: 590 });
    await seedWorkbenchFixture(page, {
      language,
      existingSessionEpoch: "1",
      readOnly: true,
    });
    await page.goto("./#/settings?focus=lanAccess");
    const saved = lanClientStatus();
    await page.evaluate(
      (value) => window.workbenchFixture.setLanStatus(value),
      saved,
    );
    await page.getByRole("button", { name: t["lanAccess.manage"] }).click();
    const panel = page.getByRole("dialog", { name: t["lanAccess.title"] });
    await panel
      .getByRole("button", {
        name: t["lanAccess.managePeer"].replace("{name}", sharedPeer.hostId),
      })
      .click();
    const unavailable = panel.getByText(
      t["lanAccess.sharedSessionsUnavailable"],
    );
    await expect(unavailable).toBeVisible();
    await expect(panel.getByText(t["lanAccess.noOpenSession"])).toHaveCount(0);
    await panel.screenshot({
      path: info.outputPath("sharing-await-session.png"),
    });
    await publishSessionChange(page, 2, { sessionEpoch: "1", readOnly: false });
    await expect(unavailable).toHaveCount(0);
    await expect(panel.locator("#lan-session-0")).toHaveText(
      t["lanAccess.operate"],
    );
    await expect(
      panel.getByRole("button", { name: t["lanAccess.save"] }),
    ).toHaveCount(0);
    expect(
      await page.evaluate(() => window.workbenchFixture.lanStatus()),
    ).toEqual(saved);
  });
}

async function openLanClients(
  page: Page,
  revision?: string,
  language: "en" | "zh" = "en",
) {
  const t = language === "en" ? en : zhCN;
  await seedWorkbenchFixture(page, {
    language,
    sharedSettings: language === "zh" ? { fontSize: "lg" } : undefined,
    existingSessionEpoch: "1",
  });
  await page.goto("./#/settings?focus=lanAccess");
  await page.evaluate(
    (value) => window.workbenchFixture.setLanStatus(value),
    lanClientStatus(revision),
  );
  await page.getByRole("button", { name: t["lanAccess.manage"] }).click();
  const list = page.getByRole("region", { name: t["lanAccess.collaborators"] });
  await expect(list).not.toContainText("member-b");
  await list
    .getByRole("button", { name: t["lanAccess.clients"], exact: true })
    .click();
  return {
    list,
    selected: list.getByRole("group", { name: "member-b", exact: true }),
    sibling: list.getByRole("group", { name: "member-a", exact: true }),
    nextResult: (value: LanAccessResult) =>
      page.evaluate((status) => {
        window.workbenchFixture.nextLanControlResult = status;
      }, value),
    commands: () =>
      page.evaluate(() => ({
        takeovers: window.workbenchFixture.lanTakeovers,
        changes: window.workbenchFixture.lanCommands.filter(
          (action) => action.kind !== "status",
        ),
      })),
  };
}

async function cacheClientPage(page: Page) {
  await page.evaluate(() => {
    location.hash = "#/";
  });
  const draft = page.getByRole("textbox", {
    name: en["workbench.draft"],
    exact: true,
  });
  await draft.fill("Keep local");
  return draft;
}
async function backToClients(page: Page) {
  await page.evaluate(() => {
    location.hash = "#/settings?focus=lanAccess";
  });
  await expect(
    page.getByRole("dialog", { name: en["lanAccess.title"], exact: true }),
  ).toBeVisible();
}

for (const restore of [false, true]) {
  const operation = restore ? "restore" : "takeover";
  const first = restore ? en["lanAccess.restore"] : en["lanAccess.takeover"];
  const second = restore
    ? en["lanAccess.confirmRestore"]
    : en["lanAccess.confirmTakeover"];
  const result = restore
    ? en["lanAccess.restoreDone"]
    : en["lanAccess.takeoverDone"];
  const version = restore ? "21" : undefined;
  const next = () => lanClientStatus(restore ? undefined : "22");
  for (const interruption of ["leave", "reopen"] as const) {
    test(`LAN client review cancels ${operation} on ${interruption}`, async ({
      page,
    }) => {
      const { selected, commands, nextResult } = await openLanClients(
        page,
        version,
      );
      const start = selected.getByRole("button", { name: first, exact: true });
      await start.click();
      await nextResult(next());
      const release = await holdLanRequest(page);
      await selected.getByRole("button", { name: second, exact: true }).click();
      await expect
        .poll(() => page.evaluate(() => !window.workbenchFixture.lanStatusGate))
        .toBe(true);
      const checking = selected.getByRole("button", {
        name: en["lanAccess.checkingClient"],
      });
      await expect(checking).toHaveAttribute("aria-busy", "true");
      await expect(checking).toBeDisabled();
      if (interruption === "leave") {
        await cacheClientPage(page);
        await backToClients(page);
        await expect(
          page.getByRole("heading", {
            name: en["lanAccess.title"],
            exact: true,
          }),
        ).toBeFocused();
        await page.keyboard.press("Enter");
      } else {
        await publishSessionChange(page, 2, { sessionEpoch: "2" });
        await expect(selected).toHaveCount(0);
      }
      await release();
      expect(await commands()).toEqual({ takeovers: [], changes: [] });
      await expect(page.getByText(result, { exact: true })).toHaveCount(0);
      if (interruption === "leave") await expect(start).toBeEnabled();
      expect(
        await page.evaluate(() => window.workbenchFixture.sentBytes),
      ).toEqual([]);
    });
  }
  test(`LAN client review expires before confirming ${operation} on a return`, async ({
    page,
  }) => {
    const { selected, commands } = await openLanClients(page, version);
    const start = selected.getByRole("button", { name: first, exact: true });
    await start.press("Enter");
    await expect(
      selected.getByRole("button", { name: second, exact: true }),
    ).toBeFocused();
    await cacheClientPage(page);
    await backToClients(page);
    await expect(start).toBeVisible({ timeout: 1500 });
    await start.press("Enter");
    expect(await commands()).toEqual({ takeovers: [], changes: [] });
    await expect(
      selected.getByRole("button", { name: second, exact: true }),
    ).toBeFocused();
  });
  test(`LAN client review keeps a submitted ${operation} receipt on return`, async ({
    page,
  }, info) => {
    const { selected, commands, nextResult } = await openLanClients(
      page,
      version,
    );
    await selected.getByRole("button", { name: first, exact: true }).click();
    await nextResult(next());
    const release = await holdLanRequest(page, "lanChangeGate");
    await selected
      .getByRole("button", { name: second, exact: true })
      .press("Enter");
    await expect
      .poll(async () => {
        const calls = await commands();
        return calls.takeovers.length + calls.changes.length;
      })
      .toBe(1);
    const pending = selected.getByRole("button", {
      name: en[restore ? "lanAccess.restoring" : "lanAccess.takingOver"],
    });
    await expect(pending).toBeFocused();
    await expect(pending).toBeDisabled();
    await expect(pending).toHaveAttribute("aria-busy", "true");
    await expect(pending).toHaveCSS("opacity", "1");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Space");
    const draft = await cacheClientPage(page);
    await release();
    await expect(draft).toBeFocused();
    await expect(draft).toHaveValue("Keep local");
    await backToClients(page);
    await expect(page.getByText(result, { exact: true })).toBeVisible({
      timeout: 1800,
    });
    await expect(
      selected.getByRole("button", {
        name: restore ? en["lanAccess.takeover"] : en["lanAccess.restore"],
        exact: true,
      }),
    ).toBeEnabled();
    const receipt = page.getByRole("status").filter({ hasText: result });
    await expect(receipt).toBeFocused();
    await expect(receipt).toContainText("member-b");
    await expect(receipt).toContainText(sharedPeer.hostId);
    await expect(receipt).toContainText("Virtual serial");
    await page.keyboard.press("Enter");
    await page.screenshot({ path: info.outputPath(operation + "-result.png") });
    const calls = await commands();
    expect(calls.takeovers.length + calls.changes.length).toBe(1);
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });
}

test("LAN client review separates the selected client in a narrow window", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 340, height: 520 });
  const { selected, sibling, nextResult, commands } = await openLanClients(
    page,
    "64",
    "zh",
  );
  await selected
    .getByRole("button", { name: zhCN["lanAccess.restore"] })
    .click();
  await nextResult(lanClientStatus());
  const release = await holdLanRequest(page, "lanChangeGate");
  await selected
    .getByRole("button", { name: zhCN["lanAccess.confirmRestore"] })
    .press("Enter");
  const pending = selected.getByRole("button", {
    name: zhCN["lanAccess.restoring"],
  });
  await expect(pending).toBeFocused();
  await expect(
    sibling.getByRole("button", { name: zhCN["lanAccess.takeover"] }),
  ).toBeDisabled();
  await expect(
    page
      .locator('[aria-busy="true"]')
      .filter({ hasText: zhCN["lanAccess.restoring"] }),
  ).toHaveCount(1);
  const panel = page.getByRole("dialog", { name: zhCN["lanAccess.title"] });
  expect(
    await panel.evaluate((e) => e.scrollWidth - e.clientWidth),
  ).toBeLessThanOrEqual(1);
  await expect(pending).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath("restore-pending-zh.png") });
  await release();
  const action = selected.getByRole("button", {
    name: zhCN["lanAccess.takeover"],
  });
  await expect(action).toBeFocused();
  await expect(action).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath("restore-result-zh.png") });
  expect((await commands()).changes).toMatchObject([
    { kind: "restoreWrite", actorId: "member-b", revision: "64" },
  ]);
});

test("LAN client keyboard cancellation returns to the original control", async ({
  page,
}, info) => {
  const { list, selected, commands } = await openLanClients(page);
  const start = selected.getByRole("button", {
    name: "Take over",
    exact: true,
  });
  await start.press("Enter");
  const cancel = selected.getByRole("button", { name: "Cancel" });
  await cancel.press("Enter");
  await expect(start).toBeFocused();
  await start.press("Enter");
  await expect(cancel).toBeVisible();
  await page.screenshot({ path: info.outputPath("lan-cancel.png") });
  await page.keyboard.down("Escape");
  await expect(start).toBeFocused();
  await page.keyboard.down("Escape");
  await page.keyboard.up("Escape");
  await expect(list).toBeVisible();
  await expect(start).toBeFocused();
  await expect(cancel).toHaveCount(0);
  expect(await commands()).toEqual({ takeovers: [], changes: [] });
});

for (const leaveRow of [true, false]) {
  test(`LAN client removal keeps focus ${leaveRow ? "outside the list" : "on the sharing dialog"}`, async ({
    page,
  }) => {
    const { selected, list, commands } = await openLanClients(page);
    const panel = page.getByRole("dialog", { name: "LAN sharing" });
    const input = panel.getByLabel(en["lanAccess.peer"]);
    await selected
      .getByRole("button", { name: "Take over", exact: true })
      .press("Enter");
    if (leaveRow) await input.focus();
    await page.evaluate(
      (status) => window.workbenchFixture.setLanStatus(status),
      { ...lanClientStatus(), peers: [] },
    );
    await expect(list).toHaveCount(0, { timeout: 8000 });
    await expect(
      leaveRow ? input : panel.getByRole("heading", { name: "LAN sharing" }),
    ).toBeFocused();
    expect(await commands()).toEqual({ takeovers: [], changes: [] });
  });
}

test("LAN client choice shows the same port identity when editing a peer", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 360, height: 590 });
  await seedWorkbenchFixture(page, {
    language: "en",
    theme: "dark",
    existingSessionEpoch: "1",
    secondDevice: { ...fixtureDevice, deviceId: "second-board" },
  });
  await page.goto("./#/settings?focus=lanAccess");
  await page.evaluate(
    (value) => window.workbenchFixture.setLanStatus(value),
    lanClientStatus(),
  );
  await page.getByRole("button", { name: "Manage sharing" }).click();
  const dialog = page.getByRole("dialog", { name: "LAN sharing" });
  const list = dialog.getByRole("region", { name: "Session permissions" });
  await list.getByRole("button", { name: "Clients", exact: true }).click();
  const name = "Virtual serial · device";
  await dialog.screenshot({ path: info.outputPath("lan-narrow.png") });
  await expect(list.getByRole("heading", { name, exact: true })).toBeVisible();
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
    true,
  );
  await list
    .getByRole("button", { name: "Edit permissions for paired-computer" })
    .click();
  await expect(
    dialog.getByRole("combobox", { name, exact: true }),
  ).toBeVisible();
  await expect(
    dialog.getByRole("checkbox", {
      name: en["lanAccess.recordingFor"].replace("{name}", name),
    }),
  ).toBeVisible();
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
    true,
  );
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.lanCommands.every((a) => a.kind === "status"),
    ),
  ).toBe(true);
});

test("LAN session permissions take over and restore only the selected client", async ({
  page,
}) => {
  const { list, selected, sibling, nextResult, commands } =
    await openLanClients(page);
  const takeover = selected.getByRole("button", {
    name: "Take over",
    exact: true,
  });
  const other = sibling.getByRole("button", { name: "Take over", exact: true });
  await takeover.click();
  await list.getByRole("button", { name: "Cancel", exact: true }).click();
  expect(await commands()).toEqual({ takeovers: [], changes: [] });
  await takeover.click();
  await nextResult(lanClientStatus("71"));
  await list.getByRole("button", { name: "Confirm takeover" }).click();
  await expect(
    page.getByText(en["lanAccess.takeoverDone"], { exact: true }),
  ).toBeVisible();
  await expect(list).toContainText("Connected · View only 1 · Can operate 1");
  await expect(other).toBeEnabled();
  const takeovers = [{ target: sharedTarget, actorId: "member-b" }];
  expect(await commands()).toEqual({ takeovers, changes: [] });
  await selected.getByRole("button", { name: "Restore access" }).click();
  await nextResult(lanClientStatus());
  await list.getByRole("button", { name: "Confirm restore" }).click();
  await expect(
    page.getByText(en["lanAccess.restoreDone"], { exact: true }),
  ).toBeVisible();
  await expect(list).toContainText("Connected · View only 0 · Can operate 2");
  await expect(other).toBeEnabled();
  await expect(takeover).toBeEnabled();
  expect(await commands()).toEqual({
    takeovers,
    changes: [
      {
        kind: "restoreWrite",
        peer: sharedPeer,
        target: sharedTarget,
        actorId: "member-b",
        revision: "71",
      },
    ],
  });
});

for (const action of ["takeover", "restore"] as const) {
  test(`LAN session permissions require a fresh Enter to confirm ${action}`, async ({
    page,
  }) => {
    const restore = action === "restore";
    const { selected, commands, nextResult } = await openLanClients(
      page,
      restore ? "71" : undefined,
    );
    const start = selected.getByRole("button", {
      name: restore ? "Restore access" : "Take over",
      exact: true,
    });
    const confirm = selected.getByRole("button", {
      name: restore ? "Confirm restore" : "Confirm takeover",
      exact: true,
    });
    await start.focus();
    await page.keyboard.down("Enter");
    await expect(confirm).toBeFocused();
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    expect(await commands()).toEqual({ takeovers: [], changes: [] });
    await expect(confirm).toBeFocused();
    await nextResult(lanClientStatus(restore ? undefined : "71"));
    await page.keyboard.press("Enter");
    await expect(
      selected.getByRole("button", {
        name: restore ? "Take over" : "Restore access",
        exact: true,
      }),
    ).toBeFocused();
    await expect(
      page.getByText(
        en[restore ? "lanAccess.restoreDone" : "lanAccess.takeoverDone"],
        { exact: true },
      ),
    ).toBeVisible();
    expect(await commands()).toEqual(
      restore
        ? {
            takeovers: [],
            changes: [
              {
                kind: "restoreWrite",
                peer: sharedPeer,
                target: sharedTarget,
                actorId: "member-b",
                revision: "71",
              },
            ],
          }
        : {
            takeovers: [{ target: sharedTarget, actorId: "member-b" }],
            changes: [],
          },
    );
  });
}

test("LAN session permissions never report success after a failed takeover", async ({
  page,
}) => {
  const { list, selected, commands } = await openLanClients(page);
  await selected
    .getByRole("button", { name: "Take over", exact: true })
    .click();
  await list.getByRole("button", { name: "Confirm takeover" }).click();
  await expect(
    page.getByText(en["nativeError.hostBusy"], { exact: true }),
  ).toBeVisible();
  await expect(page.getByText(en["lanAccess.takeoverDone"])).toHaveCount(0);
  await expect(list).toContainText("Connected · View only 0 · Can operate 2", {
    timeout: 8000,
  });
  expect(await commands()).toEqual({
    takeovers: [{ target: sharedTarget, actorId: "member-b" }],
    changes: [],
  });
});

test("LAN session permissions keep a rejected restore read-only", async ({
  page,
}) => {
  const { list, selected, commands } = await openLanClients(page, "82");
  await selected.getByRole("button", { name: "Restore access" }).click();
  await list.getByRole("button", { name: "Confirm restore" }).click();
  await expect(
    page.getByText(en["nativeError.hostBusy"], { exact: true }),
  ).toBeVisible();
  await expect(page.getByText(en["lanAccess.restoreDone"])).toHaveCount(0);
  await expect(list).toContainText("Connected · View only 1 · Can operate 1", {
    timeout: 8000,
  });
  expect(await commands()).toEqual({
    takeovers: [],
    changes: [
      {
        kind: "restoreWrite",
        peer: sharedPeer,
        target: sharedTarget,
        actorId: "member-b",
        revision: "82",
      },
    ],
  });
});

for (const restore of [false, true]) {
  test(`LAN client confirmation expires before ${restore ? "restore on permission edit" : "takeover on re-pair"}`, async ({
    page,
  }, info) => {
    const revision = restore ? "87" : undefined;
    const { selected, commands } = await openLanClients(page, revision);
    await selected
      .getByRole("button", {
        name: restore ? "Restore access" : "Take over",
        exact: true,
      })
      .click();
    const next = lanClientStatus(revision);
    next.peers[0]!.version = restore
      ? { pairingId: "initial", revision: "2" }
      : { pairingId: "replaced", revision: "1" };
    await page.evaluate(
      (status) => window.workbenchFixture.setLanStatus(status),
      next,
    );
    await selected
      .getByRole("button", {
        name: restore ? "Confirm restore" : "Confirm takeover",
      })
      .click();
    await expect(page.locator("[data-sonner-toast]")).toHaveCount(1);
    await page.screenshot({
      path: info.outputPath(
        "lan-stale-" + (restore ? "restore" : "takeover") + ".png",
      ),
    });
    expect(await commands()).toEqual({ takeovers: [], changes: [] });
    await expect(
      page.getByText(en["lanAccess.clientChanged"], { exact: true }),
    ).toBeVisible();
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });
}

test("LAN client confirmation expires when a refresh replaces the pairing", async ({
  page,
}) => {
  const { selected, list, commands } = await openLanClients(page);
  const start = selected.getByRole("button", {
    name: "Take over",
    exact: true,
  });
  await start.click();
  const next = lanClientStatus();
  next.peers[0]!.version = { pairingId: "new", revision: "1" };
  next.peers[0]!.sessionClients![0]!.clients!.push({
    actorId: "member-new",
    canOperate: true,
  });
  next.peers[0]!.sessionClients![0]!.operate = 3;
  next.peers[0]!.connectedActors!.push("member-new");
  await page.evaluate(
    (status) => window.workbenchFixture.setLanStatus(status),
    next,
  );
  await expect(list.getByRole("group", { name: "member-new" })).toBeVisible({
    timeout: 8000,
  });
  await expect(start).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(
    selected.getByRole("button", { name: "Confirm takeover" }),
  ).toBeFocused();
  expect(await commands()).toEqual({ takeovers: [], changes: [] });
});

test("LAN client confirmation stays closed after a client leaves and returns", async ({
  page,
}, info) => {
  const { selected, sibling, commands } = await openLanClients(page);
  await selected
    .getByRole("button", { name: "Take over", exact: true })
    .click();
  const confirm = selected.getByRole("button", { name: "Confirm takeover" });
  await expect(confirm).toBeFocused();
  const left = lanClientStatus();
  const peer = left.peers[0]!;
  peer.connectedActors = ["member-a"];
  const members = peer.sessionClients![0]!;
  members.clients = members.clients!.slice(0, 1);
  members.operate = 1;
  await page.evaluate(
    (status) => window.workbenchFixture.setLanStatus(status),
    left,
  );
  await expect(selected).toHaveCount(0, { timeout: 8000 });
  await expect(sibling).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Clients", exact: true }),
  ).toBeFocused();
  await page.evaluate(
    (status) => window.workbenchFixture.setLanStatus(status),
    lanClientStatus(),
  );
  await expect(selected).toBeVisible({ timeout: 8000 });
  await page.screenshot({ path: info.outputPath("lan-return.png") });
  await expect(confirm).toHaveCount(0);
  await expect(
    selected.getByRole("button", { name: "Take over", exact: true }),
  ).toBeEnabled();
  expect(await commands()).toEqual({ takeovers: [], changes: [] });
});

test("LAN session permissions reject a stale restore confirmation", async ({
  page,
}) => {
  const { list, selected, commands } = await openLanClients(page, "90");
  await selected.getByRole("button", { name: "Restore access" }).click();
  await page.evaluate(
    (value) => window.workbenchFixture.setLanStatus(value),
    lanClientStatus("91"),
  );
  await list.getByRole("button", { name: "Confirm restore" }).click();
  await expect(
    page.getByText(en["lanAccess.clientChanged"], { exact: true }),
  ).toBeVisible();
  expect(await commands()).toEqual({ takeovers: [], changes: [] });
});

for (const action of ["save", "unpair", "stop listening", "pair"] as const) {
  test(`LAN sharing rejects a stale ${action} after another window changes permissions`, async ({
    page,
  }) => {
    const initial = lanClientStatus();
    const first = initial.peers[0];
    if (!first) throw new Error("Missing initial LAN peer");
    first.shares = [
      { target: sharedTarget, access: "readOnly", recording: true },
    ];
    const setStatus = (value: LanAccessResult) =>
      page.evaluate(
        (status) => window.workbenchFixture.setLanStatus(status),
        value,
      );
    await seedWorkbenchFixture(page, {
      language: "en",
      existingSessionEpoch: "1",
    });
    await page.goto("./#/settings?focus=lanAccess");
    await setStatus(action === "pair" ? { ...initial, peers: [] } : initial);
    await page.getByRole("button", { name: "Manage sharing" }).click();
    const panel = page.getByRole("dialog", { name: "LAN sharing" });
    const input = panel.getByLabel(en["lanAccess.peer"]);
    await input.fill(JSON.stringify(sharedPeer));
    if (action !== "pair")
      await expect(
        panel.getByRole("button", { name: "Change peer" }),
      ).toBeFocused();
    const control = panel.getByRole("combobox", { name: "Virtual serial" });
    if (action !== "unpair") {
      await control.click();
      await page
        .getByRole("option", { name: "View and operate", exact: true })
        .click();
    }
    const next = lanClientStatus();
    const updated = next.peers[0];
    if (!updated) throw new Error("Missing updated LAN peer");
    updated.version =
      action === "unpair"
        ? { pairingId: "repaired", revision: "1" }
        : { pairingId: "initial", revision: "2" };
    updated.shares = [{ target: sharedTarget, access: "readOnly" }];
    await setStatus(next);
    const name = {
      save: "Save sharing",
      unpair: "Unpair",
      "stop listening": "Stop listening",
      pair: "Trust and pair",
    }[action];
    await panel.getByRole("button", { name, exact: true }).click();
    if (action === "unpair") await confirmUnpair(page);
    await expect(input).toBeFocused();
    await expect(input).toHaveValue("");
    await expect(
      page
        .locator("[data-sonner-toast]")
        .getByText(en["lanAccess.pairingChanged"]),
    ).toBeVisible();
    await expect(
      panel.getByRole("region", { name: "Session permissions" }),
    ).toContainText("View only");
    await input.fill(JSON.stringify(sharedPeer));
    await expect(control).toContainText("View only");
    await expect(
      panel.getByRole("button", { name: "Save sharing" }),
    ).toHaveCount(0);
  });
}

test("LAN session permissions separate observers and operators and respect unpairing in another window", async ({
  page,
}) => {
  await page.setViewportSize({ width: 420, height: 780 });
  await seedWorkbenchFixture(page, {
    language: "en",
    drafts: { unconnected: "Local draft" },
    workspace: {
      ...defaults.workspace,
      captures: [
        {
          hostId: "workbench-gui-host",
          kind: "capture",
          id: "team-log",
          revision: "2",
        },
      ],
    },
  });
  await page.goto("./#/");
  await page
    .getByRole("button", { name: "Open Virtual serial", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Close session", exact: true }),
  ).toBeEnabled();
  await page.goto("./#/settings?focus=lanAccess");
  await page.getByRole("button", { name: "Manage sharing" }).click();
  const panel = page.getByRole("dialog", { name: "LAN sharing" });
  const input = panel.getByLabel(en["lanAccess.peer"]);
  const change = panel.getByRole("button", { name: "Change peer" });
  const control = panel.getByRole("combobox", { name: "Virtual serial" });
  const observer = { hostId: "scope-viewer", fingerprint: "b".repeat(64) };
  const operator = { hostId: "scope-writer", fingerprint: "c".repeat(64) };
  await input.fill(
    JSON.stringify({ hostId: "abandoned", fingerprint: "d".repeat(64) }),
  );
  await panel.getByRole("combobox", { name: "Recording team-log" }).click();
  await page.getByRole("option", { name: "View only · Version 2" }).click();
  for (const [peer, choice] of [
    [observer, "View only"],
    [operator, "View and operate"],
  ] as const) {
    await input.fill(JSON.stringify(peer));
    await control.click();
    await page.getByRole("option", { name: choice, exact: true }).click();
    await panel.getByRole("button", { name: "Trust and pair" }).click();
    await expect(change).toBeFocused();
    await change.click();
    await expect(input).toBeFocused();
  }
  const list = panel.getByRole("region", { name: "Session permissions" });
  await expect(
    list.getByRole("heading", { name: "Virtual serial" }),
  ).toBeVisible();
  const row = (name: string) =>
    list.getByRole("listitem").filter({ hasText: name });
  await expect(row(observer.hostId)).toContainText("View only");
  await expect(row(operator.hostId)).toContainText("View and operate");
  await expect(panel).not.toContainText(observer.fingerprint);
  await expect(panel).not.toContainText(operator.fingerprint);
  const saved = () =>
    page.evaluate(() =>
      window.workbenchFixture.lanCommands
        .filter((item) => item.kind === "setShares")
        .map((item) => item.shares.map((share) => share.target.kind)),
    );
  expect(await saved()).toEqual([["session"], ["session"]]);
  await row(operator.hostId).getByRole("button").click();
  await expect(change).toBeFocused();
  await expect(control).toContainText("View and operate");
  await control.click();
  await page.getByRole("option", { name: "View only", exact: true }).click();
  await panel.getByRole("button", { name: "Save sharing" }).click();
  await expect(change).toBeFocused();
  await change.click();
  await expect(row(operator.hostId)).toContainText("View only");
  await row(observer.hostId).getByRole("button").click();
  await control.click();
  await page.getByRole("option", { name: "View and operate" }).click();
  await page.evaluate(
    (id) => window.workbenchFixture.removeLanPeer(id),
    observer.hostId,
  );
  await panel.getByRole("button", { name: "Save sharing" }).click();
  await expect(
    page
      .locator("[data-sonner-toast]")
      .getByText(en["lanAccess.pairingChanged"]),
  ).toBeVisible();
  await expect(input).toBeFocused();
  await expect(row(observer.hostId)).toHaveCount(0);
  await expect(row(operator.hostId)).toBeVisible();
  expect(await saved()).toHaveLength(3);
});

test("two sharing windows retire an editable grant and a replaced pairing", async ({
  page,
  context,
}) => {
  const owner = await context.newPage();
  for (const view of [page, owner]) {
    await seedWorkbenchFixture(view, {
      language: "en",
      existingSessionEpoch: "1",
    });
    await view.goto("./#/settings?focus=lanAccess");
  }
  const panel = (view: Page) =>
    view.getByRole("dialog", { name: "LAN sharing" });
  const button = (view: Page, name: string) =>
    panel(view).getByRole("button", { name, exact: true });
  const input = (view: Page) => panel(view).getByLabel(en["lanAccess.peer"]);
  const permission = (view: Page) =>
    panel(view).getByRole("combobox", { name: "Virtual serial" });
  const read = (view: Page) =>
    view.evaluate(() => window.workbenchFixture.lanStatus());
  async function syncHost() {
    // 只更新受控 Host 的状态，旧窗口的表单必须保留用户编辑时的版本。
    const latest = await read(owner);
    await page.evaluate(
      (status) => window.workbenchFixture.setLanStatus(status),
      latest,
    );
    return latest;
  }
  async function pair(choice: string) {
    await input(owner).fill(JSON.stringify(sharedPeer));
    await permission(owner).click();
    await owner.getByRole("option", { name: choice, exact: true }).click();
    await button(owner, "Trust and pair").click();
    await expect(button(owner, "Unpair")).toBeEnabled();
  }
  async function rejectStale(action: string) {
    const latest = await syncHost();
    await button(page, action).click();
    if (action === "Unpair") await confirmUnpair(page);
    await expect(input(page)).toBeFocused();
    await expect(input(page)).toHaveValue("");
    await expect(
      page.getByText(en["lanAccess.pairingChanged"], { exact: true }),
    ).toBeVisible();
    expect(await read(page)).toEqual(latest);
    await button(page, "Edit permissions for " + sharedPeer.hostId).click();
    await expect(permission(page)).toHaveText("View only");
    await expect(button(page, "Save sharing")).toHaveCount(0);
  }
  await owner.getByRole("button", { name: "Manage sharing" }).click();
  await pair("View and operate");
  const initial = await syncHost();
  await page.getByRole("button", { name: "Manage sharing" }).click();
  await button(page, "Edit permissions for " + sharedPeer.hostId).click();
  await panel(page)
    .getByRole("checkbox", { name: "Allow recording for Virtual serial" })
    .click();
  await permission(owner).click();
  await owner.getByRole("option", { name: "View only", exact: true }).click();
  await button(owner, "Save sharing").click();
  await expect(button(owner, "Save sharing")).toHaveCount(0);
  const reduced = await read(owner);
  expect(reduced.peers[0]?.version.pairingId).toBe(
    initial.peers[0]?.version.pairingId,
  );
  expect(reduced.peers[0]?.version.revision).not.toBe(
    initial.peers[0]?.version.revision,
  );
  await rejectStale("Save sharing");
  await button(owner, "Unpair").click();
  await confirmUnpair(owner);
  await pair("View only");
  const renewed = await read(owner);
  expect(renewed.peers[0]?.version.pairingId).not.toBe(
    reduced.peers[0]?.version.pairingId,
  );
  await rejectStale("Unpair");
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.lanCommands.filter(
        ({ kind }) => kind !== "status",
      ),
    ),
  ).toEqual([
    { kind: "unpair", peer: sharedPeer, expected: reduced.peers[0]?.version },
  ]);
});

const sharedArchive = {
  hostId: sharedTarget.hostId,
  kind: "capture",
  id: "capture-scope",
} as const;
async function editScope(page: Page, language: "en" | "zh", recorded: boolean) {
  const t = language === "zh" ? zhCN : en;
  await page.setViewportSize(
    language === "zh"
      ? { width: 360, height: 530 }
      : { width: 960, height: 650 },
  );
  const initial = lanClientStatus();
  const first = initial.peers[0];
  if (!first) throw new Error("Missing paired computer");
  first.shares = [
    {
      target: sharedTarget,
      access: "operate",
      ...(recorded ? { recording: true } : {}),
    },
  ];
  await seedWorkbenchFixture(page, {
    language,
    existingSessionEpoch: "1",
    watchOperations: true,
    theme: language === "zh" ? "light" : "dark",
    sharedSettings: { fontSize: "lg" },
    workspace: {
      ...defaults.workspace,
      captures: [{ ...sharedArchive, revision: "2" }],
    },
  });
  await page.goto("./#/settings?focus=lanAccess");
  await page.evaluate(
    (value) => window.workbenchFixture.setLanStatus(value),
    initial,
  );
  await page.getByRole("button", { name: t["lanAccess.manage"] }).click();
  const panel = page.getByRole("dialog", {
    name: t["lanAccess.title"],
    exact: true,
  });
  await panel.getByLabel(t["lanAccess.peer"]).fill(JSON.stringify(sharedPeer));
  const access = panel.getByRole("combobox", {
    name: "Virtual serial",
    exact: true,
  });
  const recording = panel.getByRole("checkbox", {
    name: t["lanAccess.recordingFor"].replace("{name}", "Virtual serial"),
  });
  const archive = panel.getByRole("combobox", {
    name: t["lanRecording.name"].replace("{id}", sharedArchive.id),
  });
  const save = panel.getByRole("button", {
    name: t["lanAccess.save"],
    exact: true,
  });
  const changes = () =>
    page.evaluate(() =>
      window.workbenchFixture.lanCommands.filter((c) => c.kind !== "status"),
    );
  return { panel, t, access, recording, archive, save, changes };
}

for (const language of ["zh", "en"] as const) {
  test(`LAN scope does not restore recording after sharing is off (${language})`, async ({
    page,
  }, info) => {
    const recorded = language === "en";
    const { panel, t, access, recording, save, changes } = await editScope(
      page,
      language,
      recorded,
    );
    if (!recorded) await recording.click();
    await expect(recording).toBeChecked();
    await access.click();
    await page
      .getByRole("option", { name: t["lanAccess.none"], exact: true })
      .click();
    await expect(recording).toBeDisabled();
    await expect(recording).not.toBeChecked();
    await access.press("Enter");
    await page
      .getByRole("option", { name: t["lanAccess.readOnly"], exact: true })
      .press("Enter");
    await expect(access).toContainText(t["lanAccess.readOnly"]);
    await panel.screenshot({
      path: info.outputPath("scope-" + language + ".png"),
    });
    await expect.soft(recording).not.toBeChecked({ timeout: 650 });
    expect(await changes()).toEqual([]);
    await save.click();
    await expect(save).toHaveCount(0);
    expect(await changes()).toEqual([
      {
        kind: "setShares",
        peer: sharedPeer,
        expected: {
          kind: "paired",
          version: { pairingId: "initial", revision: "1" },
        },
        shares: [{ target: sharedTarget, access: "readOnly" }],
      },
    ]);
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });
}

test("LAN scope hides save after reverting permissions and recording version", async ({
  page,
}) => {
  const { t, access, recording, archive, save, changes } = await editScope(
    page,
    "en",
    true,
  );
  await access.click();
  await page
    .getByRole("option", { name: t["lanAccess.readOnly"], exact: true })
    .click();
  await expect(recording).toBeChecked();
  await access.click();
  await page
    .getByRole("option", { name: t["lanAccess.operate"], exact: true })
    .click();
  await expect.soft(save).toHaveCount(0, { timeout: 650 });
  await recording.click();
  await expect(save).toBeEnabled();
  await recording.click();
  await expect.soft(save).toHaveCount(0, { timeout: 650 });
  await archive.click();
  await page.getByRole("option", { name: "View only · Version 2" }).click();
  await expect(save).toBeEnabled();
  await archive.click();
  await page
    .getByRole("option", { name: t["lanAccess.none"], exact: true })
    .click();
  await expect(save).toHaveCount(0, { timeout: 850 });
  expect(await changes()).toEqual([]);
});

async function holdLanRequest(
  page: Page,
  gate:
    "lanStatusGate" | "lanChangeGate" | "lanDirectoryGate" = "lanStatusGate",
) {
  await page.evaluate((gate) => {
    window.workbenchFixture[gate] = new Promise<void>((resolve) =>
      window.addEventListener("finish-check", () => resolve(), { once: true }),
    );
  }, gate);
  return async () => {
    await page.evaluate(async () => {
      window.dispatchEvent(new Event("finish-check"));
      await new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      );
    });
  };
}

test("LAN scope discards a pending change when the port is reopened", async ({
  page,
}) => {
  const { recording, access, save, changes, t, panel } = await editScope(
    page,
    "en",
    false,
  );
  await recording.click();
  const release = await holdLanRequest(page);
  await save.click();
  await expect
    .poll(() => page.evaluate(() => window.workbenchFixture.lanCommands.length))
    .toBe(2);
  await publishSessionChange(page, 2, { sessionEpoch: "2" });
  await expect(access).toContainText(t["lanAccess.none"], { timeout: 2500 });
  await release();
  expect(await changes()).toEqual([]);
  await expect(recording).not.toBeChecked();
  await expect(recording).toBeDisabled();
  await expect(save).toHaveCount(0);
  await expect(panel.getByText(t["lanAccess.notSubmitted"])).toBeVisible();
});

for (const review of [false, true])
  test(`LAN scope handles an obsolete recording choice ${review ? "during review" : "while editing"}`, async ({
    page,
  }, info) => {
    const { panel, t, archive, recording, save, changes } = await editScope(
      page,
      "en",
      false,
    );
    await recording.click();
    await archive.click();
    await page.getByRole("option", { name: "View only · Version 2" }).click();
    const release = review ? await holdLanRequest(page) : undefined;
    if (release) {
      await save.click();
      await expect
        .poll(() =>
          page.evaluate(() => window.workbenchFixture.lanCommands.length),
        )
        .toBe(2);
    }
    const captureRef = { ...sharedArchive, revision: "3" };
    const completed: Operation = {
      ...operation("capture-finished"),
      requestId: randomUUID(),
      settledAt: "2026-11-08T00:00:01Z",
      executionHostId: sharedTarget.hostId,
      actionId: "capture.stop",
      target: sharedTarget,
      result: {
        kind: "capture_status",
        value: {
          captureRef,
          summary: {
            captureId: sharedArchive.id,
            state: "complete",
            containerComplete: true,
            sourceContinuous: true,
            watermarks: {
              written: "1",
              flushed: "1",
              synced: "1",
              verified: "1",
            },
          },
        },
      },
    };
    expect(validateOperation(completed)).toBe(true);
    expect(
      await page.evaluate(
        (data) => window.workbenchFixture.emitPeerOperations(JSON.parse(data)),
        JSON.stringify([completed]),
      ),
    ).toBe(1);
    await expect(
      panel.getByText(t["lanRecording.versionChanged"]),
    ).toBeVisible();
    if (release) {
      await release();
      expect(await changes()).toEqual([]);
    }
    await expect(save).toBeDisabled({ timeout: 1500 });
    await panel.screenshot({ path: info.outputPath("stale.png") });
    await expect(archive).toContainText("Version 2", { timeout: 850 });
    await expect(archive).toHaveAttribute("aria-invalid", "true");
    await expect(archive).toHaveAccessibleDescription(
      t["lanRecording.versionChanged"],
    );
    await archive.click();
    await page
      .getByRole("option", {
        name: review ? "View only · Version 3" : t["lanAccess.none"],
        exact: true,
      })
      .click();
    await expect(save).toBeEnabled();
    await expect(recording).toBeChecked();
    await save.click();
    await expect(save).toHaveCount(0);
    expect(await changes()).toMatchObject([
      {
        kind: "setShares",
        shares: [
          { target: sharedTarget, access: "operate", recording: true },
          ...(review
            ? [
                {
                  target: sharedArchive,
                  access: "readOnly",
                  captureRevision: "3",
                },
              ]
            : []),
        ],
      },
    ]);
  });

test("desktop LAN sharing manages a peer without showing fingerprints", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 420, height: 780 });
  const recording: ObjectRef = {
    hostId: "workbench-gui-host",
    kind: "capture",
    id: "capture-local-recording",
    revision: "2",
  };
  await seedWorkbenchFixture(page, {
    language: "en",
    theme: "dark",
    drafts: { unconnected: "Local draft" },
    workspace: {
      ...defaults.workspace,
      captures: [{ ...recording, id: "capture-other-recording" }, recording],
    },
  });
  await page.goto("./#/");
  await page
    .getByRole("button", { name: "Open Virtual serial", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Close session", exact: true }),
  ).toBeEnabled();
  await page.goto("./#/settings?focus=lanAccess");
  const manage = page.getByRole("button", { name: "Manage sharing" });
  await manage.click();
  const panel = page.getByRole("dialog", { name: "LAN sharing" });
  await panel
    .getByRole("button", { name: "Copy this computer’s pairing information" })
    .click();
  await expect(
    panel.getByText("Pairing information copied", {
      exact: true,
    }),
  ).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => window.workbenchFixture.copiedLanInfo))
    .toEqual([
      JSON.stringify({
        hostId: "workbench-gui-host",
        fingerprint: "a".repeat(64),
      }),
    ]);
  const peer = { hostId: "paired-owner", fingerprint: "b".repeat(64) };
  await panel
    .getByLabel("Paste the other computer’s pairing information")
    .fill(JSON.stringify(peer));
  const serial = panel.getByRole("combobox", { name: "Virtual serial" });
  const allowRecording = panel.getByRole("checkbox", {
    name: "Allow recording for Virtual serial",
  });
  await expect(allowRecording).toBeDisabled();
  await serial.click();
  await page.getByRole("option", { name: "View only" }).click();
  await allowRecording.click();
  await expect(allowRecording).toBeChecked();
  await expect(
    panel.getByRole("combobox", {
      name: "Recording capture-other-recording",
      exact: true,
    }),
  ).toBeVisible();
  const archive = panel.getByRole("combobox", {
    name: "Recording capture-local-recording",
    exact: true,
  });
  await archive.click();
  await page.getByRole("option", { name: "View only · Version 2" }).click();
  async function confirmSharing(name: string) {
    const button = panel.getByRole("button", { name, exact: true });
    const changes = () =>
      page.evaluate(
        () =>
          window.workbenchFixture.lanCommands.filter(
            ({ kind }) => kind !== "status",
          ).length,
      );
    const before = await changes();
    await repeatEnterAfterTab(page, panel, button);
    expect(await changes(), name).toBe(before);
    await expect(button).toBeFocused();
    await page.keyboard.press("Enter");
    if (name === "Unpair") await confirmUnpair(page);
    await expect.poll(changes).toBe(before + 1);
  }
  await confirmSharing("Trust and pair");
  await expect(panel.getByText("Paired with this computer")).toBeVisible();
  await expect(
    panel.getByLabel("Paste the other computer’s pairing information"),
  ).toHaveCount(0);
  await expect(
    panel.getByRole("button", { name: "Change peer" }),
  ).toBeFocused();
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.workbenchFixture.lanCommands.find(
          (command) => command.kind === "setShares",
        ),
      ),
    )
    .toEqual({
      kind: "setShares",
      expected: { kind: "unpaired" },
      peer,
      shares: [
        {
          target: {
            hostId: "workbench-gui-host",
            kind: "session",
            id: "session",
            sessionId: "session",
            sessionEpoch: "1",
          },
          access: "readOnly",
          recording: true,
        },
        {
          target: {
            hostId: recording.hostId,
            kind: "capture",
            id: recording.id,
          },
          access: "readOnly",
          captureRevision: recording.revision,
        },
      ],
    });
  await panel.getByLabel("Local listen address").fill("127.0.0.1:8022");
  await confirmSharing("Allow LAN connections");
  await expect(panel.getByText("Listening on 127.0.0.1:8022")).toBeVisible();
  await expect(panel.getByText(peer.fingerprint)).toHaveCount(0);
  await expect(panel.getByText("a".repeat(64))).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("desktop-lan-sharing.png") });
  await allowRecording.click();
  await confirmSharing("Save sharing");
  const saved = panel.getByText(en["lanAccess.saved"], { exact: true });
  await expect(saved).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const last = window.workbenchFixture.lanCommands
          .filter((command) => command.kind === "setShares")
          .at(-1);
        return last?.shares.map(({ target, access, recording }) => ({
          kind: target.kind,
          access,
          recording: recording ?? false,
        }));
      }),
    )
    .toEqual([
      { kind: "session", access: "readOnly", recording: false },
      { kind: "capture", access: "readOnly", recording: false },
    ]);
  await expect(allowRecording).not.toBeChecked();
  await archive.click();
  await page.getByRole("option", { name: "Do not share" }).click();
  await expect(saved).toHaveCount(0);
  await confirmSharing("Save sharing");
  await expect(saved).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const last = window.workbenchFixture.lanCommands
          .filter((command) => command.kind === "setShares")
          .at(-1);
        return last?.shares.map((share) => share.target.kind);
      }),
    )
    .toEqual(["session"]);
  await confirmSharing("Stop listening");
  await expect(panel.getByRole("button", { name: "Unpair" })).toBeEnabled();
  await confirmSharing("Unpair");
  const pairingInput = panel.getByLabel(
    "Paste the other computer’s pairing information",
  );
  await expect(pairingInput).toHaveValue("");
  await expect(pairingInput).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(manage).toBeFocused();
});

const routeRequests = (page: Page) =>
  page.evaluate(() =>
    window.workbenchFixture.lanSwitches.map(({ route }) => route),
  );

for (const language of ["zh", "en"] as const) {
  const text = language === "en" ? en : zhCN;
  const owner = {
    hostId: "bench-".padEnd(128, "a"),
    address: "[2001:0db8:0001:0002:0003:0004:0005:0006]:8022",
  };
  test(`LAN picker keeps the original target, status and remote suffix visible (${language})`, async ({
    page,
  }, info) => {
    const port = "COM99";
    const alias =
      language === "zh"
        ? "实验台 · 右柜温度采集控制器 08"
        : "Assembly bench · Right cabinet · Controller 08";
    const remoteName = "/dev/serial/by-id/usb-SensorStation_Rack04_UART-09";
    await page.setViewportSize({ width: 680, height: 680 });
    await seedWorkbenchFixture(page, {
      language,
      lanOwner: owner,
      sidebarCollapsed: true,
      theme: language === "zh" ? "dark" : "light",
      sharedSettings: { fontSize: "lg" },
      workspace: {
        ...defaults.workspace,
        bindings: [
          {
            bindingId: "bench-local",
            hostId: fixtureDevice.hostId,
            deviceId: "old-port",
            portName: port,
            fingerprint: { transport: "serial", evidence: "unreliable" },
            configuration: session().configuration,
            reconnect: { enabled: false, maxDelayMs: "1000", maxAttempts: "3" },
          },
        ],
        views: [
          {
            id: "bench-view",
            name: alias,
            bindingId: "bench-local",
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
    const updateDirectory = async (stale: boolean) =>
      page.evaluate(
        ({ stale, remoteName }) => {
          const fixture = window.workbenchFixture;
          fixture.sharedDirectory = {
            devices: fixture.sharedDirectory.devices.map((device) => ({
              ...device,
              systemName: remoteName,
            })),
            stale,
          };
        },
        { stale, remoteName },
      );
    await expect(page.locator(".workbench-device-select")).toContainText(port);
    await updateDirectory(false);
    await sharedConnection(page, language, owner).connect();
    const picker = page.locator(".workbench-device-select[data-lan]");
    const value = picker.locator('[data-slot="select-value"]');
    const bar = page.locator(".workbench-connection");
    const check = async (phase: string, label: string, width: number) => {
      await page.setViewportSize({ width, height: 680 });
      await expect(picker).toContainText(text["lanConnection.source"]);
      await expect(value).toContainText(label);
      const hint = await picker.getAttribute("aria-description");
      expect.soft(hint).toContain(owner.address);
      const activeName = bar
        .getByRole("tab", { selected: true })
        .locator(":scope > span.truncate")
        .first();
      expect
        .soft(await tailVisible(activeName, "08"), "Active station at " + width)
        .toBe(true);
      await bar.screenshot({
        path: info.outputPath(`picker-${language}-${phase}-${width}.png`),
      });
      expect
        .soft(
          await tailVisible(value, label),
          phase + " " + width + " " + label,
        )
        .toBe(true);
      if (phase !== "selected")
        expect
          .soft(
            await tailVisible(value, port),
            phase + " " + width + " " + port,
          )
          .toBe(true);
      expect
        .soft(
          await tailVisible(picker, text["lanConnection.source"]),
          "route " + width,
        )
        .toBe(true);
      expect
        .soft(await bar.evaluate((el) => el.scrollWidth - el.clientWidth))
        .toBeLessThanOrEqual(1);
      await expect(
        page.getByRole("button", {
          name: text["workbench.tools.more"],
          exact: true,
        }),
      ).toBeInViewport({ ratio: 1 });
    };
    for (const width of [320, 520, 800])
      await check("missing", text["workbench.bindingUnmatched"], width);
    await updateDirectory(true);
    await picker.press("ArrowDown");
    await expect(value).toContainText(text["workbench.deviceListOutdated"]);
    await page.keyboard.press("Escape");
    await expect(picker).toBeFocused();
    for (const width of [420, 520, 680])
      await check("stale", text["workbench.deviceListOutdated"], width);
    await updateDirectory(false);
    await picker.press("ArrowDown");
    await expect(value).toContainText(text["workbench.bindingUnmatched"]);
    await page.getByRole("option", { name: remoteName, exact: true }).focus();
    await page.keyboard.press("Enter");
    await expect(picker).toBeFocused();
    await expect(value).toHaveText(remoteName);
    await expect(picker).toHaveAttribute("title", remoteName);
    await expect(picker).toHaveAccessibleDescription(new RegExp(remoteName));
    for (const width of [320, 520, 800])
      await check("selected", "UART-09", width);
    await checkDisplayScale(page, [1, 1.25, 2], async () => {
      expect.soft(await tailVisible(value, "UART-09")).toBe(true);
      await expect(picker).toBeFocused();
    });
    expect(
      await page.evaluate((hostId) => {
        const f = window.workbenchFixture;
        return [
          f.connectCalls,
          f.sentBytes,
          f.workspaceWrites,
          f.invocations.filter(({ actionId }) =>
            [
              "session.open",
              "session.tx",
              "session.configure",
              "session.control",
            ].includes(actionId),
          ),
          f.queryInputs.filter(
            (q) =>
              q.hostId === hostId &&
              ["device.refresh", "settings.read", "workspace.read"].includes(
                q.actionId,
              ),
          ),
        ];
      }, owner.hostId),
    ).toEqual([[], [], [], [], []]);
  });
  test(`LAN route keeps an admitted switch identifiable through failure and retry (${language})`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 340, height: 480 });
    await seedWorkbenchFixture(page, {
      language,
      lanOwner: owner,
      theme: language === "en" ? "dark" : "light",
      sidebarCollapsed: true,
      sharedSettings: { fontSize: "lg" },
    });
    await page.goto("./#/");
    const { lanDialog } = sharedConnection(page, language, owner);
    const dialog = await lanDialog();
    const wrong = {
      hostId: "other-".padEnd(128, "c"),
      address: "192.168.1.9:8022",
    };
    const fingerprint = "b".repeat(64);
    const invite = dialog.getByLabel(text["lanConnection.invitation"]);
    await invite.fill(JSON.stringify({ ...wrong, fingerprint }));
    const address = dialog.getByLabel(text["lanConnection.address"]);
    await expect(address).toBeFocused();
    const finish = await holdLanRequest(page, "lanChangeGate");
    await address.press("Enter");
    await expect.poll(() => routeRequests(page)).toEqual([wrong]);
    const busy = dialog.getByRole("button", {
      name: text["lanConnection.switching"],
    });
    await expect(busy).toHaveAttribute("aria-busy", "true");
    await page.screenshot({
      path: info.outputPath("waiting-" + language + ".png"),
    });
    await expect(busy).toBeFocused();
    await expect(busy).toBeDisabled();
    await expect(address).not.toBeEditable();
    await expect(address).toHaveCSS("opacity", "1");
    await expect(dialog).toContainText(wrong.hostId);
    await expect(busy).toHaveCSS("opacity", "1");
    await expect(
      dialog.getByRole("button", { name: text["common.close"], exact: true }),
    ).toHaveCount(0);
    await page.keyboard.press("Enter");
    await page.keyboard.press("Space");
    await page.keyboard.press("Escape");
    await expect(dialog).toBeVisible();
    await page.keyboard.down("Enter");
    await finish();
    const failure = dialog.getByRole("alert");
    await expect(failure).toHaveText(text["lanConnection.unavailable"]);
    await page.screenshot({
      path: info.outputPath("failure-" + language + ".png"),
    });
    await expect(address).toBeFocused();
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    await expect(failure).toBeInViewport({ ratio: 1 });
    await expect(address).toHaveAccessibleDescription(
      text["lanConnection.unavailable"],
    );
    await expect(address).toHaveValue(wrong.address);
    await expect(dialog).not.toContainText(fingerprint);
    expect(await routeRequests(page)).toEqual([wrong]);
    await dialog
      .getByRole("button", { name: text["lanConnection.changeComputer"] })
      .click();
    await expect(invite).toBeFocused();
    await expect(invite).toHaveValue("");
    await expect(failure).toHaveCount(0);
    await invite.fill(JSON.stringify({ ...owner, fingerprint }));
    await expect(address).toBeFocused();
    await expect(dialog).toContainText(owner.hostId);
    await expect(dialog).not.toContainText(wrong.hostId);
    await address.press("Enter");
    await expect(dialog).toHaveCount(0);
    await expect.poll(() => routeRequests(page)).toEqual([wrong, owner]);
    await expect(
      page.getByRole("button", {
        name: text["workbench.open"] + " Shared UART",
        exact: true,
      }),
    ).toBeEnabled();
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });

  test(`LAN route identifies the current computer before returning locally (${language})`, async ({
    page,
  }, info) => {
    await seedWorkbenchFixture(page, {
      language,
      lanOwner: owner,
      sidebarCollapsed: true,
      sharedSettings: { fontSize: "lg" },
      theme: language === "zh" ? "dark" : "light",
    });
    await page.goto("./#/");
    const { connect, lanDialog } = sharedConnection(page, language, owner);
    await connect();
    await expect(
      page.getByRole("button", {
        name: text["workbench.open"] + " Shared UART",
        exact: true,
      }),
    ).toBeEnabled();
    await page.setViewportSize({ width: 340, height: 480 });
    const panel = await lanDialog();
    const action = panel.getByRole("button", {
      name: text["lanConnection.returnLocal"],
    });
    await expect(action).toBeVisible();
    await page.screenshot({
      path: info.outputPath("current-" + language + ".png"),
    });
    await expect(panel).toContainText(owner.hostId);
    await expect(panel).toContainText(owner.address);
    await expect(
      panel.getByRole("heading", { name: text["lanConnection.title"] }),
    ).toBeFocused();
    expect(
      await panel.evaluate((e) => e.scrollWidth - e.clientWidth),
    ).toBeLessThanOrEqual(1);
    await expect(action).toBeInViewport({ ratio: 1 });
    await expect(panel).toHaveAccessibleDescription(
      text["lanConnection.connected"],
    );
    await page.keyboard.press("Enter");
    await expect(panel).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: text["workbench.tools.more"] }),
    ).toBeFocused();
    expect(await routeRequests(page)).toEqual([owner]);
    await lanDialog();
    const finish = await holdLanRequest(page, "lanChangeGate");
    await action.press("Enter");
    await expect.poll(() => routeRequests(page)).toEqual([owner, null]);
    const pending = panel.getByRole("button", {
      name: text["lanConnection.switching"],
    });
    await expect(pending).toBeFocused();
    await page.keyboard.press("Enter");
    await finish();
    await expect(panel).toHaveCount(0);
    await expect(
      page.getByRole("button", {
        name: text["workbench.open"] + " Virtual serial",
        exact: true,
      }),
    ).toBeEnabled();
    expect(await routeRequests(page)).toEqual([owner, null]);
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });
}

test("LAN route cancellation retains a remote draft and its original target", async ({
  page,
}) => {
  const { draft, writes } = await sharedEditor(page);
  const owner = { hostId: "paired-owner", address: "192.168.1.8:8022" };
  const panel = await sharedConnection(page, "en", owner).lanDialog();
  const action = panel.getByRole("button", {
    name: en["lanConnection.returnLocal"],
  });
  await action.press("Enter");
  const unsaved = page.getByRole("dialog", { name: "Unfinished work" });
  await expect(unsaved).toBeVisible();
  await unsaved.getByRole("button", { name: en["common.cancel"] }).click();
  await expect(unsaved).toHaveCount(0);
  await expect(action).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await expect(draft).toHaveValue("PRIVATE");
  await expect(
    page.getByRole("tab", { name: "Shared UART", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  expect(await routeRequests(page)).toEqual([owner]);
  expect(await writes()).toBe(0);
});

for (const replaced of [false, true]) {
  test(`LAN route respects the offline connection slot when returning locally (replaced ${replaced})`, async ({
    page,
  }, info) => {
    const { draft, writes } = await sharedEditor(page);
    expect(
      await page.evaluate(() =>
        window.workbenchFixture.setSharedConnectionAvailable(false),
      ),
    ).toBe(1);
    await expect(
      page.getByRole("button", { name: en["lanConnection.retry"] }),
    ).toBeEnabled();
    await expect(draft).toHaveValue("PRIVATE");
    const owner = { hostId: "paired-owner", address: "192.168.1.8:8022" };
    const panel = await sharedConnection(page, "en", owner).lanDialog();
    const action = panel.getByRole("button", {
      name: en["lanConnection.returnLocal"],
    });
    await expect(action).toBeEnabled();
    await page.screenshot({ path: info.outputPath("offline.png") });
    await expect(panel).toHaveAccessibleDescription(en["lanConnection.failed"]);
    await expect(panel).toContainText(owner.address);
    const finish = await holdLanRequest(page, "lanChangeGate");
    await action.click();
    await page
      .getByRole("dialog", { name: "Unfinished work" })
      .getByRole("button", { name: "Save and continue", exact: true })
      .click();
    await expect.poll(() => routeRequests(page)).toEqual([owner, null]);
    expect(
      await page.evaluate(
        () => window.workbenchFixture.lanSwitches.at(-1)?.generation,
      ),
    ).toBeNull();
    if (replaced)
      await page.evaluate(() =>
        window.workbenchFixture.setSharedConnectionAvailable(true),
      );
    await finish();
    if (replaced) {
      await expect(panel.getByRole("alert")).toBeVisible();
      await expect(action).toBeEnabled();
      await expect(action).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(
        page.getByRole("button", { name: en["lanConnection.retry"] }),
      ).toBeVisible();
    } else {
      await expect(panel).toHaveCount(0);
      await expect(
        page.getByRole("button", { name: "Open Virtual serial", exact: true }),
      ).toBeEnabled();
    }
    expect(
      await page.evaluate(() =>
        Object.values(
          window.workbenchFixture.clientStateWrites.at(-1)?.drafts ?? {},
        ),
      ),
    ).toContain("PRIVATE");
    expect(await writes()).toBe(0);
  });
}

test("LAN connection checks the whole invitation and remote address", async ({
  page,
}, info) => {
  const owner = {
    hostId: "paired-owner".padEnd(128, "a"),
    address: "192.168.1.8:8022",
  };
  await page.setViewportSize({ width: 375, height: 640 });
  await seedWorkbenchFixture(page, {
    language: "en",
    theme: "dark",
    lanOwner: owner,
  });
  await page.goto("./#/");
  const dialog = await sharedConnection(page, "en", owner).lanDialog();
  const invite = dialog.getByLabel(en["lanConnection.invitation"]);
  const field = dialog.getByLabel(en["lanConnection.address"]);
  const connect = dialog.getByRole("button", {
    name: en["lanConnection.connect"],
    exact: true,
  });
  const payload = JSON.stringify({ ...owner, fingerprint: "b".repeat(64) });
  await invite.focus();
  await page.keyboard.insertText(payload.padEnd(768) + "!");
  await expect(invite).toHaveAttribute("aria-invalid", "true");
  await expect(connect).toBeDisabled();
  await pasteLines(invite, payload.replace("paired", "pai\nred"));
  await expect(invite).toHaveAttribute("aria-invalid", "true");
  await pasteLines(invite, JSON.stringify(JSON.parse(payload), null, 2));
  await expect(field).toBeFocused();
  await expect(dialog).toHaveAccessibleDescription(en["lanConnection.review"]);
  await expect(dialog.getByText(owner.hostId, { exact: true })).toBeVisible();
  await field.selectText();
  const over = owner.address.padEnd(128) + "9";
  await page.keyboard.insertText(over);
  expect((await field.inputValue()).length).toBe(129);
  await expect(connect).toBeDisabled();
  await pasteLines(field, "192.168.1.8:80\n22");
  await expect(field).toHaveValue("192.168.1.8:80 22");
  await field.press("Enter");
  await expect(connect).toBeDisabled();
  await field.fill("[fe80::1]:8022");
  await expect(field).toHaveAccessibleDescription(
    en["lanAccess.scopeRequired"],
  );
  await dialog.screenshot({ path: info.outputPath("lan-scope.png") });
  expect(
    await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  ).toBe(true);
  await field.fill("[fe80::1%12]:8022");
  await expect(field).toHaveAccessibleDescription(
    en["lanConnection.localScope"],
  );
  await expect(connect).toBeEnabled();
  await field.fill("0.0.0.0:0");
  await expect(connect).toBeDisabled();
  expect(
    await page.evaluate(() => window.workbenchFixture.lanSwitches),
  ).toEqual([]);
  await field.fill(owner.address);
  await connect.click();
  await expect(dialog).toHaveCount(0);
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.lanSwitches.map((s) => s.route),
    ),
  ).toEqual([owner]);
});

test("LAN connection accepts Escape as soon as the invitation receives focus", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, {});
  await page.goto("./#/");
  const menu = page.getByRole("button", { name: "Workspace menu" });
  await menu.click();
  await page.evaluate(() => {
    document.addEventListener("focusin", function dismiss(event) {
      const input = event.target;
      if (!(input instanceof HTMLInputElement) || input.type !== "password")
        return;
      document.removeEventListener("focusin", dismiss);
      input.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Escape",
          code: "Escape",
          bubbles: true,
          cancelable: true,
        }),
      );
      document.documentElement.dataset.dismissedInvitation = "true";
    });
  });
  await page.getByRole("menuitem", { name: "LAN connection" }).click();
  await expect(page.locator("html")).toHaveAttribute(
    "data-dismissed-invitation",
    "true",
  );
  await expect(
    page.getByRole("dialog", { name: "LAN connection" }),
  ).toBeHidden();
  await expect(menu).toBeFocused();
});

test("workbench commands follow the shared Host connection while the palette is open", async ({
  page,
}) => {
  const owner = { hostId: "paired-owner", address: "192.168.1.8:8022" };
  await seedWorkbenchFixture(page, { lanOwner: owner });
  await page.goto("./#/");
  const menu = page.getByRole("button", { name: "Workspace menu" });
  await expect(menu).toBeEnabled();
  const palette = page.getByRole("dialog", { name: "Quick actions" });
  const search = palette.getByRole("combobox");
  const recordings = palette.getByRole("option", {
    name: "Shared recordings",
    exact: true,
  });
  const directory = page.getByRole("dialog", { name: "Shared recordings" });
  const connection = page.getByRole("dialog", { name: "LAN connection" });
  async function find(name: string) {
    await page.keyboard.press("Control+k");
    await expect(search).toBeFocused();
    await search.fill(name);
  }

  await find("Shared recordings");
  await expect(recordings).toHaveCount(0);
  await search.fill("LAN connection");
  await expect(
    palette.getByRole("option", { name: "LAN connection", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect(palette).toBeHidden();
  await expect(connection).toBeVisible();
  await expect
    .poll(() =>
      connection.evaluate((dialog) => dialog.contains(document.activeElement)),
    )
    .toBe(true);
  await connection.evaluate((dialog) => {
    for (const state of [{ repeat: true }, { isComposing: true }]) {
      dialog.ownerDocument.activeElement?.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Escape",
          code: "Escape",
          bubbles: true,
          cancelable: true,
          ...state,
        }),
      );
    }
  });
  await expect(connection).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(connection).toBeHidden();
  await expect(menu).toBeFocused();

  await find("LAN connection");
  await page.keyboard.press("Enter");
  await connection
    .getByLabel("Connection information")
    .fill(JSON.stringify({ ...owner, fingerprint: "b".repeat(64) }));
  await connection
    .getByRole("button", { name: "Connect", exact: true })
    .click();
  const shared = page.getByRole("button", { name: "Open Shared UART" });
  await expect(shared).toBeEnabled();
  await page.evaluate(() =>
    window.workbenchFixture.setExtensionQueryReply("lan.recordings", {
      kind: "lan_recordings",
      value: { recordings: [] },
    }),
  );
  await find("Shared recordings");
  await expect(recordings).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect(directory.getByRole("status")).toHaveText(
    "This computer has not shared any recordings.",
  );
  await page.keyboard.press("Escape");
  await expect(menu).toBeFocused();

  await find("Shared recordings");
  await expect(recordings).toBeEnabled();
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.setSharedConnectionAvailable(false),
    ),
  ).toBe(1);
  await expect(recordings).toHaveCount(0);
  await expect(search).toBeFocused();
  await page.keyboard.press("Escape");
  await page.evaluate(() =>
    window.workbenchFixture.setSharedConnectionAvailable(true),
  );
  await page.getByRole("button", { name: en["lanConnection.retry"] }).click();
  await expect(shared).toBeEnabled();
  await find("Shared recordings");
  await expect(recordings).toHaveCount(1);
  await recordings.click();
  await expect(directory).toBeVisible();
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

async function openSharedDirectory(page: Page, language: "zh" | "en") {
  const text = language === "zh" ? zhCN : en;
  const menu = page.getByRole("button", { name: text["workbench.tools.more"] });
  await menu.click();
  await page
    .getByRole("menuitem", { name: text["lanRecording.title"], exact: true })
    .click();
  return page.getByRole("dialog", { name: text["lanRecording.title"] });
}

async function directoryResult(page: Page, references: ObjectRef[] | null) {
  await page.evaluate((recordings) => {
    window.workbenchFixture.setExtensionQueryReply(
      "lan.recordings",
      recordings
        ? { kind: "lan_recordings", value: { recordings } }
        : { error: { code: "HOST_BUSY", message: "Busy", retryable: true } },
    );
  }, references);
}

async function prepareDirectory(page: Page, language: "zh" | "en") {
  const owner = { hostId: "bench-paired-23", address: "192.168.1.8:8022" };
  await seedWorkbenchFixture(page, {
    lanOwner: owner,
    language,
    sidebarCollapsed: true,
    sharedSettings: { fontSize: "lg" },
    theme: language === "zh" ? "light" : "dark",
  });
  await page.goto("./#/");
  await sharedConnection(page, language, owner).connect();
  const reference: ObjectRef = {
    hostId: owner.hostId,
    kind: "capture",
    id: "record-".padEnd(128, "x"),
    revision: "7",
  };
  const count = () =>
    page.evaluate(
      () =>
        window.workbenchFixture.queryInputs.filter(
          ({ actionId }) => actionId === "lan.recordings",
        ).length,
    );
  return { owner, reference, count };
}

for (const language of ["zh", "en"] as const) {
  test(`LAN directory keeps the peer, version and refresh location through recovery (${language})`, async ({
    page,
  }, info) => {
    const text = language === "zh" ? zhCN : en;
    const { owner, reference, count } = await prepareDirectory(page, language);
    await page.setViewportSize({ width: 340, height: 520 });
    const other = {
      ...reference,
      id: reference.id.slice(0, -1) + "y",
      revision: "8",
    };
    await directoryResult(page, [reference, other]);
    const panel = await openSharedDirectory(page, language);
    const rows = panel.getByRole("listitem");
    await expect(rows).toHaveCount(2);
    await page.screenshot({ path: info.outputPath(language + "-list.png") });
    await expect(panel).toContainText(owner.hostId);
    await expect(panel).toContainText(owner.address);
    await expect(
      panel.getByRole("heading", { name: text["lanRecording.title"] }),
    ).toBeFocused();
    expect(
      await panel.evaluate((e) => e.scrollWidth - e.clientWidth),
    ).toBeLessThanOrEqual(1);
    const selected = rows
      .nth(1)
      .getByRole("button", { name: text["lanRecording.open"], exact: true });
    await expect(selected).toHaveAccessibleDescription(
      new RegExp(
        other.id +
          ".*" +
          text["lanRecording.version"].replace("{version}", "8"),
      ),
    );
    const reload = panel.getByRole("button", {
      name: text["lanAccess.retry"],
      exact: true,
    });
    const before = await count();
    const position = () =>
      reload.evaluate((e) => e.getBoundingClientRect().top);
    const top = await position();
    await directoryResult(page, null);
    const release = await holdLanRequest(page, "lanDirectoryGate");
    await reload.press("Enter");
    await expect(panel.getByRole("status")).toHaveText(
      text["lanRecording.loading"],
    );
    await expect(rows).toHaveCount(0);
    await expect(reload).toBeFocused();
    await expect(reload).toHaveAttribute("aria-busy", "true");
    await expect(reload).toBeDisabled();
    await expect(reload).toHaveCSS("opacity", "1");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Space");
    expect(Math.abs((await position()) - top)).toBeLessThanOrEqual(1);
    expect(await count()).toBe(before + 1);
    await page.screenshot({ path: info.outputPath(language + "-loading.png") });
    await release();
    await expect(panel.getByRole("alert")).toHaveText(
      text["nativeError.hostBusy"],
    );
    await expect(reload).toBeFocused();
    await directoryResult(page, []);
    await reload.press("Enter");
    await expect(panel.getByRole("status")).toHaveText(
      text["lanRecording.empty"],
    );
    await expect(reload).toBeFocused();
    await directoryResult(page, [reference]);
    await reload.press("Enter");
    await expect(rows).toHaveCount(1);
    await expect(reload).toBeFocused();
    expect(await count()).toBe(before + 3);
    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: text["workbench.tools.more"] }),
    ).toBeFocused();
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });
}

test("LAN directory ignores a stale reply following close and reopen", async ({
  page,
}) => {
  const { reference } = await prepareDirectory(page, "en");
  await directoryResult(page, [reference]);
  const finish = await holdLanRequest(page, "lanDirectoryGate");
  const panel = await openSharedDirectory(page, "en");
  await expect(panel.getByRole("status")).toHaveText(
    en["lanRecording.loading"],
  );
  await expect
    .poll(() => page.evaluate(() => !window.workbenchFixture.lanDirectoryGate))
    .toBe(true);
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await directoryResult(page, [
    { ...reference, id: "other-host-capture", hostId: "wrong-host" },
  ]);
  await openSharedDirectory(page, "en");
  await expect(panel.getByRole("alert")).toBeVisible();
  await finish();
  await expect(panel.getByRole("alert")).toBeVisible();
  await expect(panel.getByRole("listitem")).toHaveCount(0);
  await expect(panel).not.toContainText("other-host-capture");
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("LAN directory never opens a capture on a repeated Enter", async ({
  page,
}) => {
  const { reference } = await prepareDirectory(page, "en");
  await directoryResult(page, [reference]);
  const panel = await openSharedDirectory(page, "en");
  const open = panel.getByRole("button", {
    name: en["lanRecording.open"],
    exact: true,
  });
  await expect(open).toBeEnabled();
  const retry = panel.getByRole("button", {
    name: en["lanAccess.retry"],
    exact: true,
  });
  await directoryResult(page, [{ ...reference, revision: "17" }]);
  await retry.focus();
  await page.keyboard.down("Enter");
  try {
    await expect(panel).toContainText("Version 17");
    await page.keyboard.press("Tab");
    await expect(open).toBeFocused();
    await page.keyboard.down("Enter");
  } finally {
    await page.keyboard.up("Enter");
  }
  await expect(panel).toBeVisible();
  await expect(open).toBeFocused();
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.queryInputs.filter(
        ({ actionId }) => actionId === "capture.tail",
      ),
    ),
  ).toEqual([]);
});

test("LAN directory scrolls a long list without losing the peer and clears it on disconnect", async ({
  page,
}, info) => {
  const { owner, reference } = await prepareDirectory(page, "en");
  await page.setViewportSize({ width: 390, height: 520 });
  const entries = Array.from({ length: 32 }, (_, i) => ({
    ...reference,
    id: "capture-" + (i + 1),
    revision: String(i + 7),
  }));
  await directoryResult(page, entries);
  const panel = await openSharedDirectory(page, "en");
  const rows = panel.getByRole("listitem");
  await expect(rows).toHaveCount(entries.length);
  const open = rows
    .last()
    .getByRole("button", { name: en["lanRecording.open"], exact: true });
  await open.focus();
  await expect(open).toBeInViewport({ ratio: 1 });
  await expect(open).toHaveAccessibleDescription(/capture-32.*Version 38/);
  await expect(panel.getByText(owner.hostId, { exact: true })).toBeInViewport({
    ratio: 1,
  });
  await expect(
    panel.getByRole("button", { name: en["lanAccess.retry"] }),
  ).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath("many.png") });
  // 从末行反向走到顶部只露出操作按钮的那条录制。
  for (let i = 0; i < 6; i++) await page.keyboard.press("Shift+Tab");
  const previous = rows.nth(28);
  await expect(
    previous.getByRole("button", {
      name: en["lanRecording.open"],
      exact: true,
    }),
  ).toBeFocused();
  await page.screenshot({ path: info.outputPath("backward.png") });
  await expect(previous.getByText("Recording capture-29")).toBeInViewport({
    ratio: 1,
    timeout: 1500,
  });

  await page.evaluate(() =>
    window.workbenchFixture.setSharedConnectionAvailable(false),
  );
  await expect(panel).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: en["lanConnection.retry"] }),
  ).toBeEnabled();
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("shared recording tab identity separates two revisions through a failed read", async ({
  page,
}, info) => {
  const { reference } = await prepareDirectory(page, "zh");
  await page.setViewportSize({ width: 880, height: 600 });
  const open = async (revision: string) => {
    const ref = { ...reference, revision };
    await directoryResult(page, [ref]);
    await page.evaluate((captureRef) => {
      window.workbenchFixture.captureTailResults[captureRef.id] = {
        captureRef,
        sourceFingerprint: "b".repeat(64),
        state: "complete",
        verifiedPrefix: "0",
        containerComplete: true,
        sourceContinuous: true,
        firstRecord: "0",
        records: [],
      };
    }, ref);
    const directory = await openSharedDirectory(page, "zh");
    await directory
      .getByRole("button", { name: zhCN["lanRecording.open"], exact: true })
      .click();
    await expect(directory).toHaveCount(0);
    await expect(
      page.getByRole("region", { name: "录制", exact: true }),
    ).toContainText(zhCN["workbench.captureEmpty"]);
  };
  await open("7");
  await open("8");
  const first = page.getByRole("tab", {
    name: "录制 1 · 只读 v7",
    exact: true,
  });
  const second = page.getByRole("tab", {
    name: "录制 2 · 只读 v8",
    exact: true,
  });
  await expect(second).toHaveAttribute("aria-selected", "true");
  await page.screenshot({ path: info.outputPath("shared-revisions.png") });
  await first.click();
  const panel = page.getByRole("region", { name: "录制", exact: true });
  const failure = panel.getByRole("alert");
  await expect(failure).toContainText("无法读取这条录制 · 版本 7");
  await expect(failure).toContainText(
    zhCN["workbench.captureProvenance.invalidReply"],
  );
  await expect(page.locator("[data-sonner-toast]")).toHaveCount(0);
  await expect(panel).not.toContainText(zhCN["workbench.captureEmpty"]);
  await expect(first).toContainText("v7");
  await expect(second).toContainText("v8");
  await page.setViewportSize({ width: 390, height: 520 });
  const retry = panel.getByRole("button", { name: zhCN["common.retry"] });
  await expect(retry).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath("shared-wrong-version.png") });
  await page.evaluate((ref) => {
    const result = window.workbenchFixture.captureTailResults[ref.id];
    if (!result) throw new Error("Missing recording");
    result.captureRef = ref;
  }, reference);
  await retry.press("Enter");
  await expect(panel).toContainText(zhCN["workbench.captureEmpty"]);
  await expect(panel).toBeFocused();
  expect(
    await page.evaluate(
      () =>
        window.workbenchFixture.captureTailRequests.at(-1)?.query.params
          .captureRef,
    ),
  ).toEqual(reference);
  await page.evaluate((id) => {
    const result = window.workbenchFixture.captureTailResults[id];
    if (!result) throw new Error("Missing recording");
    result.captureRef = { ...result.captureRef, revision: "8" };
  }, reference.id);
  await first.press("Delete");
  await expect(
    page.getByRole("region", { name: "录制", exact: true }),
  ).toContainText(zhCN["workbench.captureEmpty"]);
  await expect(second).toBeFocused({ timeout: 2000 });
  await expect(second).toHaveAccessibleDescription(
    new RegExp(reference.hostId + ".*" + reference.id + ".*8"),
  );
  await second.hover();
  const tooltip = page.getByRole("tooltip");
  await expect(tooltip).toContainText(reference.id);
  await expect(tooltip).toContainText("版本 8");
  await expect(tooltip).toBeInViewport();
  const hint = page
    .locator('[data-slot="tooltip-content"]')
    .filter({ hasText: reference.id });
  await expect(hint).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath("shared-identity.png") });
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 880, height: 600 });
  await open("8");
  await expect(page.getByRole("tab", { name: /录制 .*只读/ })).toHaveCount(1);
  await open("9");
  await expect(
    page.getByRole("tab", { name: "录制 3 · 只读 v9", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("desktop workbench opens shared recordings and clears their bytes on revocation", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1240, height: 760 });
  const owner = { hostId: "paired-owner", address: "192.168.1.8:8022" };
  const reference: ObjectRef = {
    hostId: owner.hostId,
    kind: "capture",
    id: "capture-remote-example",
    revision: "3",
  };
  const received = workbenchStreamItems().find(
    (item) => item.kind === "source" && item.event.kind === "rx",
  );
  if (received?.kind !== "source") throw new Error("Missing RX fixture");
  await seedWorkbenchFixture(page, {
    lanOwner: owner,
    captureTails: {
      results: {
        [reference.id]: {
          captureRef: reference,
          sourceFingerprint: "d".repeat(64),
          state: "complete",
          verifiedPrefix: "1",
          containerComplete: true,
          sourceContinuous: true,
          firstRecord: "1",
          records: [
            {
              kind: "inline",
              record: {
                recordOrdinal: "1",
                entry: {
                  kind: "event",
                  value: {
                    ...received.event,
                    hostId: owner.hostId,
                    sessionId: "shared-session",
                  },
                },
              },
            },
          ],
        },
      },
    },
  });
  await page.goto("./#/");
  const menu = page.getByRole("button", { name: "Workspace menu" });
  await sharedConnection(page, "en", owner).connect();
  await directoryResult(page, [
    { ...reference, id: "capture-second-example" },
    reference,
  ]);
  const directory = await openSharedDirectory(page, "en");
  const selected = directory
    .getByRole("listitem")
    .filter({ hasText: reference.id });
  await expect(selected.getByText("Version 3")).toBeVisible();
  await expect(
    directory.getByText("Recording capture-second-example"),
  ).toBeVisible();
  await page.screenshot({ path: info.outputPath("lan-shared-recordings.png") });
  const open = selected.getByRole("button", { name: "Open recording" });
  await expect(open).toHaveAccessibleDescription(
    /capture-remote-example.*Version 3/,
  );
  await open.click();
  await expect(directory).toHaveCount(0);
  await expect(menu).toBeFocused();
  await expect(
    page.getByRole("tab", { name: "Recording 1 · Read only" }),
  ).toHaveAttribute("aria-selected", "true");
  const log = page.getByRole("log", { name: "Receive", exact: true });
  await expect(log).toContainText("OK");
  await page.evaluate(() => {
    window.workbenchFixture.setCapturePermission("deny");
    window.workbenchFixture.setExtensionQueryReply("lan.recordings", {
      kind: "lan_recordings",
      value: { recordings: [] },
    });
  });
  await expect(log).toHaveCount(0);
  const refreshed = await openSharedDirectory(page, "en");
  await expect(refreshed.getByRole("status")).toHaveText(
    "This computer has not shared any recordings.",
  );
});

async function sharedRecordings(
  page: Page,
  owner: { hostId: string; address: string },
  reference: ObjectRef,
) {
  const menu = page.getByRole("button", { name: "Workspace menu" });
  await sharedConnection(page, "en", owner).connect();
  await directoryResult(page, [reference]);
  await menu.click();
  await page
    .getByRole("menuitem", { name: "Open replay", exact: true })
    .click();
  return page.getByRole("dialog", { name: "Shared recordings" });
}

test("desktop replays a fixed LAN recording and clears visible playback on revocation", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1100, height: 720 });
  const owner = { hostId: "paired-owner", address: "192.168.1.8:8022" };
  const reference: ObjectRef = {
    hostId: owner.hostId,
    kind: "capture",
    id: "owner-fixed-recording",
    revision: "7",
  };
  const playback = { ...session("replay-owner-fixed"), readOnly: true };
  const rx = workbenchStreamItems().find(
    (item) => item.kind === "source" && item.event.kind === "rx",
  );
  if (rx?.kind !== "source" || rx.event.kind !== "rx")
    throw new Error("Missing RX record");
  const sample = "REMOTE-REPLAY";
  await seedWorkbenchFixture(page, {
    language: "en",
    lanOwner: owner,
    replay: {
      session: playback,
      files: {},
      page: {
        readerGeneration: "1",
        nextRecord: "3",
        atEnd: true,
        playback: {
          rate: { kind: "timed", speedPercent: 100 },
          paused: false,
          breakpointHit: false,
        },
        records: ["1", "2"].map((recordOrdinal) => ({
          kind: "inline",
          record: {
            recordOrdinal,
            entry: {
              kind: "event",
              value: {
                ...rx.event,
                kind: "rx",
                hostId: owner.hostId,
                sessionId: "shared-session",
                eventSeq: recordOrdinal,
                payload: {
                  byteStart: "0",
                  byteEnd: String(sample.length),
                  bytesBase64: Buffer.from(sample).toString("base64"),
                },
              },
            },
          },
        })),
      },
    },
  });
  await page.goto("./#/");
  const recordings = await sharedRecordings(page, owner, reference);
  await expect(recordings.getByText("Version 7")).toBeVisible();
  await page.screenshot({
    path: info.outputPath("desktop-lan-replay-source.png"),
  });
  const replayAction = recordings.getByRole("button", {
    name: "Replay",
    exact: true,
  });
  await repeatEnterAfterTab(
    page,
    recordings.getByRole("heading", { name: "Shared recordings" }),
    replayAction,
  );
  await expect(recordings).toBeVisible();
  await replayAction.click();
  await expect(recordings).toHaveCount(0);
  await expect(
    page.getByRole("tab", { name: "Replay · Recording owner-fixed-recording" }),
  ).toHaveAttribute("aria-selected", "true");
  const view = page.getByRole("region", { name: "Replay", exact: true });
  const pause = view.getByRole("button", { name: "Pause replay" });
  await expect(pause).toBeEnabled();
  await pause.click();
  await expect(view.getByRole("status")).toHaveText("Paused");
  await view.getByRole("button", { name: "Step one record" }).click();
  await expect(view.getByRole("log", { name: "Receive" })).toContainText(
    sample,
  );
  await page.setViewportSize({ width: 420, height: 780 });
  await page.screenshot({
    path: info.outputPath("desktop-lan-replay-narrow.png"),
  });
  await view.getByRole("radio", { name: "HEX", exact: true }).click();
  const hex = view.getByRole("log").locator("[data-hex-source]").first();
  await expect(hex).toBeVisible();
  await hex.evaluate((element) => {
    const text = element.firstChild;
    if (!text) throw new Error("Missing recorded HEX");
    document.getSelection()?.setBaseAndExtent(text, 0, text, 5);
  });
  await view
    .getByRole("button", { name: "Plot selected receive bytes" })
    .click();
  const chart = page.getByRole("dialog", { name: "Replay field chart" });
  await expect(
    chart.getByRole("textbox", { name: "First frame byte offset" }),
  ).toHaveValue("0");
  await expect(
    chart.getByRole("textbox", { name: en["workbench.framing.fixedLength"] }),
  ).toHaveValue("2");
  await page.evaluate(
    (id) => window.workbenchFixture.deniedReplayReads.push(id),
    playback.sessionId,
  );
  await expect(chart).toHaveCount(0);
  await expect(pause).toBeDisabled();
  await expect(hex).toHaveCount(0);
  const observed = await page.evaluate(() => ({
    picks: window.workbenchFixture.filePickerCalls,
    calls: window.workbenchFixture.invocations.filter(
      ({ actionId }) => actionId === "replay.open",
    ),
  }));
  expect(observed.picks).toEqual([]);
  expect(observed.calls).toHaveLength(1);
  expect(observed.calls[0]).toMatchObject({
    hostId: owner.hostId,
    target: { hostId: owner.hostId, kind: "capture", id: reference.id },
    params: { captureRef: reference, mode: "original_timing" },
  });
});

test("local and LAN replays plot the same sealed recording", async ({
  browser,
  baseURL,
}, info) => {
  test.setTimeout(60_000);
  const path = process.env.SWB_TEST_LAN_REPLAY_RECEIPT;
  if (!path) {
    test.skip(true, "Requires a replay receipt from the two-Host TLS test");
    return;
  }
  const receipt: unknown = JSON.parse(await readFile(path, "utf8"));
  if (
    !receipt ||
    typeof receipt !== "object" ||
    !("captureRef" in receipt) ||
    !validateObjectRef(receipt.captureRef) ||
    !("local" in receipt) ||
    !validateReplayReadResult(receipt.local) ||
    !("lan" in receipt) ||
    !validateReplayReadResult(receipt.lan) ||
    !("elapsedNs" in receipt) ||
    typeof receipt.elapsedNs !== "string" ||
    !("sourceFingerprint" in receipt) ||
    typeof receipt.sourceFingerprint !== "string"
  )
    throw new Error("Invalid sealed replay receipt");
  const { local, lan, captureRef, elapsedNs, sourceFingerprint } = receipt;
  expect(captureRef).toMatchObject({ kind: "capture", revision: "1" });
  expect(sourceFingerprint).toMatch(/^[0-9a-f]{64}$/);
  expect(lan.records).toEqual(local.records);
  expect(local.atEnd && lan.atEnd).toBe(true);
  const receives = local.records.flatMap((row) => {
    if (row.kind !== "inline" || row.record.entry.kind !== "event") return [];
    const event = row.record.entry.value;
    return event.kind === "rx"
      ? [{ recordOrdinal: row.record.recordOrdinal, event }]
      : [];
  });
  const sample = Buffer.concat(
    receives.map(({ event }) =>
      Buffer.from(event.payload.bytesBase64, "base64"),
    ),
  );
  expect(sample.toString("hex")).toBe("00ff52580d0a".repeat(2));
  const first = receives.find(({ event }) => event.payload.byteStart === "0");
  const second = receives.find(({ event }) => event.payload.byteStart === "6");
  if (!first || !second) throw new Error("Missing recorded loopback writes");
  const elapsed =
    BigInt(second.event.time.sourceMonoNs) -
    BigInt(first.event.time.sourceMonoNs);
  expect(elapsed).toBeGreaterThan(0n);
  expect(String(elapsed)).toBe(elapsedNs);

  const frameSpans = receives.flatMap(({ event, recordOrdinal }) => {
    const start = Math.max(Number(event.payload.byteStart), 10);
    const end = Math.min(Number(event.payload.byteEnd), 12);
    return start < end
      ? [
          new RegExp(
            `Bytes \\[${start}, ${end}\\).*Capture record ${recordOrdinal}\\b`,
          ),
        ]
      : [];
  });

  const owner = { hostId: captureRef.hostId, address: "192.168.1.8:8022" };
  const definition = JSON.stringify({
    version: "1",
    byteLength: 2,
    fields: [
      {
        id: "voltage",
        kind: "integer",
        byteOffset: 0,
        width: 2,
        order: "big",
        scale: "0.5",
        unit: "V",
      },
    ],
  });
  async function plot(route: "local" | "lan") {
    const page = await browser.newPage({
      baseURL,
      viewport: { width: 1240, height: 780 },
    });
    try {
      await seedWorkbenchFixture(page, {
        language: "en",
        hostStart: route === "local" ? "pending" : "ready",
        lanOwner: route === "lan" ? owner : undefined,
        replay: {
          session: { ...session("replay-parity"), readOnly: true },
          files: {},
          page: route === "local" ? local : lan,
        },
      });
      await page.goto("./#/");
      await expect(page.locator(".workbench")).toBeVisible();
      if (route === "lan") {
        const recordings = await sharedRecordings(page, owner, captureRef);
        await recordings
          .getByRole("button", { name: "Replay", exact: true })
          .click();
      } else {
        await page.evaluate(() => window.workbenchFixture.releaseHost());
        await page
          .getByRole("button", { name: "Activity", exact: true })
          .click();
        await page
          .getByRole("dialog", { name: "Activity" })
          .getByRole("button", { name: "Locate fixture-attached-replay" })
          .click();
      }
      const replay = page.getByRole("region", { name: "Replay", exact: true });
      await replay.getByRole("button", { name: "Read replay" }).click();
      await replay
        .getByRole("button", { name: "Replay field chart", exact: true })
        .click();
      const chartDialog = page.getByRole("dialog", {
        name: "Replay field chart",
      });
      await chartDialog
        .getByRole("textbox", { name: "First frame byte offset" })
        .fill("0");
      await chartDialog
        .getByRole("textbox", { name: en["workbench.framing.fixedLength"] })
        .fill("2");
      await chartDialog
        .getByRole("button", { name: en["workbench.framing.scan"] })
        .click();
      await expect(chartDialog.getByRole("status")).toHaveText(
        "6 complete frames",
      );
      await chartDialog
        .getByRole("textbox", { name: en["workbench.fields.definition"] })
        .fill(definition);
      await chartDialog.getByText("Field chart", { exact: true }).click();
      const chart = chartDialog.getByRole("region", {
        name: "Field chart",
        exact: true,
      });
      await chart.getByRole("button", { name: "Plot fields" }).click();
      await chart.getByRole("slider", { name: "Frame cursor" }).press("End");
      await expect(chart.getByRole("status")).toHaveText("Frame 6 · 1669 V");
      const source = chart.getByRole("listitem");
      await expect(source).toHaveText(frameSpans);
      const drawn = chart.getByRole("img");
      const lines = drawn.locator("polyline");
      await expect(drawn.locator("g > circle")).toHaveCount(6);
      if (receives.length === 2) await expect(lines).toHaveCount(2);
      await chart
        .getByRole("button", { name: "Export CSV", exact: true })
        .click();
      const exported = () =>
        page.evaluate(
          () => window.workbenchFixture.savedTextExports.at(-1)?.content,
        );
      await expect.poll(exported).toBeDefined();
      const csv = await exported();
      expect(csv?.trimEnd().split("\r\n")).toHaveLength(7);
      expect(csv).toContain("voltage,127.5,V,255");
      expect(csv).toContain("voltage,10540,V,21080");
      expect(csv).toContain("voltage,1669,V,3338");
      await page.screenshot({
        path: info.outputPath(`${route}-replay-field-chart.png`),
      });
      return {
        points: await lines.evaluateAll((elements) =>
          elements.map((element) => element.getAttribute("points")),
        ),
        csv,
        source: await source.allTextContents(),
      };
    } finally {
      await page.close();
    }
  }
  const localChart = await plot("local");
  expect(await plot("lan")).toEqual(localChart);
  await writeFile(
    info.outputPath("sealed-replay-parity.json"),
    JSON.stringify(
      { captureRef, sourceFingerprint, elapsedNs, ...localChart },
      null,
      2,
    ) + "\n",
  );
});

function sharedConnection(
  page: Page,
  language: "zh" | "en",
  owner: { hostId: string; address: string },
) {
  const text = language === "en" ? en : zhCN;
  const menu = page.getByRole("button", { name: text["workbench.tools.more"] });
  async function lanDialog() {
    await menu.click();
    await page
      .getByRole("menuitem", { name: text["lanConnection.title"] })
      .click();
    return page.getByRole("dialog", { name: text["lanConnection.title"] });
  }
  async function connect(saved = false) {
    const dialog = await lanDialog();
    if (saved)
      await expect(
        dialog.getByLabel(text["lanConnection.address"]),
      ).toHaveValue(owner.address);
    else
      await dialog.getByLabel(text["lanConnection.invitation"]).fill(
        JSON.stringify({
          ...owner,
          fingerprint: "b".repeat(64),
        }),
      );
    await dialog
      .getByRole("button", { name: text["lanConnection.connect"], exact: true })
      .click();
    await expect(dialog).toHaveCount(0);
  }
  return { connect, lanDialog };
}

async function sharedEditor(
  page: Page,
  readOnly = false,
  language: "zh" | "en" = "en",
  automationAction?: ActionSpec,
) {
  const text = language === "zh" ? zhCN : en;
  const owner = { hostId: "paired-owner", address: "192.168.1.8:8022" };
  await page.setViewportSize({ width: readOnly ? 640 : 1024, height: 680 });
  await seedWorkbenchFixture(page, {
    lanOwner: owner,
    readOnly,
    language,
    manualSendReceipts: true,
    automation: automationAction
      ? { action: automationAction, state: "held", delayAutomationCheck: 1 }
      : undefined,
    theme: readOnly ? "light" : "dark",
    sidebarCollapsed: true,
  });
  await page.goto("./#/");
  await sharedConnection(page, language, owner).connect();
  await page
    .getByRole("button", {
      name: text["workbench.open"] + " Shared UART",
      exact: true,
    })
    .click();
  await expect(
    page.getByRole("tab", { name: "Shared UART", exact: true }),
  ).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
    )
    .toBe(1);
  const event = {
    ...rxSource(),
    hostId: owner.hostId,
    sessionId: "shared-session",
  };
  expect(
    await page.evaluate(
      (item: unknown) => window.workbenchFixture.emitRaw([item]),
      { kind: "source", event },
    ),
  ).toBe(1);
  const log = page.getByRole("log", {
    name: text["workbench.terminal"],
    exact: true,
  });
  await expect(log).toContainText("OK");
  const draft = page.getByRole("textbox", {
    name: text["workbench.draft"],
    exact: true,
  });
  const send = page.getByRole("button", {
    name: text["workbench.send"],
    exact: true,
  });
  const file = page.getByRole("button", {
    name: text["workbench.sendFile"],
    exact: true,
  });
  const checks = () =>
    page.evaluate(() => window.workbenchFixture.sharedTxChecks);
  const writes = () =>
    page.evaluate(
      () =>
        window.workbenchFixture.invocations.filter(
          (call) => call.actionId === "session.tx",
        ).length,
    );
  await draft.fill("PRIVATE");
  if (!readOnly) {
    await expect.poll(checks).toBeGreaterThan(0);
    await expect(send).toBeEnabled();
  }
  return { draft, send, file, log, checks, writes };
}

test("LAN shared editor keeps read-only drafts local", async ({
  page,
}, info) => {
  const { draft, send, file, log, checks, writes } = await sharedEditor(
    page,
    true,
  );
  await expect(send).toBeDisabled();
  await expect(file).toBeDisabled();
  await expect(draft).toHaveAccessibleDescription(en["workbench.readOnly"]);
  await draft.press("ControlOrMeta+Enter");
  await page.screenshot({ path: info.outputPath("lan-readonly.png") });
  await expect(log).toContainText("OK");
  await expect(draft).toHaveValue("PRIVATE");
  expect(await writes()).toBe(0);
  expect(await checks()).toBe(0);
});

test("LAN shared editor keeps a refused write blocked through edits", async ({
  page,
}, info) => {
  const { draft, send, log, checks, writes } = await sharedEditor(page);
  await page.evaluate(() => {
    window.workbenchFixture.sharedWriteAllowed = false;
  });
  await expect(send).toBeDisabled();
  await expect(send).toHaveAccessibleDescription(
    en["workbench.sendNotAllowed"],
  );
  const prior = await checks();
  const gate = await page.evaluateHandle(() => {
    let release!: () => void;
    window.workbenchFixture.sharedWriteGate = new Promise<void>((r) => {
      release = r;
    });
    return release;
  });
  await draft.fill("CHANGED");
  await draft.press("ControlOrMeta+Enter");
  await expect.poll(checks).toBeGreaterThan(prior);
  await page.screenshot({ path: info.outputPath("lan-write-recheck.png") });
  expect(await writes()).toBe(0);
  await expect(send).toBeDisabled();
  await expect(draft).toHaveAccessibleDescription(
    en["workbench.writeRestricted"],
  );
  await expect(log).toContainText("OK");
  await page.evaluate(() => {
    window.workbenchFixture.sharedWriteAllowed = true;
  });
  await gate.evaluate((release) => release());
  await gate.dispose();
  await expect(send).toBeEnabled();
  await expect(draft).toHaveValue("CHANGED");
  await expect(draft).not.toHaveAccessibleDescription(
    en["workbench.writeRestricted"],
  );
  expect(await writes()).toBe(0);
  await draft.press("ControlOrMeta+Enter");
  await expect.poll(writes).toBe(1);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual([
    Buffer.from("CHANGED").toString("base64"),
  ]);
});

async function sharedHistory(page: Page, language: "zh" | "en" = "en") {
  const text = language === "zh" ? zhCN : en;
  const { draft, writes } = await sharedEditor(page, false, language);
  for (const [index, command] of ["STATUS?", "VER?"].entries()) {
    await draft.fill(command);
    await draft.press("ControlOrMeta+Enter");
    await expect.poll(writes).toBe(index + 1);
  }
  const name = text["sendHistory.title"];
  await page
    .getByRole("button", { name: text["workbench.tools.more"], exact: true })
    .press("ArrowDown");
  await page.getByRole("menuitem", { name, exact: true }).click();
  const dialog = page.getByRole("dialog", { name, exact: true });
  await expect(dialog).toBeVisible();
  return { dialog, writes };
}

test("LAN send history lists settled writes without host-wide scopes", async ({
  page,
}, info) => {
  const { dialog, writes } = await sharedHistory(page);
  await expect(
    dialog.getByRole("checkbox", { name: /manual-tx-/ }),
  ).toHaveCount(2);
  await page.screenshot({ path: info.outputPath("lan-history-list.png") });
  expect(await writes()).toBe(2);
});

async function historyPreview(page: Page, language: "zh" | "en" = "en") {
  const text = language === "zh" ? zhCN : en;
  const { dialog, writes } = await sharedHistory(page, language);
  for (const id of [1, 2])
    await dialog
      .getByRole("checkbox", { name: new RegExp("manual-tx-" + id) })
      .check();
  const preview = dialog.getByRole("button", {
    name: text["sendHistory.preview"],
  });
  const resend = dialog.getByRole("button", {
    name: text["sendHistory.resend"],
  });
  await preview.click();
  await expect(resend).toBeEnabled();
  await expect(
    dialog.getByText("53 54 41 54 55 53 3F", { exact: true }),
  ).toBeVisible();
  await expect(dialog.getByText("56 45 52 3F", { exact: true })).toBeVisible();
  expect(await writes()).toBe(2);
  return { dialog, writes, preview, resend };
}

for (const input of ["pointer", "Space"] as const) {
  test(`LAN history resend press expires across write permission changes (${input})`, async ({
    page,
  }, info) => {
    const { dialog, writes, resend } = await historyPreview(page);
    const interrupted = dialog.getByText(
      "Not sent. Check the target and data, then confirm.",
      { exact: true },
    );
    await releaseAfterChange(page, resend, input, async () => {
      await page.evaluate(() => {
        window.workbenchFixture.sharedWriteAllowed = false;
      });
      await expect(resend).toBeDisabled();
      await page.evaluate(() => {
        window.workbenchFixture.sharedWriteAllowed = true;
      });
    });
    await page.screenshot({
      path: info.outputPath(`history-${input}-released.png`),
    });
    expect(await writes()).toBe(2);
    for (const id of [1, 2])
      await expect(
        dialog.getByRole("checkbox", { name: new RegExp("manual-tx-" + id) }),
      ).toBeChecked();
    for (const hex of ["53 54 41 54 55 53 3F", "56 45 52 3F"])
      await expect(dialog.getByText(hex, { exact: true })).toBeVisible();
    const destination = await resend.getAttribute("aria-describedby");
    await expect(dialog.locator(`p[id="${destination}"]`)).toBeFocused();
    await expect(interrupted).toBeVisible();

    await resend.press("Enter");
    await expect.poll(writes).toBe(4);
    await expect(interrupted).toHaveCount(0);
  });
}

test("LAN send history keeps selection order through filtering, deselection and clearing", async ({
  page,
}, info) => {
  const { dialog, writes, resend } = await historyPreview(page);
  await page.setViewportSize({ width: 420, height: 570 });
  const row = (id: number) =>
    dialog.getByRole("checkbox", { name: new RegExp("manual-tx-" + id) });
  const first = row(1);
  const second = row(2);
  const search = dialog.getByRole("searchbox");
  await search.fill("manual-tx-2");
  await expect(first).toHaveCount(0);
  await expect(dialog.getByText("Selected outside this list: 1")).toBeVisible();
  await dialog.screenshot({ path: info.outputPath("filtered-order.png") });
  await expect(second).toHaveAccessibleName(/Resend #2/);
  const lineCount = await dialog.locator("time").evaluate((time) => {
    const range = time.ownerDocument.createRange();
    range.selectNodeContents(time);
    return range.getClientRects().length;
  });
  expect(lineCount).toBe(1);
  await search.press("Escape");
  await first.press("Space");
  await expect(resend).toHaveCount(0);
  await expect(second).toHaveAccessibleName(/Resend #1/);
  await first.press("Space");
  await expect(first).toHaveAccessibleName(/Resend #2/);
  await dialog
    .getByRole("button", { name: en["sendHistory.preview"] })
    .press("Enter");
  await expect(resend).toBeEnabled();
  const items = dialog.locator("ol > li");
  await expect(items.first()).toContainText("manual-tx-2");
  await expect(items.last()).toContainText("manual-tx-1");
  await dialog
    .getByRole("button", { name: en["sendHistory.clearSelection"] })
    .press("Enter");
  await expect(second).toBeFocused();
  await expect(dialog.getByRole("checkbox", { checked: true })).toHaveCount(0);
  await expect(resend).toHaveCount(0);
  expect(await writes()).toBe(2);
});

test("LAN send history sends only the explicitly previewed bytes in selection order", async ({
  page,
}, info) => {
  const { dialog, writes, resend } = await historyPreview(page, "zh");
  await page.setViewportSize({ width: 640, height: 600 });
  await expect(
    dialog.getByRole("checkbox", { name: /manual-tx-1/ }),
  ).toHaveAccessibleName(/重发第 1 项/);
  await expect(
    dialog.getByRole("checkbox", { name: /manual-tx-2/ }),
  ).toHaveAccessibleName(/重发第 2 项/);
  await resend.focus();
  await page.screenshot({
    path: info.outputPath("lan-history-preview-zh.png"),
  });
  await resend.press("Enter");
  await expect.poll(writes).toBe(4);
  await expect(dialog.getByRole("status")).toContainText(
    zhCN["sendHistory.sent"].replace("{count}", "2"),
  );
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    ["STATUS?", "VER?", "STATUS?", "VER?"].map((item) =>
      Buffer.from(item).toString("base64"),
    ),
  );
});

async function pendingHistoryBatch(page: Page) {
  const { dialog, writes, resend } = await historyPreview(page);
  await page.evaluate(() => {
    window.workbenchFixture.holdHistoryRead = true;
  });
  await resend.click();
  await expect
    .poll(() =>
      page.evaluate(() => !!window.workbenchFixture.releaseHistoryRead),
    )
    .toBe(true);
  return { dialog, writes, resend };
}

async function releaseHistoryRead(page: Page) {
  await page.evaluate(() => window.workbenchFixture.releaseHistoryRead?.());
  await expect
    .poll(() =>
      page.evaluate(() => !!window.workbenchFixture.releaseHistoryRead),
    )
    .toBe(false);
}

test("LAN send history discards a pending batch after reconnecting to the same device", async ({
  page,
}) => {
  const { dialog, resend, writes } = await pendingHistoryBatch(page);
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.setSharedConnectionAvailable(false),
    ),
  ).toBe(1);
  await expect(dialog).toBeHidden();
  const menu = page.getByRole("button", {
    name: en["workbench.tools.more"],
    exact: true,
  });
  await menu.press("ArrowDown");
  await expect(
    page.getByRole("menuitem", { name: /Send history/ }),
  ).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(menu).toBeFocused();
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "Quick actions" });
  await palette.getByRole("combobox").fill(en["sendHistory.title"]);
  await expect(
    palette.getByRole("option", { name: /Send history/ }),
  ).toHaveAttribute("aria-disabled", "true");
  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(palette).toBeHidden();
  await page.evaluate(() =>
    window.workbenchFixture.setSharedConnectionAvailable(true),
  );
  await page
    .getByRole("button", { name: en["lanConnection.retry"], exact: true })
    .click();
  await page
    .getByRole("button", { name: "Open Shared UART", exact: true })
    .click();
  await expect(
    page.getByRole("tab", { name: "Shared UART", selected: true }),
  ).toBeVisible();
  await releaseHistoryRead(page);
  await page
    .getByRole("button", { name: en["workbench.tools.more"], exact: true })
    .press("ArrowDown");
  await page
    .getByRole("menuitem", { name: en["sendHistory.title"], exact: true })
    .click();
  await expect(dialog.getByText(en["sendHistory.empty"])).toBeVisible();
  await expect(resend).toHaveCount(0);
  expect(await writes()).toBe(2);
});

test("LAN send history ignores a late read after closing and moving to another view", async ({
  page,
}) => {
  const { dialog, writes } = await pendingHistoryBatch(page);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await page.getByRole("button", { name: "New view", exact: true }).click();
  await expect(page.getByRole("tab")).toHaveCount(2);
  await releaseHistoryRead(page);
  await expect(
    page.getByRole("tab", { name: "Shared UART", selected: false }),
  ).toBeVisible();
  expect(await writes()).toBe(2);
});

test("LAN send history blocks revocation during the last input read even before the next observation", async ({
  page,
}) => {
  const { dialog, writes } = await pendingHistoryBatch(page);
  await page.evaluate(() => {
    const state = window.workbenchFixture;
    state.sharedWriteAllowed = false;
    state.releaseHistoryRead?.();
  });
  await expect(dialog.getByRole("status")).toContainText(
    en["sendHistory.notSubmitted"].replace("{count}", "0"),
  );
  expect(await writes()).toBe(2);
});

test("LAN send history stops at an admitted write and never resumes the next one on regrant", async ({
  page,
}, info) => {
  const { dialog, writes, resend, preview } = await historyPreview(page);
  await page.evaluate(() => {
    window.workbenchFixture.manualSendState = "running";
  });
  await resend.click();
  const status = dialog.getByRole("status");
  await expect(status).toContainText("Last admitted operation manual-tx-3");
  await page.evaluate(() => {
    window.workbenchFixture.sharedWriteAllowed = false;
  });
  await expect(status).toContainText("Batch stopped after 0 confirmed writes");
  await expect(status).toContainText("Last admitted operation manual-tx-3");
  await page.screenshot({ path: info.outputPath("lan-history-stopped.png") });
  await page.evaluate(() => {
    window.workbenchFixture.manualSendState = undefined;
  });
  await preview.click();
  await expect(
    dialog.getByText(en["workbench.writeRestricted"], { exact: true }),
  ).toBeVisible();
  await expect(resend).toBeDisabled();
  await page.evaluate(() => {
    window.workbenchFixture.sharedWriteAllowed = true;
  });
  await expect(resend).toBeEnabled();
  await resend.focus();
  await expect(
    dialog.getByText("Previous receipt", { exact: true }),
  ).toBeInViewport({ ratio: 1 });
  await expect(
    dialog.getByText(/Batch stopped after 0 confirmed writes/),
  ).toBeInViewport({ ratio: 1 });
  await expect(resend).toBeInViewport({ ratio: 1 });
  await expect(resend).toHaveAccessibleDescription(
    /Previous receipt.*Last admitted operation manual-tx-3.*Batch stopped/,
  );
  await page.screenshot({ path: info.outputPath("history-repreview.png") });
  expect(await writes()).toBe(3);
});

test("LAN send history removes preview and entries when the shared stream is revoked", async ({
  page,
}, info) => {
  const { dialog, writes, resend } = await historyPreview(page);
  await resend.focus();
  await revokeSharedRead(page);
  await expect(dialog.getByRole("alert")).toBeFocused();
  await expect(dialog.getByRole("searchbox")).toHaveCount(0);
  await expect(dialog.getByText(en["sendHistory.empty"])).toHaveCount(0);
  await expect(dialog.getByRole("alert")).toContainText(
    en["workbench.streamDenied"],
  );
  await expect(dialog.getByRole("checkbox")).toHaveCount(0);
  await expect(dialog.getByText("56 45 52 3F", { exact: true })).toHaveCount(0);
  await expect(resend).toHaveCount(0);
  await expect(
    page
      .locator("[data-sonner-toast]")
      .filter({ hasText: en["workbench.streamDenied"] }),
  ).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("lan-history-revoked.png") });
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(
    page.getByRole("button", { name: en["workbench.tools.more"], exact: true }),
  ).toBeFocused();
  expect(await writes()).toBe(2);
});

test("LAN broadcast keeps the affected selection identifiable on read loss", async ({
  page,
}, info) => {
  const { writes } = await sharedEditor(page, false, "zh");
  const title = zhCN["broadcastSend.title"];
  await page
    .getByRole("button", { name: zhCN["workbench.tools.more"], exact: true })
    .press("ArrowDown");
  await page.getByRole("menuitem", { name: title, exact: true }).click();
  const panel = page.getByRole("dialog", { name: title, exact: true });
  const port = panel.getByRole("checkbox", { name: /Shared UART/ });
  await port.check();
  const bytes = panel.getByRole("textbox", {
    name: zhCN["broadcastSend.bytes"],
  });
  await bytes.fill("CC 01");
  await revokeSharedRead(page);
  await expect(panel.getByRole("alert")).toContainText(
    zhCN["workbench.streamDenied"],
  );
  await expect(port).toHaveCount(0);
  await expect(
    panel.getByText("Shared UART · 会话代次 1", { exact: true }),
  ).toBeVisible();
  await expect(
    panel.getByText(zhCN["workbench.accessLost"], { exact: true }),
  ).toBeVisible();
  await expect(
    panel.getByRole("button", { name: zhCN["broadcastSend.confirm"] }),
  ).toBeDisabled();
  await expect(bytes).toHaveValue("CC 01");
  await expect(
    page
      .locator("[data-sonner-toast]")
      .filter({ hasText: zhCN["workbench.streamDenied"] }),
  ).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("broadcast-lan-read.png") });
  await panel
    .getByRole("button", { name: zhCN["broadcastSend.resetTargets"] })
    .click();
  await expect(
    panel.getByText("Shared UART · 会话代次 1", { exact: true }),
  ).toHaveCount(0);
  expect(await writes()).toBe(0);
});

for (const [kind, actionId, heading, field, button] of [
  [
    "repeat",
    builtinRepeatSendAction,
    "repeatSend.title",
    "repeatSend.sendHex",
    "repeatSend.start",
  ],
  [
    "calendar",
    builtinCalendarTaskAction,
    "calendar.title",
    "repeatSend.sendHex",
    "calendar.arm",
  ],
  [
    "sequence",
    builtinCommandSequenceAction,
    "commandSequence.title",
    "commandSequence.definition",
    "commandSequence.start",
  ],
  [
    "rule",
    "swb.builtin.automation.rule",
    "ruleTrigger.title",
    "ruleTrigger.definition",
    "ruleTrigger.arm",
  ],
  [
    "suite",
    builtinCommandSequenceAction,
    "testSuite.title",
    "testSuite.definition",
    "testSuite.run",
  ],
] as const) {
  const action = builtinAutomation.contributes.actions.find(
    (item) => item.actionId === actionId,
  );
  if (!validateActionSpec(action))
    throw new Error("Missing scheduled automation action");
  for (const permission of ["write", "read"] as const) {
    test(`LAN scheduled ${kind} discards pending approval after ${permission} revocation`, async ({
      page,
    }, info) => {
      const language = permission === "write" ? "zh" : "en";
      const text = language === "zh" ? zhCN : en;
      const { writes, checks } = await sharedEditor(
        page,
        false,
        language,
        action,
      );
      if (language === "zh")
        await page.setViewportSize({ width: 480, height: 590 });
      const title = text[heading];
      await page
        .getByRole("button", {
          name: text["workbench.tools.more"],
          exact: true,
        })
        .press("ArrowDown");
      await page.getByRole("menuitem", { name: title, exact: true }).click();
      const dialog = page.getByRole("dialog", { name: title, exact: true });
      const editor = dialog.getByRole("textbox", {
        name: text[field],
      });
      const sequence = { version: 1, steps: [{ kind: "send", hex: "41 FF" }] };
      const value =
        kind === "rule"
          ? JSON.stringify({
              version: 1,
              startAtBoundary: true,
              observationMs: 30000,
              condition: { kind: "hex", hex: "50 49 4E 47" },
              effect: {
                kind: "send",
                bytesBase64: "UE9ORw==",
                responseDelayMs: 250,
              },
            })
          : kind === "sequence"
            ? JSON.stringify(sequence)
            : kind === "suite"
              ? JSON.stringify({
                  version: 1,
                  name: "Shared",
                  cases: [{ name: "Probe", sequence }],
                })
              : "41 FF";
      await editor.fill(value);
      if (kind === "calendar")
        await dialog
          .getByRole("textbox", { name: text["calendar.at"] })
          .fill("2030-12-31T08:30:00+08:00");
      const start = dialog.getByRole("button", {
        name: text[button],
      });
      await start.click();
      await expect
        .poll(() =>
          page.evaluate(() => window.workbenchFixture.automationCheckHeld),
        )
        .toBe(true);
      if (permission === "read") await revokeSharedRead(page);
      else {
        const previous = await checks();
        await page.evaluate(() => {
          window.workbenchFixture.sharedWriteAllowed = false;
        });
        await expect.poll(checks).toBeGreaterThan(previous);
      }
      if (kind === "rule")
        await page.screenshot({
          path: info.outputPath("rule-access-" + permission + ".png"),
        });
      const changed = dialog.getByText(
        text[kind === "suite" ? "testSuite.interrupted" : "repeatSend.changed"],
        {
          exact: true,
        },
      );
      await expect(changed).toBeInViewport({ ratio: 0.95 });
      await expect(editor).toBeEnabled();
      await expect(start).toBeDisabled();
      if (kind === "suite") {
        await expect(start).toBeInViewport({ ratio: 0.95 });
        await expect(dialog.getByRole("table")).toBeInViewport({ ratio: 0.95 });
      }
      if (kind === "sequence") {
        const preview = dialog.getByRole("heading", {
          name: text["commandSequence.preview"],
        });
        const rect = await editor.boundingBox();
        const position = await preview.boundingBox();
        if (!rect || !position) throw new Error("Sequence layout unavailable");
        if (language === "zh")
          expect(position.y).toBeGreaterThan(rect.y + rect.height);
        else expect(position.x).toBeGreaterThan(rect.x + rect.width);
        await expect(start).toBeInViewport({ ratio: 0.95 });
      }
      if (permission === "read") {
        await expect(dialog.getByRole("alert")).toContainText(
          text["workbench.streamDenied"],
        );
        await expect(
          page
            .locator("[data-sonner-toast]")
            .filter({ hasText: text["workbench.streamDenied"] }),
        ).toHaveCount(0);
      } else {
        await expect(
          dialog.getByText(text["workbench.writeRestricted"], { exact: true }),
        ).toBeVisible();
      }
      await page.screenshot({
        path: info.outputPath("scheduled-" + kind + "-" + permission + ".png"),
      });
      if (permission === "write")
        await page.evaluate(() => {
          window.workbenchFixture.sharedWriteAllowed = true;
        });
      await page.evaluate(() =>
        window.workbenchFixture.releaseAutomationCheck(),
      );
      await expect
        .poll(() =>
          page.evaluate(() => window.workbenchFixture.automationCheckHeld),
        )
        .toBe(false);
      if (permission === "write") await expect(start).toBeEnabled();
      else await expect(start).toBeDisabled();
      expect(
        await page.evaluate(
          (id) =>
            window.workbenchFixture.invocations.filter(
              (call) => call.actionId === id,
            ).length,
          actionId,
        ),
      ).toBe(0);
      expect(await writes()).toBe(0);
      await expect(editor).toHaveValue(value);
    });
  }
}

async function revokeSharedRead(page: Page) {
  expect(
    await page.evaluate(() => {
      const fixture = window.workbenchFixture;
      fixture.deniedRawSessions.push("shared-session");
      return fixture.endRaw(
        {
          code: "PERMISSION_DENIED",
          message: "Access changed",
          retryable: false,
        },
        "shared-session",
      );
    }),
  ).toBe(1);
}
const fileCalls = (page: Page) =>
  page.evaluate(() => window.workbenchFixture.sharedFileCalls);
async function holdSharedFile(page: Page) {
  return page.evaluateHandle(() => {
    let release!: () => void;
    window.workbenchFixture.sharedFileGate = new Promise<void>((r) => {
      release = r;
    });
    return release;
  });
}
for (const access of ["read", "write"] as const) {
  test(`LAN file selection cancels a late quick send after losing ${access} access`, async ({
    page,
  }, info) => {
    const { file, draft, log } = await sharedEditor(page);
    const release = await holdSharedFile(page);
    await file.click();
    await expect.poll(() => fileCalls(page)).toEqual(["choose"]);
    if (access === "read") {
      await revokeSharedRead(page);
      await expect(log).not.toContainText("OK");
    } else {
      await page.evaluate(() => {
        window.workbenchFixture.sharedWriteAllowed = false;
      });
      await expect(draft).toHaveAccessibleDescription(
        en["workbench.writeRestricted"],
      );
    }
    await release.evaluate((r) => r());
    await release.dispose();
    await expect.poll(() => fileCalls(page)).toContain("release:17");
    await page.screenshot({
      path: info.outputPath("lan-file-late-" + access + ".png"),
    });
    expect(await fileCalls(page)).toEqual(["choose", "release:17"]);
    await expect(file).toBeDisabled();
    await expect(draft).toHaveValue("PRIVATE");
  });
}
test("LAN file selection releases a late file after changing views", async ({
  page,
}) => {
  const { file } = await sharedEditor(page);
  const release = await holdSharedFile(page);
  await file.click();
  await expect.poll(() => fileCalls(page)).toEqual(["choose"]);
  await page.getByRole("button", { name: "New view", exact: true }).click();
  await expect(page.getByRole("tab")).toHaveCount(2);
  await release.evaluate((r) => r());
  await release.dispose();
  await expect.poll(() => fileCalls(page)).toEqual(["choose", "release:17"]);
});
for (const [pending, access] of [
  [false, "read"],
  [true, "read"],
  [false, "write"],
] as const) {
  test(`LAN file selection retires ${pending ? "pending" : "selected"} source on ${access} revocation`, async ({
    page,
  }, info) => {
    await sharedEditor(page);
    await page
      .getByRole("button", { name: "Workspace menu", exact: true })
      .press("ArrowDown");
    await page
      .getByRole("menuitem", { name: "File transfer", exact: true })
      .click();
    const dialog = page.getByRole("dialog", {
      name: "File transfer",
      exact: true,
    });
    const choose = dialog.getByRole("button", {
      name: "Select source file",
      exact: true,
    });
    const send = dialog.getByRole("button", { name: "Send file", exact: true });
    const release = pending ? await holdSharedFile(page) : undefined;
    await choose.click();
    await expect.poll(() => fileCalls(page)).toContain("choose");
    if (!pending) await expect(send).toBeEnabled();
    if (access === "read") {
      await revokeSharedRead(page);
      await expect(
        dialog
          .getByRole("alert")
          .filter({ hasText: en["workbench.streamDenied"] }),
      ).toContainText(en["workbench.streamPermissionHelp"]);
      await expect(
        page
          .locator("[data-sonner-toast]")
          .filter({ hasText: en["workbench.streamDenied"] }),
      ).toHaveCount(0);
    } else {
      await page.evaluate(() => {
        window.workbenchFixture.sharedWriteAllowed = false;
      });
      await expect(
        dialog.getByText(en["workbench.writeRestricted"], { exact: true }),
      ).toBeVisible();
    }
    if (release) {
      await release.evaluate((r) => r());
      await release.dispose();
    }
    await page.screenshot({
      path: info.outputPath(
        "lan-file-" +
          (pending ? "pending" : "selected") +
          "-" +
          access +
          ".png",
      ),
    });
    await expect(send).toBeDisabled();
    await expect(choose).toBeDisabled();
    await expect.poll(() => fileCalls(page)).toContain("release:17");
    await expect(dialog.getByText("sample.bin", { exact: true })).toHaveCount(
      0,
    );
    if (access === "write") {
      await page.evaluate(() => {
        window.workbenchFixture.sharedWriteAllowed = true;
      });
      await expect(choose).toBeEnabled();
      await expect(send).toBeDisabled();
      await expect(
        dialog.getByText(en["workbench.writeRestricted"], { exact: true }),
      ).toHaveCount(0);
    }
    expect(await fileCalls(page)).toEqual(
      pending ? ["choose", "release:17"] : ["choose", "sample", "release:17"],
    );
  });
}
for (const language of ["zh", "en"] as const)
  test(`LAN shared editor retires receive content and stops writing on read revocation (${language})`, async ({
    page,
  }, info) => {
    const text = language === "zh" ? zhCN : en;
    const { draft, send, file, log, checks, writes } = await sharedEditor(
      page,
      false,
      language,
    );
    await revokeSharedRead(page);
    await expect(log).not.toContainText("OK");
    const prior = await checks();
    await draft.fill("OFFLINE");
    await draft.press("ControlOrMeta+Enter");
    const tab = page.getByRole("tab", { name: "Shared UART", exact: true });
    await expect(tab).toHaveAccessibleDescription(text["workbench.accessLost"]);
    await expect(tab.locator("[data-session-state=restricted]")).toBeVisible();
    await page.screenshot({
      path: info.outputPath("lan-read-revoked-" + language + ".png"),
    });
    await expect(send).toBeDisabled();
    await expect(file).toBeDisabled();
    await expect(draft).toHaveAccessibleDescription(
      text["workbench.accessLost"],
    );
    const notice = page
      .locator("[data-sonner-toast]")
      .getByRole("alert")
      .filter({ hasText: text["workbench.streamDenied"] });
    await expect(notice).toContainText(text["workbench.streamPermissionHelp"]);
    await expect(notice).not.toContainText(text["workbench.streamUnavailable"]);
    await expect(draft).toHaveValue("OFFLINE");
    expect(await writes()).toBe(0);
    expect(await checks()).toBe(prior);
  });

for (const language of ["zh", "en"] as const) {
  test(`LAN retry identifies its target and never sends the draft (${language})`, async ({
    page,
  }, info) => {
    const chinese = language === "zh";
    const text = chinese ? zhCN : en;
    const owner = { hostId: "paired-owner", address: "192.168.1.8:8022" };
    await page.setViewportSize({ width: chinese ? 1100 : 600, height: 680 });
    await seedWorkbenchFixture(page, {
      language,
      lanOwner: owner,
      theme: chinese ? "dark" : "light",
      sidebarCollapsed: true,
    });
    await page.goto("./#/");
    const { connect } = sharedConnection(page, language, owner);
    await connect();
    await page
      .getByRole("button", {
        name: text["workbench.open"] + " Shared UART",
        exact: true,
      })
      .click();
    await expect(
      page.getByRole("tab", { name: "Shared UART", exact: true }),
    ).toBeVisible();
    const draft = page.getByRole("textbox", {
      name: text["workbench.draft"],
      exact: true,
    });
    await draft.fill("KEEP REMOTE");
    await expect
      .poll(() =>
        page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
      )
      .toBeGreaterThan(0);
    expect(
      await page.evaluate(() =>
        window.workbenchFixture.setSharedConnectionAvailable(false),
      ),
    ).toBe(1);
    const retry = page.getByRole("button", {
      name: text["lanConnection.retry"],
      exact: true,
    });
    await expect(retry).toBeEnabled();
    await page.setViewportSize({ width: 320, height: 680 });
    await expect(retry).toBeInViewport({ ratio: 1 });
    const sharedDevice = page.locator(".workbench-device-select[data-lan]");
    await expect(sharedDevice).toContainText(text["lanConnection.source"]);
    await expect(sharedDevice).toBeInViewport({ ratio: 1 });
    await expect(
      page.getByRole("button", {
        name: text["workbench.tools.more"],
        exact: true,
      }),
    ).toBeInViewport({ ratio: 1 });
    await page.screenshot({
      path: info.outputPath("narrow-lan-retry.png"),
      animations: "disabled",
    });
    await page.setViewportSize({ width: chinese ? 1100 : 600, height: 680 });
    const notice = page
      .locator("[data-sonner-toast]")
      .getByRole("alert")
      .filter({ hasText: text["lanConnection.failed"] });
    await expect(notice).toBeVisible();
    const selector = page.locator(".workbench-device-select");
    await expect(selector).toContainText(text["workbench.disconnected"]);
    await expect(draft).toHaveValue("KEEP REMOTE");
    const attempts = () =>
      page.evaluate(() => window.workbenchFixture.sharedAttachmentCalls);
    const baseline = await attempts();
    await page.screenshot({
      path: info.outputPath("lan-offline-" + language + ".png"),
    });
    await expect(notice).toContainText(owner.address);
    await expect(notice).toContainText(
      text["lanConnection.authenticationFailed"],
    );
    await expect(notice).not.toContainText(
      chinese ? "本机服务" : "local service",
    );
    const send = page.getByRole("button", {
      name: text["workbench.send"],
      exact: true,
    });
    await expect(send).toBeDisabled();
    const gate = await page.evaluateHandle(() => {
      let release!: () => void;
      window.workbenchFixture.sharedRetryGate = new Promise<void>((resolve) => {
        release = resolve;
      });
      return release;
    });
    await retry.focus();
    await page.keyboard.down("Enter");
    const waiting = page.getByRole("button", {
      name: text["lanConnection.retrying"],
      exact: true,
    });
    await expect(waiting).toBeDisabled();
    await expect(selector).toContainText(text["lanConnection.pending"]);
    await expect(draft).toHaveValue("KEEP REMOTE");
    await page.screenshot({
      path: info.outputPath("lan-waiting-" + language + ".png"),
    });
    await expect(waiting).toBeFocused();
    await page.keyboard.down("Enter");
    await gate.evaluate((release) => release());
    await gate.dispose();
    await expect(retry).toBeEnabled();
    await expect(retry).toBeFocused();
    await expect(notice).toContainText(text["lanConnection.unavailable"]);
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    await expect(send).toBeDisabled();
    expect(await attempts()).toBe(baseline + 1);
    await draft.fill("EDITED OFFLINE");
    await expect(send).toBeDisabled();
    await page.evaluate(() =>
      window.workbenchFixture.setSharedConnectionAvailable(true),
    );
    await retry.click();
    await expect(retry).toHaveCount(0);
    const open = page.getByRole("button", {
      name: text["workbench.open"] + " Shared UART",
      exact: true,
    });
    await expect(open).toBeEnabled();
    await open.click();
    await expect(
      page.getByRole("tab", { name: "Shared UART", selected: true }),
    ).toBeVisible();
    await page.screenshot({
      path: info.outputPath("lan-returned-" + language + ".png"),
    });
    await expect(draft).toHaveValue("EDITED OFFLINE");
    expect(await attempts()).toBe(baseline + 2);
    expect(
      await page.evaluate(() =>
        window.workbenchFixture.invocations.filter(
          (call) => call.actionId === "session.tx",
        ),
      ),
    ).toEqual([]);
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });
}

async function startSharedCapture(page: Page, language: "en" | "zh") {
  const text = language === "en" ? en : zhCN;
  await page.setViewportSize({ width: 1100, height: 720 });
  const owner = { hostId: "paired-owner", address: "192.168.1.8:8022" };
  const fixed: ObjectRef = {
    hostId: owner.hostId,
    kind: "capture",
    id: "owner-recording",
    revision: "1",
  };
  await seedWorkbenchFixture(page, {
    language,
    lanOwner: owner,
    captureTails: {
      results: {
        [fixed.id]: {
          captureRef: fixed,
          sourceFingerprint: "d".repeat(64),
          state: "complete",
          verifiedPrefix: "0",
          containerComplete: true,
          sourceContinuous: true,
          firstRecord: "0",
          records: [],
        },
      },
    },
  });
  await page.goto("./#/");
  const { connect, lanDialog } = sharedConnection(page, language, owner);
  async function openCapture() {
    const capture = { name: text["workbench.capture"], exact: true };
    await page.getByRole("button", capture).click();
    return page.getByRole("dialog", capture);
  }
  await connect();
  const device = page.locator(".workbench-device-select[data-lan]");
  await device.click();
  await page.getByRole("option", { name: "Shared UART", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(device).toHaveAttribute("aria-expanded", "false");
  await expect(device.locator("[data-slot='select-value']")).toHaveText(
    "Shared UART",
  );
  await expect(device).toContainText(text["lanConnection.source"]);
  await page
    .getByRole("button", {
      name: `${text["workbench.open"]} Shared UART`,
      exact: true,
    })
    .click();
  const initial = await openCapture();
  const start = initial.getByRole("button", {
    name: text["workbench.startCapture"],
    exact: true,
  });
  await expect(start).toBeDisabled();
  await page.evaluate(() =>
    window.workbenchFixture.setLanRecordingAllowed(true),
  );
  await expect(start).toBeEnabled();
  await start.click();
  await expect(
    initial.getByRole("button", { name: text["workbench.stopCapture"] }),
  ).toBeEnabled();
  await expect(start).toBeDisabled();
  await initial.press("Escape");
  await expect(initial).toHaveCount(0);
  return { owner, lanDialog, connect, openCapture, text };
}

for (const language of ["en", "zh"] as const) {
  test(`a failed manifest distinguishes the unsynced tail in ${language}`, async ({
    page,
  }, info) => {
    const { openCapture, text } = await startSharedCapture(page, language);
    await page.evaluate(() =>
      window.workbenchFixture.failLanRecording("manifest"),
    );
    const panel = await openCapture();
    if (language === "zh")
      await page.setViewportSize({ width: 420, height: 740 });
    const receipt = panel
      .getByRole("listitem")
      .filter({ hasText: text["workbench.captureUnsyncedTail"] });
    await expect(receipt).toContainText(
      text["workbench.captureVerifyRecovery"],
    );
    const records = text["workbench.operation.records"];
    await expect(
      receipt.getByText(`${text["workbench.synced"]} 3 ${records}`, {
        exact: true,
      }),
    ).toBeVisible();
    for (const [name, count] of [
      ["workbench.written", 6],
      ["workbench.flushed", 6],
      ["workbench.synced", 3],
      ["workbench.verified", 0],
    ] as const) {
      await expect(receipt.getByLabel(text[name], { exact: true })).toHaveText(
        `${count} ${records}`,
      );
    }
    await expect(receipt).not.toContainText(
      text["workbench.captureQueue.local"],
    );
    expect(
      await receipt.evaluate((row) => row.scrollWidth <= row.clientWidth + 1),
    ).toBe(true);
    await page.screenshot({
      path: info.outputPath(`failed-manifest-${language}.png`),
    });
  });
  test(`a failed LAN recording keeps its synced prefix without repeating notices in ${language}`, async ({
    page,
  }) => {
    const { openCapture, text } = await startSharedCapture(page, language);
    await page.evaluate(() => window.workbenchFixture.failLanRecording());

    const records = text["workbench.operation.records"];
    for (let visit = 0; visit < 2; visit++) {
      const panel = await openCapture();
      await expect(
        panel.getByText(text["workbench.captureQueue.local"], { exact: true }),
      ).toBeVisible();
      const receipt = panel
        .getByRole("listitem")
        .filter({ hasText: /75720.*34328/ });
      await expect(receipt).toBeVisible();
      await expect(
        panel.getByRole("button", {
          name: text["workbench.tools.playback"],
          exact: true,
        }),
      ).toHaveCount(0);
      await expect(receipt).toContainText(
        text["workbench.captureVerifyRecovery"],
      );
      await expect(receipt).not.toContainText(
        text["workbench.captureUnsyncedTail"],
      );
      await expect(
        panel.getByText(text["workbench.operation.failed"], { exact: true }),
      ).toBeVisible();
      await expect(
        panel.getByText(text["workbench.captureState.failed"], { exact: true }),
      ).toBeVisible();
      await expect(
        receipt.getByLabel(text["workbench.synced"], { exact: true }),
      ).toHaveText(`3 ${records}`);
      await expect(
        receipt.getByLabel(text["workbench.verified"], { exact: true }),
      ).toHaveText(`0 ${records}`);
      await expect(
        panel
          .locator("dl > div")
          .filter({
            has: page.getByText(text["workbench.containerComplete"], {
              exact: true,
            }),
          })
          .locator("dd"),
      ).toHaveText(text["workbench.captureNo"]);
      await expect(
        panel.getByRole("button", { name: text["lanRecording.open"] }),
      ).toHaveCount(0);
      await expect(page.locator("body")).not.toContainText(
        /Private recording writer failure|CAPTURE_IO_FAILED|capture_budget/,
      );
      await expect(
        page
          .locator("[data-sonner-toast]")
          .filter({ hasText: text["errors.IO"] }),
      ).toHaveCount(0);
      await expect(
        page
          .locator("[data-sonner-toast]")
          .filter({ hasText: text["workbench.captureQueue.local"] }),
      ).toHaveCount(0);
      await panel.press("Escape");
      await expect(panel).toHaveCount(0);
    }
  });
}

test("desktop capture starts on the shared Host, resumes tracking and opens the sealed recording", async ({
  page,
}, info) => {
  const { owner, lanDialog, connect, openCapture } = await startSharedCapture(
    page,
    "en",
  );
  const editor = page.locator(".workbench-editor");
  const editorBounds = await editor.boundingBox();
  await page.evaluate(() =>
    window.workbenchFixture.setLanCaptureStorage({
      volumeCount: "2",
      capacityBytes: "128000000",
      reserveBytes: "12000000",
      availableBytes: "12000001",
      lowSpace: true,
    }),
  );
  const alert = page.locator("[data-sonner-toast]").filter({
    hasText: "Recording disk space is low",
  });
  await expect(alert).toBeVisible();
  expect(await editor.boundingBox()).toEqual(editorBounds);
  await expect(alert).toHaveCount(1);
  const previous = await lanDialog();
  await previous
    .getByRole("button", { name: "Return to this computer" })
    .click();
  await expect(previous).toHaveCount(0);
  await connect(true);
  expect(
    await page.evaluate(() => window.workbenchFixture.filePickerCalls),
  ).toEqual([]);
  const resumed = await openCapture();
  const stop = resumed.getByRole("button", { name: "Stop capture" });
  await expect(stop).toBeEnabled();
  await expect(
    resumed.getByText("Saved on the connected computer"),
  ).toBeVisible();
  await expect(resumed.getByText("Available disk space")).toBeVisible();
  await expect(resumed.getByText("12.00 MB", { exact: true })).toHaveCount(2);
  const bytes = resumed.getByRole("button", {
    name: "Exact bytes",
    exact: true,
  });
  await bytes.press("Enter");
  await expect(bytes).toHaveAttribute("aria-pressed", "true");
  await expect(bytes).toBeFocused();
  for (const count of ["128000000", "12000000", "12000001"])
    await expect(
      resumed.getByText(count + " B", { exact: true }),
    ).toBeVisible();
  await page.screenshot({ path: info.outputPath("recording-bytes.png") });
  await page.keyboard.press("Space");
  await expect(bytes).toHaveAttribute("aria-pressed", "false");
  await expect(resumed.getByText("12.00 MB", { exact: true })).toHaveCount(2);
  await expect(resumed.getByText("Recording volumes")).toBeVisible();
  await page.screenshot({
    path: info.outputPath("desktop-lan-recording-running.png"),
  });
  await page.setViewportSize({ width: 420, height: 780 });
  await expect(stop).toBeInViewport();
  await page.evaluate(() => {
    window.workbenchFixture.failLanStatusRead = true;
  });
  const lastKnown = resumed.getByText("Last known status");
  await expect(lastKnown).toBeVisible();
  await expect(resumed.getByText("12.00 MB", { exact: true })).toHaveCount(2);
  await expect(resumed).not.toContainText("Private status");
  await page.screenshot({ path: info.outputPath("capture-status-stale.png") });
  await page.evaluate(() => {
    window.workbenchFixture.failLanStatusRead = false;
  });
  await resumed
    .getByRole("button", { name: "Retry", exact: true })
    .press("Enter");
  await expect(lastKnown).toHaveCount(0);
  const recordingState = resumed.getByText("Recording", { exact: true });
  await expect(recordingState).toBeFocused();
  await repeatEnterAfterTab(page, bytes, stop);
  await expect(stop).toBeEnabled();
  const stopCalls = () =>
    page.evaluate(
      () =>
        window.workbenchFixture.invocations.filter(
          ({ actionId }) => actionId === "capture.stop",
        ).length,
    );
  expect(await stopCalls()).toBe(0);
  await stop.press("Enter");
  await expect(
    resumed.getByText("Waiting for recording to stop"),
  ).toBeVisible();
  await expect(
    resumed.getByRole("button", { name: "Open recording" }),
  ).toHaveCount(0);
  await expect.poll(stopCalls).toBe(1);
  await expect(recordingState).toBeFocused();
  await page.screenshot({ path: info.outputPath("capture-stop-pending.png") });
  await page.evaluate(() => window.workbenchFixture.finishLanRecording());
  const open = resumed.getByRole("button", { name: "Open recording" });
  await expect(open).toBeEnabled();
  await page.screenshot({
    path: info.outputPath("desktop-lan-recording-sealed-narrow.png"),
  });
  await open.click();
  await expect(resumed).toHaveCount(0);
  await expect(
    page.getByRole("tab", { name: "Recording 1 · Read only" }),
  ).toHaveAttribute("aria-selected", "true");
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.workbenchFixture.captureTailRequests.some(
          ({ query }) =>
            query.hostId === "paired-owner" &&
            query.target.id === "owner-recording",
        ),
      ),
    )
    .toBe(true);
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.invocations
        .filter(({ actionId }) => actionId === "lan.recording.start")
        .map(({ target, executionMode, params }) => ({
          target,
          executionMode,
          params,
        })),
    ),
  ).toEqual([
    {
      target: {
        hostId: owner.hostId,
        kind: "session",
        id: "shared-session",
        sessionId: "shared-session",
        sessionEpoch: "1",
      },
      executionMode: "independent",
      params: {},
    },
  ]);
});

test("desktop workbench opens a shared serial view and keeps local drafts and settings", async ({
  page,
}, info) => {
  const owner = { hostId: "paired-owner", address: "192.168.1.8:8022" };
  await seedWorkbenchFixture(page, { lanOwner: owner, theme: "dark" });
  await page.goto("./#/");
  const localOpen = page.getByRole("button", {
    name: "Open Virtual serial",
    exact: true,
  });
  await expect(localOpen).toBeEnabled();
  const menu = page.getByRole("button", { name: "Workspace menu" });
  async function connectionPanel() {
    await menu.click();
    await page.getByRole("menuitem", { name: "LAN connection" }).click();
    return page.getByRole("dialog", { name: "LAN connection" });
  }
  let panel = await connectionPanel();
  const fingerprint = "b".repeat(64);
  await panel
    .getByLabel("Connection information")
    .fill(JSON.stringify({ ...owner, fingerprint }));
  const address = panel.getByLabel("Other computer’s address");
  await expect(address).toHaveValue(owner.address);
  await expect(address).toBeFocused();
  await expect(panel.getByText(fingerprint)).toHaveCount(0);
  await address.fill("192.168.1.9:8022");
  await panel.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(panel.getByRole("alert")).toContainText("could not be reached");
  await address.fill(owner.address);
  await panel.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(panel).toHaveCount(0);
  const sharedOpen = page.getByRole("button", {
    name: "Open Shared UART",
    exact: true,
  });
  await expect(sharedOpen).toBeEnabled();
  await sharedOpen.click();
  await expect(
    page.getByRole("tab", { name: "Shared UART", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("LAN", { exact: true })).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
    )
    .toBe(1);
  const rx = workbenchStreamItems().find(
    (item) => item.kind === "source" && item.event.kind === "rx",
  );
  if (!rx || rx.kind !== "source" || rx.event.kind !== "rx")
    throw new Error("Missing RX fixture");
  const event = {
    ...rx.event,
    hostId: owner.hostId,
    sessionId: "shared-session",
  };
  expect(
    await page.evaluate(
      (item: unknown) => window.workbenchFixture.emitRaw([item]),
      { kind: "source", event },
    ),
  ).toBe(1);
  await expect(
    page.getByRole("log", { name: "Receive", exact: true }),
  ).toContainText("OK");
  await page.screenshot({
    path: info.outputPath("desktop-shared-workbench.png"),
  });

  await page.goto("./#/settings?focus=lanAccess");
  await page.getByRole("button", { name: "Manage sharing" }).click();
  const sharing = page.getByRole("dialog", { name: "LAN sharing" });
  await sharing
    .getByRole("button", { name: "Copy this computer’s pairing information" })
    .click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.copiedLanInfo.at(-1)),
    )
    .toContain("workbench-gui-host");
  await page.keyboard.press("Escape");
  await expect(sharing).toBeHidden();
  await page.goto("./#/");
  await expect(
    page.getByRole("tab", { name: "Shared UART", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("LAN", { exact: true })).toBeVisible();

  await menu.click();
  await page.getByRole("menuitem", { name: "Close all views" }).click();
  const sharedTab = page.getByRole("tab", { name: "Shared UART", exact: true });
  await expect(sharedTab).toHaveCount(0);
  const named: ActivitySummary = {
    activityId: "first-shared-activity",
    actorId: "forwarded-bench-assistant",
    mcpClientId: "bench-assistant",
    requestId: randomUUID(),
    operationId: "shared-send",
    actionId: "session.tx",
    target: {
      hostId: owner.hostId,
      kind: "session",
      id: "shared-session",
      sessionId: "shared-session",
      sessionEpoch: "1",
    },
    revealTarget: {
      pageId: "workbench",
      panelId: "send",
      sessionId: "shared-session",
    },
    observations: "1",
    observedAt: "2026-11-21T03:00:00Z",
  };
  async function publish(items: ActivitySummary[]) {
    expect(
      await page.evaluate(
        (entries: unknown[]) =>
          window.workbenchFixture.emitSharedActivity(entries),
        items,
      ),
    ).toBe(1);
  }
  await publish([named]);
  const activityButton = page.getByRole("button", {
    name: "Activity",
    exact: true,
  });
  await activityButton.click();
  const activity = page.getByRole("dialog", { name: "Activity", exact: true });
  await activity.getByRole("combobox", { name: "AI client to follow" }).click();
  await page.getByRole("option", { name: "bench-assistant" }).click();
  await expect(
    activity.getByRole("button", { name: "Locate", exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(sharedTab).toHaveAttribute("aria-selected", "true");
  const draft = page.getByRole("textbox", { name: "Send draft", exact: true });
  await draft.focus();
  const configured: ActivitySummary = {
    ...named,
    activityId: "second-shared-activity",
    requestId: randomUUID(),
    operationId: "shared-configure",
    actionId: "session.configure",
    revealTarget: { ...named.revealTarget, panelId: "parameters" },
  };
  await publish([named, configured]);
  const parameters = page.getByRole("dialog", {
    name: "Connection parameters",
  });
  await expect(draft).toBeFocused();
  await expect(parameters).toBeHidden();
  await activityButton.focus();
  await expect(parameters).toBeVisible();
  await page.screenshot({
    path: info.outputPath("desktop-lan-mcp-follow.png"),
  });
  await page.keyboard.press("Escape");
  await expect(parameters).toBeHidden();

  expect(
    await page.evaluate(() =>
      window.workbenchFixture.setSharedConnectionAvailable(false),
    ),
  ).toBe(1);
  const retry = page.getByRole("button", {
    name: en["lanConnection.retry"],
    exact: true,
  });
  await expect(retry).toBeEnabled();
  await retry.click();
  await expect(retry).toBeEnabled();
  await expect(parameters).toBeHidden();
  const whileDisconnected: ActivitySummary = {
    ...configured,
    activityId: "third-shared-activity",
    requestId: randomUUID(),
    operationId: "shared-control",
    actionId: "session.control",
    revealTarget: { ...configured.revealTarget, panelId: "controls" },
  };
  expect(
    await page.evaluate(
      (entries) => window.workbenchFixture.emitSharedActivity(entries),
      [named, configured, whileDisconnected],
    ),
  ).toBe(0);
  await page.evaluate(() =>
    window.workbenchFixture.setSharedConnectionAvailable(true),
  );
  await retry.click();
  const controls = page.getByRole("dialog", {
    name: en["workbench.tools.controls"],
    exact: true,
  });
  await expect(controls).toBeVisible();
  await expect(parameters).toHaveCount(0);
  await page.screenshot({
    path: info.outputPath("desktop-lan-mcp-recovered.png"),
  });
  await page.keyboard.press("Escape");
  await expect(controls).toBeHidden();
  await expect(sharedTab).toHaveAttribute("aria-selected", "true");

  await draft.fill("draft for the shared port");
  panel = await connectionPanel();
  await panel.getByRole("button", { name: "Return to this computer" }).click();
  const unsaved = page.getByRole("dialog", { name: "Unfinished work" });
  await expect(unsaved).toBeVisible();
  await unsaved
    .getByRole("button", { name: "Save and continue", exact: true })
    .click();
  await expect(localOpen).toBeEnabled();
  await expect
    .poll(() =>
      page.evaluate(() =>
        Object.values(
          window.workbenchFixture.clientStateWrites.at(-1)?.drafts ?? {},
        ),
      ),
    )
    .toContain("draft for the shared port");
  const ownership = await page.evaluate(() => ({
    remoteEnumeration: window.workbenchFixture.queryInputs.filter(
      ({ actionId, hostId }) =>
        hostId === "paired-owner" &&
        ["device.refresh", "settings.read", "workspace.read"].includes(
          actionId,
        ),
    ),
    localSettings: window.workbenchFixture.queryInputs.some(
      ({ actionId, hostId }) =>
        actionId === "settings.read" && hostId === "workbench-gui-host",
    ),
    switches: window.workbenchFixture.lanSwitches,
    followedCalls: window.workbenchFixture.invocations.filter(({ actionId }) =>
      ["session.tx", "session.configure", "session.control"].includes(actionId),
    ),
  }));
  expect(ownership.remoteEnumeration).toEqual([]);
  expect(ownership.followedCalls).toEqual([]);
  expect(ownership.localSettings).toBe(true);
  expect(ownership.switches).toEqual([
    { generation: "1", route: { ...owner, address: "192.168.1.9:8022" } },
    { generation: "1", route: owner },
    { generation: "3", route: null },
  ]);
  panel = await connectionPanel();
  await expect(panel.getByLabel("Other computer’s address")).toHaveValue(
    owner.address,
  );
});
