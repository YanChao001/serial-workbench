import {
  act,
  cleanup,
  renderHook,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { en } from "@/i18n/en";
import { zhCN } from "@/i18n/zh-CN";
import { createTranslator } from "@/i18n/translate";
import { useParserSummary } from "./parser-summary";
import { DiagnosticPanel } from "./diagnostic-panel";
import { session, txItem } from "./test-fixtures";
import type { StreamItem } from "@serial-workbench/contracts";
import { workbenchToolLabels } from "./tool-labels";
import { HostRequestError } from "@serial-workbench/host-client";

afterEach(cleanup);
const labels = workbenchToolLabels(createTranslator(en)).diagnostics;
const failure = {
  code: "ACCESS_DENIED",
  message: "Native serial operation failed",
  module: "serial",
  occurrence: 1,
  context: "COM14",
} as const;

it.each(["Restore connection access", "恢复连接访问"])(
  "offers %s for a confirmed raw permission failure",
  (restoreAccess) => {
    const retry = vi.fn();
    const translated = workbenchToolLabels(
      createTranslator(restoreAccess === "恢复连接访问" ? zhCN : en),
    ).diagnostics;
    render(
      <DiagnosticPanel
        labels={translated}
        items={[]}
        session={session()}
        streamError={
          new HostRequestError({
            code: "PERMISSION_DENIED",
            message: "denied",
            retryable: false,
          })
        }
        onReconnect={retry}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: restoreAccess }));
    expect(retry).toHaveBeenCalledOnce();
  },
);

it.each(["SOURCE_ENDED", "EPOCH_MISMATCH"])(
  "does not treat %s as an authorization failure",
  (code) => {
    const retry = vi.fn();
    render(
      <DiagnosticPanel
        labels={labels}
        items={[]}
        session={session()}
        streamError={
          new HostRequestError({
            code,
            message: "source unavailable",
            retryable: false,
          })
        }
        onReconnect={retry}
      />,
    );
    expect(
      screen.queryByRole("button", { name: labels.restoreAccess }),
    ).not.toBeInTheDocument();
    expect(retry).not.toHaveBeenCalled();
  },
);

it.each(["closed", "readonly"] as const)(
  "does not offer raw access restoration for %s",
  (kind) => {
    const current = {
      ...session(),
      ...(kind === "closed"
        ? { state: "closed" as const }
        : { readOnly: true }),
    };
    render(
      <DiagnosticPanel
        labels={labels}
        items={[]}
        session={current}
        streamError={
          new HostRequestError({
            code: "PERMISSION_DENIED",
            message: "denied",
            retryable: false,
          })
        }
        onReconnect={vi.fn()}
      />,
    );
    expect(
      screen.queryByRole("button", { name: labels.restoreAccess }),
    ).not.toBeInTheDocument();
  },
);

it("shows a quiet healthy state without unrelated guides or retry buttons", () => {
  render(<DiagnosticPanel labels={labels} items={[]} session={session()} />);
  expect(screen.getByText(labels.noIssues)).toBeInTheDocument();
  expect(screen.queryByRole("button")).not.toBeInTheDocument();
  expect(
    screen.queryByRole("heading", { name: labels.cannotOpen }),
  ).not.toBeInTheDocument();
});

it.each([en, zhCN])(
  "reports a revoked reconnect grant without treating the live session as disconnected",
  async (messages) => {
    const translated = workbenchToolLabels(
      createTranslator(messages),
    ).diagnostics;
    const retry = vi.fn();
    const lastError = {
      code: "PERMISSION_DENIED",
      message: "private device information",
      retryable: false,
    };
    render(
      <DiagnosticPanel
        labels={translated}
        items={[]}
        session={{
          ...session(),
          reconnect: { state: "stopped", attempts: "0", lastError },
        }}
        onReconnect={retry}
      />,
    );
    expect(
      screen.getByText(messages["workbench.diagnostics.connected"]),
    ).toBeVisible();
    expect(screen.getByText(translated.reconnectStates.stopped)).toBeVisible();
    expect(
      screen.getByText(translated.reconnectPermissionDenied),
    ).toBeVisible();
    expect(screen.queryByText(translated.noIssues)).not.toBeInTheDocument();
    expect(
      screen.queryByText(translated.permissionDenied),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(lastError.message)).not.toBeInTheDocument();
    const details = screen.getByRole("button");
    expect(details).toHaveAccessibleName(translated.details);
    await userEvent.setup().click(details);
    expect(
      screen.getByRole("textbox", { name: translated.details }),
    ).toHaveValue(lastError.code);
    expect(retry).not.toHaveBeenCalled();
  },
);

