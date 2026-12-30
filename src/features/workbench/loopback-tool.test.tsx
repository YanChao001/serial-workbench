import { createHash, webcrypto } from "node:crypto";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { Operation } from "@serial-workbench/contracts";
import { en } from "@/i18n/en";
import { saveTextExport } from "@/lib/tauri";
import { createTranslator } from "@/i18n/translate";
import { I18nContext } from "@/providers/i18n-context";
import { seriesLatency, seriesMemory } from "./loopback-series";
import { loopbackAction, LoopbackTool } from "./loopback-tool";
import { operation } from "./test-fixtures";

vi.mock("@/lib/tauri", () => ({
  saveTextExport: vi.fn(),
  isTauri: () => false,
}));

const queued: Operation = {
  ...operation(),
  target: {
    hostId: "host",
    kind: "session",
    id: "session",
    sessionId: "session",
    sessionEpoch: "1",
  },
  actionId: loopbackAction,
  state: "queued",
};
const fileRef = {
  hostId: "host",
  kind: "plugin_result",
  id: queued.operationId,
  revision: "1",
};
const completed: Operation = {
  ...queued,
  state: "succeeded",
  revision: "2",
  result: { kind: "reference", value: { resultRef: fileRef } },
};

function setup(
  includeMeasurements = true,
  runTag = "ab1234567890cdef",
  operationId = queued.operationId,
  report?: Record<string, unknown>,
) {
  vi.stubGlobal("crypto", webcrypto);
  const bytes = Buffer.from(
    JSON.stringify({
      outcome: "completed",
      source: "virtual_echo",
      seed: 1,
      runTag,
      frameBytes: 64,
      requestedFrames: 1,
      comparedFrames: 1,
      sentBytes: 64,
      comparedBits: 384,
      bitErrors: 4,
      bitErrorRate: 4 / 384,
      throughputBytesPerSecond: 12800,
      latencyNs: { mean: 5000000 },
      frames: [
        {
          sequence: 1,
          outcome: "compared",
          operationId: "tx",
          receivedBytes: 64,
          ...(includeMeasurements
            ? { bitErrors: 4, comparedBits: 384, latencyNs: 5000000 }
            : {}),
        },
      ],
      ...report,
    }),
  );
  const ref = { ...fileRef, id: operationId };
  const access = {
    metrics: vi
      .fn<(signal: AbortSignal) => Promise<{ rssBytes: string }>>()
      .mockResolvedValue({ rssBytes: "1000000" }),
    target: queued.target,
    origin: {
      hostId: "host",
      instanceEpoch: "17",
      sessionId: "session",
      sessionEpoch: "1",
      configurationRevision: "23",
    },
    source: "virtual_echo" as const,
    port: "echo",
    prepare: async () => ({
      actionId: loopbackAction,
      target: queued.target,
      executionMode: "independent" as const,
      params: {},
    }),
    invoke: vi.fn(async (): Promise<Operation> => ({ ...queued, operationId })),
    cancel: vi.fn(async () => {}),
    waitForOperation: vi.fn(async (): Promise<Operation> => ({
      ...completed,
      operationId,
      result: { kind: "reference", value: { resultRef: ref } },
    })),
    readFile: vi.fn(async () => ({
      fileRef: ref,
      offset: "0",
      nextOffset: String(bytes.length),
      totalBytes: String(bytes.length),
      atEnd: true,
      bytesBase64: bytes.toString("base64"),
      fingerprint: createHash("sha256").update(bytes).digest("hex"),
    })),
  };
  const view = (
    operations: Operation[],
    source: "virtual_echo" | "serial_loopback" | "unavailable" = "virtual_echo",
  ) => (
    <I18nContext.Provider value={{ language: "en", t: createTranslator(en) }}>
      <LoopbackTool
        access={
          source === "unavailable"
            ? undefined
            : source === "virtual_echo"
              ? access
              : { ...access, source }
        }
        operations={operations}
      />
    </I18nContext.Provider>
  );
  return { access, view };
}

