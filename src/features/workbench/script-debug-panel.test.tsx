import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { HostContextValue } from "@/providers/host-context";
import { useScriptDebug } from "./script-debug-panel";
import { operation } from "./test-fixtures";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

function observe() {
  vi.useFakeTimers();
  const rpc = vi
    .fn<NonNullable<HostContextValue["scriptDebug"]>>()
    .mockRejectedValue({ code: "SCRIPT_DEBUG_UNAVAILABLE" });
  const view = renderHook(
    (id: string) =>
      useScriptDebug(
        {
          ...operation(id),
          actionId: "swb.builtin.automation.script",
          state: "running",
        },
        rpc,
      ),
    { initialProps: "ordinary" },
  );
  return { rpc, ...view };
}

it("backs off absent debuggers but resumes fast polling as soon as a debugger appears", async () => {
  const { rpc, result, unmount } = observe();
  await advance(10_000);
  expect(rpc).toHaveBeenCalledTimes(7);
  expect(result.current.observed).toBe(true);
  expect(result.current.unavailable).toBe(false);
  rpc.mockResolvedValue({
    kind: "snapshot",
    snapshot: { phase: "running", revision: "1" },
  });
  await advance(400);
  expect(result.current.snapshot?.phase).toBe("running");
  await advance(200);
  expect(rpc).toHaveBeenCalledTimes(9);
  unmount();
  await advance(2_000);
  expect(rpc).toHaveBeenCalledTimes(9);
});

it("keeps only watched names across steps and drops them on operation change", async () => {
  const { rpc, result, rerender } = observe();
  const paused = {
    phase: "paused",
    revision: "2",
    selectedFrame: 0,
    frames: [{ name: "run", line: 1, column: 1 }],
    variables: [{ name: "sum", type: "number", preview: "12" }],
  } as const;
  rpc.mockResolvedValue({
    kind: "snapshot",
    snapshot: {
      ...paused,
      frames: [...paused.frames],
      variables: [...paused.variables],
    },
  });
  await advance(200);
  act(() => result.current.toggleName("sum"));
  const stale = result.current.toggleName;
  expect(result.current.names).toEqual(["sum"]);
  rpc.mockResolvedValue({
    kind: "snapshot",
    snapshot: { phase: "running", revision: "3" },
  });
  await advance(200);
  expect(result.current.names).toEqual(["sum"]);
  rerender("another");
  act(() => stale("sum"));
  expect(result.current.names).toEqual([]);
});

it("watches exact future names even in empty frames without evaluating them", async () => {
  const { rpc, result } = observe();
  rpc.mockResolvedValue({
    kind: "snapshot",
    snapshot: {
      phase: "paused",
      revision: "2",
      selectedFrame: 0,
      frames: [{ name: "run", line: 1, column: 1 }],
      variables: [],
    },
  });
  await advance(200);
  const calls = rpc.mock.calls.length;
  act(() => {
    for (const name of [
      " ",
      "x".repeat(97),
      "next",
      "Next",
      "f()",
      "x".repeat(96),
    ])
      result.current.toggleName(name);
  });
  expect(result.current.names).toEqual(["next", "Next", "f()", "x".repeat(96)]);
  expect(rpc).toHaveBeenCalledTimes(calls);
  rpc.mockRejectedValue({ code: "PERMISSION_DENIED" });
  await advance(200);
  expect(result.current.names).toEqual([]);
});

it("starts each operation immediately and keeps transient failures responsive", async () => {
  const { rpc, rerender } = observe();
  await advance(400);
  rpc.mockRejectedValue(new Error("transient"));
  rerender("next");
  await advance(600);
  expect(rpc.mock.calls.map(([op]) => op.operationId)).toEqual([
    "ordinary",
    "ordinary",
    "ordinary",
    "next",
    "next",
    "next",
    "next",
  ]);
});