it("keeps a manual stop without a reconnect error out of the overview", () => {
  render(
    <DiagnosticPanel
      labels={labels}
      items={[]}
      session={{
        ...session(),
        reconnect: { state: "stopped", attempts: "0" },
      }}
    />,
  );
  expect(screen.getByText(labels.noIssues)).toBeVisible();
  expect(
    screen.queryByText(labels.reconnectStates.stopped),
  ).not.toBeInTheDocument();
  expect(screen.queryByRole("button")).not.toBeInTheDocument();
});

it.each([
  {
    platform: "windows" as const,
    expected: "windowsDeviceManager" as const,
    absent: "linuxPermissions" as const,
  },
  {
    platform: "macos" as const,
    expected: "macosAccessory" as const,
    absent: "windowsDeviceManager" as const,
  },
  {
    platform: "linux" as const,
    expected: "linuxPermissions" as const,
    absent: "macosAccessory" as const,
  },
])(
  "selects only $platform guidance and shows the actionable code without exposing raw failure text",
  async ({ platform, expected, absent }) => {
    const retry = vi.fn();
    render(
      <DiagnosticPanel
        labels={labels}
        items={[]}
        platform={platform}
        openError={failure}
        onReconnect={retry}
      />,
    );
    expect(screen.getByText(labels.accessDenied)).toBeInTheDocument();
    expect(screen.getByText(labels[expected])).toBeInTheDocument();
    expect(screen.queryByText(labels[absent])).not.toBeInTheDocument();
    expect(screen.queryByText("ACCESS_DENIED")).not.toBeInTheDocument();
    expect(screen.queryByText(failure.message)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: labels.retryOpen }));
    expect(retry).toHaveBeenCalledOnce();
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: labels.details }));
    expect(screen.getByRole("textbox", { name: labels.details })).toHaveValue(
      "ACCESS_DENIED",
    );
  },
);

it.each([
  ["DEVICE_BUSY", "portBusy", "windowsFindOwner"],
  ["SERIAL_DRIVER_BLOCKED", "driverBlocked", "windowsDriver"],
  ["BACKEND_DISCONNECTED", "missingDevice", "windowsDeviceManager"],
] as const)("uses the Host evidence for %s", (code, summary, step) => {
  const active = session();
  render(
    <DiagnosticPanel
      labels={labels}
      items={[]}
      platform="linux"
      openError={{ ...failure, code }}
      openTarget={{
        device: {
          deviceId: "failed-port",
          hostId: "host",
          systemName: "COM14",
          capabilities: active.capabilities,
          fingerprint: { transport: "serial", evidence: "unreliable" },
        },
      }}
    />,
  );
  expect(screen.getByText(labels[summary])).toBeInTheDocument();
  expect(screen.getByText(labels[step])).toBeInTheDocument();
  expect(screen.queryByText(labels.accessDenied)).not.toBeInTheDocument();
  expect(screen.queryByText(labels.linuxPermissions)).not.toBeInTheDocument();
  expect(screen.queryByText(code)).not.toBeInTheDocument();
});

it.each([
  ["serial", "/dev/ttyUSB0", true],
  ["serial", "/dev/ttyACM0", true],
  ["serial", "/dev/ttyUSB12", true],
  ["serial", "/dev/ttyUSB", false],
  ["serial", "/dev/ttyACM0-old", false],
  ["serial", "/dev/ttyS0", false],
  ["serial", "/dev/tnt0", true, "tty0tty"],
  ["serial", "/dev/tnt0", false],
  ["serial", "/tmp/tnt0", false, "tty0tty"],
  ["serial", "/tmp/ttyUSB0", false],
  ["pty", "/dev/ttyUSB0", false],
  ["plugin", "/dev/ttyACM0", false],
] as const)(
  "selects remote access guidance for %s %s (Linux %s) without a Host platform",
  (transport, systemName, linux, driver?: string) => {
    render(
      <DiagnosticPanel
        labels={labels}
        items={[]}
        openError={failure}
        openTarget={{
          device: {
            deviceId: "failed-port",
            hostId: "host",
            systemName,
            capabilities: session().capabilities,
            driver,
            fingerprint: { transport, evidence: "unreliable" },
          },
        }}
      />,
    );
    expect(
      screen.getAllByRole("listitem").map((step) => step.textContent),
    ).toEqual(
      linux
        ? [labels.linuxPermissions, labels.linuxGroup]
        : [labels.systemCheck],
    );
  },
);

