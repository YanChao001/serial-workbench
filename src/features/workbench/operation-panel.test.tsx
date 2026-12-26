import { cleanup, render, screen, fireEvent } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { en } from "@/i18n/en";
import { createTranslator } from "@/i18n/translate";
import { zhCN } from "@/i18n/zh-CN";
import { OperationPanel } from "./operation-panel";
import { operationStateText } from "./operation-text";
import { allowControlActions } from "./session-controls.test-fixtures";
import { labels, operation, session } from "./test-fixtures";

afterEach(cleanup);
it("distinguishes identical tasks without borrowing the reconnected device for an old session", () => {
  const task = (id: string, sessionEpoch: string) => ({
    ...operation(id),
    actionId: "capture.verify",
    state: "running" as const,
    target: { ...operation(id).target, sessionEpoch },
  });
  const current = task("new", "2"),
    previous = task("old", "1");
  const cancel = vi.fn().mockImplementation(() => new Promise(() => {}));
  render(
    <OperationPanel
      labels={labels}
      operations={[previous, current]}
      sessions={[{ ...session(), sessionEpoch: "2" }]}
      devices={[
        {
          deviceId: "device",
          hostId: "host",
          systemName: "Bench A",
          fingerprint: { transport: "virtual", evidence: "unreliable" },
          capabilities: session().capabilities,
        },
      ]}
      watchActions={allowControlActions}
      onCancelOperation={cancel}
    />,
  );
  const past = screen.getByRole("button", {
    name: labels.cancel,
    description: /host.*Epoch 1/,
  });
  expect(past).not.toHaveAccessibleDescription(/Bench A/);
  const present = screen.getByRole("button", {
    name: labels.cancel,
    description: /Bench A.*Epoch 2/,
  });
  fireEvent.click(present);
  expect(cancel).toHaveBeenCalledWith(current, expect.any(AbortSignal));
  expect(past).toBeEnabled();
  expect(present).toBeDisabled();
});

it.each([
  ["en", en, "Stop requested", "Stopped"],
  ["zh-CN", zhCN, "已请求停止", "已停止"],
] as const)(
  "distinguishes a stop request from a stopped operation in %s",
  (_locale, messages, requested, stopped) => {
    const states = operationStateText(createTranslator(messages));
    const panel = (state: "cancel_requested" | "cancelled") => (
      <OperationPanel
        labels={{
          ...labels,
          operationText: { ...labels.operationText, states },
        }}
        operations={[{ ...operation(), actionId: "capture.verify", state }]}
      />
    );
    const view = render(panel("cancel_requested"));
    expect(screen.getByText(requested)).toBeVisible();
    expect(screen.queryByText(stopped)).not.toBeInTheDocument();
    view.rerender(panel("cancelled"));
    expect(screen.getByText(stopped)).toBeVisible();
    expect(screen.queryByText(requested)).not.toBeInTheDocument();
  },
);

it("retains accepted and unknown file bytes after cancellation without claiming a device acknowledgement", () => {
  render(
    <OperationPanel
      labels={labels}
      operations={[
        {
          ...operation(),
          actionId: "transfer.file",
          state: "cancelled",
          result: {
            kind: "file_transfer",
            value: {
              requested: "100",
              accepted: "40",
              unknown: "3",
              peerAcknowledged: false,
              receiptsRef: {
                hostId: "host",
                kind: "file",
                id: "receipts",
                revision: "1",
              },
            },
          },
        },
      ]}
    />,
  );
  expect(screen.getByLabelText(labels.requestedBytes)).toHaveTextContent("100");
  expect(screen.getByLabelText(labels.acceptedBytes)).toHaveTextContent("40");
  expect(screen.getByLabelText(labels.unknownBytes)).toHaveTextContent("3");
  expect(screen.getByText(labels.peerUnconfirmed)).toBeInTheDocument();
});