afterEach(() => {
  cleanup();
  vi.mocked(saveTextExport).mockReset();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const start = () => screen.getByRole("button", { name: en["loopback.start"] });

it("keeps the original run settings and attributes bit flips to the compared frame", async () => {
  const { view } = setup();
  render(view([completed]));
  await screen.findByText(en["loopback.outcome.completed"]);
  fireEvent.change(screen.getByLabelText(en["loopback.field.seed"]), {
    target: { value: "42" },
  });
  expect(
    screen.getByText("Run ab1234567890cdef · Seed 1 · 64 B per frame"),
  ).toBeInTheDocument();
  fireEvent.click(screen.getByText(en["loopback.details"]));
  expect(
    screen.getByText("Errors / compared bits 4 / 384 · Round-trip 5 ms"),
  ).toBeVisible();
});

it("keeps the summary without inferring per-frame measurements from it", async () => {
  const { view } = setup(false);
  render(view([completed]));
  await screen.findByText(en["loopback.outcome.completed"]);
  fireEvent.click(screen.getByText(en["loopback.details"]));
  expect(screen.getByText("4 / 384")).toBeVisible();
  expect(screen.queryByText(/Round-trip .* ms/)).not.toBeInTheDocument();
});

it("retains the last report when a new test is refused before admission", async () => {
  const { access, view } = setup();
  access.invoke.mockRejectedValueOnce({ code: "PERMISSION_DENIED" });
  render(view([completed]));
  await screen.findByText(en["loopback.outcome.completed"]);
  fireEvent.click(start());
  await screen.findByText(en["nativeError.permissionDenied"]);
  expect(
    screen.getByText(en["loopback.outcome.completed"]),
  ).toBeInTheDocument();
  expect(access.readFile).toHaveBeenCalledTimes(1);
});

it("does not revert to queued when the completed operation leaves the activity list", async () => {
  const { view } = setup();
  const { rerender } = render(view([]));
  fireEvent.click(start());
  await screen.findByText(en["loopback.outcome.completed"]);
  rerender(view([completed]));
  rerender(view([]));
  expect(start()).toBeEnabled();
  const stop = screen.getByRole("button", { name: en["loopback.stop"] });
  expect(stop).toHaveAttribute("aria-disabled", "true");
  expect(stop.tabIndex).toBe(-1);
  expect(
    screen.getByText(en["loopback.outcome.completed"]),
  ).toBeInTheDocument();
});

it("settles a cancelled test without reading a report", async () => {
  const { access, view } = setup();
  access.waitForOperation.mockResolvedValueOnce({
    ...queued,
    state: "cancelled",
  });
  render(view([]));
  fireEvent.click(start());
  await screen.findByText(en["loopback.cancelled"]);
  expect(access.readFile).not.toHaveBeenCalled();
  expect(start()).toBeEnabled();
});

function pendingReply<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((accept) => {
    resolve = accept;
  });
  return { promise, resolve };
}

function configureSeries() {
  fireEvent.change(screen.getByLabelText(en["loopback.field.count"]), {
    target: { value: "1" },
  });
  fireEvent.change(screen.getByLabelText(en["loopback.rounds"]), {
    target: { value: "3" },
  });
}

function seriesSetup(
  count = 3,
  reports: Record<number, Record<string, unknown>> = {},
) {
  const { access, view } = setup();
  for (let index = 1; index <= count; index++) {
    const round = setup(
      true,
      String(index).padStart(16, "0"),
      "round-" + index,
      reports[index],
    ).access;
    access.invoke.mockImplementationOnce(round.invoke);
    access.waitForOperation.mockImplementationOnce(round.waitForOperation);
    access.readFile.mockImplementationOnce(round.readFile);
  }
  const screenView = render(view([]));
  configureSeries();
  if (count !== 3)
    fireEvent.change(screen.getByLabelText(en["loopback.rounds"]), {
      target: { value: String(count) },
    });
  return { ...screenView, access };
}

const intervalLabel = { name: "Round interval (s)" };

function interrupted(outcome: string, receivedBytes: number) {
  return {
    outcome,
    sentBytes: outcome === "transmit_unconfirmed" ? 0 : 64,
    comparedFrames: 0,
    comparedBits: 0,
    bitErrors: 0,
    bitErrorRate: null,
    throughputBytesPerSecond: null,
    latencyNs: null,
    frames: [{ sequence: 1, outcome, operationId: "tx", receivedBytes }],
  };
}

async function runAndExportSeries() {
  fireEvent.click(start());
  return exportSeries();
}

async function exportSeries() {
  const save = vi.mocked(saveTextExport).mockResolvedValueOnce(null);
  const button = await screen.findByRole("button", {
    name: en["loopback.exportRounds"],
  });
  await act(async () => {
    fireEvent.click(button);
  });
  expect(save).toHaveBeenCalledOnce();
  const report: unknown = JSON.parse(save.mock.calls[0]![1]);
  return report;
}

it("uses measured nearest ranks and keeps the earliest maximum across rounds", () => {
  const rows = Array.from({ length: 10 }, (_, round) => ({
    frameLatencyNs: Array.from(
      { length: 10 },
      (_, frame) => round * 10 + frame,
    ),
  }));
  expect(seriesLatency(rows)).toEqual({
    frames: 100,
    samples: 100,
    p50Ns: 49,
    p95Ns: 94,
    p99Ns: 98,
    peak: { round: 10, sequence: 10, ns: 99 },
  });
  expect(
    seriesLatency([{ frameLatencyNs: [null, 0] }, { frameLatencyNs: [0] }]),
  ).toEqual({
    frames: 3,
    samples: 2,
    p50Ns: 0,
    p95Ns: 0,
    p99Ns: 0,
    peak: { round: 1, sequence: 2, ns: 0 },
  });
  expect(seriesLatency([{ frameLatencyNs: [null] }])).toBeNull();
});

it("locates the first bad frame using its one-based sequence", async () => {
  const report = {
    requestedFrames: 3,
    comparedFrames: 3,
    sentBytes: 192,
    comparedBits: 1152,
    bitErrors: 4,
    bitErrorRate: 4 / 1152,
    frames: [0, 3, 1].map((bitErrors, index) => ({
      sequence: index + 1,
      outcome: "compared",
      operationId: "tx-" + index,
      receivedBytes: 64,
      bitErrors,
      comparedBits: 384,
      latencyNs: [5000000, 7000000, 3000000][index],
    })),
  };
  seriesSetup(3, {
    1: report,
    2: { ...report, latencyNs: null },
    3: {
      ...report,
      frames: report.frames.map((frame, index) =>
        index === 1 ? { ...frame, latencyNs: undefined } : frame,
      ),
    },
  });
  fireEvent.change(screen.getByLabelText(en["loopback.field.count"]), {
    target: { value: "3" },
  });
  expect(await runAndExportSeries()).toMatchObject({
    totals: {
      latency: {
        frames: 9,
        samples: 5,
        p50Ns: 5000000,
        p95Ns: 7000000,
        p99Ns: 7000000,
        peak: { round: 1, sequence: 2, ns: 7000000 },
      },
      bitErrors: 12,
      errorRounds: 3,
      firstErrorRound: 1,
      firstErrorSequence: 2,
    },
    rounds: [
      {
        firstErrorSequence: 2,
        roundTripVariation: { pairs: 2, meanAbsoluteDeltaMs: 3 },
      },
      { firstErrorSequence: 2, roundTripVariation: null },
      { firstErrorSequence: null, roundTripVariation: null },
    ],
  });
});

it("keeps the first affected round when only later rounds have frame measurements", async () => {
  seriesSetup(3, {
    1: {
      frames: [
        {
          sequence: 1,
          outcome: "compared",
          operationId: "tx",
          receivedBytes: 64,
        },
      ],
    },
  });
  expect(await runAndExportSeries()).toMatchObject({
    totals: { errorRounds: 3, firstErrorRound: 1, firstErrorSequence: null },
    rounds: [
      { firstErrorSequence: null },
      { firstErrorSequence: 1 },
      { firstErrorSequence: 1 },
    ],
  });
  expect(
    screen.getByText(
      "Affected rounds 3 · First bit error in round 1 · Frame unknown",
    ),
  ).toBeVisible();
});

it.each([
  { outcome: "response_timeout", received: 0, missing: 64, confirmed: 1 },
  { outcome: "response_timeout", received: 64, missing: 0, confirmed: 1 },
  { outcome: "transmit_unconfirmed", received: 0, missing: null, confirmed: 0 },
])(
  "exports a first-round $outcome with $received bytes without inventing loss",
  async ({ outcome, received, missing, confirmed }) => {
    const { access } = seriesSetup(3, { 1: interrupted(outcome, received) });
    expect(await runAndExportSeries()).toMatchObject({
      schemaVersion: 1,
      origin: {
        hostId: "host",
        instanceEpoch: "17",
        sessionId: "session",
        sessionEpoch: "1",
        configurationRevision: "23",
      },
      complete: false,
      plannedRounds: 3,
      completedRounds: 0,
      frameCounts: {
        planned: 3,
        confirmed,
        compared: 0,
        uncompared: confirmed,
        unconfirmed: 1 - confirmed,
        unreported: 2,
      },
      rounds: [],
      totals: {
        sentBytes: 0,
        comparedBits: 0,
        bitErrors: 0,
        errorRounds: 0,
        firstErrorRound: null,
        firstErrorSequence: null,
      },
      interruptedRound: {
        operationId: "round-1",
        runTag: "0000000000000001",
        elapsedMs: expect.any(Number),
        outcome,
        confirmedFrames: confirmed,
        comparedFrames: 0,
        missingBytes: missing,
      },
    });
    expect(access.invoke).toHaveBeenCalledOnce();
  },
);

it("stops on a short echo and keeps it separate from the completed rounds", async () => {
  const { access } = seriesSetup(3, { 2: interrupted("missing_bytes", 41) });
  expect(await runAndExportSeries()).toMatchObject({
    complete: false,
    completedRounds: 1,
    totals: { sentBytes: 64, comparedBits: 384, bitErrors: 4 },
    rounds: [{ operationId: "round-1" }],
    stopReason: "round_interrupted",
    interruptedRound: {
      operationId: "round-2",
      runTag: "0000000000000002",
      outcome: "missing_bytes",
      confirmedFrames: 1,
      comparedFrames: 0,
      missingBytes: 23,
    },
  });
  expect(access.invoke).toHaveBeenCalledTimes(2);
});

it.each([{ sentBytes: 63 }, { comparedFrames: 1 }, { comparedBits: 384 }])(
  "rejects inconsistent interruption counters %o before export",
  async (invalid) => {
    const { access } = seriesSetup(3, {
      1: { ...interrupted("missing_bytes", 41), ...invalid },
    });
    fireEvent.click(start());
    await waitFor(() => expect(start()).toBeEnabled());
    expect(access.readFile).toHaveBeenCalledOnce();
    expect(access.invoke).toHaveBeenCalledOnce();
    expect(
      screen.queryByRole("button", { name: en["loopback.exportRounds"] }),
    ).toBeNull();
  },
);

it("only offers whole-second intervals for multiple Virtual Echo rounds", () => {
  const { view } = setup();
  const { unmount } = render(view([]));
  const interval = () => screen.queryByRole("spinbutton", intervalLabel);
  expect(interval()).toBeNull();
  configureSeries();
  const input = screen.getByRole("spinbutton", intervalLabel);
  expect(input).toHaveValue(0);
  for (const value of ["", "-1", "1.5", "3601"]) {
    fireEvent.change(input, { target: { value } });
    expect(start()).toBeDisabled();
  }
  fireEvent.change(input, { target: { value: "3600" } });
  expect(start()).toBeEnabled();
  fireEvent.change(input, { target: { value: "3601" } });
  fireEvent.change(screen.getByLabelText(en["loopback.rounds"]), {
    target: { value: "1" },
  });
  expect(interval()).toBeNull();
  expect(start()).toBeEnabled();
  unmount();
  render(view([], "serial_loopback"));
  expect(interval()).toBeNull();
});

async function startSpacedSeries(count = 3, seconds = 2) {
  vi.useFakeTimers();
  const { access, unmount } = seriesSetup(count);
  const prepare = vi.spyOn(access, "prepare");
  fireEvent.change(screen.getByRole("spinbutton", intervalLabel), {
    target: { value: String(seconds) },
  });
  // Wait for the real file digest without advancing the simulated interval.
  const measured = Array.from({ length: count }, () => pendingReply<void>());
  for (const sample of measured)
    access.metrics.mockImplementationOnce(async () => {
      sample.resolve();
      return { rssBytes: "1000000" };
    });
  await act(async () => {
    fireEvent.click(start());
    await measured[0]!.promise;
  });
  expect(screen.getByText("Rounds completed 1 / " + count)).toBeVisible();
  return { access, prepare, measured, unmount };
}

it("exports a fixed set of verified rounds without delaying the next one", async () => {
  const { access, measured } = await startSpacedSeries();
  const pending = pendingReply<string | null>();
  const save = vi
    .mocked(saveTextExport)
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce("loopback-series.json");
  const snapshot = screen.getByRole("button", {
    name: en["loopback.exportSnapshot"],
  });
  fireEvent.click(snapshot);
  expect(save.mock.calls[0]![0]).toBe("loopback-snapshot-1.json");
  const file: unknown = JSON.parse(save.mock.calls[0]![1]);
  expect(file).toMatchObject({
    inProgress: true,
    complete: false,
    completedRounds: 1,
    plannedRounds: 3,
    totals: { sentBytes: 64, comparedBits: 384, bitErrors: 4 },
    rounds: [{ operationId: "round-1", rssBytes: "1000000" }],
  });
  expect(file).not.toHaveProperty("stopReason");
  await act(async () => {
    await vi.advanceTimersByTimeAsync(2000);
    await measured[1]!.promise;
  });
  expect(access.invoke).toHaveBeenCalledTimes(2);
  fireEvent.click(snapshot);
  expect(save).toHaveBeenCalledOnce();
  await act(async () => pending.resolve("loopback-snapshot-1.json"));
  const notice = "Snapshot download requested through round 1.";
  expect(screen.getByText(notice)).toBeVisible();
  await act(async () => {
    fireEvent.click(snapshot);
  });
  expect(save.mock.calls[1]![0]).toBe("loopback-snapshot-2.json");
  expect(screen.getByText(notice)).toBeVisible();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(2000);
    await measured[2]!.promise;
  });
  await act(async () => {
    fireEvent.click(
      screen.getByRole("button", { name: en["loopback.exportRounds"] }),
    );
  });
  expect(screen.queryByText(notice)).toBeNull();
  const final: unknown = JSON.parse(save.mock.calls[2]![1]);
  expect(final).toMatchObject({ complete: true, completedRounds: 3 });
  expect(final).not.toHaveProperty("inProgress");
  expect(access.invoke).toHaveBeenCalledTimes(3);
  expect(access.cancel).not.toHaveBeenCalled();
});

