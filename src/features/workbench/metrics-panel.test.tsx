import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { HostMetrics, SessionMetrics } from "@serial-workbench/contracts";
import { MetricsPanel } from "./metrics-panel";
import { labels, session } from "./test-fixtures";
import { Toaster, toast } from "sonner";
import { clearUserLog, getUserLog } from "@/lib/user-log";
afterEach(() => {
  cleanup();
  toast.dismiss();
  clearUserLog();
  vi.useRealTimers();
  vi.restoreAllMocks();
});
const metrics = {
  hostId: "host",
  instanceEpoch: "1",
  processId: "42",
  observedAt: "2026-11-08T04:00:00Z",
  rssBytes: "9007199254740999",
  rssPeakBytes: "9007199254741000",
  source: { usedBytes: "13", peakBytes: "20", limitBytes: "40" },
  reader: { usedBytes: "3", peakBytes: "5", limitBytes: "10" },
  captureQueue: { usedBytes: "7", peakBytes: "8", limitBytes: "16" },
} satisfies HostMetrics;
it("marks a late sample without overlapping queries and clears the stale hint after recovery", async () => {
  vi.useFakeTimers();
  let finish!: (value: HostMetrics) => void;
  const read = vi
    .fn()
    .mockResolvedValueOnce(metrics)
    .mockImplementationOnce(
      () =>
        new Promise<HostMetrics>((done) => {
          finish = done;
        }),
    );
  render(<MetricsPanel read={read} labels={labels} />);
  expect(screen.getByRole("status")).toHaveTextContent(labels.loading);
  await act(async () => {});
  await act(async () => vi.advanceTimersByTimeAsync(1999));
  expect(screen.queryByRole("status")).toBeNull();
  await act(async () => vi.advanceTimersByTimeAsync(4001));
  expect(read).toHaveBeenCalledTimes(2);
  expect(screen.getByRole("status")).toHaveTextContent(labels.metricWaiting);
  expect(screen.getByTitle(metrics.rssBytes)).toBeVisible();
  await act(async () => finish({ ...metrics, rssBytes: "444" }));
  expect(screen.queryByRole("status")).toBeNull();
  expect(screen.getByTitle("444")).toBeVisible();
});

it("updates Host metrics automatically, keeps exact values in details and cancels on close", async () => {
  vi.useFakeTimers();
  let pending: AbortSignal | undefined;
  const read = vi
    .fn()
    .mockResolvedValueOnce(metrics)
    .mockRejectedValueOnce({ code: "PERMISSION_DENIED" })
    .mockImplementationOnce((signal: AbortSignal) => {
      pending = signal;
      return new Promise(() => {});
    });
  const view = render(
    <>
      <Toaster />
      <MetricsPanel read={read} labels={labels} />
    </>,
  );
  await act(async () => {});
  expect(screen.getByTitle("9007199254740999")).toHaveTextContent("9.01 PB");
  expect(screen.getByTitle("13 / 40")).toHaveTextContent("13 B / 40 B");
  expect(screen.getByTitle(metrics.observedAt)).toBeInTheDocument();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000);
  });
  await act(async () => vi.advanceTimersByTimeAsync(0));
  expect(screen.getByRole("status")).toHaveTextContent(labels.metricDenied);
  expect(screen.queryByTitle(metrics.rssBytes)).not.toBeInTheDocument();
  expect(screen.getByText(labels.metricUnavailable)).toBeInTheDocument();
  expect(
    screen
      .getByRole("region", { name: labels.metrics })
      .querySelector('[role="alert"]'),
  ).toBeNull();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000);
  });
  expect(read).toHaveBeenCalledTimes(3);
  view.unmount();
  expect(pending?.aborted).toBe(true);
  vi.useRealTimers();
});

