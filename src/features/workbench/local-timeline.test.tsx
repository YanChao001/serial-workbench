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
import type { SessionMetrics, StreamItem } from "@serial-workbench/contracts";
import { LOCALES } from "@/i18n/registry";
import { createTranslator } from "@/i18n/translate";
import type { HostContextValue, HostState } from "@/providers/host-context";
import { I18nContext } from "@/providers/i18n-context";
import { device } from "./device-library.test-fixtures";
import { calibrate, withinClockBudget } from "./timeline-clock";
import {
  formatTimelineDuration,
  timelineTracks,
  type TimelineLane,
} from "./device-timeline-model";
import { LocalTimeline } from "./local-timeline";
import { session } from "./test-fixtures";

afterEach(cleanup);

const t = createTranslator(LOCALES.en.messages);
const port = session();
const descriptor = device(port.deviceId);
const name = "Local · " + descriptor.systemName;
const toggle = () => screen.getByRole("button", { name });
const localGroup = () => screen.queryByRole("group", { name });

function lane(hostId: string): TimelineLane {
  const source = {
    hostId,
    instanceEpoch: "1",
    sessionId: port.sessionId,
    sessionEpoch: port.sessionEpoch,
  };
  return {
    identity: JSON.stringify([source, "sub"]),
    source,
    label: descriptor.systemName,
    unavailable: false,
    trimmed: false,
    items: [0, 1].map((index): StreamItem => ({
      kind: "source",
      event: {
        ...source,
        kind: "rx",
        eventSeq: String(index + 1),
        configurationRevision: "1",
        time: {
          clockId: "clock-1",
          sourceMonoNs: String(index * 10_000_000),
          receivedWallTime: "2026-11-10T11:22:33Z",
          precision: {
            source: "host_read",
            resolutionNs: "1000000",
            syncMethod: "host_suspend_inclusive_quantized",
          },
        },
        payload: {
          byteStart: String(index),
          byteEnd: String(index + 1),
          bytesBase64: "AA==",
        },
      },
    })),
  };
}

function snapshot(observedMonoNs: string): SessionMetrics {
  return {
    sessionId: port.sessionId,
    sessionEpoch: port.sessionEpoch,
    instanceEpoch: "1",
    observedAt: "2026-11-10T11:22:33Z",
    observedMonoNs,
    connectionDurationMs: "10",
    rxBytes: "2",
    txAcceptedBytes: "0",
    txUnknownBytes: "0",
    rxReadErrors: "0",
    txWriteErrors: "0",
    rxBytesPerSecond: "2",
    txAcceptedBytesPerSecond: "0",
    rateWindowMs: "1000",
    rateResolutionMs: "100",
    frameCountsAvailable: false,
  };
}

function setup() {
  const sessionMetrics = vi
    .fn<HostContextValue["sessionMetrics"]>()
    .mockResolvedValueOnce(snapshot("11000000"))
    .mockResolvedValueOnce(snapshot("13000000"));
  const remoteMetrics = vi
    .fn<HostContextValue["sessionMetrics"]>()
    .mockResolvedValue(snapshot("12000000"));
  const release = vi.fn();
  const watchSession = vi.fn<HostContextValue["watchSession"]>(() => release);
  const attachment = { hostId: descriptor.hostId, instanceEpoch: "1" };
  const lanes = [lane("remote")];
  const state: HostState = {
    status: "ready",
    error: null,
    devices: [descriptor],
    devicesStale: false,
    catalog: [],
    sessions: [port],
    operations: [],
    operationSummaries: [],
    operationSummariesReady: true,
    streams: new Map([
      [
        port.sessionId,
        {
          sourceSubscriptionId: "sub",
          sourceItems: lane(attachment.hostId).items,
          items: [],
          error: null,
          trimmed: false,
        },
      ],
    ]),
  };
  const local = {
    attachment,
    state,
    watchSession,
    sessionMetrics,
    generation: "1",
  };
  const panel = (current?: typeof local, remoteLanes = lanes) => (
    <I18nContext.Provider value={{ language: "en", t }}>
      <LocalTimeline
        local={current}
        lanes={remoteLanes}
        remoteMetrics={remoteMetrics}
      />
    </I18nContext.Provider>
  );
  return {
    ...render(panel(local)),
    panel,
    local,
    watchSession,
    release,
    remoteMetrics,
  };
}

