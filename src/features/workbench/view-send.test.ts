import { renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { Operation } from "@serial-workbench/contracts";
import { operation } from "./test-fixtures";
import { createViewSend, useViewSend } from "./view-send";

function observer() {
  const stop = vi.fn();
  const watch = vi.fn(
    (_id: string, _listener: (value: Operation | undefined) => void) => stop,
  );
  return { watch, stop };
}

it("keeps peer edits in their own view until removal, reconnect or session replacement", () => {
  const tabs = (key: string) =>
    new Map([
      [{ id: "a" }, { sessionKey: key }],
      [{ id: "b" }, { sessionKey: "other" }],
    ]);
  const view = renderHook(
    ({ owner, id, key }) => useViewSend(owner, id, tabs(key)),
    { initialProps: { owner: "one", id: "a", key: "epoch1" } },
  );
  const draft = () => view.result.current!.peerDraft;
  draft().input = "0A 0";
  view.rerender({ owner: "one", id: "b", key: "epoch1" });
  expect(draft().input).toBe("");
  draft().input = "02";
  view.rerender({ owner: "one", id: "a", key: "epoch1" });
  expect(draft().input).toBe("0A 0");
  const old = draft();
  view.rerender({ owner: "one", id: "a", key: "epoch2" });
  expect(draft().input).toBe("");
  expect(old.input).toBe("");
  view.rerender({ owner: "two", id: "b", key: "epoch2" });
  expect(draft().input).toBe("");
  const last = draft();
  last.input = "FF";
  view.unmount();
  expect(last.input).toBe("");
});

it("tracks the last send while its tab is hidden and releases it on session replacement", () => {
  const { watch, stop } = observer();
  const tabs = (key: string) =>
    new Map([
      [{ id: "a" }, { sessionKey: key }],
      [{ id: "b" }, { sessionKey: "other" }],
    ]);
  const view = renderHook(
    ({ tab, key }) => useViewSend("owner", tab, tabs(key), watch),
    { initialProps: { tab: "a", key: "session" } },
  );
  const first = view.result.current!;
  const initial = { ...operation(), state: "queued" as const, revision: "4" };
  first.update({ receipt: initial, waitFailed: true, error: "wait" });
  const report = watch.mock.calls[0]![1];
  view.rerender({ tab: "b", key: "session" });
  report({ ...operation(), revision: "3" });
  report({
    ...operation(),
    revision: "5",
    target: { ...initial.target, sessionEpoch: "2" },
  });
  expect(first.snapshot().receipt).toBe(initial);
  const terminal = { ...operation(), revision: "5" };
  report(terminal);
  report({ ...initial, revision: "6" });
  view.rerender({ tab: "a", key: "session" });
  expect(view.result.current!.snapshot()).toEqual({ receipt: terminal });
  expect(watch).toHaveBeenCalledOnce();
  view.rerender({ tab: "b", key: "new" });
  expect(stop).toHaveBeenCalledOnce();
  report({ ...terminal, revision: "7" });
  expect(first.snapshot()).toEqual({});
  view.unmount();
});

it("drops pending receipts on connection replacement even with the same tab and session", () => {
  const { watch, stop } = observer();
  const tabs = new Map([[{ id: "a" }, { sessionKey: "same" }]]);
  const view = renderHook((owner) => useViewSend(owner, "a", tabs, watch), {
    initialProps: "generation1",
  });
  const controller = new AbortController();
  view.result.current!.update({ pending: controller, receipt: operation() });
  view.rerender("generation2");
  expect(controller.signal.aborted).toBe(true);
  expect(stop).toHaveBeenCalledOnce();
  view.result.current!.update({ receipt: operation() });
  watch.mock.calls[0]![1](undefined);
  expect(view.result.current!.snapshot().receipt).toEqual(operation());
  view.unmount();
  expect(stop).toHaveBeenCalledTimes(2);
});

it("keeps the next admission error and drops revoked details without restoring an older send", () => {
  const { watch, stop } = observer();
  const tracker = createViewSend("view", watch);
  const initial = { ...operation(), state: "queued" as const };
  tracker.update({ receipt: initial });
  const report = watch.mock.calls[0]![1];
  tracker.update({ receipt: initial, error: "next admission failed" });
  const terminal = { ...operation(), revision: "2" };
  report(terminal);
  expect(tracker.snapshot()).toEqual({
    receipt: terminal,
    error: "next admission failed",
  });
  const next = operation("next");
  tracker.update({ receipt: next });
  expect(stop).toHaveBeenCalledOnce();
  report(undefined);
  expect(tracker.snapshot().receipt).toBe(next);
  watch.mock.calls[1]![1](undefined);
  expect(tracker.snapshot().receipt).toBeUndefined();
  expect(stop).toHaveBeenCalledTimes(2);
  tracker.dispose();
});
