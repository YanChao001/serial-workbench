import {
  allowControlActions,
  observeControlActions,
} from "./session-controls.test-fixtures";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { toast } from "sonner";
import type {
  CaptureStatusResult,
  Operation,
} from "@serial-workbench/contracts";
import { CapturePanel } from "./capture-panel";
import { labels, operation, session } from "./test-fixtures";
import { operationText } from "./operation-text";
import { createTranslator } from "../../i18n/translate";
import { en } from "../../i18n/en";
import { zhCN } from "../../i18n/zh-CN";
import { nativeErrorText } from "@/lib/native-error";
import { clearUserLog, getUserLog } from "@/lib/user-log";

vi.mock("sonner", () => ({ toast: { custom: vi.fn(), dismiss: vi.fn() } }));
afterEach(() => {
  cleanup();
  clearUserLog();
  vi.clearAllMocks();
});

it.each([en, zhCN])(
  "shows only matching queue diagnostics for the failed recording",
  (dictionary) => {
    const t = createTranslator(dictionary);
    const text = operationText(t, (code) => nativeErrorText({ code }, t));
    const op: Operation = {
      ...operation("recording"),
      actionId: "capture.start",
      state: "failed",
      error: {
        code: "CAPTURE_IO_FAILED",
        retryable: false,
        message: "private message",
        details: {
          queueReason: "capture_budget",
          requestedBytes: "75720",
          availableBytes: "34328",
          path: "private path",
        },
      },
    };
    const summary = { ...op, errorCode: "CAPTURE_IO_FAILED" };
    const panel = (operations: Operation[]) => (
      <CapturePanel
        watchActions={allowControlActions}
        operations={operations}
        summaries={[summary]}
        labels={{ ...labels, operationText: text }}
        disabled={false}
      />
    );
    const { rerender } = render(panel([op]));
    const budget = t("workbench.captureQueue.local");
    expect(screen.getByText(budget)).toBeVisible();
    expect(document.body).toHaveTextContent(
      t("workbench.captureQueue.bytes", {
        requested: "75720",
        available: "34328",
      }),
    );
    expect(document.body).not.toHaveTextContent(
      /private|CAPTURE_IO_FAILED|capture_budget/,
    );
    for (const change of [
      { revision: "2" },
      { actionId: "capture.stop" },
      { executionHostId: "other" },
      { actorId: "other" },
      { operationId: "other" },
    ]) {
      rerender(panel([{ ...op, ...change }]));
      expect(screen.getByText(t("errors.IO"))).toBeVisible();
      expect(document.body).not.toHaveTextContent(/75720|34328|private/);
    }
    for (const [queueReason, expected] of [
      ["host_budget", t("workbench.captureQueue.host")],
      ["channel_full", t("workbench.captureQueue.full")],
      ["channel_closed", t("workbench.captureQueue.closed")],
      ["private", t("errors.IO")],
    ] as const) {
      rerender(
        panel([
          {
            ...op,
            error: {
              ...op.error!,
              details: {
                queueReason,
                requestedBytes: "-1",
                availableBytes: "private",
              },
            },
          },
        ]),
      );
      expect(screen.getByText(expected)).toBeVisible();
      expect(document.body).not.toHaveTextContent(/private|-1/);
    }
    rerender(panel([]));
    expect(screen.getByText(t("errors.IO"))).toBeVisible();
    expect(getUserLog()).toEqual([]);
  },
);

