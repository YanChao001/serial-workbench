import type { Operation } from "@serial-workbench/contracts";
import { expect, it, vi } from "vitest";
import {
  createRuleTaskObservations,
  type RuleTaskAccess,
} from "./rule-task-observations";
import { operation } from "./test-fixtures";

it("mutes only the selected local observation without restarting it on reopen", async () => {
  const observations = createRuleTaskObservations();
  const task: Operation = {
    ...operation(),
    actionId: "swb.builtin.automation.rule",
    executionMode: "independent",
    state: "running",
    target: { ...operation().target, sessionId: "session", sessionEpoch: "1" },
  };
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