it.each(["disconnect", "generation"])(
  "keeps the remote pin and keyboard focus across a local %s",
  (change) => {
    const { local, panel, rerender, release, watchSession } = setup();
    fireEvent.click(toggle());
    const cursor = within(
      screen.getByRole("group", { name: descriptor.systemName }),
    ).getByRole("slider");
    cursor.focus();
    fireEvent.keyDown(cursor, { key: "Home" });
    expect(cursor).toHaveAttribute("aria-valuenow", "0");
    rerender(
      panel(
        change === "disconnect" ? undefined : { ...local, generation: "2" },
      ),
    );
    expect(release).toHaveBeenCalledTimes(1);
    expect(localGroup()).toBeNull();
    expect(screen.getByRole("slider")).toHaveAttribute("aria-valuenow", "0");
    expect(cursor).toHaveFocus();
    rerender(panel({ ...local, generation: "3" }));
    expect(cursor).toHaveFocus();
    expect(watchSession).toHaveBeenCalledTimes(1);
  },
);

it("preserves the local pin and focus only across a remote read renewal", async () => {
  const { local, rerender, panel, release, watchSession } = setup();
  fireEvent.click(toggle());
  fireEvent.click(screen.getByRole("button", { name: "Calibrate clocks" }));
  await screen.findByRole("button", { name: "Clear calibration" });
  const cursor = within(screen.getByRole("group", { name })).getByRole(
    "slider",
  );
  cursor.focus();
  fireEvent.keyDown(cursor, { key: "Home" });
  const remote = lane("remote");
  for (const sub of [undefined, "new-sub"]) {
    rerender(
      panel(local, [
        {
          ...remote,
          identity: JSON.stringify([remote.source, sub]),
          unavailable: !sub,
          items: sub ? remote.items : [],
        },
      ]),
    );
    expect(cursor).toHaveFocus();
    expect(cursor).toHaveAttribute("aria-valuenow", "0");
    expect(toggle()).toHaveAttribute("aria-pressed", "true");
    expect(release).not.toHaveBeenCalled();
    expect(
      screen.queryByRole("button", { name: "Clear calibration" }),
    ).toBeNull();
  }
  expect(screen.getByText("No matching RX")).toBeVisible();
  expect(watchSession).toHaveBeenCalledTimes(1);
  const source = { ...remote.source!, sessionEpoch: "2" };
  rerender(
    panel(local, [
      {
        ...remote,
        source,
        identity: JSON.stringify([source, "sub"]),
        items: [],
      },
    ]),
  );
  expect(release).toHaveBeenCalledOnce();
  expect(localGroup()).toBeNull();
  expect(watchSession).toHaveBeenCalledTimes(1);
});

it("requires a fresh press to watch after the local owner changes", () => {
  const { local, panel, rerender, release, watchSession } = setup();
  fireEvent.click(toggle());
  const old = toggle();
  old.focus();
  fireEvent.pointerDown(old, { button: 0 });
  rerender(panel({ ...local, generation: "2" }));
  fireEvent.pointerUp(old);
  fireEvent.click(old);
  expect(release).toHaveBeenCalledOnce();
  expect(watchSession).toHaveBeenCalledTimes(1);
  expect(toggle()).toHaveAttribute("aria-pressed", "false");
  expect(screen.getByRole("button", { name: "Follow latest" })).toHaveFocus();
  fireEvent.click(toggle());
  expect(watchSession).toHaveBeenCalledTimes(2);
});

