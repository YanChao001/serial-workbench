import { afterEach, expect, it, vi } from "vitest";
import {
  ContractValidationError,
  type DerivedReadResult,
  type Target,
} from "@serial-workbench/contracts";
import type { Operation } from "@serial-workbench/contracts";
import * as reader from "@/lib/host-reader";
import * as audio from "./alarm-tone";
import * as cursor from "@/lib/host-stream-cursor";
import * as notices from "@/lib/notifications";
import * as tauri from "@/lib/tauri";
import { operation } from "./test-fixtures";
import { getRuleShortcuts } from "./rule-shortcuts";
import { createRuleTaskObservations } from "./rule-task-observations";
import { startThresholdTask, type ThresholdAccess } from "./threshold-task";
import { bindHostConnection } from "@/lib/host-client";
import { readThresholdPage, thresholdMonitorAction } from "./threshold-reader";

const target = {
  hostId: "host",
  kind: "session",
  id: "port",
  sessionId: "port",
  sessionEpoch: "3",
} satisfies Target;
const operationId = "monitor";
const receivedWallTime = "2026-12-22T06:00:00.123456789Z";
const value = {
  field: "voltage",
  configurationRevision: "2",
  active: true,
  value: 10.5,
  time: { clockId: "clock", sourceMonoNs: "9", receivedWallTime },
};
const source = {
  hostId: target.hostId,
  sessionId: target.sessionId,
  sessionEpoch: target.sessionEpoch,
  direction: "rx" as const,
  eventStart: "99",
  eventEnd: "101",
  byteStart: "9007199254740993",
  byteEnd: "9007199254740995",
};

function page(position = "1"): DerivedReadResult {
  return {
    operationId,
    instanceEpoch: "1",
    nextPosition: position,
    hasMore: false,
    samples: [
      {
        position,
        value,
        provenance: {
          parserId: thresholdMonitorAction,
          parserVersion: "0.1.13",
          configurationDigest: "a".repeat(64),
          quality: ["complete", "transformed"],
          unit: "V",
          sources: [source],
        },
      },
    ],
  };
}

function fixture(...pages: (DerivedReadResult | string | undefined)[]) {
  const reads: string[] = [];
  const controller = new AbortController();
  const connection = bindHostConnection(
    {
      getAttachment: () => ({
        hostId: target.hostId,
        instanceEpoch: "1",
        protocolVersion: "1.0",
        catalogVersion: "1",
        actorId: "actor",
        clientId: "client",
        requestContext: "signed-context",
        requestContextAcceptUntil: "2026-12-23T00:00:00Z",
        limits: {
          maxRequestBytes: "1048576",
          maxReaderQueueBytes: "1048576",
          maxBatchBytes: "262144",
          maxPageItems: "100",
          maxLeaseTtlMs: "1000",
          resultRetentionMs: "1000",
        },
      }),
      resolveScope: () => target,
      setScopes: vi.fn(),
      openChannel: vi.fn(),
      openRawChannel: vi.fn(),
      dispose: vi.fn(),
      request: vi.fn(),
      async rawRequest(request) {
        if (request.method !== "action.query") throw Error();
        expect(request.params).toMatchObject({
          actionId: "stream.derivedRead",
          target,
          params: { operationId, maxSamples: "32", maxBytes: "65536" },
        });
        reads.push(String(request.params.params.after));
        const next = pages.shift();
        if (typeof next === "string" || !next)
          return {
            ok: false,
            error: next
              ? {
                  code: "CURSOR_EXPIRED",
                  message: "Expired",
                  retryable: false,
                  details: { oldestPosition: next },
                }
              : { code: "NOT_FOUND", message: "No stream", retryable: false },
          };
        return {
          ok: true,
          result: { kind: "stream_derived_read", value: next },
        };
      },
    },
    () => "1",
    vi.fn(),
  );
  const read = (after = "0", actionId?: string) =>
    readThresholdPage(
      connection,
      target,
      operationId,
      "voltage",
      "2",
      after,
      controller.signal,
      actionId,
    );
  return { read, reads, controller, connection };
}

it("only accepts the monitor selected when starting the operation", async () => {
  const p = page();
  const builtin = "swb.builtin.automation.monitor";
  p.samples[0]!.provenance.parserId = builtin;
  await expect(fixture(p).read()).rejects.toThrow(ContractValidationError);
  const result = await fixture(p).read("0", builtin);
  expect(result.events[0]?.value).toBe(value.value);
});