it.each([en, zhCN])(
  "reports a resource limit without assuming which capacity was exhausted",
  async (messages) => {
    const translated = workbenchToolLabels(
      createTranslator(messages),
    ).diagnostics;
    const user = userEvent.setup();
    const retry = vi.fn();
    render(
      <DiagnosticPanel
        labels={translated}
        items={[]}
        openError={{ ...failure, code: "LIMIT_EXCEEDED" }}
        openTarget={{ retry }}
      />,
    );
    expect(
      screen.getByText(messages["nativeError.limitExceeded"]),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: translated.restoreAccess }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(failure.message)).not.toBeInTheDocument();

    const details = screen.getByRole("button", { name: translated.details });
    details.focus();
    await user.keyboard("{Enter}");
    const field = await screen.findByRole("textbox", {
      name: translated.details,
    });
    expect(field).toHaveAttribute("readonly");
    expect(field).toHaveValue("LIMIT_EXCEEDED");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(details).toHaveFocus());
    expect(retry).not.toHaveBeenCalled();
    await user.click(
      screen.getByRole("button", { name: translated.retryOpen }),
    );
    expect(retry).toHaveBeenCalledOnce();
  },
);

it.each([en, zhCN])(
  "explains an unconfirmed flashing tool exit",
  (messages) => {
    const translated = workbenchToolLabels(
      createTranslator(messages),
    ).diagnostics;
    const retry = vi.fn();
    render(
      <DiagnosticPanel
        labels={translated}
        items={[]}
        platform="windows"
        openError={{ ...failure, code: "TOOL_EXIT_UNCONFIRMED" }}
        openTarget={{ retry }}
      />,
    );
    expect(
      screen.getByText(messages["nativeError.toolExitUnconfirmed"]),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(translated.windowsFindOwner),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: translated.retryOpen }));
    expect(retry).toHaveBeenCalledOnce();
  },
);

it.each([en, zhCN])(
  "distinguishes application authorization from system access errors in both languages",
  (messages) => {
    const translated = workbenchToolLabels(
      createTranslator(messages),
    ).diagnostics;
    render(
      <DiagnosticPanel
        labels={translated}
        items={[]}
        platform="windows"
        openError={{ ...failure, code: "PERMISSION_DENIED" }}
      />,
    );
    expect(screen.getByText(translated.permissionDenied)).toBeInTheDocument();
    expect(
      screen.queryByText(translated.windowsDeviceManager),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(translated.accessDenied)).not.toBeInTheDocument();
  },
);

it("requires a fresh key to restore access and returns to the check when the action disappears", () => {
  const retry = vi.fn();
  const view = render(
    <DiagnosticPanel
      labels={labels}
      items={[]}
      openError={{ ...failure, code: "PERMISSION_DENIED" }}
      openTarget={{ retry }}
    />,
  );
  const restore = screen.getByRole("button", { name: labels.restoreAccess });
  restore.focus();
  for (const button of [
    restore,
    screen.getByRole("button", { name: labels.details }),
  ]) {
    for (const key of ["Enter", " "]) {
      expect(fireEvent.keyDown(button, { key, repeat: true })).toBe(false);
      expect(fireEvent.keyDown(button, { key, isComposing: true })).toBe(false);
    }
  }
  expect(retry).not.toHaveBeenCalled();
  fireEvent.click(restore);
  expect(retry).toHaveBeenCalledOnce();
  view.rerender(<DiagnosticPanel labels={labels} items={[]} />);
  expect(screen.getByRole("combobox", { name: labels.check })).toHaveFocus();
});