it("keeps repeated failures inline with one safe log per episode and no global toast", async () => {
  vi.useFakeTimers();
  const notify = vi.spyOn(toast, "custom");
  const read = vi.fn().mockRejectedValue({
    code: "PERMISSION_DENIED",
    message: "private path C:\\private-user-data and raw diagnostic input",
  });
  const view = render(
    <>
      <Toaster />
      <MetricsPanel read={read} labels={labels} />
    </>,
  );
  await act(async () => {});
  await act(async () => vi.advanceTimersByTimeAsync(0));
  expect(notify).not.toHaveBeenCalled();
  expect(screen.getByRole("status")).toHaveTextContent(labels.metricDenied);
  expect(
    screen.queryByText(/private-user-data|\[object Object\]/),
  ).not.toBeInTheDocument();
  expect(getUserLog()).toMatchObject([
    {
      module: "application",
      level: "error",
      code: "PERMISSION_DENIED",
      count: 1,
    },
  ]);
  await act(async () => vi.advanceTimersByTimeAsync(3000));
  expect(read).toHaveBeenCalledTimes(4);
  expect(notify).not.toHaveBeenCalled();
  expect(getUserLog()[0]?.count).toBe(1);
  read.mockResolvedValueOnce(metrics);
  await act(async () => vi.advanceTimersByTimeAsync(1000));
  await act(async () => vi.advanceTimersByTimeAsync(1000));
  expect(notify).not.toHaveBeenCalled();
  expect(getUserLog()[0]?.count).toBe(2);
  view.unmount();
});
it("discards late metrics when the connection reader changes", async () => {
  let resolve!: (value: HostMetrics) => void;
  const old = vi.fn(
    () =>
      new Promise<HostMetrics>((done) => {
        resolve = done;
      }),
  );
  const next = vi.fn().mockResolvedValue({ ...metrics, rssBytes: "222" });
  const view = render(<MetricsPanel read={old} labels={labels} />);
  view.rerender(<MetricsPanel read={next} labels={labels} />);
  await screen.findByText("222 B");
  await act(async () => resolve(metrics));
  expect(screen.queryByTitle(metrics.rssBytes)).not.toBeInTheDocument();
  expect(screen.getByTitle("222")).toHaveTextContent("222 B");
});

it("keeps the Host capture queue peak after release and isolates late samples across instances", async () => {
  vi.useFakeTimers();
  let finish!: (value: HostMetrics) => void;
  let pending: AbortSignal | undefined;
  const released = {
    ...metrics,
    captureQueue: { usedBytes: "0", peakBytes: "12", limitBytes: "16" },
  };
  const read = vi
    .fn()
    .mockResolvedValueOnce(metrics)
    .mockResolvedValueOnce(released)
    .mockImplementationOnce((signal: AbortSignal) => {
      pending = signal;
      return new Promise<HostMetrics>((resolve) => {
        finish = resolve;
      });
    })
    .mockResolvedValue({
      ...metrics,
      instanceEpoch: "2",
      captureQueue: { usedBytes: "0", peakBytes: "0", limitBytes: "32" },
    });
  const panel = (epoch: string) => (
    <MetricsPanel read={read} contextKey={`host:${epoch}`} labels={labels} />
  );
  function expectQueue(used: string, peak: string, limit: string) {
    const row = screen.getByTitle(`${used} / ${limit}`);
    expect(row.previousElementSibling).toHaveTextContent(labels.captureMemory);
    expect(row).toHaveTextContent(`${used} B / ${limit} B`);
    expect(row).toHaveTextContent(`${labels.peak}: ${peak} B`);
    expect(row).toContainElement(screen.getByTitle(peak));
  }
  const view = render(panel("1"));
  await act(async () => {});
  expectQueue("7", "8", "16");
  await act(async () => vi.advanceTimersByTimeAsync(1000));
  // 两次采样间突发入队，停止后已释放占用，仍须显示 Host 记录的峰值。
  expectQueue("0", "12", "16");
  await act(async () => vi.advanceTimersByTimeAsync(1000));
  view.rerender(panel("2"));
  expect(pending?.aborted).toBe(true);
  expect(screen.queryByTitle("0 / 16")).not.toBeInTheDocument();
  await act(async () => {});
  expectQueue("0", "0", "32");
  await act(async () => finish(released));
  expectQueue("0", "0", "32");
  await act(async () => vi.advanceTimersByTimeAsync(1000));
  expect(read).toHaveBeenCalledTimes(5);
});