it.each([en, zhCN])(
  "shows localized recording summaries and readable operation details",
  (dictionary) => {
    const t = createTranslator(dictionary);
    const text = operationText(t, labels.operationText.failure);
    const summary = {
      ...operation("internal-operation-id"),
      actionId: "capture.verify",
      state: "succeeded" as const,
      progress: { completed: "1250000", total: "1500000", unit: "bytes" },
    };
    render(
      <CapturePanel
        watchActions={allowControlActions}
        operations={[]}
        summaries={[summary]}
        labels={{ ...labels, operationText: text }}
        disabled={false}
      />,
    );
    expect(screen.getByText(t("workbench.tools.verify"))).toBeInTheDocument();
    expect(
      screen.getByText(t("workbench.operation.succeeded")),
    ).toBeInTheDocument();
    expect(screen.getByText("1.25 MB / 1.50 MB")).toBeInTheDocument();
    expect(screen.queryByText("capture.verify")).not.toBeInTheDocument();
    expect(screen.queryByText("succeeded")).not.toBeInTheDocument();
    expect(screen.queryByText("internal-operation-id")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("dialog", { name: text.details }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: text.details }));
    const detail = screen.getByRole("dialog", { name: text.details });
    expect(detail).toHaveTextContent(text.states.succeeded);
    expect(detail).toHaveTextContent("1.25 MB / 1.50 MB");
    expect(detail.querySelector("time")).toHaveAttribute(
      "datetime",
      summary.acceptedAt,
    );
    expect(detail).not.toHaveTextContent("internal-operation-id");
    expect(detail).not.toHaveTextContent("capture.verify");
  },
);

it.each([en, zhCN])(
  "keeps the localized remote recording failure alongside its synced prefix",
  async (dictionary) => {
    const t = createTranslator(dictionary);
    const text = operationText(t, (code) => nativeErrorText({ code }, t));
    const reference = { hostId: "host", kind: "capture", id: "partial" };
    const { sessionId, sessionEpoch } = session();
    const failed: Operation = {
      ...operation("remote-capture"),
      target: {
        hostId: "host",
        kind: "session",
        id: sessionId,
        sessionId,
        sessionEpoch,
      },
      actionId: "lan.recording.start",
      executionMode: "independent",
      state: "failed",
      progress: { completed: "82", unit: "records" },
      result: { kind: "reference", value: { resultRef: reference } },
      error: {
        code: "CAPTURE_IO_FAILED",
        message: "private writer message",
        details: { path: "private recording path" },
        retryable: false,
      },
    };
    const read = vi.fn().mockResolvedValue({
      captureRef: reference,
      ownerOperationId: failed.operationId,
      summary: {
        captureId: reference.id,
        state: "failed",
        watermarks: {
          written: "100",
          flushed: "90",
          synced: "82",
          verified: "0",
        },
        containerComplete: false,
        sourceContinuous: true,
      },
    } satisfies CaptureStatusResult);
    const synced = t("workbench.synced");
    const verified = t("workbench.verified");
    render(
      <CapturePanel
        watchActions={allowControlActions}
        operations={[]}
        summaries={[]}
        labels={{ ...labels, synced, verified, operationText: text }}
        disabled={false}
        readStatus={read}
        remote={{
          operations: [failed],
          pending: false,
          saveLabel: "Remote",
          openLabel: "Open",
          replayLabel: "Replay",
          onOpen: vi.fn(),
        }}
      />,
    );
    expect(screen.getByText(`${synced} 82 ${text.records}`)).toBeVisible();
    expect(await screen.findByLabelText(synced)).toHaveTextContent(
      `82 ${text.records}`,
    );
    expect(screen.getByLabelText(verified)).toHaveTextContent(
      `0 ${text.records}`,
    );
    expect(read).toHaveBeenCalledWith(reference, expect.any(AbortSignal));
    expect(screen.getByText(text.states.failed)).toBeVisible();
    expect(screen.getByText(t("errors.IO"))).toBeVisible();
    expect(document.body).not.toHaveTextContent(/private|CAPTURE_IO_FAILED/);
    expect(toast.custom).not.toHaveBeenCalled();
    expect(getUserLog()).toEqual([]);
  },
);

it("keeps historical recording failures in the record without replaying notices when the tool is reopened", () => {
  const failed = {
    ...operation("capture-failure"),
    actionId: "capture.verify",
    state: "failed" as const,
    errorCode: "PERMISSION_DENIED",
  };
  const content = (summary = failed) => (
    <CapturePanel
      watchActions={allowControlActions}
      operations={[]}
      summaries={[summary]}
      labels={labels}
      disabled={false}
    />
  );
  const view = render(content());
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(
    screen.getByText(labels.operationText.failure("PERMISSION_DENIED")),
  ).toBeInTheDocument();
  expect(toast.custom).not.toHaveBeenCalled();
  expect(getUserLog()).toEqual([]);
  view.rerender(content({ ...failed }));
  view.unmount();
  render(content());
  expect(toast.custom).not.toHaveBeenCalled();
  expect(getUserLog()).toEqual([]);
});
function recording(id: string, synced: string): CaptureStatusResult {
  return {
    captureRef: { hostId: "host", kind: "capture", id },
    ownerOperationId: id,
    summary: {
      captureId: id,
      state: "recording",
      watermarks: { written: synced, flushed: synced, synced, verified: "0" },
      containerComplete: false,
      sourceContinuous: true,
    },
  };
}