it("shows stream recovery tools and reconnect only for actual failures or a disconnected session", () => {
  const hex = vi.fn(),
    metrics = vi.fn(),
    reconnect = vi.fn();
  const view = render(
    <DiagnosticPanel
      labels={labels}
      items={[]}
      session={session()}
      streamError={Object.assign(new Error("private technical message"), {
        code: "EPOCH_MISMATCH",
      })}
      onInspectBytes={hex}
      onInspectMetrics={metrics}
      onReconnect={reconnect}
    />,
  );
  expect(screen.getByText(labels.streamFailed)).toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: labels.open }),
  ).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: labels.hex }));
  fireEvent.click(screen.getByRole("button", { name: labels.metrics }));
  expect(hex).toHaveBeenCalledOnce();
  expect(metrics).toHaveBeenCalledOnce();
  view.rerender(
    <DiagnosticPanel
      labels={labels}
      items={[]}
      session={{ ...session(), state: "disconnected" }}
      onReconnect={reconnect}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: labels.open }));
  expect(reconnect).toHaveBeenCalledOnce();
});

it("replaces a verified page and ignores late reports after a source switch or reauthorization", () => {
  const { result, rerender } = renderHook(
    ({ owner }: { owner?: string }) => useParserSummary<number>(owner),
    { initialProps: { owner: "A" } as { owner?: string } },
  );
  const first = result.current!.publish;
  act(() => first(3));
  act(() => first(1));
  expect(result.current?.value).toBe(1);
  rerender({ owner: "B" });
  expect(result.current?.value).toBeUndefined();
  const second = result.current!.publish;
  act(() => second(8));
  act(() => first(7));
  expect(result.current?.value).toBe(8);
  rerender({});
  expect(result.current).toBeUndefined();
  rerender({ owner: "B" });
  act(() => second(9));
  expect(result.current?.value).toBeUndefined();
  act(() => result.current!.publish(0));
  expect(result.current?.value).toBe(0);
});

it("separates verified parser results from raw gaps and clears them on access failure", async () => {
  const framing = {
    start: "7",
    end: "11",
    byte: "9007199254740993",
    frames: 3,
    bytes: 5,
  };
  const slave = { discarded: 2, checksumFailures: 1, pendingFrame: true };
  const props = { labels, session: session(), items: [], framing, slave };
  const { rerender } = render(<DiagnosticPanel {...props} />);
  expect(screen.queryByText(labels.noIssues)).toBeNull();
  expect(
    screen.getByText("Frames 3 · Unframed bytes 5 · This page"),
  ).toBeVisible();
  expect(
    screen.getByText("Requested events [7, 11) · From byte 9007199254740993"),
  ).toBeVisible();
  await chooseProblem("Missing data");
  expect(
    screen.getByText(labels.readerGapRecords).nextElementSibling,
  ).toHaveTextContent("0");
  expect(
    screen.getByText(labels.sourceGapRecords).nextElementSibling,
  ).toHaveTextContent("0");
  expect(
    screen.getByText(
      "Discarded frames 2 · Checksum errors 1 · Incomplete frame at stop",
    ),
  ).toBeVisible();
  rerender(
    <DiagnosticPanel
      {...props}
      streamError={Object.assign(new Error(), { code: "PERMISSION_DENIED" })}
    />,
  );
  expect(screen.queryByText(labels.parser.framingPage)).toBeNull();
  expect(screen.queryByText(labels.parser.slaveTask)).toBeNull();
  rerender(
    <DiagnosticPanel
      {...props}
      labels={workbenchToolLabels(createTranslator(zhCN)).diagnostics}
    />,
  );
  expect(screen.getByText("帧数 3 · 未成帧字节 5 · 本页")).toBeVisible();
  expect(
    screen.getByText("丢弃 2 帧 · 其中校验失败 1 帧 · 停止时有未完成帧"),
  ).toBeVisible();
});

async function chooseProblem(subject: string) {
  const user = userEvent.setup();
  await user.click(screen.getByRole("combobox", { name: "Problem to check" }));
  await user.click(screen.getByRole("option", { name: subject }));
  return user;
}