const sessionMetrics: SessionMetrics = {
  sessionId: "session",
  sessionEpoch: "1",
  instanceEpoch: "7",
  observedAt: "2026-11-08T00:00:01Z",
  observedMonoNs: "1000000000",
  connectionDurationMs: "999",
  rxBytes: "9007199254741999",
  txAcceptedBytes: "9007199254742000",
  txUnknownBytes: "111",
  rxReadErrors: "7",
  txWriteErrors: "8",
  rxBytesPerSecond: "222",
  txAcceptedBytesPerSecond: "333",
  rateWindowMs: "1000",
  rateResolutionMs: "10",
  frameCountsAvailable: false,
};

it("only shows the current session's line settings without restarting sampling", async () => {
  vi.useFakeTimers();
  const read = vi.fn().mockResolvedValue(metrics);
  const readSession = vi.fn().mockResolvedValue(sessionMetrics);
  const active = session();
  const target = {
    hostId: "host",
    kind: "session",
    id: active.sessionId,
    sessionId: active.sessionId,
    sessionEpoch: active.sessionEpoch,
  } as const;
  const panel = (snapshot: typeof active) => (
    <MetricsPanel
      read={read}
      readSession={readSession}
      session={snapshot}
      labels={labels}
      target={target}
    />
  );
  const view = render(panel(active));
  await act(async () => {});
  expect(screen.getByText("115200 / 8N1")).toBeInTheDocument();
  view.rerender(panel({ ...active, txGate: "configuration_pending" }));
  expect(screen.queryByText("115200 / 8N1")).not.toBeInTheDocument();
  expect(screen.getByText(labels.configurationPending)).toBeInTheDocument();
  view.rerender(
    panel({
      ...active,
      configurationRevision: "2",
      configuration: {
        ...active.configuration,
        baudRate: "9600",
        parity: "even",
      },
    }),
  );
  expect(screen.getByText("9600 / 8E1")).toBeInTheDocument();
  for (const snapshot of [
    session("other"),
    { ...active, sessionEpoch: "2" },
    { ...active, state: "disconnected" as const },
    {
      ...active,
      capabilities: { ...active.capabilities, configuration: false },
    },
  ]) {
    view.rerender(panel(snapshot));
    expect(screen.queryByText(labels.lineSettings)).not.toBeInTheDocument();
    expect(screen.getByText("222 B/s")).toBeInTheDocument();
  }
  expect(readSession).toHaveBeenCalledTimes(1);
  expect(read).toHaveBeenCalledTimes(1);
});

