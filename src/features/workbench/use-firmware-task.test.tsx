import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { Operation, ToolHandoffParams } from "@serial-workbench/contracts";
import { hostFirmwareOperation, hostStartFirmware } from "@/lib/tauri";
import { operation } from "./test-fixtures";
import { useFirmwareTask } from "./use-firmware-task";

vi.mock("@/lib/tauri", () => ({
  hostFirmwareOperation: vi.fn(),
  hostStartFirmware: vi.fn(),
  hostStartOpenOcd: vi.fn(),
  hostStartUsbDfu: vi.fn(),
}));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.resetAllMocks();
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((complete, fail) => {
    resolve = complete;
    reject = fail;
  });
  return { promise, resolve, reject };
}

async function startFirmwareTask() {
  vi.useFakeTimers();
  const initial: Operation = {
    ...operation(),
    actionId: "session.toolHandoff",
    state: "running",
    target: {
      hostId: "host",
      kind: "session",
      id: "session",
      sessionId: "session",
      sessionEpoch: "1",
    },
  };
  const refresh = vi.fn(async () => {});
  vi.mocked(hostStartFirmware).mockImplementation(
    async (_generation, _target, requestId) => ({ ...initial, requestId }),
  );
  const params: ToolHandoffParams = {
    packageId: "reference.flash",
    expectedInstallRevision: "1",
    archiveSha256: "a".repeat(64),
    toolId: "flash-tool",
    timeoutMs: "1000",
  };
  const { result } = renderHook(() => useFirmwareTask("1", "scope", refresh));
  await act(() =>
    result.current.start({
      kind: "serial",
      target: initial.target,
      deviceName: "Serial port",
      fileName: "test.bin",
      params,
    }),
  );
  const admitted = result.current.job?.operation;
  if (!admitted) throw new Error("Firmware operation was not received");
  return { result, admitted, refresh };
}

it("does not settle a different request, target, operation or earlier revision under the running job", async () => {
  const { result, admitted, refresh } = await startFirmwareTask();
  const settled = { ...admitted, state: "succeeded" as const, revision: "3" };
  const invalid = [
    { ...settled, requestId: "foreign" },
    { ...settled, executionHostId: "other" },
    { ...settled, target: { ...admitted.target, sessionEpoch: "2" } },
    { ...settled, actionId: "usb.dfuFlash" },
    { ...settled, operationId: "other" },
    { ...settled, revision: "0" },
  ];
  vi.mocked(hostFirmwareOperation).mockResolvedValueOnce(null);
  for (const op of invalid)
    vi.mocked(hostFirmwareOperation).mockResolvedValueOnce(op);
  vi.mocked(hostFirmwareOperation).mockResolvedValueOnce(settled);
  for (let i = 0; i <= invalid.length; i++) {
    await act(() => vi.advanceTimersByTimeAsync(i === 0 ? 250 : 450));
    expect(result.current.running).toBe(true);
    expect(result.current.job?.operation).toEqual(admitted);
    expect(result.current.job?.observationError).toBeTruthy();
    expect(refresh).not.toHaveBeenCalled();
  }
  await act(() => vi.advanceTimersByTimeAsync(450));
  expect(result.current.job?.operation).toEqual(settled);
  expect(result.current.job?.observationError).toBeUndefined();
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(hostStartFirmware).toHaveBeenCalledTimes(1);
});

it("keeps a failed cancellation distinct from live polling until the host confirms it", async () => {
  const { result, admitted } = await startFirmwareTask();
  const poll = vi.mocked(hostFirmwareOperation);
  poll
    .mockRejectedValueOnce({ code: "IPC_DISCONNECTED" })
    .mockResolvedValueOnce(admitted)
    .mockResolvedValueOnce({ ...admitted, state: "cancel_requested" });
  await act(() => result.current.cancel());
  await act(() => vi.advanceTimersByTimeAsync(250));
  expect(result.current.job?.cancelUnconfirmed).toBe(true);
  expect(result.current.job?.observationError).toBeUndefined();
  expect(result.current.running).toBe(true);
  await act(() => vi.advanceTimersByTimeAsync(450));
  expect(result.current.job?.cancelUnconfirmed).toBeFalsy();
  await act(() => result.current.cancel());
  expect(poll).toHaveBeenCalledTimes(3);
});

it("uses the real terminal reply to cancel even while an older poll is in flight", async () => {
  const { result, admitted, refresh } = await startFirmwareTask();
  const oldPoll = deferred<Operation>();
  vi.mocked(hostFirmwareOperation)
    .mockReturnValueOnce(oldPoll.promise)
    .mockResolvedValueOnce({ ...admitted, state: "succeeded", revision: "2" });

  await act(() => vi.advanceTimersByTimeAsync(250));
  expect(hostFirmwareOperation).toHaveBeenCalledWith(
    "1",
    admitted.target,
    admitted.requestId,
  );
  await act(async () => {
    await result.current.cancel();
    oldPoll.resolve(admitted);
  });

  expect(hostFirmwareOperation).toHaveBeenLastCalledWith(
    "1",
    admitted.target,
    admitted.requestId,
    true,
  );
  expect(result.current.running).toBe(false);
  expect(result.current.job?.operation?.state).toBe("succeeded");
  expect(result.current.job?.cancelPending).toBeFalsy();
  expect(refresh).toHaveBeenCalledTimes(1);
  await act(() => vi.advanceTimersByTimeAsync(1000));
  expect(hostFirmwareOperation).toHaveBeenCalledTimes(2);
});

it("keeps the terminal poll result when the outstanding cancel call later fails", async () => {
  const { result, admitted, refresh } = await startFirmwareTask();
  const pendingCancel = deferred<Operation>();
  vi.mocked(hostFirmwareOperation).mockImplementation((_g, _t, _r, cancel) =>
    cancel
      ? pendingCancel.promise
      : Promise.resolve({ ...admitted, state: "cancelled", revision: "2" }),
  );
  let cancel: Promise<void> | undefined;
  act(() => {
    cancel = result.current.cancel();
  });
  expect(result.current.job?.cancelPending).toBe(true);
  await act(() => vi.advanceTimersByTimeAsync(250));
  await act(async () => {
    pendingCancel.reject({ code: "IPC_DISCONNECTED" });
    await cancel;
  });

  expect(result.current.job?.operation?.state).toBe("cancelled");
  expect(result.current.job?.observationError).toBeUndefined();
  expect(result.current.job?.cancelPending).toBeFalsy();
  expect(refresh).toHaveBeenCalledTimes(1);
});
