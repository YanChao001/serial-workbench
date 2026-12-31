import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import type { OperationSummary } from "@serial-workbench/contracts";
import { ActivityPanel } from "./activity-panel";
import { compactStreamTime } from "./stream-presentation";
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
it("distinguishes hidden background operations from an empty client without changing scope", async () => {
  const user = userEvent.setup();
  const props = {
    labels,
    operations: [{ ...operation("save"), actionId: "workspace.save" }],
    following: false,
    onFollowChange: vi.fn(),
    onLocate: vi.fn(),
    onLocateQuery: vi.fn(),
    onMcpChange: vi.fn(),
  };
  const { rerender } = render(<ActivityPanel {...props} />);
  expect(screen.getByRole("status")).toHaveTextContent(
    labels.hiddenBackgroundActivity,
  );
  expect(screen.queryByRole("listitem")).not.toBeInTheDocument();
  const show = screen.getByRole("checkbox", {
    name: labels.operationText.background,
  });
  await user.click(show);
  expect(screen.getByRole("listitem")).toBeVisible();
  expect(
    screen.queryByText(labels.hiddenBackgroundActivity),
  ).not.toBeInTheDocument();
  await user.click(show);
  expect(screen.getByRole("status")).toHaveTextContent(
    labels.hiddenBackgroundActivity,
  );
  rerender(
    <ActivityPanel
      {...props}
      mcpClient={{ actorId: "other", name: "Other" }}
    />,
  );
  expect(screen.getByRole("status")).toHaveTextContent(
    labels.emptyClientActivity,
  );
  expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  expect(props.onMcpChange).not.toHaveBeenCalled();
  expect(props.onFollowChange).not.toHaveBeenCalled();
  expect(props.onLocate).not.toHaveBeenCalled();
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
    acceptedAt: new Date(2026, 10, 8, 23, 59, 59, 998).toISOString(),
    settledAt: new Date(2026, 10, 9, 0, 0, 0, 1).toISOString(),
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
  const times = Array.from(details.querySelectorAll("time"));
  expect(times.map((time) => time.dateTime)).toEqual([
    summary.acceptedAt,
    summary.settledAt,
  ]);
  expect(times.map((time) => time.textContent)).toEqual([
    "2026-11-08 23:59:59.998",
    "2026-11-09 00:00:00.001",
  ]);
  for (const time of times)
    expect(time.textContent).toBe(compactStreamTime(time.dateTime));
  expect(details).not.toHaveTextContent("mcp-agent");
  expect(details).not.toHaveTextContent("PERMISSION_DENIED");
  await userEvent.setup().keyboard("{Escape}");
  fireEvent.click(screen.getByRole("button", { name: "Locate ai" }));
  expect(locate).toHaveBeenCalledWith(summary);
});
