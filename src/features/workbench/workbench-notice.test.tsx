import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { StrictMode } from "react";
import { HostRequestError } from "@serial-workbench/host-client";
import { clearUserLog, getUserLog } from "@/lib/user-log";
import {
  notifyWorkbenchFailure,
  operationFailureEventKey,
  operationFailureKey,
  WorkbenchNotice,
} from "./workbench-notice";

vi.mock("sonner", () => ({ toast: { custom: vi.fn(), dismiss: vi.fn() } }));
afterEach(() => {
  cleanup();
  clearUserLog();
  vi.clearAllMocks();
});

it("accepts only bounded contract identities from unknown failure values", () => {
  expect(
    operationFailureEventKey({
      executionHostId: "host",
      operationId: "valid-id",
    }),
  ).toBe(
    operationFailureKey({ executionHostId: "host", operationId: "valid-id" }),
  );
  const native = {
    code: "ACCESS_DENIED",
    message: "private OS failure",
    retryable: false,
    details: {
      operationFailure: { executionHostId: "host", operationId: "valid-id" },
      osCode: "5",
    },
  };
  expect(operationFailureEventKey(native)).toBe(
    operationFailureEventKey(new HostRequestError(native)),
  );
  expect(operationFailureEventKey(native)).toBe(
    operationFailureKey({ executionHostId: "host", operationId: "valid-id" }),
  );
  for (const reason of [
    undefined,
    "failure",
    { executionHostId: "host", operationId: "" },
    { executionHostId: "host", operationId: "x".repeat(129) },
    { executionHostId: "host/path", operationId: "id" },
    { executionHostId: "host", operationId: 3 },
    { code: "ACCESS_DENIED", operationId: "not-terminal-proof" },
    { details: { operationId: "not-terminal-proof", executionHostId: "host" } },
    {
      details: {
        operationFailure: { executionHostId: "host/path", operationId: "id" },
      },
    },
    {
      details: {
        details: {
          operationFailure: {
            executionHostId: "host",
            operationId: "x".repeat(129),
          },
        },
      },
    },
  ])
    expect(operationFailureEventKey(reason)).toBeUndefined();
});

it("shares a real failure across StrictMode, multiple presenters and reopened tools without replaying or recounting it", () => {
  const key = operationFailureKey({
    executionHostId: "host",
    operationId: "once-across-tools",
  });
  const log = {
    module: "capture" as const,
    level: "error" as const,
    code: "PERMISSION_DENIED",
    message: "Recording could not stop",
  };
  const content = (
    <StrictMode>
      <WorkbenchNotice noticeKey="stop" eventKey={key} log={log}>
        <span>Recording could not stop</span>
      </WorkbenchNotice>
    </StrictMode>
  );
  const view = render(content);
  expect(toast.custom).toHaveBeenCalledExactlyOnceWith(
    expect.any(Function),
    expect.objectContaining({ className: "cn-toast-error" }),
  );
  view.unmount();
  render(content);
  notifyWorkbenchFailure(key, log);
  expect(toast.custom).toHaveBeenCalledOnce();
  expect(toast.dismiss).not.toHaveBeenCalledWith(key);
  expect(getUserLog()).toEqual([
    expect.objectContaining({ module: "capture", count: 1 }),
  ]);
  notifyWorkbenchFailure(
    operationFailureKey({
      executionHostId: "host",
      operationId: "new-failure",
    }),
    log,
  );
  expect(toast.custom).toHaveBeenCalledTimes(2);
  expect(getUserLog()[0]?.count).toBe(2);
});

it.each(["page first", "observer first", "observer expired"] as const)(
  "shows one failure when a scoped presenter and the observer share an operation (%s)",
  (order) => {
    const key = operationFailureKey({
      executionHostId: "host",
      operationId: `fallback-${order}`,
    });
    const log = {
      module: "application" as const,
      level: "error" as const,
      code: "PERMISSION_DENIED",
      message: "Generic failure",
    };
    const preferred = () =>
      notifyWorkbenchFailure(
        key,
        { ...log, message: "The signing key changed" },
        "preferred",
      );
    if (order === "page first") preferred();
    else notifyWorkbenchFailure(key, log);
    const [renderToast, options] = vi.mocked(toast.custom).mock.calls[0]!;
    render(renderToast(key));
    if (order === "observer expired") options?.onAutoClose?.({ id: key });
    act(() => {
      if (order === "page first") notifyWorkbenchFailure(key, log);
      else preferred();
    });
    expect(screen.getByRole("alert")).toHaveTextContent(
      order === "observer expired"
        ? "Generic failure"
        : "The signing key changed",
    );
    expect(toast.custom).toHaveBeenCalledOnce();
    expect(getUserLog()).toEqual([expect.objectContaining({ count: 1 })]);
  },
);