it("keeps the full 100-round series bounded across 99 simulated hours", async () => {
  const { access, measured } = await startSpacedSeries(100, 3600);
  expect(screen.getByRole("timer")).toHaveTextContent("01:00:00");
  expect(
    screen.getByText("Total wait 99:00:00, excluding test time."),
  ).toBeVisible();
  for (const sample of measured.slice(1)) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3600000);
      await sample.promise;
    });
  }
  expect(start()).toBeEnabled();
  expect(screen.queryByRole("timer")).toBeNull();
  expect(access.invoke).toHaveBeenCalledTimes(100);
  expect(screen.getByText(/Elapsed 99:00:00/)).toBeInTheDocument();
  expect(screen.getByText(/100\/100 rounds sampled/)).toBeVisible();
  expect(
    screen.getByText(/6400 B sent · 400 \/ 38400 bit errors/),
  ).toBeVisible();
});

it("pauses the remaining interval across repeated holds without preparing or duplicating a round", async () => {
  const { access, prepare, measured } = await startSpacedSeries(2, 2);
  const pause = () =>
    fireEvent.click(
      screen.getByRole("button", { name: en["loopback.pauseWait"] }),
    );
  const resume = () =>
    fireEvent.click(
      screen.getByRole("button", { name: en["loopback.resumeWait"] }),
    );
  await act(async () => vi.advanceTimersByTimeAsync(750));
  pause();
  await act(async () => vi.advanceTimersByTimeAsync(60_000));
  expect(screen.getByRole("timer")).toHaveTextContent("00:00:02");
  expect(screen.getByText("Countdown paused before round 2")).toBeVisible();
  expect(prepare).toHaveBeenCalledOnce();
  resume();
  await act(async () => vi.advanceTimersByTimeAsync(500));
  pause();
  await act(async () => vi.advanceTimersByTimeAsync(30_000));
  expect(screen.getByRole("timer")).toHaveTextContent("00:00:01");
  resume();
  screen.getByRole("button", { name: en["loopback.pauseWait"] }).focus();
  await act(async () => vi.advanceTimersByTimeAsync(749));
  expect(prepare).toHaveBeenCalledOnce();
  expect(access.invoke).toHaveBeenCalledOnce();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1);
    await measured[1]!.promise;
  });
  expect(prepare).toHaveBeenCalledTimes(2);
  expect(access.invoke).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole("timer")).toBeNull();
  expect(
    screen.getByRole("button", { name: en["loopback.stop"] }),
  ).toHaveFocus();
  expect(screen.getByText(/Elapsed 00:01:32/)).toBeInTheDocument();
});

