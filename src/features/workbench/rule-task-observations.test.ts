import type { Operation } from "@serial-workbench/contracts";
import { afterEach, expect, it, vi } from "vitest";
import * as desktop from "@/lib/tauri";
import * as notifications from "@/lib/notifications";
import * as rules from "./rule-trigger-model";
import { inspectRuleDefinition, submittedRule } from "./rule-definition";
import { getRuleShortcuts } from "./rule-shortcuts";
import {
  createRuleTaskObservations,
  type RuleTaskAccess,
} from "./rule-task-observations";
import { operation } from "./test-fixtures";

afterEach(() => {
  vi.restoreAllMocks();
});
function runningRule(): Operation {
  return {
    ...operation(),
    actionId: "swb.builtin.automation.rule",
    executionMode: "independent",
    state: "running",
    target: { ...operation().target, sessionId: "session", sessionEpoch: "1" },
  };
}
it("binds late previews to the submitted task and excludes raw action parameters", async () => {
  const observations = createRuleTaskObservations();
  const task = runningRule();
  const access: RuleTaskAccess = {
    scope: "source",
    target: task.target,
    waitForOperation: vi.fn(async (op: Operation): Promise<Operation> => ({
      ...op,
      state: "cancelled",
    })),
    readFile: vi.fn(),
  };
  const input = inspectRuleDefinition(
    JSON.stringify({
      version: 1,
      condition: { kind: "regex", pattern: "ALARM" },
      effect: {
        kind: "action",
        actionId: "session.tx",
        params: { private: "do not retain" },
      },
    }),
  );
  if (!input) throw Error("invalid fixture");
  const first = submittedRule(input);
  if (first.effect !== "action") throw Error("not an action");
  expect(first.action).toEqual({ actionId: "session.tx" });
  await observations.observe(access, task);
  expect(observations.submission(access, task)).toBeUndefined();
  await observations.observe(access, task, false, first);
  await observations.observe(access, task, false, {
    ...first,
    observationMs: 1234,
  });
  expect(observations.submission(access, task)).toEqual(first);
  expect(
    observations.submission({ ...access, scope: "other" }, task),
  ).toBeUndefined();
  expect(
    observations.submission(access, { ...task, operationId: "peer" }),
  ).toBeUndefined();
  expect(
    observations.submission(access, {
      ...task,
      target: { ...task.target, sessionEpoch: "2" },
    }),
  ).toBeUndefined();
  observations.dispose();
  expect(observations.submission(access, task)).toBeUndefined();
});

it("returns to the exact alert once even for identical messages, ignores skipped and evicted observations", async () => {
  const observations = createRuleTaskObservations();
  observations.setBackgroundEnabled(true);
  const task = runningRule();
  const access: RuleTaskAccess = {
    scope: "source",
    target: task.target,
    waitForOperation: vi.fn(async (op: Operation): Promise<Operation> => ({
      ...op,
      state: "succeeded",
    })),
    readFile: vi.fn(),
  };
  vi.spyOn(rules, "readRuleResult").mockResolvedValue({
    outcome: "notification",
    message: "Same message",
    source: { byteStart: "2", byteEnd: "8", eventStart: "44", eventEnd: "45" },
  });
  vi.spyOn(notifications, "notifyMessage").mockReturnValue("toast");
  const alert = vi
    .spyOn(desktop, "presentBackgroundRuleAlert")
    .mockResolvedValueOnce("submitted")
    .mockResolvedValueOnce("submitted")
    .mockResolvedValueOnce("permissionRequired");
  for (const operationId of ["first", "second", "skipped"])
    await observations.observe(access, { ...task, operationId }, true);
  await Promise.resolve();
  const [first, second, skipped] = alert.mock.calls.map(([, id]) => id!);
  expect(alert).toHaveBeenCalledTimes(3);
  expect(new Set([first, second, skipped]).size).toBe(3);
  expect(observations.takeActivation("Same message")).toBeUndefined();
  expect(observations.takeActivation(skipped!)).toBeUndefined();
  const match = observations.takeActivation(first!);
  expect(match?.operation.operationId).toBe("first");
  expect(match?.scope).toBe("source");
  expect(match?.current()).toBe(true);
  expect(observations.takeActivation(first!)).toBeUndefined();
  for (let i = 0; i < 64; i++)
    await observations.observe(access, { ...task, operationId: "new-" + i });
  expect(match?.current()).toBe(false);
  expect(observations.takeActivation(second!)).toBeUndefined();
  expect(alert).toHaveBeenCalledTimes(3);
  let refuse!: () => void;
  const receipt = new Promise<desktop.BackgroundAlertResult>((resolve) => {
    refuse = () => resolve("permissionRequired");
  });
  alert.mockReturnValueOnce(receipt);
  await observations.observe(access, { ...task, operationId: "pending" }, true);
  const pending = observations.takeActivation(alert.mock.calls[3]![1]!);
  expect(pending?.current()).toBe(true);
  refuse();
  await receipt;
  expect(pending?.current()).toBe(false);
  observations.dispose();
});