it("reads the confirming RX frame exactly and reports an expired cursor when resuming", async () => {
  const p = page("9007199254740993");
  p.hasMore = true;
  const { read, reads } = fixture(p.nextPosition, p);
  expect(await read("8")).toEqual({
    gap: true,
    nextPosition: p.nextPosition,
    hasMore: true,
    events: [
      {
        position: p.nextPosition,
        active: true,
        value: 10.5,
        unit: "V",
        receivedWallTime,
        byteStart: source.byteStart,
        byteEnd: source.byteEnd,
      },
    ],
  });
  expect(reads).toEqual(["8", "9007199254740992"]);
});

it("preserves recovery, empty-tail, and missing stream semantics", async () => {
  const p = page("2");
  p.samples[0]!.value = { ...value, active: false, value: -1 };
  delete p.samples[0]!.provenance.unit;
  const { read } = fixture(p, { ...p, samples: [] }, undefined);
  expect(await read("1")).toMatchObject({
    gap: false,
    events: [{ position: "2", active: false, value: -1 }],
  });
  expect(await read("2")).toEqual({
    gap: false,
    nextPosition: "2",
    hasMore: false,
    events: [],
  });
  await expect(read()).rejects.toMatchObject({ code: "NOT_FOUND" });
});

it("rejects identity changes, broken pagination and unrelated or incomplete samples", async () => {
  const p = page();
  const sample = p.samples[0]!;
  const { provenance } = sample;
  const invalidPages: DerivedReadResult[] = [
    { ...p, operationId: "wrong" },
    { ...p, instanceEpoch: "2" },
    { ...p, nextPosition: "0" },
    { ...p, samples: [], nextPosition: "0", hasMore: true },
    { ...p, samples: [{ ...sample, position: "2" }] },
    ...[
      { ...provenance, parserId: "other" },
      { ...provenance, sources: [{ ...source, sessionEpoch: "4" }] },
      { ...provenance, sources: [{ ...source, byteEnd: source.byteStart }] },
      { ...provenance, sources: [{ ...source, direction: "tx" as const }] },
      { ...provenance, quality: ["partial" as const] },
    ].map((candidate) => ({
      ...p,
      samples: [{ ...sample, provenance: candidate }],
    })),
    ...[
      { ...value, field: "current" },
      { ...value, configurationRevision: "3" },
      { ...value, active: 1 },
      { ...value, value: "12" },
      { ...value, time: { ...value.time, receivedWallTime: "invalid" } },
    ].map((candidate) => ({
      ...p,
      samples: [{ ...sample, value: candidate }],
    })),
  ];
  for (const candidate of invalidPages)
    await expect(fixture(candidate).read()).rejects.toThrow(
      ContractValidationError,
    );
});

it("bounds attempts against a moving retention window and ignores late replies after abort", async () => {
  const { read, reads } = fixture("4", "9", "12");
  await expect(read()).rejects.toMatchObject({ code: "CURSOR_EXPIRED" });
  expect(reads).toEqual(["0", "3", "8"]);
  await expect(fixture("2").read("1")).rejects.toThrow(ContractValidationError);
  const f = fixture(page());
  const pending = f.read();
  f.controller.abort();
  await expect(pending).rejects.toMatchObject({ name: "AbortError" });
});

