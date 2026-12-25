import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { createDraftStore } from "./draft-store";
import { useFrameDraft } from "./frame-draft";

afterEach(cleanup);

function setup() {
  const drafts = createDraftStore({});
  const initialProps = {
    scope: "window-1/session/1",
    draftKey: "a",
    allowed: true,
  };
  const view = renderHook(
    (props: typeof initialProps) =>
      useFrameDraft({ ...props, drafts, name: "Virtual", encoding: "utf-8" }),
    { initialProps },
  );
  const current = () => view.result.current.destination!;
  act(() => view.result.current.observe?.("ready"));
  return { ...view, current, drafts, initialProps };
}

it("invalidates a retained action on view, epoch, access and close changes", () => {
  const { current, drafts, initialProps, rerender, unmount } = setup();
  const first = current();
  rerender({ ...initialProps, draftKey: "b" });
  const second = current();
  expect(second.owner).not.toBe(first.owner);
  rerender(initialProps);
  expect(current().owner).not.toBe(first.owner);
  const sameView = current();
  rerender({ ...initialProps, scope: "window-1/session/2" });
  expect(current().owner).not.toBe(sameView.owner);
  const oldAccess = current();
  rerender({ ...initialProps, scope: "window-1/session/2", allowed: false });
  expect(current().status).toBe("restricted");
  act(() => {
    first.load("01");
    second.load("02");
    sameView.load("03");
    oldAccess.load("04");
    current().load("05");
  });
  rerender(initialProps);
  const closing = current();
  unmount();
  closing.load("06");
  expect(drafts.snapshot()).toEqual({});
  expect(drafts.isDirty()).toBe(false);
});

it("rechecks occupancy at commit and loads body, HEX and no ending as a single change", () => {
  const { current, result, drafts } = setup();
  act(() => result.current.observe?.("busy"));
  expect(current().status).toBe("busy");
  act(() => current().load("00"));
  expect(drafts.get("a")).toBe("");
  act(() => result.current.observe?.("ready"));
  const ready = current();
  act(() => {
    drafts.change("a", " ");
    ready.load("00");
  });
  expect(drafts.get("a")).toBe(" ");
  expect(drafts.getCommand("a")).toBeUndefined();
  act(() => {
    drafts.clear("a");
    drafts.changeEnding("a", { kind: "custom", customHex: "0D 0A" });
  });
  const changes: unknown[] = [];
  const stop = drafts.subscribe(() =>
    changes.push([
      drafts.get("a"),
      drafts.getCommand("a")?.mode,
      drafts.getCommand("a")?.lineEnding?.kind,
    ]),
  );
  const empty = current();
  act(() => {
    empty.load("F0 01");
    empty.load("00");
  });
  stop();
  expect(changes).toEqual([["F0 01", "hex", "none"]]);
  expect(current().status).toBe("loaded");
  expect(drafts.isDirty()).toBe(true);
  act(() => drafts.clear("a"));
  expect(drafts.getOptions("a")?.ending).toEqual({
    kind: "custom",
    customHex: "0D 0A",
  });
  expect(current().status).toBe("ready");
});
