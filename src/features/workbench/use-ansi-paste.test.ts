import { prepareTextEncoding } from "@/lib/text-encoding";
import type { Operation } from "@serial-workbench/contracts";
import { act, renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import {
  ansiPasteParams,
  encodeAnsiPaste,
  visiblePaste,
  type AnsiPasteTarget,
} from "./ansi-paste";
import { operation, session } from "./test-fixtures";
import { useAnsiPaste } from "./use-ansi-paste";

it("describes normalized paste text without counting framing or encoding bytes", async () => {
  await prepareTextEncoding("utf-16le");
  const value = "A\r\n中\n\nB\r";
  for (const bracketed of [true, false]) {
    const payload = encodeAnsiPaste(value, "utf-16le", bracketed);
    expect(payload).toMatchObject({
      review: { lines: 4, controls: 0, trailingCR: true, text: "A\r中\r\rB\r" },
    });
    if (!("bytes" in payload)) throw new Error("missing paste");
    expect(payload.bytes.length).toBe(bracketed ? 26 : 14);
  }
  expect(encodeAnsiPaste("\r\n", "utf-8", false)).toMatchObject({
    review: { lines: 1, trailingCR: true },
  });
  expect(encodeAnsiPaste("A\nB", "utf-8", false)).toMatchObject({
    review: { lines: 2, trailingCR: false },
  });
  expect(encodeAnsiPaste("X".repeat(131072), "utf-8", true)).toEqual({
    error: "overflow",
  });
  expect(encodeAnsiPaste("\x1b[201~", "utf-8", true)).toEqual({
    error: "bracket",
  });
  expect(encodeAnsiPaste("中", "ascii", false)).toEqual({ error: "encoding" });
});
it("escapes literal slashes, terminal controls and bidi overrides only for display", () => {
  const value = "\\r\t\x1b[1m\x03\x7f\u009b\u202e\n";
  const payload = encodeAnsiPaste(value, "utf-8", false);
  if (!("bytes" in payload)) throw new Error("missing paste");
  expect(payload.review.controls).toBe(6);
  expect(visiblePaste(payload.review.text)).toBe(
    "\\\\r\\t\\x1B[1m\\x03\\x7F\\x9B\\u202E\\r\n",
  );
  expect(payload.bytes).toEqual(
    new TextEncoder().encode(value.replace("\n", "\r")),
  );
});

it("forgets a revealed draft on destination change and never sends it to a new target", async () => {
  const target = {
    destination: "A",
    start: vi.fn(),
    wait: vi.fn(),
    cancel: vi.fn(),
  };
  const { result, rerender } = renderHook(
    (scope: string) =>
      useAnsiPaste(scope, { ...target, destination: scope }, "utf-8"),
    { initialProps: "A" },
  );
  act(() => result.current.prepare("secret\n", false));
  act(() => result.current.toggleReview());
  expect(result.current.preview?.revealed).toBe(true);
  rerender("B");
  expect(result.current.preview).toBeNull();
  await act(async () => result.current.send(false));
  expect(target.start).not.toHaveBeenCalled();
  rerender("A");
  expect(result.current.preview).toBeNull();
});

it("paces a single unbracketed UTF-8 paste and resets the next confirmation", async () => {
  const target = {
    destination: "Virtual serial",
    start: vi.fn<AnsiPasteTarget["start"]>().mockResolvedValue(operation()),
    wait: vi.fn<AnsiPasteTarget["wait"]>().mockResolvedValue(operation()),
    cancel: vi.fn<AnsiPasteTarget["cancel"]>(),
  };
  const { result } = renderHook(() => useAnsiPaste("session", target, "utf-8"));
  act(() => result.current.prepare("A中😀\r\n", true));
  expect(result.current.canPace).toBe(false);
  act(() => result.current.setBracketed(false));
  expect(result.current.canPace).toBe(true);
  expect(result.current.canPaceLines).toBe(false);
  act(() => result.current.setIntervalMs("characterMs", "50"));
  expect(target.start).not.toHaveBeenCalled();
  await act(async () => result.current.send(true));
  expect(target.start).toHaveBeenCalledExactlyOnceWith(
    new TextEncoder().encode("A中😀\r"),
    { characterMs: "50" },
  );
  act(() => result.current.prepare("next", false));
  expect(result.current.preview?.pacing).toEqual({});
  act(() => result.current.setIntervalMs("characterMs", "10"));
  await act(async () => result.current.send(true));
  expect(result.current.preview).toMatchObject({
    bracketed: true,
    pacing: {},
  });
  expect(target.start).toHaveBeenCalledOnce();
});

it("does not offer character pacing for other encodings", () => {
  const target = {
    destination: "Virtual serial",
    start: vi.fn(),
    wait: vi.fn(),
    cancel: vi.fn(),
  };
  const { result } = renderHook(() => useAnsiPaste("session", target, "ascii"));
  act(() => result.current.prepare("a\nb", false));
  act(() => result.current.setIntervalMs("characterMs", "50"));
  act(() => result.current.setIntervalMs("lineMs", "100"));
  expect(result.current.canPaceLines).toBe(false);
  expect(result.current.canPace).toBe(false);
  expect(result.current.preview?.pacing).toEqual({});
});

it("paces normalized lines independently and resets both choices when brackets change", async () => {
  const target = {
    destination: "Virtual serial",
    start: vi.fn<AnsiPasteTarget["start"]>().mockResolvedValue(operation()),
    wait: vi.fn<AnsiPasteTarget["wait"]>().mockResolvedValue(operation()),
    cancel: vi.fn<AnsiPasteTarget["cancel"]>(),
  };
  const { result } = renderHook(() => useAnsiPaste("session", target, "utf-8"));
  act(() => result.current.prepare("界\r\n😀\na\rb", true));
  expect(result.current.canPaceLines).toBe(false);
  act(() => result.current.setBracketed(false));
  expect(result.current.canPaceLines).toBe(true);
  act(() => {
    result.current.setIntervalMs("characterMs", "5");
    result.current.setIntervalMs("lineMs", "100");
  });
  expect(result.current.preview?.pacing).toEqual({
    characterMs: "5",
    lineMs: "100",
  });
  act(() => result.current.setBracketed(true));
  expect(result.current.preview?.pacing).toEqual({});
  act(() => result.current.setBracketed(false));
  act(() => result.current.setIntervalMs("lineMs", "50"));
  await act(async () => result.current.send(true));
  expect(target.start).toHaveBeenCalledExactlyOnceWith(
    new TextEncoder().encode("界\r😀\ra\rb"),
    { lineMs: "50" },
  );
  act(() => result.current.prepare("a\nb", false));
  expect(result.current.preview?.pacing).toEqual({});
});

it("fits a UTF-8 scalar at low rates and leaves both intervals to the Host", () => {
  const config = { ...session().configuration, baudRate: "100" };
  const bytes = new TextEncoder().encode("a\r😀");
  const lines = ansiPasteParams(bytes, config, "automatic", { lineMs: "100" });
  expect(lines).toMatchObject({
    chunkBytes: "4",
    interChunkMs: "20",
    interLineMs: "100",
    writeWaitMs: "1400",
  });
  expect(lines).not.toHaveProperty("utf8Characters");
  expect(
    ansiPasteParams(bytes, config, "automatic", {
      lineMs: "100",
      characterMs: "10",
    }),
  ).toEqual({
    ...lines,
    utf8Characters: true,
    interChunkMs: "10",
  });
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
  expect(
    ansiPasteParams(bytes, config, "automatic", { characterMs: "50" }),
  ).toEqual({
    ...ordinary,
    utf8Characters: true,
    chunkBytes: "4",
    interChunkMs: "50",
    writeWaitMs: "1040",
  });
  expect(
    ansiPasteParams(bytes, config, "fixed", { characterMs: "1" }).writeWaitMs,
  ).toBe(config.writeWaitMs);
});

it("cancels the original paste after admission and waits for its actual written prefix", async () => {
  let admit!: (value: Operation) => void;
  let settle!: (value: Operation) => void;
  const target = {
    destination: "Virtual serial",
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
  const { result, rerender } = renderHook(
    (available: boolean) =>
      useAnsiPaste("session", available ? target : undefined, "utf-8"),
    { initialProps: true },
  );
  act(() => result.current.prepare("abc", false));

  let sent!: Promise<void>;
  await act(async () => {
    sent = result.current.send(false);
  });
  expect(target.start).toHaveBeenCalledExactlyOnceWith(
    Uint8Array.of(97, 98, 99),
  );
  expect(result.current.current?.phase).toBe("sending");

  rerender(false);
  expect(result.current.busy).toBe(true);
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