it("waits before preparing each subsequent round and finishes without a final delay", async () => {
  const { access, prepare, measured } = await startSpacedSeries();
  for (const index of [1, 2]) {
    expect(screen.getByRole("timer")).toHaveTextContent("00:00:02");
    await act(async () => vi.advanceTimersByTimeAsync(1999));
    expect(screen.getByRole("timer")).toHaveTextContent("00:00:01");
    expect(prepare).toHaveBeenCalledTimes(index);
    expect(access.invoke).toHaveBeenCalledTimes(index);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
      await measured[index]!.promise;
    });
    expect(prepare).toHaveBeenCalledTimes(index + 1);
    expect(access.invoke).toHaveBeenCalledTimes(index + 1);
  }
  expect(screen.getByText("Rounds completed 3 / 3")).toBeVisible();
  expect(start()).toBeEnabled();
});

it.each(["stop", "unmount", "stop paused", "unmount paused"])(
  "does not resume a waiting series after %s",
  async (action) => {
    const { access, prepare, unmount } = await startSpacedSeries();
    await act(async () => vi.advanceTimersByTimeAsync(1000));
    if (action.endsWith("paused"))
      fireEvent.click(
        screen.getByRole("button", { name: en["loopback.pauseWait"] }),
      );
    if (action.startsWith("stop")) {
      fireEvent.click(
        screen.getByRole("button", { name: en["loopback.stop"] }),
      );
      await act(async () => vi.advanceTimersByTimeAsync(0));
      expect(start()).toBeEnabled();
      expect(screen.getByText(en["loopback.seriesEnded"])).toBeVisible();
    } else {
      unmount();
    }
    expect(screen.queryByRole("timer")).toBeNull();
    await act(async () => vi.advanceTimersByTimeAsync(5000));
    expect(prepare).toHaveBeenCalledOnce();
    expect(access.invoke).toHaveBeenCalledOnce();
    expect(access.cancel).not.toHaveBeenCalled();
  },
);

