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