it("keeps verified matches in their original session, bounded by the existing observation cache", async () => {
  const observations = createRuleTaskObservations();
  const task = runningRule();
  const access: RuleTaskAccess = {
    scope: "first",
    target: task.target,
    waitForOperation: vi.fn(async (op: Operation): Promise<Operation> => ({
      ...op,
      state: "succeeded",
    })),
    readFile: vi.fn(),
  };
  const read = vi.spyOn(rules, "readRuleResult").mockResolvedValue({
    outcome: "notification",
    message: "Alarm",
    source: { byteStart: "2", byteEnd: "8", eventStart: "44", eventEnd: "45" },
  });
  const notify = vi
    .spyOn(notifications, "notifyMessage")
    .mockReturnValue("toast");
  const first = observations.observe(access, task);
  await first;
  const peer = { ...task, operationId: "peer" };
  const latest = () =>
    observations.latestMatch(access.scope, access.target)?.id;
  expect(observations.latestMatch(access.scope, access.target)?.source).toEqual(
    {
      byteStart: "2",
      byteEnd: "8",
      eventStart: "44",
      eventEnd: "45",
    },
  );
  expect(latest()).toBe(task.operationId);
  const [shortcut] = getRuleShortcuts(
    observations,
    access.scope,
    access.target,
  );
  expect(shortcut?.resolve()).toEqual({ id: task.operationId });
  expect(observations.latestMatch("other", access.target)).toBeUndefined();
  expect(
    observations.latestMatch(access.scope, {
      ...task.target,
      sessionEpoch: "2",
    }),
  ).toBeUndefined();
  const list = observations.tasks(access, [task, peer]);
  expect(list.active).toEqual([peer]);
  expect(list.matches.get(task.operationId)?.result).toEqual(await first);
  expect(
    observations.tasks({ ...access, scope: "other" }, []).matches.size,
  ).toBe(0);
  expect(
    observations.tasks(
      { ...access, target: { ...task.target, sessionEpoch: "2" } },
      [],
    ).matches.size,
  ).toBe(0);
  expect(observations.observe(access, task)).toBe(first);
  expect(observations.backgroundAlert(access, task)).toBeUndefined();
  expect(read).toHaveBeenCalledTimes(1);
  expect(notify).toHaveBeenCalledTimes(1);
  await observations.observe(access, peer);
  expect(latest()).toBe("peer");
  expect(shortcut?.resolve()).toBeUndefined();
  // Revisiting the earlier match only changes the selected task.
  expect(observations.observe(access, task)).toBe(first);
  expect(observations.tasks(access, []).recent?.operationId).toBe(
    task.operationId,
  );
  expect(latest()).toBe("peer");
  expect(notify).toHaveBeenCalledTimes(2);
  for (let index = 0; index < 64; index++)
    await observations.observe(access, {
      ...task,
      operationId: "match-" + index,
    });
  const retained = observations.tasks(access, []).matches;
  expect(retained.size).toBe(64);
  expect(retained.has(task.operationId)).toBe(false);
  expect(latest()).toBe("match-63");
  observations.dispose();
  expect(latest()).toBeUndefined();
});