it("stops before the interval after a verified round with bit errors", async () => {
  const { access } = seriesSetup();
  const prepare = vi.spyOn(access, "prepare");
  fireEvent.change(screen.getByRole("spinbutton", intervalLabel), {
    target: { value: "3600" },
  });
  const option = screen.getByRole("checkbox", {
    name: en["loopback.stopOnBitError"],
  });
  expect(option).not.toBeChecked();
  fireEvent.click(option);
  fireEvent.click(start());
  await screen.findByText("Stopped after round 1 due to bit errors (4).");
  expect(access.invoke).toHaveBeenCalledOnce();
  expect(prepare).toHaveBeenCalledOnce();
  expect(access.cancel).not.toHaveBeenCalled();
  expect(start()).toBeEnabled();
  fireEvent.click(option);
  expect(
    screen.getByText("Stopped after round 1 due to bit errors (4)."),
  ).toBeVisible();
});

it("keeps a final round with bit errors complete without an early stop reason", async () => {
  const { access } = seriesSetup(2, {
    1: {
      bitErrors: 0,
      bitErrorRate: 0,
      frames: [
        {
          sequence: 1,
          outcome: "compared",
          operationId: "clean-tx",
          receivedBytes: 64,
          bitErrors: 0,
          comparedBits: 384,
          latencyNs: 5000000,
        },
      ],
    },
  });
  fireEvent.click(
    screen.getByRole("checkbox", { name: en["loopback.stopOnBitError"] }),
  );
  const report = await runAndExportSeries();
  expect(report).toMatchObject({
    complete: true,
    completedRounds: 2,
    totals: { bitErrors: 4 },
  });
  expect(report).not.toHaveProperty("stopReason");
  expect(access.invoke).toHaveBeenCalledTimes(2);
});