it("clears stale session values on epoch mismatch and restores them on a valid sample", async () => {
  vi.useFakeTimers();
  const readSession = vi
    .fn()
    .mockResolvedValueOnce(sessionMetrics)
    .mockResolvedValueOnce({ ...sessionMetrics, sessionEpoch: "9" })
    .mockResolvedValueOnce({ ...sessionMetrics, sessionEpoch: "9" })
    .mockResolvedValue({ ...sessionMetrics, rxBytesPerSecond: "444" });
  render(
    <>
      <Toaster />
      <MetricsPanel
        read={async () => metrics}
        readSession={readSession}
        labels={labels}
        target={{
          hostId: "host",
          kind: "session",
          id: "session",
          sessionId: "session",
          sessionEpoch: "1",
        }}
      />
    </>,
  );
  await act(async () => {});
  expect(screen.getByTitle(sessionMetrics.rxBytes)).toBeInTheDocument();
  expect(screen.getByText("222 B/s")).toBeInTheDocument();
  await act(async () => vi.advanceTimersByTimeAsync(1000));
  await act(async () => vi.advanceTimersByTimeAsync(0));
  expect(screen.getByRole("status")).toHaveAttribute(
    "title",
    labels.operationText.failure("EPOCH_MISMATCH"),
  );
  expect(screen.getByRole("status")).toHaveTextContent(labels.metricRetry);
  expect(screen.queryByTitle(sessionMetrics.rxBytes)).not.toBeInTheDocument();
  expect(screen.queryByText("222 B/s")).not.toBeInTheDocument();
  expect(screen.getByText(labels.metricUnavailable)).toBeInTheDocument();
  expect(screen.getByTitle(metrics.rssBytes)).toBeInTheDocument();
  expect(getUserLog()).toMatchObject([
    { module: "serial", code: "EPOCH_MISMATCH", count: 1 },
  ]);
  await act(async () => vi.advanceTimersByTimeAsync(1000));
  expect(getUserLog()[0]?.count).toBe(1);
  expect(
    screen
      .getByRole("region", { name: labels.sessionMetrics })
      .querySelector('[role="alert"]'),
  ).toBeNull();
  await act(async () => vi.advanceTimersByTimeAsync(1000));
  expect(screen.getByText("444 B/s")).toBeInTheDocument();
  expect(screen.queryByRole("status")).toBeNull();
  expect(screen.getByTitle(sessionMetrics.rxBytes)).toBeInTheDocument();
});

it("keeps the session frame count unavailable when a separate framing action is offered or revoked", async () => {
  const target = {
    hostId: "host",
    kind: "session",
    id: sessionMetrics.sessionId,
    sessionId: sessionMetrics.sessionId,
    sessionEpoch: sessionMetrics.sessionEpoch,
  };
  const read = vi.fn().mockResolvedValue(metrics);
  const readSession = vi.fn().mockResolvedValue(sessionMetrics);
  const panel = (canScan: boolean) => (
    <MetricsPanel
      read={read}
      readSession={readSession}
      target={target}
      labels={labels}
      frameInspector={canScan && <button type="button">Scan frames</button>}
    />
  );
  const view = render(panel(true));
  const scan = await screen.findByRole("button", { name: "Scan frames" });
  expect(scan.closest("dl")).toBeNull();
  const value = () => screen.getByText(labels.frameCounts).nextElementSibling;
  expect(value()).toHaveTextContent(labels.metricUnavailable);
  view.rerender(panel(false));
  expect(scan).not.toBeInTheDocument();
  expect(value()).toHaveTextContent(labels.metricUnavailable);
  expect(readSession).toHaveBeenCalledTimes(1);
});

it("shows driver flag reports including zero and preserves exact counts", async () => {
  const lineErrorReports = {
    framing: "0",
    parity: "2",
    overrun: "3",
    rxOverflow: "4",
    breakSignal: "9007199254740993",
  };
  render(
    <MetricsPanel
      read={async () => metrics}
      readSession={async () => ({ ...sessionMetrics, lineErrorReports })}
      target={{
        hostId: "host",
        kind: "session",
        id: "session",
        sessionId: "session",
        sessionEpoch: "1",
      }}
      labels={labels}
    />,
  );
  await screen.findByText(labels.lineErrors);
  expect(screen.getByText(labels.lineReportScope)).toBeVisible();
  for (const [label, raw] of [
    [labels.lineFraming, lineErrorReports.framing],
    [labels.lineParity, lineErrorReports.parity],
    [labels.lineOverrun, lineErrorReports.overrun],
    [labels.lineRxOverflow, lineErrorReports.rxOverflow],
    [labels.lineBreakSignal, lineErrorReports.breakSignal],
  ] as const) {
    const value = screen.getByText(label).nextElementSibling;
    expect(value).toHaveAttribute("title", raw);
    expect(value).toHaveTextContent(BigInt(raw).toLocaleString());
  }
});