it("compares the receive encoding to matching RX evidence and applies only on request", async () => {
  const onApplyEncoding = vi.fn();
  const sample = txItem("tx");
  if (sample.kind !== "source") throw new Error("Missing fixture event");
  const bytes: StreamItem = {
    kind: "source",
    event: {
      ...sample.event,
      kind: "rx",
      payload: { bytesBase64: "//5BAA==", byteStart: "0", byteEnd: "4" },
    },
  };
  const previous: StreamItem = {
    kind: "source",
    event: { ...bytes.event, sessionEpoch: "0" },
  };
  const view = render(
    <DiagnosticPanel
      labels={labels}
      items={[previous]}
      session={session()}
      receiveEncoding="utf-8"
      onApplyEncoding={onApplyEncoding}
    />,
  );
  const user = await chooseProblem("Garbled text");
  expect(screen.getByText("Insufficient evidence")).toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Use encoding and view text" }),
  ).not.toBeInTheDocument();

  view.rerender(
    <DiagnosticPanel
      labels={labels}
      items={[previous, bytes]}
      session={session()}
      onInspectBytes={vi.fn()}
      receiveEncoding="utf-8"
      onApplyEncoding={onApplyEncoding}
    />,
  );
  expect(screen.getByText("UTF-16 LE")).toBeInTheDocument();
  expect(screen.getByText("Byte-order mark")).toBeInTheDocument();
  expect(onApplyEncoding).not.toHaveBeenCalled();
  for (const name of [labels.hex, labels.applyEncoding]) {
    const button = screen.getByRole("button", { name });
    expect(fireEvent.keyDown(button, { key: "Enter", repeat: true })).toBe(
      false,
    );
    expect(fireEvent.keyDown(button, { key: "Enter", isComposing: true })).toBe(
      false,
    );
  }
  await user.click(screen.getByRole("button", { name: labels.applyEncoding }));
  expect(onApplyEncoding).toHaveBeenCalledExactlyOnceWith("utf-16le");
  for (const revoked of [false, true]) {
    view.rerender(
      <DiagnosticPanel
        labels={labels}
        items={[bytes]}
        session={revoked ? session() : { ...session(), sessionEpoch: "2" }}
        streamError={
          revoked
            ? Object.assign(new Error(), { code: "PERMISSION_DENIED" })
            : undefined
        }
        receiveEncoding="utf-8"
        onInspectBytes={vi.fn()}
        onApplyEncoding={onApplyEncoding}
      />,
    );
    expect(screen.queryByText("UTF-16 LE")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: labels.applyEncoding }),
    ).not.toBeInTheDocument();
    if (revoked) {
      expect(screen.getByText(labels.permissionDenied)).toBeInTheDocument();
      expect(screen.queryByText(labels.sampleBytes)).not.toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: labels.hex }),
      ).not.toBeInTheDocument();
    }
  }
  expect(onApplyEncoding).toHaveBeenCalledTimes(1);
});

it("keeps the latest reader gap distinct from retained counts and hides it outside the authorized session", async () => {
  const sample = txItem("tx");
  if (sample.kind !== "source") throw new Error("Missing source event");
  const latestSourceGap = {
    ...sample.event,
    hostId: "host",
    instanceEpoch: "3",
    sessionId: "session",
    sessionEpoch: "1",
    eventSeq: "8",
    kind: "gap",
    payload: {
      reason: "purge",
      knownExtent: true,
      missingByteRange: {
        direction: "tx",
        start: "9007199254740992",
        end: "9007199254740995",
      },
    },
  } as const;
  const latestReaderGap = {
    hostId: "host",
    instanceEpoch: "3",
    sessionId: "session",
    sessionEpoch: "1",
    reason: "reader_overflow",
    missingEventRange: { start: "2", end: "5" },
  } as const;
  const props = {
    labels,
    session: session(),
    items: [],
    sourceHostId: "host",
    sourceInstanceEpoch: "3",
    latestReaderGap,
    latestSourceGap,
  };
  const { rerender } = render(<DiagnosticPanel {...props} />);
  expect(screen.queryByText(labels.noIssues)).not.toBeInTheDocument();
  await chooseProblem("Missing data");
  expect(screen.getAllByText("0", { exact: true })).toHaveLength(2);
  expect(screen.getByText("Reader queue overflow [2, 5)")).toBeInTheDocument();
  expect(
    screen.getByText(labels.latestSourceGap).nextElementSibling,
  ).toHaveTextContent(
    "8 · Queue cleared · TX 3 B [9007199254740992, 9007199254740995)",
  );
  expect(screen.queryByText(labels.readerGapDetected)).not.toBeInTheDocument();
  expect(screen.getByText("Next event")).toBeInTheDocument();
  expect(screen.getByText("5")).toBeInTheDocument();
  expect(screen.queryByText(labels.noGap)).not.toBeInTheDocument();
  const received = (eventSeq: string) =>
    ({
      kind: "source",
      event: {
        ...latestSourceGap,
        kind: "rx",
        eventSeq,
        payload: { byteStart: "0", byteEnd: "1", bytesBase64: "QQ==" },
      },
    }) as const;
  const afterReader = received("5");
  const afterSource = received("9");
  const onLocateGap = vi.fn();
  const retained = { ...props, items: [afterReader, afterSource], onLocateGap };
  rerender(<DiagnosticPanel {...retained} />);
  for (const item of retained.items) {
    fireEvent.click(
      screen.getByRole("button", {
        name: labels.locateNext + " · " + item.event.eventSeq,
      }),
    );
    expect(onLocateGap).toHaveBeenLastCalledWith(item.event);
  }
  rerender(
    <DiagnosticPanel {...retained} items={[received("6"), received("10")]} />,
  );
  expect(screen.queryByText(labels.locateNext)).not.toBeInTheDocument();
  expect(screen.getByText("5")).toBeInTheDocument();
  for (const mismatch of [
    { sourceHostId: "other" },
    { sourceInstanceEpoch: "4" },
    { session: session("other") },
    { session: { ...session(), sessionEpoch: "2" } },
    {
      streamError: new HostRequestError({
        code: "PERMISSION_DENIED",
        message: "Revoked",
        retryable: false,
      }),
    },
  ]) {
    rerender(<DiagnosticPanel {...retained} {...mismatch} />);
    expect(screen.queryByText(labels.locateNext)).not.toBeInTheDocument();
    expect(screen.queryByText(/Reader queue overflow/)).not.toBeInTheDocument();
    expect(screen.queryByText(labels.latestSourceGap)).not.toBeInTheDocument();
    expect(screen.queryByText("Next event")).not.toBeInTheDocument();
  }
});