function monitorFixture(...pages: (DerivedReadResult | undefined)[]) {
  const { connection } = fixture(...pages);
  const active: Operation = {
    ...operation(operationId, target.id),
    target,
    actionId: thresholdMonitorAction,
    executionMode: "independent",
    state: "running",
  };
  const check = vi.fn<ThresholdAccess["check"]>().mockResolvedValue(undefined);
  const invoke = vi.fn<ThresholdAccess["invoke"]>().mockResolvedValue(active);
  const refresh = vi
    .fn<ThresholdAccess["refreshOperation"]>()
    .mockResolvedValue(active);
  const cancel = vi
    .fn<ThresholdAccess["cancel"]>()
    .mockResolvedValue(undefined);
  const unwatch = vi.fn();
  const watchActions = vi
    .fn<ThresholdAccess["watchActions"]>()
    .mockReturnValue(unwatch);
  const access: ThresholdAccess = {
    scope: "source",
    target,
    actionId: thresholdMonitorAction,
    connection,
    configurationRevision: "2",
    port: "meter",
    check,
    invoke,
    refreshOperation: refresh,
    readFile: vi.fn(),
    cancel,
    watchActions,
  };
  vi.spyOn(cursor, "readNextEventSeq").mockResolvedValue("99");
  const toast = vi.spyOn(notices, "notifyMessage").mockReturnValue("toast");
  vi.spyOn(notices, "dismissNotification").mockImplementation(() => {});
  const tray = vi
    .spyOn(tauri, "presentBackgroundRuleAlert")
    .mockResolvedValue("submitted");
  const start = (sound = false) =>
    startThresholdTask(access, {
      rule: { field: "voltage", high: 10, hysteresis: 2, consecutive: 2 },
      definition: "{}",
      sound,
      tray: true,
      backgroundEnabled: () => true,
      label: (e, alarm) =>
        alarm ? e.value + " after " + alarm.value : String(e.value),
    });
  return {
    active,
    start,
    check,
    invoke,
    refresh,
    cancel,
    watchActions,
    unwatch,
    toast,
    tray,
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("cancels preflight without dispatch and rejects a late admission for another epoch", async () => {
  const f = monitorFixture();
  let resume!: () => void;
  f.check.mockReturnValueOnce(
    new Promise<void>((r) => {
      resume = r;
    }),
  );
  const first = f.start();
  await vi.waitFor(() => expect(f.check).toHaveBeenCalled());
  first.stop();
  resume();
  await Promise.resolve();
  expect(f.invoke).not.toHaveBeenCalled();
  expect(first.snapshot().phase).toBe("stopped");
  f.invoke.mockResolvedValueOnce({
    ...f.active,
    target: { ...target, sessionEpoch: "8" },
  });
  const second = f.start();
  await vi.waitFor(() => expect(second.snapshot().phase).toBe("failed"));
  expect(f.refresh).not.toHaveBeenCalled();
  expect(f.cancel).not.toHaveBeenCalled();
  second.dispose();
});

it("sends one stop to a late admission and preserves its terminal state when the tail expired", async () => {
  vi.useFakeTimers();
  const f = monitorFixture(page());
  let admit!: (value: Operation) => void;
  f.invoke.mockReturnValueOnce(
    new Promise<Operation>((r) => {
      admit = r;
    }),
  );
  const task = f.start();
  try {
    await vi.advanceTimersByTimeAsync(0);
    expect(task.snapshot().phase).toBe("submitting");
    task.stop();
    task.stop();
    expect(f.cancel).not.toHaveBeenCalled();
    admit(f.active);
    await vi.advanceTimersByTimeAsync(0);
    expect(f.cancel).toHaveBeenCalledExactlyOnceWith(
      f.active,
      expect.any(AbortSignal),
    );
    expect(task.snapshot().phase).toBe("stopping");
    expect(f.toast).not.toHaveBeenCalled();
    f.refresh.mockResolvedValue({
      ...f.active,
      state: "cancelled",
      revision: "2",
    });
    await vi.advanceTimersByTimeAsync(260);
    expect(task.snapshot()).toMatchObject({ phase: "stopped", gap: true });
  } finally {
    task.dispose();
  }
  expect(f.unwatch).toHaveBeenCalledTimes(1);
});

it.each([
  ["source_changed", "2", true],
  ["source_changed", "3", false],
  ["cancelled", "2", false],
] as const)(
  "checks the final alarm batch against %s at %s",
  async (outcome, lastPosition, shouldAlert) => {
    vi.useFakeTimers();
    const recovery = page("2");
    recovery.samples[0]!.value = { ...value, active: false, value: 7 };
    const f = monitorFixture({ ...page(), hasMore: true }, recovery);
    const resultRef = {
      hostId: target.hostId,
      kind: "plugin_result" as const,
      id: operationId,
      revision: "1",
    };
    f.refresh.mockResolvedValueOnce({
      ...f.active,
      revision: "2",
      ...(outcome === "cancelled"
        ? { state: "cancelled" as const }
        : {
            state: "succeeded" as const,
            result: { kind: "reference" as const, value: { resultRef } },
          }),
    });
    vi.spyOn(reader, "readVerifiedFile").mockResolvedValue(
      new TextEncoder().encode(JSON.stringify({ outcome, lastPosition })),
    );
    const play = vi.fn<(ended?: () => void) => void>();
    const close = vi.fn();
    vi.spyOn(audio, "createAlarmTone").mockReturnValue({
      play,
      close,
      preview: vi.fn(),
    });
    const task = f.start(true);
    try {
      await vi.advanceTimersByTimeAsync(0);
      expect(task.snapshot()).toMatchObject({
        phase: outcome === "cancelled" ? "stopped" : outcome,
        gap: lastPosition === "3",
      });
      expect(task.snapshot().events.map((e) => e.position)).toEqual(["2", "1"]);
      if (shouldAlert) {
        expect(play).toHaveBeenCalledExactlyOnceWith(close);
        expect(close).not.toHaveBeenCalled();
        play.mock.calls[0]![0]!();
        expect(close).toHaveBeenCalledOnce();
        expect(f.tray).toHaveBeenCalledExactlyOnceWith(
          "7 after 10.5",
          expect.any(String),
        );
        expect(
          task.takeActivation(f.tray.mock.calls[0]![1]!)?.monitorPosition,
        ).toBe("1");
      } else {
        expect(play).not.toHaveBeenCalled();
        expect(close).toHaveBeenCalledOnce();
        expect(f.tray).not.toHaveBeenCalled();
        expect(f.toast).not.toHaveBeenCalled();
      }
    } finally {
      task.dispose();
    }
  },
);

it.each([false, true])(
  "ignores cleared alert receipts and preserves mute=%s on retry",
  async (muted) => {
    vi.useFakeTimers();
    const f = monitorFixture(page(), page("3"), page("2"));
    let release!: (result: tauri.BackgroundAlertResult) => void;
    f.tray.mockReturnValueOnce(
      new Promise((resolve) => {
        release = resolve;
      }),
    );
    const task = f.start();
    try {
      await vi.advanceTimersByTimeAsync(0);
      expect(task.snapshot().trayResult).toBe("requesting");
      const old = task.takeActivation(f.tray.mock.calls[0]![1]!);
      if (muted) task.mute();
      await vi.advanceTimersByTimeAsync(250);
      expect(task.snapshot()).toMatchObject({
        phase: "interrupted",
        events: [],
        trayResult: undefined,
      });
      expect(old?.current()).toBe(false);
      task.retry();
      await vi.advanceTimersByTimeAsync(0);
      const expected = muted ? undefined : "submitted";
      expect(task.snapshot().trayResult).toBe(expected);
      release("permissionRequired");
      await vi.advanceTimersByTimeAsync(0);
      expect(task.snapshot().trayResult).toBe(expected);
      expect(task.snapshot().events[0]?.position).toBe("2");
      expect(f.tray).toHaveBeenCalledTimes(muted ? 1 : 2);
      expect(f.invoke).toHaveBeenCalledTimes(1);
    } finally {
      task.dispose();
    }
  },
);

it("combines a transient alarm and recovery across both pages of one poll", async () => {
  vi.useFakeTimers();
  const recovery = page("2");
  recovery.samples[0]!.value = { ...value, active: false, value: 7 };
  const f = monitorFixture({ ...page(), hasMore: true }, recovery);
  const task = f.start();
  try {
    await vi.advanceTimersByTimeAsync(0);
    expect(task.snapshot().events.map((e) => e.position)).toEqual(["2", "1"]);
    expect(f.tray).toHaveBeenCalledExactlyOnceWith(
      "7 after 10.5",
      expect.any(String),
    );
    const observations = createRuleTaskObservations();
    observations.setMonitor("source", task);
    const [shortcut] = getRuleShortcuts(observations, "source", target);
    expect(shortcut?.kind).toBe("monitor");
    expect(shortcut?.resolve()).toEqual({
      id: operationId,
      monitorPosition: "1",
    });
    expect(
      getRuleShortcuts(observations, "source", {
        ...target,
        sessionEpoch: "4",
      }),
    ).toEqual([]);
    const id = f.tray.mock.calls[0]![1]!;
    const match = observations.takeActivation(id);
    expect(match).toMatchObject({
      scope: "source",
      operation: f.active,
      monitorPosition: "1",
    });
    expect(match?.current()).toBe(true);
    expect(observations.takeActivation(id)).toBeUndefined();
    expect(shortcut?.resolve()?.monitorPosition).toBe("1");
    observations.setMonitor("source");
    expect(shortcut?.resolve()).toBeUndefined();
    expect(match?.current()).toBe(false);
    expect(f.toast).toHaveBeenCalledExactlyOnceWith(
      "success",
      "7 after 10.5",
      expect.anything(),
    );
  } finally {
    task.dispose();
  }
});

it("resumes from the last confirmed cursor if the recovery page was interrupted", async () => {
  vi.useFakeTimers();
  const first = { ...page(), hasMore: true };
  const recovery = page("2");
  recovery.samples[0]!.value = { ...value, active: false, value: 7 };
  const f = monitorFixture(first, undefined, first, recovery);
  const task = f.start();
  try {
    await vi.advanceTimersByTimeAsync(0);
    expect(task.snapshot()).toMatchObject({ phase: "interrupted", events: [] });
    expect(f.tray).not.toHaveBeenCalled();
    expect(f.toast).not.toHaveBeenCalled();
    task.retry();
    await vi.advanceTimersByTimeAsync(0);
    expect(task.snapshot().events.map((e) => e.position)).toEqual(["2", "1"]);
    expect(f.tray).toHaveBeenCalledExactlyOnceWith(
      "7 after 10.5",
      expect.any(String),
    );
    expect(f.invoke).toHaveBeenCalledOnce();
  } finally {
    task.dispose();
  }
});

it("retires a clicked notification if its triggering event leaves the retained history", async () => {
  vi.useFakeTimers();
  const fullPage = (first: number) => ({
    ...page(String(first + 31)),
    samples: Array.from(
      { length: 32 },
      (_, i) => page(String(first + i)).samples[0]!,
    ),
  });
  const f = monitorFixture(page(), fullPage(2), fullPage(34));
  const task = f.start();
  const observations = createRuleTaskObservations();
  observations.setMonitor("source", task);
  try {
    await vi.advanceTimersByTimeAsync(0);
    const [review] = getRuleShortcuts(observations, "source", target);
    expect(review?.resolve()?.monitorPosition).toBe("1");
    const revision = observations.revision();
    const match = task.takeActivation(f.tray.mock.calls[0]![1]!);
    await vi.advanceTimersByTimeAsync(250);
    expect(match?.current()).toBe(true);
    await vi.advanceTimersByTimeAsync(250);
    expect(task.snapshot().events).toHaveLength(64);
    expect(task.snapshot().events.at(-1)?.position).toBe("2");
    expect(review?.resolve()?.monitorPosition).toBe("65");
    expect(observations.revision()).toBe(revision);
    expect(match?.current()).toBe(false);
    expect(f.tray).toHaveBeenCalledOnce();
  } finally {
    task.dispose();
  }
});

it("rejects an early click if the native window did not submit the alert", async () => {
  vi.useFakeTimers();
  const f = monitorFixture(page());
  let resolveTray!: (result: tauri.BackgroundAlertResult) => void;
  f.tray.mockReturnValueOnce(
    new Promise((resolve) => {
      resolveTray = resolve;
    }),
  );
  const task = f.start();
  try {
    await vi.advanceTimersByTimeAsync(0);
    const match = task.takeActivation(f.tray.mock.calls[0]![1]!);
    expect(match?.current()).toBe(true);
    resolveTray("windowVisible");
    await vi.advanceTimersByTimeAsync(0);
    expect(match?.current()).toBe(false);
    expect(task.snapshot().events).toHaveLength(1);
  } finally {
    task.dispose();
  }
});

it("coalesces tray alerts, then clears samples on revocation and ignores a late tray reply", async () => {
  vi.useFakeTimers();
  const recovery = page("2");
  recovery.samples[0]!.value = { ...value, active: false, value: 7 };
  const f = monitorFixture(page(), recovery, page("3"));
  let resolveTray!: (result: tauri.BackgroundAlertResult) => void;
  f.tray.mockReturnValueOnce(
    new Promise<tauri.BackgroundAlertResult>((r) => {
      resolveTray = r;
    }),
  );
  const task = f.start();
  const observations = createRuleTaskObservations();
  observations.setMonitor("source", task);
  const shortcuts = () => getRuleShortcuts(observations, "source", target);
  const changed = vi.fn();
  observations.subscribeBackgroundAlerts(changed);
  try {
    expect(shortcuts()).toEqual([]);
    await vi.advanceTimersByTimeAsync(270);
    const [review] = shortcuts();
    expect(review?.resolve()).toEqual({
      id: operationId,
      monitorPosition: "1",
    });
    expect(changed).toHaveBeenCalledOnce();
    expect(task.snapshot().events.map((e) => e.position)).toEqual(["2", "1"]);
    expect(f.tray).toHaveBeenCalledExactlyOnceWith("10.5", expect.any(String));
    const match = task.takeActivation(f.tray.mock.calls[0]![1]!);
    expect(match?.current()).toBe(true);
    const [inputs, listener] = f.watchActions.mock.calls[0]!;
    listener([
      {
        input: inputs[0]!,
        error: null,
        result: { actionId: thresholdMonitorAction, target, allowed: false },
      },
    ]);
    resolveTray("submitted");
    await vi.advanceTimersByTimeAsync(500);
    expect(task.snapshot()).toMatchObject({
      events: [],
      revoked: true,
      muted: true,
      trayResult: undefined,
    });
    expect(match?.current()).toBe(false);
    expect(review?.resolve()).toBeUndefined();
    expect(shortcuts()).toEqual([]);
    expect(changed).toHaveBeenCalledTimes(2);
    expect(f.toast).toHaveBeenCalledTimes(2);
  } finally {
    task.dispose();
  }
});