it("shows the sampled peak separately from the first and last completed rounds", async () => {
  const { access } = seriesSetup();
  for (const rssBytes of ["2000000", "9000000", "3000000"])
    access.metrics.mockResolvedValueOnce({ rssBytes });
  fireEvent.click(start());
  await screen.findByText(
    /Host RSS · 3\/3 rounds sampled · First 2.00 MB → Last 3.00 MB · Sample peak 9.00 MB \(round 2\) · Change \+1.00 MB \(rounds 1–3\)/,
  );
  expect(access.metrics).toHaveBeenCalledTimes(3);
});

it("keeps missing RSS rounds separate and preserves exact large readings", async () => {
  const { access } = seriesSetup();
  access.metrics
    .mockResolvedValueOnce({ rssBytes: "18446744073709551615" })
    .mockRejectedValueOnce(new Error("no sample"))
    .mockResolvedValueOnce({ rssBytes: "18446744073709551614" });
  fireEvent.click(start());
  await screen.findByText(/2\/3 rounds sampled/);
  fireEvent.click(screen.getByText(/Completed rounds ·/));
  const slider = screen.getByRole("slider", { name: "Host RSS by round" });
  expect(slider).toHaveAttribute(
    "aria-valuetext",
    expect.stringContaining("18446744073709551615 B"),
  );
  const path = slider.parentElement?.querySelector("path");
  expect(path?.getAttribute("d")).toMatch(/^M0 5h0\s+M1000 95h0$/);
  fireEvent.change(slider, { target: { value: "2" } });
  expect(slider).toHaveAttribute(
    "aria-valuetext",
    expect.stringContaining("Not sampled"),
  );
  expect(access.invoke).toHaveBeenCalledTimes(3);
});

it("uses sampled round order and exact RSS even for sparse readings", () => {
  const rows = ["10", "7", "4", "3", "2"].map((runTag) => ({ runTag }));
  const bytes = "18446744073709551615";
  expect(seriesMemory(rows, { "7": bytes })?.changeBytes).toBeNull();
  expect(
    seriesMemory(rows, { "7": bytes, "3": bytes, "2": "18446744073709551614" }),
  ).toEqual({
    count: 3,
    first: { round: 2, bytes },
    peak: { round: 2, bytes },
    last: { round: 5, bytes: "18446744073709551614" },
    changeBytes: "-1",
  });
});

it("keeps the series running after metrics permission is denied without repeating the query", async () => {
  const { access } = seriesSetup();
  access.metrics.mockRejectedValueOnce({ code: "PERMISSION_DENIED" });
  fireEvent.click(start());
  await screen.findByText("Rounds completed 3 / 3");
  expect(screen.getByText(en["loopback.noMemorySamples"])).toBeVisible();
  expect(access.metrics).toHaveBeenCalledOnce();
});

it("exports verified rounds without filling missing RSS or repeating writes on retry", async () => {
  const { access } = seriesSetup();
  access.metrics.mockRejectedValueOnce({ code: "PERMISSION_DENIED" });
  const pending = pendingReply<string | null>();
  const save = vi
    .mocked(saveTextExport)
    .mockReturnValueOnce(pending.promise)
    .mockRejectedValueOnce(new Error("disk"))
    .mockResolvedValueOnce("loopback-series.json");
  fireEvent.click(start());
  const button = await screen.findByRole("button", {
    name: en["loopback.exportRounds"],
  });
  fireEvent.click(button);
  fireEvent.click(button);
  expect(save).toHaveBeenCalledOnce();
  expect(JSON.parse(save.mock.calls[0]![1])).toMatchObject({
    memory: null,
    totals: { sentBytes: 192, comparedBits: 1152, bitErrors: 12 },
    rounds: [1, 2, 3].map((index) => ({
      operationId: "round-" + index,
      rssBytes: null,
    })),
  });
  await act(async () => pending.resolve(null));
  expect(screen.queryByRole("alert")).toBeNull();
  fireEvent.click(button);
  await screen.findByText(en["loopback.exportFailed"]);
  await act(async () => {
    fireEvent.click(button);
  });
  expect(screen.queryByRole("alert")).toBeNull();
  expect(save).toHaveBeenCalledTimes(3);
  expect(save.mock.calls[2]).toEqual(save.mock.calls[0]);
  expect(access.invoke).toHaveBeenCalledTimes(3);
});

it("never queues slow observations or attaches their replies to another series", async () => {
  const { access } = seriesSetup();
  const pending = pendingReply<{ rssBytes: string }>();
  access.metrics.mockReturnValueOnce(pending.promise);
  fireEvent.click(start());
  await screen.findByText("Rounds completed 3 / 3");
  expect(access.metrics).toHaveBeenCalledOnce();
  fireEvent.click(start());
  await screen.findByText(en["loopback.seriesEnded"]);
  expect(access.metrics.mock.calls[0]![0].aborted).toBe(true);
  pending.resolve({ rssBytes: "99000000" });
  await pending.promise;
  await screen.findByText(/Host RSS · 1\/1 rounds sampled · First 1.00 MB/);
  expect(screen.queryByText(/99.00 MB/)).not.toBeInTheDocument();
});