it("replaces local feedback when the operation event becomes authoritative", () => {
  const content = (eventKey?: string) => (
    <WorkbenchNotice noticeKey="capture-failure" eventKey={eventKey}>
      <span>Recording could not stop</span>
    </WorkbenchNotice>
  );
  const view = render(content());
  const localId = vi.mocked(toast.custom).mock.calls[0]?.[1]?.id;
  const eventKey = operationFailureKey({
    executionHostId: "host",
    operationId: "persistent-after-local-failure",
  });
  view.rerender(content(eventKey));

  expect(toast.dismiss).toHaveBeenCalledExactlyOnceWith(localId);
  expect(toast.custom).toHaveBeenCalledTimes(2);
  expect(vi.mocked(toast.custom).mock.calls[1]?.[1]?.id).toBe(eventKey);
  view.unmount();
  expect(toast.dismiss).not.toHaveBeenCalledWith(eventKey);
});

it("does not replay an unchanged error when its parent renders new content nodes", () => {
  const view = render(
    <WorkbenchNotice noticeKey="open:ACCESS_DENIED">
      <p>Access denied</p>
    </WorkbenchNotice>,
  );
  view.rerender(
    <WorkbenchNotice noticeKey="open:ACCESS_DENIED">
      <p>Access denied</p>
    </WorkbenchNotice>,
  );
  view.rerender(
    <WorkbenchNotice noticeKey="open:ACCESS_DENIED">
      <p>Access denied</p>
    </WorkbenchNotice>,
  );
  expect(toast.custom).toHaveBeenCalledTimes(1);
  expect(vi.mocked(toast.custom).mock.calls[0]?.[1]).toMatchObject({
    duration: 5000,
  });
});

it.each([false, true])(
  "does not keep broadcasting dismissals on stream updates after an empty notice (previous error: %s)",
  (previousError) => {
    const content = (present: boolean) => (
      <WorkbenchNotice
        noticeKey="stream:reader"
        log={{ module: "display", level: "error", message: "Reader stopped" }}
      >
        {present && <p>Reader stopped</p>}
      </WorkbenchNotice>
    );
    const view = render(content(previousError));
    view.rerender(content(false));
    const closed = vi.mocked(toast.dismiss).mock.calls.length;
    for (let tick = 0; tick < 100; tick++) view.rerender(content(false));
    expect(toast.dismiss).toHaveBeenCalledTimes(closed);
    expect(closed).toBe(previousError ? 1 : 0);
    view.unmount();
    expect(toast.dismiss).toHaveBeenCalledTimes(closed);
  },
);

it("notifies a subsequent failed attempt after the previous error was cleared", () => {
  const view = render(
    <WorkbenchNotice noticeKey="open:ACCESS_DENIED">
      <p>Access denied</p>
    </WorkbenchNotice>,
  );
  view.rerender(
    <WorkbenchNotice noticeKey="open:ACCESS_DENIED">{null}</WorkbenchNotice>,
  );
  view.rerender(
    <WorkbenchNotice noticeKey="open:ACCESS_DENIED">
      <p>Access denied</p>
    </WorkbenchNotice>,
  );
  expect(toast.custom).toHaveBeenCalledTimes(2);
  expect(vi.mocked(toast.custom).mock.calls[0]?.[1]?.id).not.toBe(
    vi.mocked(toast.custom).mock.calls[1]?.[1]?.id,
  );
});

it("keeps a long retry visible and restores the error lifetime without changing its logical key", () => {
  const content = (duration: number, text: string) => (
    <WorkbenchNotice noticeKey="connection:HOST_BUSY" duration={duration}>
      <p>{text}</p>
    </WorkbenchNotice>
  );
  const view = render(content(5000, "Service unavailable"));
  const id = vi.mocked(toast.custom).mock.calls[0]?.[1]?.id;
  view.rerender(content(Infinity, "Connecting"));
  expect(toast.custom).toHaveBeenCalledTimes(2);
  expect(vi.mocked(toast.custom).mock.calls[1]?.[1]).toMatchObject({
    duration: Infinity,
  });
  const retryId = vi.mocked(toast.custom).mock.calls[1]?.[1]?.id;
  expect(retryId).not.toBe(id);
  expect(toast.dismiss).toHaveBeenCalledWith(id);
  view.rerender(content(5000, "Service unavailable"));
  expect(toast.custom).toHaveBeenCalledTimes(3);
  expect(vi.mocked(toast.custom).mock.calls[2]?.[1]).toMatchObject({
    duration: 5000,
  });
  expect(vi.mocked(toast.custom).mock.calls[2]?.[1]?.id).not.toBe(retryId);
});

it.each([undefined, "inline-connection-operation"])(
  "logs an inline error once without a toast after the form closes (event: %s)",
  (eventKey) => {
    const content = (inline: boolean) => (
      <WorkbenchNotice
        noticeKey="open:busy"
        eventKey={eventKey}
        inline={inline}
        log={{ module: "connection", level: "error", message: "Port busy" }}
      >
        <p>Port busy</p>
      </WorkbenchNotice>
    );
    const view = render(content(true));
    view.rerender(content(true));
    view.rerender(content(false));
    expect(toast.custom).not.toHaveBeenCalled();
    expect(toast.dismiss).not.toHaveBeenCalled();
    expect(getUserLog()).toEqual([
      expect.objectContaining({ message: "Port busy", count: 1 }),
    ]);
  },
);
