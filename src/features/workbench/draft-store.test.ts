import { expect, it } from "vitest";
import { createDraftStore } from "./draft-store";
import { viewDraftKey } from "./draft-identity";

it("ties editor positions to unchanged local drafts without dirtying or serializing them", () => {
  const saved = { A: "AT", B: "AT" };
  const store = createDraftStore(saved);
  const place = {
    selection: { start: 1, end: 2, direction: "backward" as const },
    top: 12,
    left: 0,
  };
  const snapshot = store.snapshot();
  let notifications = 0;
  store.subscribe(() => notifications++);
  store.rememberPosition("A", "AT", place);
  expect(store.position("A")).toEqual(place);
  expect(store.position("B")).toBeUndefined();
  expect(createDraftStore(saved).position("A")).toBeUndefined();
  expect(store.snapshot()).toBe(snapshot);
  expect(store.isDirty()).toBe(false);
  expect(notifications).toBe(0);
  store.change("B", "BT");
  expect(store.position("A")).toEqual(place);
  store.update({ A: "AB", B: "BT" });
  store.rememberPosition("A", "AT", place);
  expect(store.position("A")).toBeUndefined();
  store.rememberPosition("A", "AB", place);
  store.clear("A");
  expect(store.position("A")).toBeUndefined();
  store.rememberPosition("B", "BT", place);
  store.restoreSaved({ B: "BT" });
  expect(store.position("B")).toBeUndefined();
});

it("reports the draft count without truncation and rolls back a removed entry on discard", () => {
  const saved = Object.fromEntries(
    Array.from({ length: 128 }, (_, i) => [String(i), "A"]),
  );
  const store = createDraftStore(saved);
  store.change("next", "B");
  expect(store.saveIssue()).toBe("draftSaveCount");
  expect(store.get("next")).toBe("B");
  const next = { ...store.snapshot() };
  delete next["0"];
  store.update(next);
  expect(store.saveIssue()).toBeUndefined();
  store.discard();
  expect(store.snapshot()).toEqual(saved);
  expect(store.isDirty()).toBe(false);
});

it("only attributes a capacity failure to its original text and keeps retry available", async () => {
  const store = createDraftStore({ A: "saved" });
  const reject = () =>
    store.trackSave(
      store.snapshot(),
      Promise.reject({ code: "INPUT_TOO_LONG" }),
    );
  store.change("A", "prior");
  const older = reject();
  store.change("A", "latest");
  await expect(older).rejects.toMatchObject({ code: "INPUT_TOO_LONG" });
  expect(store.capacityFailure()).toBe(false);
  await expect(reject()).rejects.toMatchObject({ code: "INPUT_TOO_LONG" });
  expect(store.capacityFailure()).toBe(true);
  expect(store.saveIssue()).toBeUndefined();
  store.change("A", "smaller");
  await store.trackSave(store.snapshot(), Promise.resolve());
  expect(store.capacityFailure()).toBe(false);
  expect(store.isDirty()).toBe(false);
});

it("tracks UTF-8 and NUL issues across views, transfers, undo and restore", () => {
  const store = createDraftStore({ unconnected: "saved" });
  const exact = "🚀".repeat(16384);
  store.change("unconnected", exact);
  expect(store.saveIssue()).toBeUndefined();
  store.change("unconnected", exact + "!");
  expect(store.saveIssue()).toBe("draftSaveSize");
  store.claimUnconnected("A");
  expect(store.saveIssue("A")).toBe("draftSaveSize");
  expect(store.saveIssue("unconnected")).toBe("draftSaveOther");
  store.change("B", "AT\0");
  expect(store.saveIssue("B")).toBe("draftSaveNul");
  store.clear("A");
  expect(store.saveIssue()).toBe("draftSaveNul");
  store.discard();
  expect(store.saveIssue()).toBeUndefined();
  store.update({ C: "X".repeat(65537) });
  store.reidentify((drafts) => ({ D: drafts.C ?? "saved" }));
  expect(store.saveIssue("D")).toBe("draftSaveSize");
  store.restoreSaved({ D: exact });
  expect(store.saveIssue()).toBeUndefined();
  expect(store.isDirty()).toBe(false);
});

