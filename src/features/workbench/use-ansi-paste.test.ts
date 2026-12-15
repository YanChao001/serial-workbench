import type { Operation } from "@serial-workbench/contracts";
import { act, renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { ansiPasteParams, type AnsiPasteTarget } from "./ansi-paste";
import { operation, session } from "./test-fixtures";
import { useAnsiPaste } from "./use-ansi-paste";

it("paces a single unbracketed UTF-8 paste and resets the next confirmation", async () => {
  const target = {
    start: vi.fn<AnsiPasteTarget["start"]>().mockResolvedValue(operation()),
    wait: vi.fn<AnsiPasteTarget["wait"]>().mockResolvedValue(operation()),
    cancel: vi.fn<AnsiPasteTarget["cancel"]>(),
  };
  const { result } = renderHook(() => useAnsiPaste("session", target, "utf-8"));
  act(() => result.current.prepare("A中😀\r\n", true));
  expect(result.current.canPace).toBe(false);
  act(() => result.current.setBracketed(false));
  expect(result.current.canPace).toBe(true);
  act(() => result.current.setIntervalMs("50"));
  expect(target.start).not.toHaveBeenCalled();
  await act(async () => result.current.send(true));
  expect(target.start).toHaveBeenCalledExactlyOnceWith(
    new TextEncoder().encode("A中😀\r"),
    "50",
  );
  act(() => result.current.prepare("next", false));
  expect(result.current.preview?.interval).toBe("auto");
  act(() => result.current.setIntervalMs("10"));
  await act(async () => result.current.send(true));
  expect(result.current.preview).toMatchObject({
    bracketed: true,
    interval: "auto",
  });
  expect(target.start).toHaveBeenCalledOnce();
});

it("does not offer character pacing for other encodings", () => {
  const target = { start: vi.fn(), wait: vi.fn(), cancel: vi.fn() };
  const { result } = renderHook(() => useAnsiPaste("session", target, "ascii"));
  act(() => result.current.prepare("abc", false));
  act(() => result.current.setIntervalMs("50"));
  expect(result.current.canPace).toBe(false);
  expect(result.current.preview?.interval).toBe("auto");
});

it("keeps the byte rate and sizes the automatic write budget for one UTF-8 scalar", () => {
  const bytes = new TextEncoder().encode("A中😀");
  const config = { ...session().configuration, baudRate: "1000" };
  const ordinary = ansiPasteParams(bytes, config, "automatic");
  expect(ordinary).toEqual({
    bytesBase64: "QeS4rfCfmIA=",
    chunkBytes: "8",
    interChunkMs: "20",
    bytesPerSecond: "100",
    writeWaitMs: "1080",
  });
  expect(ansiPasteParams(bytes, config, "automatic", "50")).toEqual({
    ...ordinary,
    utf8Characters: true,
    chunkBytes: "4",
    interChunkMs: "50",
    writeWaitMs: "1040",
  });
  expect(ansiPasteParams(bytes, config, "fixed", "1").writeWaitMs).toBe(
    config.writeWaitMs,
  );
});

it("cancels the original paste after admission and waits for its actual written prefix", async () => {
  let admit!: (value: Operation) => void;
  let settle!: (value: Operation) => void;
  const target = {
    start: vi.fn<AnsiPasteTarget["start"]>(
      () =>
        new Promise((resolve) => {
          admit = resolve;
        }),
    ),
    wait: vi.fn<AnsiPasteTarget["wait"]>(
      () =>
        new Promise((resolve) => {
          settle = resolve;
        }),
    ),
    cancel: vi.fn<AnsiPasteTarget["cancel"]>().mockResolvedValue(undefined),
  };
  const { result } = renderHook(() => useAnsiPaste("session", target, "utf-8"));
  act(() => result.current.prepare("abc", false));

  let sent!: Promise<void>;
  await act(async () => {
    sent = result.current.send(false);
  });
  expect(target.start).toHaveBeenCalledExactlyOnceWith(
    Uint8Array.of(97, 98, 99),
  );
  expect(result.current.current?.phase).toBe("sending");

  let cancelRequest!: Promise<void>;
  act(() => {
    cancelRequest = result.current.cancel();
    result.current.prepare("another paste", false);
  });
  expect(target.cancel).not.toHaveBeenCalled();
  expect(result.current.preview).toBeNull();
  expect(result.current.current?.phase).toBe("cancelling");

  const admitted: Operation = {
    ...operation("original-paste"),
    actionId: "transfer.paste",
    executionMode: "independent",
    state: "queued",
  };
  await act(async () => {
    admit(admitted);
    await cancelRequest;
  });
  expect(target.cancel).toHaveBeenCalledExactlyOnceWith(admitted);
  expect(target.wait).toHaveBeenCalledExactlyOnceWith(
    admitted,
    expect.any(AbortSignal),
    "terminal",
  );
  expect(result.current.current?.phase).toBe("cancelling");
  expect(result.current.busy).toBe(true);

  await act(async () => {
    settle({
      ...admitted,
      state: "cancelled",
      result: {
        kind: "file_transfer",
        value: {
          requested: "3",
          accepted: "1",
          unknown: "1",
          receiptsRef: {
            hostId: "host",
            kind: "transfer_receipts",
            id: admitted.operationId,
            revision: "1",
          },
          peerAcknowledged: false,
        },
      },
    });
    await sent;
  });
  expect(result.current.current).toMatchObject({
    phase: "cancelled",
    accepted: "1",
    unknown: "1",
  });
  expect(result.current.busy).toBe(false);
  expect(target.start).toHaveBeenCalledOnce();
});