it("reports a pressed RX that left the window instead of pinning its replacement", () => {
  const { local, rerender, panel } = setup();
  const remote = lane("remote");
  rerender(panel(local, [{ ...remote, items: remote.items.slice(0, 1) }]));
  const button = screen.getByRole("button", { name: t("timeline.pin") });
  button.focus();
  fireEvent.keyDown(button, { key: " " });
  rerender(
    panel(local, [{ ...remote, items: remote.items.slice(1), trimmed: true }]),
  );
  fireEvent.keyUp(button, { key: " " });
  fireEvent.click(button);
  expect(screen.getByText(t("timeline.expired"))).toBeVisible();
  expect(button).toHaveFocus();
  const follow = screen.getByRole("button", { name: "Follow latest" });
  fireEvent.click(follow);
  expect(screen.getByRole("slider")).toHaveAttribute(
    "aria-valuetext",
    "Event 2",
  );
  expect(screen.queryByText(t("timeline.expired"))).toBeNull();
});

it("returns focus to Follow when a pinned remote subscription is replaced", () => {
  const { local, rerender, panel } = setup();
  const remote = lane("remote");
  const cursor = screen.getByRole("slider");
  cursor.focus();
  fireEvent.keyDown(cursor, { key: "Home" });
  rerender(
    panel(local, [
      { ...remote, identity: JSON.stringify([remote.source, "sub-2"]) },
    ]),
  );
  const follow = screen.getByRole("button", { name: "Follow latest" });
  expect(follow).toHaveFocus();
  expect(follow).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("slider")).toHaveAttribute("aria-valuenow", "1");
});

