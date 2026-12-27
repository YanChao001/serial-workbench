import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import {
  findStreamHighlights,
  HIGHLIGHT_BATCH_UNITS,
  type StreamHighlightResult,
  type StreamHighlightRule,
} from "./stream-highlight";
import * as client from "./stream-search-client";
import { useStreamHighlights } from "./use-stream-highlights";

const rules: StreamHighlightRule[] = [
  { id: "error", enabled: true, mode: "keyword", pattern: "ERR", bold: true },
];

afterEach(() => {
  vi.restoreAllMocks();
});

function renderHighlights(initialProps: string[]) {
  return renderHook(
    (texts: string[]) => useStreamHighlights(rules, texts, true),
    {
      initialProps,
    },
  );
}

it("skips an oversized record and evicts it even when all remaining rows are cached", async () => {
  const request = vi.spyOn(client, "requestStreamHighlights");
  const large = "a".repeat(HIGHLIGHT_BATCH_UNITS + 1);
  const { result, rerender } = renderHighlights([large, "ERR", "ERR"]);
  await waitFor(() => expect(result.current?.rows.size).toBe(2));
  expect(result.current?.rows.get(large)?.limited).toBe(true);
  const normal = result.current?.rows.get("ERR");
  expect(normal?.ranges).toHaveLength(1);
  rerender(["ERR", "ERR", ""]);
  await waitFor(() => expect(result.current?.rows.size).toBe(1));
  expect(result.current?.rows.get("ERR")).toBe(normal);
  rerender([]);
  await waitFor(() => expect(result.current?.rows.size).toBe(0));
  expect(request).toHaveBeenCalledTimes(1);
});

it.each([
  ["an empty view", []],
  ["an oversized row", ["x".repeat(HIGHLIGHT_BATCH_UNITS + 1)]],
] as const)(
  "matches the first live text received while checking rules for %s",
  async (_, initial) => {
    let finish!: (result: StreamHighlightResult) => void;
    const request = vi
      .spyOn(client, "requestStreamHighlights")
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      );
    const { result, rerender } = renderHighlights([...initial]);
    await waitFor(() => expect(request).toHaveBeenCalledOnce());
    expect(request.mock.calls[0]![0].texts).toEqual([]);
    rerender(["ERR first"]);
    await act(async () =>
      finish(findStreamHighlights(request.mock.calls[0]![0])),
    );
    await waitFor(() =>
      expect(result.current?.rows.get("ERR first")?.ranges).toHaveLength(1),
    );
    expect(request).toHaveBeenCalledTimes(2);
    expect(request.mock.calls[1]![0].texts).toEqual(["ERR first"]);
  },
);

it("discards a late match limit after a page change and reuses the surviving text", async () => {
  let resolve!: (result: StreamHighlightResult) => void;
  const request = vi
    .spyOn(client, "requestStreamHighlights")
    .mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
  const first = "ERR ".repeat(257);
  const { result, rerender } = renderHighlights([first, "ERR"]);
  await waitFor(() => expect(request).toHaveBeenCalledOnce());
  rerender(["ERR", "ERR tail"]);
  await act(async () =>
    resolve(findStreamHighlights(request.mock.calls[0]![0])),
  );
  expect(result.current?.rows.has(first)).toBe(false);
  await waitFor(() =>
    expect(result.current?.rows.get("ERR tail")?.ranges).toHaveLength(1),
  );
  expect(request.mock.calls[1]?.[0].texts).toEqual(["ERR tail"]);
});