it("separates reader gaps from source gaps and excludes stale sessions", async () => {
  const sample = txItem("tx");
  if (sample.kind !== "source") throw new Error("Missing fixture event");
  const readerGap: StreamItem = {
    kind: "reader_gap",
    gap: {
      hostId: "host",
      instanceEpoch: "1",
      sessionId: "session",
      sessionEpoch: "1",
      reason: "reader_overflow",
      missingEventRange: { start: "3", end: "5" },
    },
  };
  const sourceGap: StreamItem = {
    kind: "source",
    event: {
      ...sample.event,
      kind: "gap",
      payload: { reason: "backend_loss", knownExtent: false },
    },
  };
  render(
    <DiagnosticPanel
      labels={labels}
      items={[
        readerGap,
        sourceGap,
        { ...readerGap, gap: { ...readerGap.gap, sessionEpoch: "0" } },
      ]}
      session={session()}
    />,
  );
  await chooseProblem("Missing data");
  expect(screen.getByText("Reader gap records")).toBeInTheDocument();
  expect(screen.getByText("Source gap records")).toBeInTheDocument();
  expect(screen.getAllByText("1", { exact: true })).toHaveLength(2);
});

it("counts distinct retained bytes by origin and direction without treating unknown loss as zero", async () => {
  const sample = txItem("tx");
  if (sample.kind !== "source") throw Error("Missing fixture event");
  const reader: StreamItem = {
    kind: "reader_gap",
    gap: {
      hostId: "host",
      instanceEpoch: "1",
      sessionId: "session",
      sessionEpoch: "1",
      reason: "reader_overflow",
      missingEventRange: { start: "3", end: "5" },
      missingByteRanges: [
        { direction: "rx", start: "9007199254740995", end: "9007199254741000" },
        { direction: "rx", start: "9007199254740993", end: "9007199254740998" },
        { direction: "tx", start: "9007199254740993", end: "9007199254740997" },
      ],
    },
  };
  const source: StreamItem = {
    kind: "source",
    event: {
      ...sample.event,
      kind: "gap",
      payload: {
        reason: "backend_loss",
        knownExtent: true,
        missingByteRange: {
          direction: "rx",
          start: "9007199254740993",
          end: "9007199254740999",
        },
      },
    },
  };
  const panel = (items: StreamItem[]) => (
    <DiagnosticPanel labels={labels} session={session()} items={items} />
  );
  const { rerender } = render(panel([reader, source]));
  await chooseProblem("Missing data");
  expect(screen.getByText("RX 7 B · TX 4 B")).toBeVisible();
  expect(screen.getByText("RX 6 B · TX 0 B")).toBeVisible();
  const unknown: StreamItem = {
    ...reader,
    gap: {
      ...reader.gap,
      missingEventRange: { start: "8", end: "9" },
      missingByteRanges: undefined,
    },
  };
  rerender(panel([reader, unknown]));
  expect(
    screen.getByText("RX 7 B · TX 4 B · Other ranges unknown"),
  ).toBeVisible();
  rerender(panel([unknown]));
  expect(screen.getByText("Byte count unknown")).toBeVisible();
  expect(screen.queryByText(/RX 0 B/)).toBeNull();
  rerender(
    panel([{ ...unknown, gap: { ...unknown.gap, missingByteRanges: [] } }]),
  );
  expect(screen.getByText("RX 0 B · TX 0 B")).toBeVisible();
  expect(screen.queryByText("Byte count unknown")).toBeNull();
});