it("stops before the next admission when the first result is still loading", async () => {
  const { access, view } = setup();
  const pending = pendingReply<void>();
  const read = access.readFile.getMockImplementation()!;
  access.readFile.mockImplementationOnce(async () => {
    await pending.promise;
    return read();
  });
  render(view([]));
  configureSeries();
  fireEvent.click(start());
  await waitFor(() => expect(access.readFile).toHaveBeenCalledOnce());
  expect(start()).toHaveAttribute("aria-disabled", "true");
  fireEvent.click(start());
  const stop = screen.getByRole("button", { name: en["loopback.stop"] });
  fireEvent.click(stop);
  expect(stop).toHaveAttribute("aria-disabled", "true");
  fireEvent.click(stop);
  pending.resolve();
  await screen.findByText(en["loopback.seriesEnded"]);
  expect(screen.getByText("Rounds completed 1 / 3")).toBeVisible();
  expect(screen.getByText(/64 B sent · 4 \/ 384 bit errors/)).toBeVisible();
  expect(access.invoke).toHaveBeenCalledOnce();
  expect(access.cancel).not.toHaveBeenCalled();
  expect(await exportSeries()).toMatchObject({ stopReason: "user_stop" });
});

it.each([false, true])(
  "keeps the access loss reason across a rejected restart (paused %s)",
  async (paused) => {
    const { access, view } = setup();
    const { rerender } = render(view([]));
    configureSeries();
    fireEvent.change(screen.getByRole("spinbutton", intervalLabel), {
      target: { value: "60" },
    });
    fireEvent.click(start());
    await screen.findByText("Time until round 2");
    if (paused)
      fireEvent.click(
        screen.getByRole("button", { name: en["loopback.pauseWait"] }),
      );
    rerender(view([], "unavailable"));
    await screen.findByText(en["loopback.seriesEnded"]);
    expect(screen.queryByRole("timer")).toBeNull();
    rerender(view([]));
    access.invoke.mockRejectedValueOnce({ code: "PERMISSION_DENIED" });
    fireEvent.click(start());
    await screen.findByText(en["nativeError.permissionDenied"]);
    expect(await exportSeries()).toMatchObject({
      stopReason: "access_lost",
      completedRounds: 1,
      complete: false,
    });
    expect(access.invoke).toHaveBeenCalledTimes(2);
  },
);

const stopButton = () =>
  screen.getByRole("button", { name: en["loopback.stop"] });

it.each([
  "access",
  "configuration",
  "port",
  "source",
  "sessionEpoch",
  "instanceEpoch",
] as const)(
  "requires fresh wiring confirmation after a change to %s",
  async (change) => {
    const { access, view } = setup();
    const { rerender } = render(view([], "serial_loopback"));
    const check = () =>
      screen.getByRole("checkbox", { name: /wired together/ });
    expect(check()).toHaveAccessibleName(
      en["loopback.wired"] + " " + access.port,
    );
    fireEvent.click(check());
    rerender(view([], "serial_loopback"));
    expect(check()).toBeChecked();
    if (change === "access") rerender(view([], "unavailable"));
    if (change === "source") rerender(view([]));
    if (change === "port") access.port = "replacement";
    if (change === "sessionEpoch" || change === "instanceEpoch")
      access.origin = { ...access.origin, [change]: "28" };
    if (change === "configuration")
      access.origin = { ...access.origin, configurationRevision: "24" };
    rerender(view([], "serial_loopback"));
    expect(check()).not.toBeChecked();
    expect(check()).toHaveAccessibleName(
      en["loopback.wired"] + " " + access.port,
    );
    expect(start()).toBeDisabled();
    fireEvent.click(start());
    expect(access.invoke).not.toHaveBeenCalled();
    fireEvent.click(check());
    expect(start()).toBeEnabled();
  },
);

it("does not submit an old wiring confirmation when the port changes during preparation", async () => {
  const { access, view } = setup();
  const gate = pendingReply<void>();
  const prepare = access.prepare;
  vi.spyOn(access, "prepare").mockImplementationOnce(async () => {
    await gate.promise;
    return prepare();
  });
  const { rerender } = render(view([], "serial_loopback"));
  fireEvent.click(screen.getByRole("checkbox", { name: /wired together/ }));
  fireEvent.click(start());
  expect(access.prepare).toHaveBeenCalledOnce();
  access.port = "replacement";
  rerender(view([], "serial_loopback"));
  await act(async () => gate.resolve());
  expect(access.invoke).not.toHaveBeenCalled();
  expect(screen.getByText(en["loopback.notSubmittedChanged"])).toBeVisible();
  expect(start()).toBeDisabled();
  expect(
    screen.getByRole("checkbox", { name: /replacement/ }),
  ).not.toBeChecked();
});

it("keeps repeated and composing keys from starting or stopping a test", () => {
  const { view } = setup();
  const { rerender } = render(view([]));
  expect(fireEvent.keyDown(start(), { key: "Enter", isComposing: true })).toBe(
    false,
  );
  expect(fireEvent.keyDown(start(), { key: "Enter", keyCode: 229 })).toBe(
    false,
  );
  expect(fireEvent.keyDown(start(), { key: "Enter" })).toBe(true);
  rerender(view([queued]));
  expect(fireEvent.keyDown(stopButton(), { key: "Enter", repeat: true })).toBe(
    false,
  );
  expect(fireEvent.keyDown(stopButton(), { key: " " })).toBe(true);
});