it("keeps the interrupted receipt selectable beside another armed rule without crossing session epochs", async () => {
  const observations = createRuleTaskObservations();
  observations.setBackgroundEnabled(true);
  const task = runningRule();
  const peer = { ...task, operationId: "peer" };
  const terminal: Operation = { ...task, state: "succeeded" };
  const wait = vi.fn(async (): Promise<Operation> => terminal);
  const access: RuleTaskAccess = {
    scope: "scope",
    target: task.target,
    waitForOperation: wait,
    readFile: vi.fn(),
  };
  vi.spyOn(rules, "readRuleResult")
    .mockRejectedValueOnce(new Error("busy"))
    .mockResolvedValueOnce({
      outcome: "notification",
      message: "Alarm",
      source: {
        byteStart: "2",
        byteEnd: "8",
        eventStart: "44",
        eventEnd: "45",
      },
    });
  vi.spyOn(notifications, "notifyMessage").mockReturnValue("toast");
  const interrupted = () =>
    observations.armedOperation(access.scope, access.target, "interrupted");
  await expect(observations.observe(access, task, true)).resolves.toMatchObject(
    { terminal: false },
  );
  expect(interrupted()).toBe(task.operationId);
  expect(
    observations.armedOperation("other", access.target, "interrupted"),
  ).toBeUndefined();
  expect(
    observations.armedOperation(
      access.scope,
      { ...access.target, sessionEpoch: "2" },
      "interrupted",
    ),
  ).toBeUndefined();
  observations.setBackgroundEnabled(false);
  expect(interrupted()).toBeUndefined();
  observations.setBackgroundEnabled(true);
  const peerWait = async (): Promise<Operation> => ({
    ...peer,
    state: "cancelled",
  });
  const peerResult = observations.observe(
    { ...access, waitForOperation: peerWait },
    peer,
    true,
  );
  const list = observations.tasks(access, [terminal, peer]);
  expect(list.recent).toBe(peer);
  expect(list.active).toEqual([peer]);
  expect(list.interrupted.get(task.operationId)).toBe(task);
  expect(observations.armedOperation(access.scope, access.target)).toBe(
    peer.operationId,
  );
  const shortcuts = getRuleShortcuts(observations, access.scope, access.target);
  expect(shortcuts.map(({ kind, id }) => [kind, id])).toEqual([
    ["interrupted", task.operationId],
    ["armed", peer.operationId],
  ]);
  observations.muteBackgroundAlert(access, task);
  expect(shortcuts[0]?.resolve()).toBeUndefined();
  expect(shortcuts[1]?.resolve()).toEqual({ id: peer.operationId });
  expect(interrupted()).toBeUndefined();
  await observations.observe(access, task);
  expect(observations.backgroundAlert(access, task)).toBe("muted");
  expect(observations.latestMatch(access.scope, access.target)?.id).toBe(
    task.operationId,
  );
  expect(wait).toHaveBeenCalledTimes(2);
  await expect(peerResult).resolves.toMatchObject({ stopped: true });
  observations.dispose();
});

it("mutes only the selected local observation without restarting it on reopen", async () => {
  const observations = createRuleTaskObservations();
  const task = runningRule();
  const second = { ...task, operationId: "second" };
  const wait = vi.fn(async (op: Operation): Promise<Operation> => ({
    ...op,
    state: "cancelled",
  }));
  const access: RuleTaskAccess = {
    scope: "first",
    target: task.target,
    waitForOperation: wait,
    readFile: vi.fn(),
  };
  const other = { ...access, scope: "second" };
  const later = { ...access, target: { ...access.target, sessionEpoch: "2" } };
  const current = observations.observe(access, task, true);
  const pending = [
    observations.observe(access, second, true),
    observations.observe(other, task, true),
  ];
  const active = () => observations.armedOperation(access.scope, access.target);
  expect(active()).toBeUndefined();
  observations.setBackgroundEnabled(true);
  expect(active()).toBe(second.operationId);
  expect(observations.armedOperation(other.scope, other.target)).toBe(
    task.operationId,
  );
  expect(
    observations.armedOperation(later.scope, later.target),
  ).toBeUndefined();
  observations.muteBackgroundAlert(later, task);
  expect(observations.backgroundAlert(later, task)).toBeUndefined();
  expect(observations.backgroundAlert(access, task)).toBe("armed");
  observations.muteBackgroundAlert(access, task);
  expect(observations.observe(access, task, true)).toBe(current);
  expect(observations.backgroundAlert(access, task)).toBe("muted");
  expect(observations.backgroundAlert(access, second)).toBe("armed");
  expect(observations.backgroundAlert(other, task)).toBe("armed");
  expect(active()).toBe(second.operationId);
  observations.setBackgroundEnabled(false);
  expect(active()).toBeUndefined();
  observations.setBackgroundEnabled(true);
  expect(active()).toBe(second.operationId);
  expect(wait).toHaveBeenCalledTimes(3);
  await expect(current).resolves.toMatchObject({
    stopped: true,
    terminal: true,
  });
  await Promise.all(pending);
  expect(active()).toBeUndefined();
  observations.dispose();
});

it("removes an interrupted alert from subscribed tabs when its observation expires", async () => {
  const observations = createRuleTaskObservations();
  observations.setBackgroundEnabled(true);
  const task = runningRule();
  const access: RuleTaskAccess = {
    scope: "scope",
    target: task.target,
    waitForOperation: async (operation) => {
      if (operation === task) throw new Error("busy");
      return { ...operation, state: "cancelled" };
    },
    readFile: vi.fn(),
  };
  await observations.observe(access, task, true);
  const indicator = () =>
    observations.armedOperation(access.scope, task.target, "interrupted");
  expect(indicator()).toBe(task.operationId);
  const changed = vi.fn();
  const unsubscribe = observations.subscribeBackgroundAlerts(changed);
  for (let i = 0; i < 64; i++)
    await observations.observe(access, { ...task, operationId: "other-" + i });
  expect(indicator()).toBeUndefined();
  expect(changed).toHaveBeenCalledOnce();
  unsubscribe();
  observations.dispose();
});