it("requires binding review instead of reopening a disconnected device", async () => {
  const retry = vi.fn();
  const review = vi.fn();
  const panel = (host: string, sessionEpoch = "1") => (
    <DiagnosticPanel
      labels={labels}
      items={[]}
      session={{
        ...session(),
        sessionEpoch,
        state: "disconnected",
        reconnect: { state: "requires_rebind", attempts: "2" },
      }}
      sourceHostId={host}
      onReviewBinding={review}
      onReconnect={retry}
    />
  );
  const { rerender } = render(panel("host-a"));
  const user = await chooseProblem("Disconnected");
  expect(
    screen.getByText("Device identity needs confirmation"),
  ).toBeInTheDocument();
  expect(screen.getByText("2", { exact: true })).toBeInTheDocument();
  expect(retry).not.toHaveBeenCalled();
  expect(screen.queryByRole("button", { name: labels.open })).toBeNull();
  await user.click(screen.getByRole("button", { name: labels.reviewBinding }));
  expect(review).toHaveBeenCalledOnce();
  expect(retry).not.toHaveBeenCalled();
  for (const current of [panel("host-b"), panel("host-a", "2")]) {
    rerender(current);
    expect(
      screen.queryByRole("button", { name: labels.reviewBinding }),
    ).toBeNull();
  }
});

it.each([en, zhCN])(
  "keeps manual open guidance in sync with the reconnect phase",
  (messages) => {
    const translated = workbenchToolLabels(
      createTranslator(messages),
    ).diagnostics;
    const retry = vi.fn();
    const panel = (state: "waiting" | "attempting" | "stopped") => (
      <DiagnosticPanel
        labels={translated}
        items={[]}
        onReconnect={retry}
        session={{
          ...session(),
          state: "disconnected",
          reconnect: {
            state,
            attempts: "2",
            lastError: {
              code: state === "stopped" ? "RECONNECT_EXHAUSTED" : "PORT_BUSY",
              message: "private path",
              retryable: false,
            },
          },
        }}
      />
    );
    const view = render(panel("waiting"));
    for (const phase of ["waiting", "attempting"] as const) {
      view.rerender(panel(phase));
      expect(screen.getByText(translated.reconnectPendingHelp)).toBeVisible();
      expect(screen.queryByText(translated.disconnectHelp)).toBeNull();
      expect(
        screen.queryByRole("button", { name: translated.open }),
      ).toBeNull();
    }
    view.rerender(panel("stopped"));
    expect(screen.getByText(translated.reconnectExhausted)).toBeVisible();
    expect(screen.queryByText(translated.reconnectPendingHelp)).toBeNull();
    expect(screen.getByRole("button", { name: translated.open })).toBeEnabled();
    expect(screen.queryByText("private path")).toBeNull();
    expect(retry).not.toHaveBeenCalled();
  },
);

it("reopens a stopped reconnect only on explicit request", async () => {
  const retry = vi.fn();
  render(
    <DiagnosticPanel
      labels={labels}
      items={[]}
      session={{
        ...session(),
        state: "disconnected",
        reconnect: { state: "stopped", attempts: "2" },
      }}
      onReconnect={retry}
    />,
  );
  const user = await chooseProblem("Disconnected");
  expect(retry).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: labels.open }));
  expect(retry).toHaveBeenCalledOnce();
});

