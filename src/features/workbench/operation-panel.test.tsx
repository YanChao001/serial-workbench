import {
  cleanup,
  render,
  screen,
  fireEvent,
  within,
  act,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { en } from "@/i18n/en";
import { createTranslator } from "@/i18n/translate";
import { zhCN } from "@/i18n/zh-CN";
import type { Operation } from "@serial-workbench/contracts";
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

function inspection(
  id: string,
  state: Operation["state"] = "running",
): Operation {
  return {
    ...operation(id),
    actionId: "capture.verify",
    state,
    target: { hostId: "host", kind: "file", id },
  };
}

it("separates active and finished tasks and keeps equal timestamps stable when Host order changes", () => {
  const older = {
    ...inspection("old"),
    acceptedAt: "2026-11-07T23:59:59.999Z",
  };
  const a = inspection("alpha");
  const b = inspection("beta", "cancel_requested");
  const newest = {
    ...inspection("newest", "succeeded"),
    acceptedAt: "2026-11-08T00:00:01.000Z",
  };
  const panel = (operations: Operation[]) => (
    <OperationPanel labels={labels} operations={operations} />
  );
  const view = render(panel([newest, older, a, b, operation("not-a-task")]));
  const rows = () => screen.getAllByRole("listitem");
  const before = rows();
  expect(before).toHaveLength(4);
  expect(before[2]).toHaveTextContent("old");
  expect(before[3]).toHaveTextContent("newest");
  view.rerender(panel([b, newest, older, { ...a, revision: "2" }]));
  rows().forEach((row, index) => expect(row).toBe(before[index]));
});

it("keeps old failures readable without announcing a new fault on open or filter", () => {
  const task = {
    ...inspection("old", "failed"),
    error: {
      code: "PERMISSION_DENIED",
      message: "private source name",
      retryable: false,
    },
  };
  render(
    <OperationPanel
      labels={labels}
      operations={[task, inspection("active")]}
    />,
  );
  const filter = screen.getByRole("searchbox");
  fireEvent.change(filter, { target: { value: "old" } });
  const row = screen.getByRole("listitem");
  expect(row).toHaveTextContent(
    labels.operationText.failure("PERMISSION_DENIED"),
  );
  expect(row).not.toHaveTextContent("private source name");
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("uses the committed search during composition and preserves a pending cancel across filtering", async () => {
  const cancel = vi.fn().mockResolvedValue(undefined);
  const a = inspection("alpha");
  const b = inspection("beta");
  render(
    <OperationPanel
      labels={labels}
      operations={[a, b]}
      watchActions={allowControlActions}
      onCancelOperation={cancel}
    />,
  );
  const filter = screen.getByRole("searchbox");
  const button = screen.getByRole("button", {
    name: labels.cancel,
    description: /alpha/,
  });
  fireEvent.compositionStart(filter);
  fireEvent.change(filter, { target: { value: "beta" } });
  fireEvent.keyDown(filter, { key: "ArrowDown", isComposing: true });
  expect(button).toBeVisible();
  fireEvent.compositionEnd(filter, { data: "beta" });
  expect(screen.getAllByRole("listitem")).toHaveLength(1);
  expect(button).not.toBeVisible();
  fireEvent.change(filter, { target: { value: "alpha" } });
  await act(async () => fireEvent.click(button));
  expect(button).toBeDisabled();
  fireEvent.change(filter, { target: { value: "beta" } });
  fireEvent.keyDown(filter, { key: "Escape" });
  expect(button).toBeVisible();
  expect(button).toBeDisabled();
  fireEvent.click(button);
  expect(cancel).toHaveBeenCalledOnce();
  expect(cancel).toHaveBeenCalledWith(a, expect.any(AbortSignal));
});

it("returns to a neutral control if the focused operation is evicted, without cancelling its neighbor", () => {
  const cancel = vi.fn();
  const panel = (ids: string[]) => (
    <OperationPanel
      labels={labels}
      operations={ids.map((id) => inspection(id))}
      watchActions={allowControlActions}
      onCancelOperation={cancel}
    />
  );
  const view = render(panel(["alpha", "beta", "gamma"]));
  const focusCancel = (description: RegExp) =>
    act(() =>
      screen.getByRole("button", { name: labels.cancel, description }).focus(),
    );
  focusCancel(/alpha/);
  view.rerender(panel(["beta", "gamma"]));
  expect(screen.getByRole("searchbox")).toHaveFocus();
  focusCancel(/gamma/);
  view.rerender(panel(["beta"]));
  expect(screen.getByRole("region", { name: labels.tasks })).toHaveFocus();
  expect(cancel).not.toHaveBeenCalled();
});

it("returns focus to the correct task if another client stops it while cancel has focus", () => {
  const cancel = vi.fn();
  const panel = (state: Operation["state"]) => (
    <OperationPanel
      labels={labels}
      operations={[inspection("alpha", state), inspection("beta")]}
      watchActions={allowControlActions}
      onCancelOperation={cancel}
    />
  );
  const view = render(panel("running"));
  const button = screen.getByRole("button", {
    name: labels.cancel,
    description: /alpha/,
  });
  const row = button.closest("li");
  act(() => button.focus());
  view.rerender(panel("cancel_requested"));
  expect(row).toHaveFocus();
  view.rerender(panel("cancelled"));
  expect(row).toHaveFocus();
  expect(cancel).not.toHaveBeenCalled();
});

it("retains an opened transfer receipt when its row is filtered out and restored", async () => {
  const receiptsRef = {
    hostId: "host",
    kind: "file",
    id: "receipts",
    revision: "1",
  };
  const file: Operation = {
    ...operation("transfer"),
    actionId: "transfer.file",
    result: {
      kind: "file_transfer",
      value: {
        requested: "1",
        accepted: "1",
        unknown: "0",
        peerAcknowledged: false,
        receiptsRef,
      },
    },
  };
  const read = vi.fn().mockResolvedValue({
    receiptsRef,
    count: "1",
    nextOrdinal: "1",
    hasMore: false,
    sealed: true,
    receipts: [
      {
        sourceOffset: "4096",
        receipt: {
          operationId: "transfer",
          sessionId: "session",
          sessionEpoch: "1",
          outcome: "accepted",
          bytesBase64: "QQ==",
          byteStart: "0",
          byteEnd: "1",
          acceptedRanges: [{ start: "0", end: "1" }],
          unknownRanges: [],
          peerAcknowledged: false,
        },
      },
    ],
  });
  render(
    <OperationPanel
      labels={labels}
      operations={[file, inspection("alpha")]}
      readFileReceipts={read}
    />,
  );
  const receipt = within(screen.getByRole("region", { name: labels.receipt }));
  fireEvent.click(receipt.getByRole("button", { name: labels.receipt }));
  const offset = await receipt.findByText(/Offset 4096/);
  const filter = screen.getByRole("searchbox");
  fireEvent.change(filter, { target: { value: "alpha" } });
  expect(offset).not.toBeVisible();
  fireEvent.change(filter, { target: { value: "" } });
  expect(offset).toBeVisible();
  expect(read).toHaveBeenCalledOnce();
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
