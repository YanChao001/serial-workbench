import { afterEach, expect, it, vi } from "vitest";
import type {
  Operation,
  TerminalSizeReceipt,
} from "@serial-workbench/contracts";
import {
  createPtyResize,
  pairedPtyControl,
  terminalSizeAction,
  type PtyControl,
} from "./ansi-pty";
import { operation } from "./test-fixtures";

const initial = { cols: 80, rows: 24 };
const next = { cols: 100, rows: 32 };
const ready = { cols: 0, rows: 0 };
afterEach(() => vi.useRealTimers());

it("uses the latest settled geometry after probing and never overlaps PTY calls", async () => {
  vi.useFakeTimers();
  let complete!: (size: TerminalSizeReceipt) => void;
  const probe = new Promise<TerminalSizeReceipt>((resolve) => {
    complete = resolve;
  });
  const control = vi
    .fn<PtyControl>()
    .mockReturnValueOnce(probe)
    .mockResolvedValueOnce(next);
  const confirmed = vi.fn();
  const failed = vi.fn();
  const writer = createPtyResize(control, confirmed, failed);
  writer.report(initial);
  await vi.runAllTimersAsync();
  expect(control.mock.calls[0]?.[0]).toEqual({ kind: "probe" });
  writer.report({ cols: 60, rows: 30 });
  writer.report(next);
  await vi.runAllTimersAsync();
  expect(control).toHaveBeenCalledOnce();
  complete(ready);
  await vi.runAllTimersAsync();
  writer.report(next);
  await vi.runAllTimersAsync();
  expect(control).toHaveBeenCalledTimes(2);
  expect(control.mock.calls[1]?.[0]).toEqual({ kind: "resize", ...next });
  expect(confirmed).toHaveBeenCalledWith(next);
  expect(failed).not.toHaveBeenCalled();
  writer.cancel();
});

it("never applies a size on a retired probe and ignores late write receipts", async () => {
  vi.useFakeTimers();
  for (const probing of [true, false]) {
    let complete!: (size: TerminalSizeReceipt) => void;
    const pending = new Promise<TerminalSizeReceipt>((resolve) => {
      complete = resolve;
    });
    const control = vi.fn<PtyControl>();
    if (!probing) control.mockResolvedValueOnce(ready);
    control.mockReturnValueOnce(pending);
    const confirmed = vi.fn();
    const failed = vi.fn();
    const writer = createPtyResize(control, confirmed, failed);
    writer.report(initial);
    await vi.runAllTimersAsync();
    writer.report(next);
    writer.cancel();
    complete(probing ? ready : initial);
    await vi.runAllTimersAsync();
    expect(control).toHaveBeenCalledTimes(probing ? 1 : 2);
    expect(control.mock.calls.at(-1)?.[1].aborted).toBe(true);
    expect(confirmed).not.toHaveBeenCalled();
    expect(failed).not.toHaveBeenCalled();
  }
});

it("stops after a denied probe or mismatched readback", async () => {
  vi.useFakeTimers();
  for (const denied of [true, false]) {
    const control = vi.fn<PtyControl>();
    if (denied) control.mockRejectedValueOnce(new Error("Denied"));
    else control.mockResolvedValueOnce(ready).mockResolvedValueOnce(next);
    const confirmed = vi.fn();
    const failed = vi.fn();
    const writer = createPtyResize(control, confirmed, failed);
    writer.report(initial);
    await vi.runAllTimersAsync();
    writer.report(next);
    await vi.runAllTimersAsync();
    expect(control).toHaveBeenCalledTimes(denied ? 1 : 2);
    expect(confirmed).not.toHaveBeenCalled();
    expect(failed).toHaveBeenCalledOnce();
  }
});

it("pins interactive PTY control to the requested revision and session epoch", async () => {
  const target = {
    ...operation().target,
    sessionId: "session",
    sessionEpoch: "2",
  };
  const accepted: Operation = {
    ...operation(),
    target,
    actionId: terminalSizeAction,
    state: "running",
  };
  const result: Operation = {
    ...accepted,
    state: "succeeded",
    revision: "2",
    result: { kind: "terminal_size", value: initial },
  };
  const host = {
    invoke: vi.fn().mockResolvedValue(accepted),
    waitForOperation: vi
      .fn()
      .mockResolvedValueOnce(result)
      .mockResolvedValueOnce({
        ...result,
        target: { ...target, sessionEpoch: "3" },
      }),
  };
  const control = pairedPtyControl(host, target, "12");
  const signal = new AbortController().signal;
  await expect(control({ kind: "probe" }, signal)).resolves.toEqual(initial);
  expect(host.invoke).toHaveBeenCalledWith(
    {
      actionId: terminalSizeAction,
      executionMode: "interactive",
      expectedRevision: "12",
      target,
      params: { kind: "probe" },
    },
    signal,
  );
  await expect(
    control({ kind: "resize", ...initial }, signal),
  ).rejects.toThrow();
});