it("keeps each recording's watermarks with its own queue failure in summary order", () => {
  const t = createTranslator(en);
  const text = operationText(t, (code) => nativeErrorText({ code }, t));
  const failed = (id: string, reason: string, count: string): Operation => {
    const value = recording(id, count);
    value.summary.state = "failed";
    return {
      ...operation(id),
      actionId: "capture.start",
      state: "failed",
      error: {
        code: "CAPTURE_IO_FAILED",
        message: "private",
        retryable: false,
        details: { queueReason: reason },
      },
      result: { kind: "capture_status", value },
    };
  };
  const operations = [
    failed("a", "capture_budget", "18"),
    failed("b", "host_budget", "53"),
  ];
  render(
    <CapturePanel
      watchActions={allowControlActions}
      operations={operations}
      summaries={operations
        .map((op) => ({ ...op, errorCode: op.error?.code }))
        .reverse()}
      labels={{ ...labels, operationText: text }}
      disabled={false}
    />,
  );
  const rows = screen.getAllByRole("listitem");
  expect(rows).toHaveLength(2);
  for (const [index, reason, count] of [
    [0, text.queue.host, "53"],
    [1, text.queue.local, "18"],
  ] as const) {
    const row = within(rows[index]!);
    expect(row.getByText(reason)).toBeVisible();
    expect(row.getByLabelText(labels.synced)).toHaveAttribute("title", count);
  }
});

it("preserves the pending stop when its summary arrives after the live reference", async () => {
  const value = recording("late", "21");
  const running: Operation = {
    ...operation("late"),
    actionId: "capture.start",
    state: "running",
    result: { kind: "reference", value: { resultRef: value.captureRef } },
  };
  const read = vi.fn().mockResolvedValue(value);
  const props = {
    operations: [running],
    labels,
    disabled: false,
    watchActions: allowControlActions,
    readStatus: read,
    onStop: vi.fn(() => new Promise<void>(() => {})),
  };
  const view = render(<CapturePanel {...props} summaries={[]} />);
  const stop = await screen.findByRole("button", { name: labels.stopCapture });
  await waitFor(() => expect(stop).toBeEnabled());
  fireEvent.click(stop);
  view.rerender(<CapturePanel {...props} summaries={[running]} />);
  expect(screen.getByRole("button", { name: labels.stopCapture })).toBe(stop);
  expect(stop).toBeDisabled();
  expect(read).toHaveBeenCalledTimes(1);
});

it("blocks stop after an append changes the owner until a matching poll succeeds", async () => {
  const value = recording("current", "18");
  const running: Operation = {
    ...operation("current"),
    actionId: "capture.start",
    state: "running",
    result: { kind: "capture_status", value },
  };
  const read = vi
    .fn()
    .mockResolvedValueOnce({
      ...recording("current", "99"),
      ownerOperationId: "other",
    })
    .mockResolvedValue(recording("current", "19"));
  render(
    <CapturePanel
      operations={[running]}
      summaries={[running]}
      labels={labels}
      disabled={false}
      watchActions={allowControlActions}
      readStatus={read}
      onStop={vi.fn()}
    />,
  );
  const stop = screen.getByRole("button", { name: labels.stopCapture });
  await waitFor(() => expect(stop).toBeEnabled());
  fireEvent(document, new Event("visibilitychange"));
  await waitFor(() => expect(stop).toBeDisabled());
  expect(screen.getByLabelText(labels.synced)).toHaveAttribute("title", "18");
  fireEvent.click(screen.getByRole("button", { name: labels.retry }));
  expect(stop).toBeDisabled();
  fireEvent(document, new Event("visibilitychange"));
  await waitFor(() => expect(stop).toBeEnabled());
  expect(screen.getByLabelText(labels.synced)).toHaveAttribute("title", "19");
});