it.each([
  ["Host", "host-b", "COM14", "A"],
  ["port", "host-a", "COM15", "A"],
  ["fingerprint", "host-a", "COM14", "B"],
] as const)(
  "retires a manual open after the %s changes under the same device ID",
  async (_, nextHost, nextPort, nextSerial) => {
    const retry = vi.fn();
    const panel = (
      hostId = "host-a",
      systemName = "COM14",
      serialNumber = "A",
    ) => (
      <DiagnosticPanel
        labels={labels}
        items={[]}
        openTarget={{
          device: {
            deviceId: "shared-id",
            hostId,
            systemName,
            capabilities: session().capabilities,
            fingerprint: {
              transport: "serial",
              evidence: "serialNumber",
              serialNumber,
            },
          },
          retry,
        }}
      />
    );
    const view = render(panel());
    const user = await chooseProblem(labels.connectionProblem);
    const open = { name: labels.open };
    screen.getByRole("button", open).focus();
    view.rerender(panel(nextHost, nextPort, nextSerial));
    expect(screen.queryByRole("button", open)).toBeNull();
    const check = screen.getByRole("combobox", { name: labels.check });
    expect(check).toHaveFocus();
    expect(fireEvent.keyDown(check, { key: "Enter", repeat: true })).toBe(
      false,
    );
    expect(screen.queryByRole("listbox")).toBeNull();
    await user.keyboard("{Enter}");
    expect(screen.getByRole("listbox")).toBeVisible();
    expect(retry).not.toHaveBeenCalled();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(check).toHaveFocus());
    view.rerender(panel());
    await user.click(screen.getByRole("button", open));
    expect(retry).toHaveBeenCalledOnce();
  },
);

it("retries the selected port separately from the active disconnected session", async () => {
  const retryOpen = vi.fn();
  const reopenSession = vi.fn();
  render(
    <DiagnosticPanel
      labels={labels}
      items={[]}
      session={{ ...session(), state: "disconnected" }}
      openError={failure}
      openTarget={{ retry: retryOpen }}
      onReconnect={reopenSession}
    />,
  );
  const user = userEvent.setup();
  expect(screen.getByText(labels.accessDenied)).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: labels.retryOpen }));
  expect(retryOpen).toHaveBeenCalledOnce();
  expect(reopenSession).not.toHaveBeenCalled();

  await chooseProblem("Disconnected");
  expect(screen.queryByText(labels.accessDenied)).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: labels.open }));
  expect(reopenSession).toHaveBeenCalledOnce();
});

it("scopes port identity and duplicate warnings to the attached host and fresh directory", async () => {
  const device = {
    hostId: "host-a",
    deviceId: "shared-id",
    systemName: "COM14",
    driver: "Bridge 2.0",
    capabilities: session().capabilities,
    fingerprint: {
      transport: "serial",
      evidence: "serialNumber",
      serialNumber: "ADAPTER-A",
    },
  } as const;
  const retry = vi.fn();
  const devices = workbenchToolLabels(createTranslator(en)).devices;
  const panel = (hostId: string, stale = false, otherHost = "host-b") => (
    <DiagnosticPanel
      labels={labels}
      items={[]}
      openError={failure}
      openTarget={{ device, retry }}
      catalog={{
        hostId,
        stale,
        labels: devices,
        devices: [device, { ...device, hostId: otherHost, deviceId: "other" }],
      }}
    />
  );
  const view = render(panel("host-a"));
  const user = userEvent.setup();
  const identity = { name: devices.deviceIdentity };
  await user.click(screen.getByRole("button", identity));
  expect(screen.getByText("ADAPTER-A")).toBeVisible();
  expect(screen.queryByText(devices.duplicatePortSerial)).toBeNull();
  view.rerender(panel("host-a", false, "host-a"));
  expect(screen.getByText(devices.duplicatePortSerial)).toBeVisible();
  view.rerender(panel("host-a", true));
  expect(screen.queryByText("ADAPTER-A")).toBeNull();
  expect(screen.queryByRole("button", identity)).toBeNull();
  expect(screen.queryByRole("button", { name: labels.retryOpen })).toBeNull();
  view.rerender(panel("host-b"));
  expect(screen.queryByText("Bridge 2.0")).toBeNull();
  expect(screen.queryByRole("button", identity)).toBeNull();
  expect(screen.queryByRole("button", { name: labels.retryOpen })).toBeNull();
  expect(retry).not.toHaveBeenCalled();
});
