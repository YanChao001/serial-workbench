import { act, renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type {
  HostActionAvailability,
  HostActionCheckInput,
  HostContextValue,
} from "@/providers/host-context";
import { useObservedActions } from "./use-tool-action-availability";

const input: HostActionCheckInput = {
  actionId: "session.close",
  target: {
    hostId: "host",
    kind: "session",
    id: "session",
    sessionId: "session",
    sessionEpoch: "1",
  },
  params: {},
};
const inputs = [input];
const pending: HostActionAvailability = { input, result: null, error: null };
const allowed = {
  input,
  result: { actionId: input.actionId, target: input.target, allowed: true },
  error: null,
};

it("skips an initial pending snapshot and preserves renewal, revocation and denial", () => {
  let publish: Parameters<HostContextValue["watchActions"]>[1];
  const watch: HostContextValue["watchActions"] = (_, notify) => {
    publish = notify;
    notify([pending]);
    return () => {};
  };
  const render = vi.fn(() => useObservedActions(inputs, watch));
  const { result } = renderHook(render);
  expect(result.current).toEqual([]);
  expect(render).toHaveBeenCalledTimes(1);
  act(() => publish([allowed]));
  expect(result.current).toEqual([allowed]);
  act(() => publish([{ ...pending, renewing: true }]));
  expect(result.current[0]?.renewing).toBe(true);
  act(() => publish([pending]));
  expect(result.current).toEqual([]);
  const denied = { ...allowed, result: { ...allowed.result, allowed: false } };
  act(() => publish([denied]));
  expect(result.current).toEqual([denied]);
  const error = new Error("unavailable");
  act(() => publish([{ ...pending, error }]));
  expect(result.current[0]?.error).toBe(error);
});

it("does not revive a grant on returning to the same inputs or owner", () => {
  const listeners: Parameters<HostContextValue["watchActions"]>[1][] = [];
  const watch: HostContextValue["watchActions"] = (_, notify) => {
    listeners.push(notify);
    if (listeners.length === 1) notify([allowed]);
    return () => {};
  };
  const { result, rerender } = renderHook(
    ({ active, owner }) =>
      useObservedActions(active ? inputs : [], watch, owner),
    { initialProps: { active: true, owner: "a" } },
  );
  expect(result.current).toEqual([allowed]);
  rerender({ active: false, owner: "a" });
  rerender({ active: true, owner: "a" });
  expect(result.current).toEqual([]);
  act(() => listeners[0]!([allowed]));
  expect(result.current).toEqual([]);
  act(() => listeners[1]!([allowed]));
  expect(result.current).toEqual([allowed]);
  rerender({ active: true, owner: "b" });
  rerender({ active: true, owner: "a" });
  expect(result.current).toEqual([]);
});