it("keeps synchronous per-view drafts and tracks exact saved content without serialization", () => {
  const store = createDraftStore({ first: "saved", second: "keep" });
  store.change("first", "saved0");
  store.change("first", "saved00");
  expect(store.snapshot()).toEqual({ first: "saved00", second: "keep" });
  expect(store.isDirty()).toBe(true);
  store.change("first", "saved");
  expect(store.isDirty()).toBe(false);
  store.change("second", "");
  expect(store.get("first")).toBe("saved");
  expect(store.isDirty()).toBe(true);
  store.discard();
  expect(store.get("second")).toBe("keep");
  expect(store.isDirty()).toBe(false);
  expect(store.get("constructor")).toBe("");
});

it("rechecks other views on undo and distinguishes an absent draft from an empty one", async () => {
  const store = createDraftStore({ first: "A", second: "B" });
  store.change("first", "edited");
  store.change("second", "edited");
  store.change("second", "B");
  expect(store.isDirty()).toBe(true);
  store.change("first", "A");
  expect(store.isDirty()).toBe(false);
  store.clear("constructor");
  expect(store.isDirty()).toBe(true);
  await store.trackSave(store.snapshot(), Promise.resolve());
  store.changeEnding("first", { kind: "cr" });
  expect(store.isDirty()).toBe(false);
});

it("preserves edits made while an older save snapshot is in flight", async () => {
  const store = createDraftStore({ first: "A", second: "B" });
  store.change("first", "typed");
  const saving = store.snapshot();
  store.change("first", "typed-more");
  store.change("second", "also edited");
  await store.trackSave(saving, Promise.resolve());
  expect(saving).toEqual({ first: "typed", second: "B" });
  expect(store.snapshot()).toEqual({
    first: "typed-more",
    second: "also edited",
  });
  expect(store.isDirty()).toBe(true);
  store.discard();
  expect(store.snapshot()).toEqual(saving);
  expect(store.isDirty()).toBe(false);
});

it.each([true, false])(
  "keeps undo registered until an outstanding save settles (success: %s)",
  async (success) => {
    const store = createDraftStore({ first: "A" });
    store.change("first", "B");
    const receipt = success
      ? Promise.resolve()
      : Promise.reject(new Error("disk full"));
    const saving = store.trackSave(store.snapshot(), receipt);
    store.change("first", "A");
    expect(store.isDirty()).toBe(true);
    if (success) await saving;
    else await expect(saving).rejects.toThrow("disk full");
    expect(store.get("first")).toBe("A");
    expect(store.isDirty()).toBe(success);
    store.discard();
    expect(store.get("first")).toBe(success ? "B" : "A");
    expect(store.isDirty()).toBe(false);
  },
);

it("reidentifies current and saved drafts atomically without confirming newer input", () => {
  const store = createDraftStore({ legacy: "OLD" });
  store.change("legacy", "NEW");
  const observations: { value: string; dirty: boolean }[] = [];
  store.subscribe(() =>
    observations.push({ value: store.get("scoped"), dirty: store.isDirty() }),
  );
  store.reidentify((drafts) => ({ scoped: drafts.legacy! }));
  expect(store.snapshot()).toEqual({ scoped: "NEW" });
  expect(store.isDirty()).toBe(true);
  expect(observations).toEqual([{ value: "NEW", dirty: true }]);
  store.discard();
  expect(store.snapshot()).toEqual({ scoped: "OLD" });
  expect(store.isDirty()).toBe(false);
});

it("preserves a saved empty draft during reidentification and skips unchanged publications", () => {
  const store = createDraftStore({ legacy: "" });
  const observations: { keys: string[]; dirty: boolean }[] = [];
  store.subscribe(() =>
    observations.push({
      keys: Object.keys(store.snapshot()),
      dirty: store.isDirty(),
    }),
  );
  store.reidentify((drafts) => ({ scoped: drafts.legacy! }));
  expect(store.snapshot()).toEqual({ scoped: "" });
  expect(store.isDirty()).toBe(false);
  expect(observations).toEqual([{ keys: ["scoped"], dirty: false }]);
  store.reidentify((drafts) => ({ ...drafts }));
  expect(observations).toHaveLength(1);
});

