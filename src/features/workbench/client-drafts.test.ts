import { expect, it, vi } from "vitest";
import type { ClientStateSnapshot } from "@/lib/tauri";
import { createClientDraftStore } from "./client-drafts";

const snapshot = (
  revision: string,
  collapsed = false,
): ClientStateSnapshot => ({
  formatVersion: "0.1",
  revision,
  state: {
    gallery: [],
    preferences: {
      menuBar: true,
      windowPosition: "remember",
      sidebarCollapsed: collapsed,
      sidebarWidth: 224,
    },
    currentPage: "workbench",
    focusedPanelId: null,
    scrollOffset: 0,
    follow: true,
    lastWorkspaceId: "default",
    drafts: { view: "old" },
  },
});
it("retries a revision conflict against fresh state and preserves changed preferences", async () => {
  const read = vi
    .fn()
    .mockResolvedValueOnce(snapshot("1"))
    .mockResolvedValueOnce(snapshot("2", true));
  const save = vi
    .fn()
    .mockRejectedValueOnce({ code: "CONFLICT" })
    .mockResolvedValue(snapshot("3", true));
  await createClientDraftStore({ read, save }).save({ view: "AT?" });
  expect(save).toHaveBeenLastCalledWith(
    { ...snapshot("2", true).state, drafts: { view: "AT?" } },
    "2",
  );
});
it("does not write over a future format", async () => {
  const save = vi.fn();
  const store = createClientDraftStore({
    read: vi
      .fn()
      .mockResolvedValueOnce(snapshot("1"))
      .mockResolvedValue({ ...snapshot("2"), formatVersion: "9.0" }),
    save,
  });
  await store.read();
  await expect(store.save({ view: "draft" })).rejects.toThrow("FUTURE_FORMAT");
  expect(save).not.toHaveBeenCalled();
});

it("shares initial restoration while cancelling only the caller's wait", async () => {
  let complete!: (value: ClientStateSnapshot) => void;
  const read = vi.fn(
    () =>
      new Promise<ClientStateSnapshot>((resolve) => {
        complete = resolve;
      }),
  );
  const store = createClientDraftStore({ read, save: vi.fn() });
  const controller = new AbortController();
  const cancelled = store.read(controller.signal);
  const active = store.read();
  controller.abort();
  await expect(cancelled).rejects.toMatchObject({ name: "AbortError" });
  complete(snapshot("1"));
  expect(await active).toEqual({ view: "old" });
  expect(await store.read()).toEqual({ view: "old" });
  expect(read).toHaveBeenCalledTimes(1);
});

it("retries failed restoration without caching an empty draft", async () => {
  const read = vi
    .fn()
    .mockRejectedValueOnce({ code: "STORAGE_CORRUPT" })
    .mockResolvedValue(snapshot("1"));
  const store = createClientDraftStore({ read, save: vi.fn() });
  await expect(store.read()).rejects.toMatchObject({ code: "STORAGE_CORRUPT" });
  expect(store.getSnapshot()).toBeUndefined();
  expect(await store.read()).toEqual({ view: "old" });
  expect(read).toHaveBeenCalledTimes(2);
});

it("keeps the newer saved drafts when an older initial read arrives late", async () => {
  let complete!: (value: ClientStateSnapshot) => void;
  const initial = new Promise<ClientStateSnapshot>((resolve) => {
    complete = resolve;
  });
  const newer = snapshot("2");
  newer.state.drafts = { view: "new" };
  const store = createClientDraftStore({
    read: vi.fn().mockReturnValueOnce(initial).mockResolvedValue(snapshot("1")),
    save: vi.fn().mockResolvedValue(newer),
  });
  const pending = store.read();
  await store.save({ view: "new" });
  complete(snapshot("1"));
  expect(await pending).toEqual({ view: "new" });
  const visible = store.getSnapshot()!;
  visible.view = "changed by caller";
  expect(await store.read()).toEqual({ view: "new" });
});

it("remembers a real save receipt after its caller stopped waiting", async () => {
  let complete!: (value: ClientStateSnapshot) => void;
  const save = vi.fn(
    () =>
      new Promise<ClientStateSnapshot>((resolve) => {
        complete = resolve;
      }),
  );
  const store = createClientDraftStore({
    read: vi.fn().mockResolvedValue(snapshot("1")),
    save,
  });
  await store.read();
  const controller = new AbortController();
  const pending = store.save({ view: "committed" }, controller.signal);
  await vi.waitFor(() => expect(save).toHaveBeenCalledOnce());
  controller.abort();
  await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  const saved = snapshot("2");
  saved.state.drafts = { view: "committed" };
  complete(saved);
  await vi.waitFor(() =>
    expect(store.getSnapshot()).toEqual({ view: "committed" }),
  );
});
it("aborting a pending read releases the wait without starting a save", async () => {
  const save = vi.fn();
  const controller = new AbortController();
  const store = createClientDraftStore({
    read: () => new Promise<ClientStateSnapshot>(() => {}),
    save,
  });
  const pending = store.save({ view: "draft" }, controller.signal);
  controller.abort();
  await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  expect(save).not.toHaveBeenCalled();
});