it("reads the live reference of a running capture before offering exact-target stop", async () => {
  const reference = { hostId: "host", kind: "capture", id: "live" };
  const running: Operation = {
    ...operation("capture"),
    actionId: "capture.start",
    state: "running",
    result: { kind: "reference", value: { resultRef: reference } },
  };
  const status: CaptureStatusResult = {
    captureRef: reference,
    ownerOperationId: "capture",
    summary: {
      captureId: "live",
      state: "recording",
      watermarks: {
        written: "123",
        flushed: "120",
        synced: "110",
        verified: "0",
      },
      containerComplete: false,
      sourceContinuous: true,
    },
  };
  const read = vi.fn().mockResolvedValue(status),
    stop = vi.fn().mockResolvedValue(undefined);
  render(
    <CapturePanel
      watchActions={allowControlActions}
      operations={[running]}
      summaries={[running]}
      labels={labels}
      disabled={false}
      readStatus={read}
      onStop={stop}
    />,
  );
  await screen.findByText("123 records");
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Stop capture" })).toBeEnabled(),
  );
  fireEvent.click(screen.getByRole("button", { name: "Stop capture" }));
  await waitFor(() =>
    expect(stop).toHaveBeenCalledWith(reference, expect.any(AbortSignal)),
  );
});
it("clears a live status receipt when the same operation points to another capture", async () => {
  const observer = observeControlActions();
  const reference = { hostId: "host", kind: "capture", id: "first" };
  const read = vi.fn().mockResolvedValue({
    captureRef: reference,
    summary: {
      captureId: "first",
      state: "recording",
      watermarks: {
        written: "999",
        flushed: "0",
        synced: "0",
        verified: "0",
      },
      containerComplete: false,
      sourceContinuous: true,
    },
  });
  const running = (id: string): Operation => ({
    ...operation("capture"),
    actionId: "capture.start",
    state: "running",
    result: { kind: "reference", value: { resultRef: { ...reference, id } } },
  });
  const props = {
    summaries: [],
    labels,
    disabled: false,
    readStatus: read,
    watchActions: observer.watchActions,
  };
  const view = render(
    <CapturePanel {...props} operations={[running("first")]} />,
  );
  act(() => observer.publish(observer.subscriptions[0]!, () => true));
  await screen.findByText("999 records");
  view.rerender(<CapturePanel {...props} operations={[running("second")]} />);
  expect(screen.queryByText("999 records")).not.toBeInTheDocument();
  expect(read).toHaveBeenCalledTimes(1);
});

it("does not read an unobserved live capture and ignores an old attachment callback", async () => {
  const observer = observeControlActions();
  const reference = {
    hostId: "host",
    kind: "capture",
    id: "first",
    revision: "1",
  };
  const read = vi.fn().mockResolvedValue({
    captureRef: reference,
    summary: {
      captureId: "first",
      state: "recording",
      watermarks: { written: "9", flushed: "0", synced: "0", verified: "0" },
      containerComplete: false,
      sourceContinuous: true,
    },
  });
  const props = {
    summaries: [],
    labels,
    disabled: false,
    readStatus: read,
    watchActions: observer.watchActions,
  };
  const running = (id: string): Operation => ({
    ...operation(id),
    actionId: "capture.start",
    state: "running",
    result: { kind: "reference", value: { resultRef: { ...reference, id } } },
  });
  const view = render(
    <CapturePanel {...props} operations={[running("first")]} />,
  );
  expect(read).not.toHaveBeenCalled();
  const first = observer.subscriptions[0]!;
  view.rerender(<CapturePanel {...props} operations={[running("second")]} />);
  act(() => observer.publish(first, () => true));
  expect(read).not.toHaveBeenCalled();
  const second = observer.subscriptions.at(-1)!;
  expect(second.inputs).toEqual([
    {
      actionId: "capture.status",
      target: { hostId: "host", kind: "capture", id: "second" },
      params: { captureRef: { ...reference, id: "second" } },
    },
  ]);
  act(() => observer.publish(second, () => true));
  await waitFor(() => expect(read).toHaveBeenCalledTimes(1));
  expect(read).toHaveBeenCalledWith(
    { ...reference, id: "second" },
    expect.any(AbortSignal),
  );
});