it("keeps both draft snapshots when an identity transform fails before publication", () => {
  const store = createDraftStore({ legacy: "OLD" });
  store.change("legacy", "NEW");
  let notifications = 0;
  store.subscribe(() => {
    notifications += 1;
  });
  expect(() =>
    store.reidentify((drafts) => {
      if (drafts.legacy === "OLD") throw new Error("Saved draft rejected");
      return { scoped: drafts.legacy! };
    }),
  ).toThrow("Saved draft rejected");
  expect(store.snapshot()).toEqual({ legacy: "NEW" });
  expect(store.isDirty()).toBe(true);
  expect(notifications).toBe(0);
  store.discard();
  expect(store.snapshot()).toEqual({ legacy: "OLD" });
});

it("claims a prepared command with its options and drops stale options when the draft is replaced", () => {
  const store = createDraftStore({ unrelated: "keep" });
  const views: Array<{ body: string; ending?: string }> = [];
  store.subscribe(() =>
    views.push({
      body: store.get("scope:live"),
      ending: store.getCommand("scope:live")?.lineEnding?.kind,
    }),
  );
  store.useCommand("unconnected", {
    summary: { id: "cmd", groupId: "group", name: "Run", note: "" },
    body: "41",
    mode: "hex",
    encoding: "utf-8",
    lineEnding: { kind: "crlf" },
  });
  store.claimUnconnected("scope:live");
  expect(views).toEqual([
    { body: "", ending: undefined },
    { body: "41", ending: "crlf" },
  ]);
  expect(store.getCommand("unconnected")).toBeUndefined();
  expect(store.getCommand("unrelated")).toBeUndefined();
  store.change("scope:live", "42");
  expect(store.getCommand("scope:live")?.mode).toBe("hex");
  store.update({ unrelated: "keep", "scope:live": "43" });
  expect(store.getCommand("scope:live")).toBeUndefined();
  expect(store.get("scope:live")).toBe("43");
});

it("claims pending manual HEX only for a free view without persisting an empty draft", () => {
  const store = createDraftStore({ occupied: "saved" });
  const first = viewDraftKey("workspace-A", "session-1");
  const ending = { kind: "custom", customHex: "0d  A" } as const;
  store.changeEnding("unconnected", ending);
  store.claimUnconnected("occupied");
  expect(store.getOptions("occupied")).toBeUndefined();
  store.claimUnconnected(first);
  expect(store.getOptions(first)?.ending).toEqual(ending);
  expect(store.getOptions("unconnected")).toBeUndefined();
  expect(
    store.getOptions(viewDraftKey("workspace-B", "session-1")),
  ).toBeUndefined();
  expect(
    store.getOptions(viewDraftKey("workspace-A", "session-2")),
  ).toBeUndefined();
  expect(store.snapshot()).toEqual({ occupied: "saved" });
  expect(store.isDirty()).toBe(false);
  store.restoreSaved(store.snapshot());
  expect(store.getOptions(first)).toBeUndefined();
});

it("moves the command override and manual fallback together without saving either", async () => {
  const store = createDraftStore({});
  const manual = { kind: "lf", customHex: "0d A" } as const;
  store.changeEnding("unconnected", manual);
  store.useCommand("unconnected", {
    summary: { id: "command", groupId: "group", name: "Status", note: "" },
    mode: "text",
    encoding: "utf-8",
    body: "AT",
    lineEnding: { kind: "crlf" },
  });
  store.claimUnconnected("device");
  expect(store.getCommand("device")?.lineEnding).toEqual({ kind: "crlf" });
  expect(store.getOptions("device")?.ending).toEqual(manual);
  expect(store.getOptions("unconnected")).toBeUndefined();
  await store.trackSave(store.snapshot(), Promise.resolve());
  store.changeEnding("device", { kind: "none", customHex: "" });
  expect(store.getCommand("device")?.lineEnding).toBeUndefined();
  expect(store.getCommand("device")?.mode).toBe("text");
  expect(store.isDirty()).toBe(false);
  expect(store.snapshot()).toEqual({ device: "AT" });
  store.clear("device");
  expect(store.getCommand("device")).toBeUndefined();
  expect(store.getOptions("device")?.ending?.kind).toBe("none");
});