it("keeps a submitted write ahead of later edits even after its caller stops waiting", async () => {
  let disk = snapshot("1");
  const read = vi.fn(async () => disk);
  let finish!: () => void;
  const gate = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const save = vi.fn(
    async (state: ClientStateSnapshot["state"], revision: string) => {
      if (state.drafts.view === "A") await gate;
      if (revision !== disk.revision) throw { code: "CONFLICT" };
      disk = { ...disk, revision: String(Number(revision) + 1), state };
      return disk;
    },
  );
  const store = createClientDraftStore({ read, save });
  const controller = new AbortController();
  const a = store.save({ view: "A" }, controller.signal);
  await vi.waitFor(() => expect(save).toHaveBeenCalledOnce());
  controller.abort();
  await expect(a).rejects.toMatchObject({ name: "AbortError" });
  const edits = { view: "B" };
  const b = store.save(edits);
  edits.view = "not submitted";
  const readsBeforeReceipt = read.mock.calls.length;
  finish();
  await b;
  expect(readsBeforeReceipt).toBe(1);
  expect(
    save.mock.calls.map(([state, revision]) => [state.drafts.view, revision]),
  ).toEqual([
    ["A", "1"],
    ["B", "2"],
  ]);
  expect(await createClientDraftStore({ read, save }).read()).toEqual({
    view: "B",
  });
  expect(store.getSnapshot()).toEqual({ view: "B" });
});

it("skips cancelled queued edits and continues after a failed write", async () => {
  let fail!: (error: Error) => void;
  const blocked = new Promise<ClientStateSnapshot>((_, reject) => {
    fail = reject;
  });
  const saved = snapshot("2");
  saved.state.drafts = { view: "C" };
  const save = vi.fn().mockReturnValueOnce(blocked).mockResolvedValue(saved);
  const store = createClientDraftStore({
    read: async () => snapshot("1"),
    save,
  });
  const a = store.save({ view: "A" });
  await vi.waitFor(() => expect(save).toHaveBeenCalledOnce());
  const cancel = new AbortController();
  const b = store.save({ view: "B" }, cancel.signal);
  const c = store.save({ view: "C" });
  cancel.abort();
  await expect(b).rejects.toMatchObject({ name: "AbortError" });
  fail(new Error("storage offline"));
  await expect(a).rejects.toThrow("storage offline");
  await c;
  expect(save.mock.calls.map(([state]) => state.drafts.view)).toEqual([
    "A",
    "C",
  ]);
  expect(store.getSnapshot()).toEqual({ view: "C" });
});

it.each([true, false])(
  "preserves a competing draft change (during write: %s)",
  async (duringWrite) => {
    const competing = snapshot("2");
    competing.state.drafts = { view: "other" };
    const read = vi.fn().mockResolvedValueOnce(snapshot("1"));
    if (duringWrite) read.mockResolvedValueOnce(snapshot("1"));
    read.mockResolvedValue(competing);
    const save = vi.fn().mockRejectedValue({ code: "CONFLICT" });
    const store = createClientDraftStore({ read, save });
    await store.read();
    await expect(store.save({ view: "local" })).rejects.toMatchObject({
      code: "CONFLICT",
    });
    expect(save).toHaveBeenCalledTimes(duringWrite ? 1 : 0);
    expect(store.getSnapshot()).toEqual({ view: "old" });
  },
);

it("accepts a matching persisted draft after a lost receipt without overwriting fresh preferences", async () => {
  const latest = snapshot("2", true);
  latest.state.drafts = { view: "AT?" };
  const read = vi
    .fn()
    .mockResolvedValueOnce(snapshot("1"))
    .mockResolvedValue(latest);
  const save = vi.fn().mockRejectedValueOnce({ code: "CONFLICT" });
  const store = createClientDraftStore({ read, save });
  await store.save({ view: "AT?" });
  expect(store.getSnapshot()).toEqual({ view: "AT?" });
  expect(save).toHaveBeenCalledOnce();
});