it("reads authoritative counters for the active session alongside Host memory", async () => {
  const target = {
    hostId: "host",
    kind: "session",
    id: "session",
    sessionId: "session",
    sessionEpoch: "1",
  };
  const readSession = vi.fn().mockResolvedValue(sessionMetrics);
  render(
    <MetricsPanel
      read={async () => metrics}
      labels={labels}
      {...{ readSession, target }}
    />,
  );
  await waitFor(() =>
    expect(readSession).toHaveBeenCalledWith(target, expect.any(AbortSignal)),
  );
  expect(await screen.findByTitle("9007199254741999")).toBeInTheDocument();
  expect(
    screen.getByText(labels.lineErrors).nextElementSibling,
  ).toHaveTextContent(labels.metricUnavailable);
  expect(screen.queryByText(labels.lineFraming)).not.toBeInTheDocument();
  expect(screen.getByTitle("9007199254742000")).toBeInTheDocument();
  expect(screen.getByTitle("9007199254740999")).toBeInTheDocument();
});

it("polls only the current session, clears old target values, and aborts reads on close", async () => {
  vi.useFakeTimers();
  try {
    let finish!: (value: SessionMetrics) => void;
    let pending: AbortSignal | undefined;
    const readSession = vi
      .fn()
      .mockResolvedValueOnce(sessionMetrics)
      .mockImplementationOnce((_target: unknown, signal?: AbortSignal) => {
        pending = signal;
        return new Promise((done) => {
          finish = done;
        });
      })
      .mockResolvedValue({
        ...sessionMetrics,
        sessionId: "second",
        sessionEpoch: "2",
        rxBytes: "7777777",
      });
    const target = {
      hostId: "host",
      kind: "session",
      id: "session",
      sessionId: "session",
      sessionEpoch: "1",
    };
    const read = vi.fn().mockResolvedValue(metrics);
    const view = render(
      <MetricsPanel
        read={read}
        readSession={readSession}
        target={target}
        labels={labels}
      />,
    );
    await act(async () => {});
    expect(readSession).toHaveBeenCalledTimes(1);
    expect(screen.getByTitle("9007199254741999")).toBeInTheDocument();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(readSession).toHaveBeenCalledTimes(2);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(readSession).toHaveBeenCalledTimes(2);
    view.rerender(
      <MetricsPanel
        read={read}
        readSession={readSession}
        target={{
          ...target,
          id: "second",
          sessionId: "second",
          sessionEpoch: "2",
        }}
        labels={labels}
      />,
    );
    await act(async () => {});
    expect(pending?.aborted).toBe(true);
    expect(readSession).toHaveBeenCalledTimes(3);
    expect(screen.queryByTitle("9007199254741999")).not.toBeInTheDocument();
    expect(screen.getByTitle("7777777")).toBeInTheDocument();
    await act(async () => finish(sessionMetrics));
    expect(screen.queryByTitle("9007199254741999")).not.toBeInTheDocument();
    view.unmount();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(readSession).toHaveBeenCalledTimes(3);
  } finally {
    vi.useRealTimers();
  }
});

it("stops both background and session sampling while hidden and resumes each once", async () => {
  vi.useFakeTimers();
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  const read = vi.fn().mockResolvedValue(metrics);
  const readSession = vi.fn().mockResolvedValue(sessionMetrics);
  const view = render(
    <MetricsPanel
      read={read}
      readSession={readSession}
      labels={labels}
      target={{
        hostId: "host",
        kind: "session",
        id: "session",
        sessionId: "session",
        sessionEpoch: "1",
      }}
    />,
  );
  await act(async () => {});
  expect(read).toHaveBeenCalledTimes(1);
  expect(readSession).toHaveBeenCalledTimes(1);
  hidden.mockReturnValue(true);
  await act(async () => {
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(4000);
  });
  expect(read).toHaveBeenCalledTimes(1);
  expect(readSession).toHaveBeenCalledTimes(1);
  hidden.mockReturnValue(false);
  await act(async () => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
  expect(read).toHaveBeenCalledTimes(2);
  expect(readSession).toHaveBeenCalledTimes(2);
  view.unmount();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(3000);
  });
  expect(readSession).toHaveBeenCalledTimes(2);
});