it("stops a single wired test before submission, even when preparation finishes late", async () => {
  const { access, view } = setup();
  const gate = pendingReply<void>();
  const prepare = access.prepare;
  vi.spyOn(access, "prepare").mockImplementationOnce(async () => {
    await gate.promise;
    return prepare();
  });
  render(view([], "serial_loopback"));
  fireEvent.click(screen.getByRole("checkbox", { name: /wired together/ }));
  fireEvent.click(start());
  expect(access.prepare).toHaveBeenCalledOnce();
  expect(stopButton()).not.toHaveAttribute("aria-disabled", "true");
  fireEvent.click(stopButton());
  expect(stopButton()).toHaveAttribute("aria-disabled", "true");
  await act(async () => gate.resolve());
  expect(
    screen.getByText("Stopped before the test was submitted."),
  ).toBeVisible();
  expect(access.invoke).not.toHaveBeenCalled();
  expect(access.cancel).not.toHaveBeenCalled();
  expect(start()).toBeEnabled();
});

it.each([
  ["active", queued],
  ["finished", completed],
  ["cancelling", { ...queued, state: "cancel_requested" }],
  ["other", { ...queued, actionId: "unrelated" }],
  ["no stop", queued],
] as const)(
  "checks the late admission after panel close (%s)",
  async (outcome, operation) => {
    const { access, view } = setup();
    const admission = pendingReply<Operation>();
    access.invoke.mockReturnValueOnce(admission.promise);
    const { unmount } = render(view([]));
    fireEvent.click(start());
    await waitFor(() => expect(access.invoke).toHaveBeenCalledOnce());
    if (outcome !== "no stop") fireEvent.click(stopButton());
    unmount();
    expect(access.invoke).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ aborted: outcome === "no stop" }),
    );
    await act(async () => admission.resolve(operation));
    if (outcome === "active") {
      expect(access.cancel).toHaveBeenCalledExactlyOnceWith(
        queued,
        expect.objectContaining({ aborted: false }),
      );
    } else expect(access.cancel).not.toHaveBeenCalled();
    expect(access.waitForOperation).not.toHaveBeenCalled();
  },
);

it.each([1, 3])(
  "cancels a late admission and never queues another of %i rounds",
  async (rounds) => {
    const { access, view } = setup();
    const admission = pendingReply<Operation>();
    access.invoke.mockReturnValueOnce(admission.promise);
    access.waitForOperation.mockResolvedValueOnce({
      ...queued,
      state: "cancelled",
    });
    render(view([]));
    if (rounds > 1) configureSeries();
    fireEvent.click(start());
    await waitFor(() => expect(access.invoke).toHaveBeenCalledOnce());
    fireEvent.click(stopButton());
    expect(stopButton()).toHaveAttribute("aria-disabled", "true");
    expect(access.cancel).not.toHaveBeenCalled();
    admission.resolve(queued);
    await screen.findByText(en["loopback.cancelled"]);
    expect(access.cancel).toHaveBeenCalledOnce();
    expect(access.invoke).toHaveBeenCalledOnce();
    expect(access.readFile).not.toHaveBeenCalled();
  },
);

it("does not count a repeated operation as another independent round", async () => {
  const { access, view } = setup();
  render(view([]));
  configureSeries();
  fireEvent.click(start());
  await screen.findByText(en["loopback.seriesEnded"]);
  expect(screen.getByText("Rounds completed 1 / 3")).toBeVisible();
  expect(access.invoke).toHaveBeenCalledTimes(2);
  expect(access.readFile).toHaveBeenCalledOnce();
  expect(await exportSeries()).toMatchObject({
    stopReason: "round_unverified",
    frameCounts: {
      planned: 3,
      confirmed: 1,
      compared: 1,
      uncompared: 0,
      unconfirmed: 0,
      unreported: 2,
    },
  });
});

it("rejects fractional or oversized series before invoking the Host", () => {
  const { access, view } = setup();
  render(view([]));
  for (const value of ["0", "1.2", "101"]) {
    fireEvent.change(screen.getByLabelText(en["loopback.rounds"]), {
      target: { value },
    });
    expect(start()).toBeDisabled();
  }
  expect(access.invoke).not.toHaveBeenCalled();
});

it("does not submit a prepared next round after closing the panel", async () => {
  const { access, view } = setup();
  const gate = pendingReply<void>();
  const prepare = access.prepare;
  const next = vi
    .spyOn(access, "prepare")
    .mockImplementationOnce(prepare)
    .mockImplementationOnce(async () => {
      await gate.promise;
      return prepare();
    });
  const { unmount } = render(view([]));
  configureSeries();
  fireEvent.click(start());
  await waitFor(() => expect(next).toHaveBeenCalledTimes(2));
  unmount();
  gate.resolve();
  await next.mock.results[1]!.value;
  expect(access.invoke).toHaveBeenCalledOnce();
  expect(access.cancel).not.toHaveBeenCalled();
});
