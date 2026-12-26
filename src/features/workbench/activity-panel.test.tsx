import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import type { OperationSummary } from "@serial-workbench/contracts";
import { ActivityPanel } from "./activity-panel";
import { labels, operation } from "./test-fixtures";
afterEach(cleanup);
it("names the empty activity list and never starts takeover on a repeated or composing activation", () => {
  const start = vi.fn();
  render(
    <ActivityPanel
      labels={labels}
      operations={[]}
      onMcpChange={vi.fn()}
      onLocateQuery={vi.fn()}
      following={false}
      onFollowChange={vi.fn()}
      onLocate={vi.fn()}
      takeover={{
        start,
        label: "Take over",
        effect: "Affects bench",
        pendingLabel: "Pending",
      }}
    />,
  );
  const button = screen.getByRole("button", {
    name: "Take over",
    description: "Affects bench",
  });
  expect(screen.getByText(labels.emptyActivity)).toBeVisible();
  for (const key of ["Enter", " "]) {
    expect(fireEvent.keyDown(button, { key, repeat: true })).toBe(false);
    expect(fireEvent.keyDown(button, { key, isComposing: true })).toBe(false);
  }
  expect(start).not.toHaveBeenCalled();
  fireEvent.click(button);
  expect(start).toHaveBeenCalledOnce();
});
it("shows readable activity details without exposing technical identities", async () => {
  const source = operation("ai");
  const summary: OperationSummary = {
    operationId: source.operationId,
    executionHostId: source.executionHostId,
    actorId: "mcp-agent",
    actionId: source.actionId,
    target: source.target,
    executionMode: source.executionMode,
    state: "failed",
    revision: "2",
    acceptedAt: source.acceptedAt,
    revealTarget: source.revealTarget,
    progress: { completed: "12", total: "24", unit: "bytes" },
    errorCode: "PERMISSION_DENIED",
  };
  const locate = vi.fn();
  render(
    <ActivityPanel
      operations={[summary]}
      labels={labels}
      following={false}
      onMcpChange={vi.fn()}
      onLocateQuery={vi.fn()}
      onFollowChange={vi.fn()}
      onLocate={locate}
    />,
  );
  expect(screen.getByText("Other client")).toBeInTheDocument();
  expect(screen.getByText(/12 B \/ 24 B/)).toBeInTheDocument();
  expect(
    screen.getByText(labels.operationText.failure("PERMISSION_DENIED")),
  ).toBeInTheDocument();
  expect(screen.queryByText("mcp-agent")).not.toBeInTheDocument();
  expect(screen.queryByText("PERMISSION_DENIED")).not.toBeInTheDocument();
  await userEvent
    .setup()
    .click(screen.getByRole("button", { name: labels.operationText.details }));
  const details = screen.getByRole("dialog", {
    name: labels.operationText.details,
  });
  expect(details).toHaveTextContent(labels.operationText.states.failed);
  expect(details.querySelector("time")).toHaveAttribute(
    "datetime",
    source.acceptedAt,
  );
  expect(details).not.toHaveTextContent("mcp-agent");
  expect(details).not.toHaveTextContent("PERMISSION_DENIED");
  await userEvent.setup().keyboard("{Escape}");
  fireEvent.click(screen.getByRole("button", { name: "Locate ai" }));
  expect(locate).toHaveBeenCalledWith(summary);
});