it("can resume following while a pinned lane has no retained RX", () => {
  const { panel, local, rerender } = setup();
  fireEvent.keyDown(screen.getByRole("slider"), { key: "Home" });
  const remote = lane("remote");
  rerender(panel(local, [{ ...remote, items: [], trimmed: true }]));
  expect(screen.getByText(t("timeline.expired"))).toBeVisible();
  const follow = screen.getByRole("button", { name: t("timeline.follow") });
  expect(follow).toBeEnabled();
  fireEvent.click(follow);
  expect(screen.queryByText(t("timeline.expired"))).toBeNull();
  rerender(panel(local, [remote]));
  expect(screen.getByRole("slider")).toHaveAttribute("aria-valuenow", "1");
});
it("cycles only through real RX records after distinct gaps and never crosses an expired clock segment", () => {
  const { local, panel, rerender } = setup();
  const remote = lane("remote");
  const gap = (id: number): StreamItem => ({
    kind: "reader_gap",
    gap: {
      ...remote.source!,
      reason: "network_loss",
      missingEventRange: { start: String(id), end: String(id + 1) },
      missingByteRanges: [],
    },
  });
  const rx = (index: number, eventSeq: string): StreamItem => {
    const item = remote.items[index];
    if (item?.kind !== "source" || item.event.kind !== "rx")
      throw new Error("Missing RX fixture");
    return { ...item, event: { ...item.event, eventSeq } };
  };
  const records = [gap(1), gap(2), rx(0, "3"), gap(4), rx(1, "5"), gap(6)];
  rerender(panel(local, [{ ...remote, items: records.slice(0, 3) }]));
  fireEvent.click(screen.getByRole("button", { name: /Pin.*3/ }));
  const unpin = screen.getByRole("button", { name: /Unpin.*3/ });
  unpin.focus();
  fireEvent.keyDown(unpin, { key: " " });
  rerender(panel(local, [{ ...remote, items: records }]));
  expect(unpin).toHaveAccessibleName("Next gap · Pin event 5");
  fireEvent.keyUp(unpin, { key: " " });
  fireEvent.click(unpin, { detail: 0 });
  expect(screen.getByRole("button", { name: "Follow latest" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  expect(unpin).toHaveFocus();
  const cursor = screen.getByRole("slider");
  fireEvent.click(
    screen.getByRole("button", { name: "Next gap · Pin event 3" }),
  );
  expect(cursor).toHaveAttribute("aria-valuenow", "0");
  fireEvent.click(
    screen.getByRole("button", { name: "Next gap · Pin event 5" }),
  );
  expect(cursor).toHaveAttribute("aria-valuenow", "1");
  expect(screen.getByText(t("timeline.waitAfterGap"))).toBeVisible();
  const [reset] = timelineTracks([
    { ...remote, items: [...records, rx(0, "7")] },
  ]);
  expect(reset?.gapStarts).toEqual([]);
  expect(reset?.waitingAfterGap).toBe(false);
});
it("watches local RX only by request and keeps identical device, session and clock names separate", () => {
  const { watchSession, release, unmount } = setup();
  expect(watchSession).not.toHaveBeenCalled();
  expect(toggle()).toHaveAttribute("aria-pressed", "false");
  expect(localGroup()).toBeNull();
  fireEvent.click(toggle());
  expect(toggle()).toHaveAttribute("aria-pressed", "true");
  expect(watchSession).toHaveBeenCalledWith(
    port.sessionId,
    expect.any(Function),
    port.sessionEpoch,
  );
  const remote = screen.getByRole("group", { name: descriptor.systemName });
  const cursor = within(remote).getByRole("slider");
  fireEvent.keyDown(cursor, { key: "Home" });
  expect(cursor).toHaveAttribute("aria-valuenow", "0");
  expect(
    within(screen.getByRole("group", { name })).getByText("No matching RX"),
  ).toBeVisible();
  fireEvent.click(toggle());
  expect(localGroup()).toBeNull();
  expect(release).toHaveBeenCalledTimes(1);
  fireEvent.click(toggle());
  expect(watchSession).toHaveBeenCalledTimes(2);
  unmount();
  expect(release).toHaveBeenCalledTimes(2);
});

it.each(["session", "connection", "disconnect"])(
  "drops the selection on %s change without resubscribing",
  (change) => {
    const { rerender, panel, local, release, watchSession } = setup();
    fireEvent.click(toggle());
    expect(localGroup()).toBeVisible();
    if (change === "disconnect") {
      rerender(panel());
      expect(localGroup()).toBeNull();
      rerender(panel(local));
    } else if (change === "connection") {
      rerender(panel({ ...local, generation: "2" }));
    } else {
      rerender(
        panel({
          ...local,
          state: { ...local.state, sessions: [{ ...port, sessionEpoch: "2" }] },
        }),
      );
    }
    expect(release).toHaveBeenCalledTimes(1);
    expect(localGroup()).toBeNull();
    expect(toggle()).toHaveAttribute("aria-pressed", "false");
    expect(watchSession).toHaveBeenCalledTimes(1);
  },
);

it("restores a visible track when the last selected local lane is removed", () => {
  const { release } = setup();
  fireEvent.click(toggle());
  const remote = screen.getByRole("button", {
    name: descriptor.systemName,
  });
  fireEvent.click(remote);
  expect(remote).toHaveAttribute("aria-pressed", "false");
  fireEvent.click(
    within(localGroup()!).getByRole("button", { name: "Pin record" }),
  );
  fireEvent.click(toggle());
  expect(release).toHaveBeenCalledTimes(1);
  expect(remote).toHaveAttribute("aria-pressed", "true");
  expect(remote).toBeDisabled();
  expect(screen.getByRole("button", { name: "Follow latest" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  expect(
    screen.getByRole("group", { name: descriptor.systemName }),
  ).toBeVisible();
});

it("keeps exact signed timing even beyond safe integer precision", () => {
  expect(formatTimelineDuration(0n)).toBe("0 ns");
  expect(formatTimelineDuration(-2000000000n)).toBe("-2 s");
  expect(formatTimelineDuration(9007199254740993000000n)).toBe(
    "9007199254740993 ms",
  );
  expect(formatTimelineDuration(-2500_000n)).toBe("-2500 µs");
  expect(formatTimelineDuration(9007199254740993n)).toBe("9007199254740993 ns");
});

it("aborts a pending calibration on read renewal without restarting the local watch", async () => {
  const { local, rerender, panel, remoteMetrics, watchSession, release } =
    setup();
  let finish!: (sample: SessionMetrics) => void;
  remoteMetrics.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  fireEvent.click(toggle());
  fireEvent.click(screen.getByRole("button", { name: "Calibrate clocks" }));
  await waitFor(() => expect(remoteMetrics).toHaveBeenCalledOnce());
  const remote = lane("remote");
  rerender(
    panel(local, [
      { ...remote, identity: JSON.stringify([remote.source, "sub-2"]) },
    ]),
  );
  expect(remoteMetrics.mock.calls[0]?.[1]?.aborted).toBe(true);
  await act(async () => finish(snapshot("12000000")));
  expect(
    screen.getByRole("button", { name: "Calibrate clocks" }),
  ).toBeEnabled();
  expect(watchSession).toHaveBeenCalledOnce();
  expect(release).not.toHaveBeenCalled();
});

it("cancels a pending estimate without discarding the other session's pin", async () => {
  const { remoteMetrics, release } = setup();
  let finish!: (value: SessionMetrics) => void;
  remoteMetrics.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const remote = screen.getByRole("group", { name: descriptor.systemName });
  fireEvent.keyDown(within(remote).getByRole("slider"), { key: "Home" });
  fireEvent.click(toggle());
  fireEvent.click(screen.getByRole("button", { name: "Calibrate clocks" }));
  await waitFor(() => expect(remoteMetrics).toHaveBeenCalledTimes(1));
  const signal = remoteMetrics.mock.calls[0]?.[1];
  fireEvent.click(toggle());
  expect(signal?.aborted).toBe(true);
  expect(release).toHaveBeenCalledTimes(1);
  fireEvent.click(toggle());
  await act(async () => finish(snapshot("12000000")));
  expect(
    screen.getByRole("button", { name: "Calibrate clocks" }),
  ).toBeEnabled();
  expect(within(remote).getByRole("slider")).toHaveAttribute(
    "aria-valuenow",
    "0",
  );
  expect(within(remote).getByRole("button", { name: "Pinned" })).toBeVisible();
});

it("brackets a remote clock sample with local reads and links RX only until calibration is cleared", async () => {
  const { local, remoteMetrics } = setup();
  fireEvent.click(toggle());
  expect(local.sessionMetrics).not.toHaveBeenCalled();
  expect(remoteMetrics).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Calibrate clocks" }));
  const clear = await screen.findByRole("button", {
    name: "Clear calibration",
  });
  expect(
    local.sessionMetrics.mock.calls.map(([target]) => target.hostId),
  ).toEqual([descriptor.hostId, descriptor.hostId]);
  expect(remoteMetrics.mock.calls.map(([target]) => target.hostId)).toEqual([
    "remote",
  ]);
  const [before, after] = local.sessionMetrics.mock.invocationCallOrder;
  expect(remoteMetrics.mock.invocationCallOrder[0]).toBeGreaterThan(before!);
  expect(remoteMetrics.mock.invocationCallOrder[0]).toBeLessThan(after!);
  const remote = screen.getByRole("group", { name: descriptor.systemName });
  fireEvent.keyDown(within(remote).getByRole("slider"), { key: "Home" });
  const localPane = within(screen.getByRole("group", { name }));
  expect(localPane.getByRole("slider")).toHaveAttribute("aria-valuenow", "0");
  expect(localPane.queryByText("No matching RX")).toBeNull();
  fireEvent.click(clear);
  expect(
    within(screen.getByRole("group", { name })).getByText("No matching RX"),
  ).toBeVisible();
});

it("ignores a pending clock reply after the local Host disconnects and reattaches", async () => {
  const { local, remoteMetrics, panel, rerender } = setup();
  let finish!: (result: SessionMetrics) => void;
  remoteMetrics.mockImplementationOnce(
    () =>
      new Promise<SessionMetrics>((resolve) => {
        finish = resolve;
      }),
  );
  fireEvent.click(toggle());
  fireEvent.click(screen.getByRole("button", { name: "Calibrate clocks" }));
  await waitFor(() => expect(remoteMetrics).toHaveBeenCalledTimes(1));
  rerender(panel());
  rerender(panel({ ...local, generation: "2" }));
  fireEvent.click(toggle());
  await act(async () => {
    finish(snapshot("12000000"));
  });
  expect(
    screen.queryByRole("button", { name: "Clear calibration" }),
  ).toBeNull();
  const remote = screen.getByRole("group", { name: descriptor.systemName });
  fireEvent.keyDown(within(remote).getByRole("slider"), { key: "Home" });
  expect(
    within(screen.getByRole("group", { name })).getByText("No matching RX"),
  ).toBeVisible();
});

it.each([10000000n, -10000000n])(
  "projects signed local minus remote offset %s without mutating source timestamps",
  async (offset) => {
    const base = 9007199254740999n;
    const { local, remoteMetrics } = setup();
    const a = { ...lane("here"), metrics: local.sessionMetrics };
    const b = { ...lane("there"), metrics: remoteMetrics };
    local.sessionMetrics
      .mockReset()
      .mockResolvedValueOnce(snapshot(String(base)))
      .mockResolvedValueOnce(snapshot(String(base + 3n)));
    remoteMetrics.mockResolvedValue(snapshot(String(base + 1n - offset)));
    const alignment = await calibrate(a, b, new AbortController().signal);
    expect(alignment.offset).toBe(offset);
    expect(alignment.error).toBe(1000002n);
    const [left, right] = timelineTracks([a, b], {
      ...alignment,
      center: 12000000n,
    });
    expect(left!.axis).toEqual(right!.axis);
    expect(right!.samples[0]?.time).toBe(offset);
    expect(right!.samples[0]?.event.time.sourceMonoNs).toBe("0");
    const [stale] = timelineTracks([a], alignment);
    expect(stale!.calibrated).toBe(false);
    expect(stale!.samples).toHaveLength(2);
    expect(withinClockBudget(-99000000n, alignment.error)).toBe(false);
    expect(withinClockBudget(98000000n, alignment.error)).toBe(true);
  },
);

it("expires the estimate without jumping the pinned cursor", async () => {
  vi.useFakeTimers();
  try {
    setup();
    fireEvent.click(toggle());
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Calibrate clocks" }));
    });
    expect(
      screen.getByRole("button", { name: "Clear calibration" }),
    ).toBeVisible();
    const remote = screen.getByRole("group", { name: descriptor.systemName });
    fireEvent.keyDown(within(remote).getByRole("slider"), { key: "Home" });
    act(() => vi.advanceTimersByTime(30000));
    expect(within(remote).getByRole("slider")).toHaveAttribute(
      "aria-valuenow",
      "0",
    );
    expect(
      within(screen.getByRole("group", { name })).getByText("No matching RX"),
    ).toBeVisible();
  } finally {
    vi.useRealTimers();
  }
});

it.each(["uncertain", "regression", "stale"])(
  "rejects %s observations",
  async (reason) => {
    const { local, remoteMetrics } = setup();
    local.sessionMetrics
      .mockReset()
      .mockResolvedValueOnce(snapshot("11000000"))
      .mockResolvedValueOnce(
        snapshot(
          reason === "uncertain"
            ? "209000000"
            : reason === "regression"
              ? "10000000"
              : "13000000",
        ),
      );
    if (reason === "stale")
      remoteMetrics.mockResolvedValue({
        ...snapshot("12000000"),
        sessionEpoch: "99",
      });
    await expect(
      calibrate(
        { ...lane("here"), metrics: local.sessionMetrics },
        { ...lane("there"), metrics: remoteMetrics },
        new AbortController().signal,
      ),
    ).rejects.toThrow();
  },
);
