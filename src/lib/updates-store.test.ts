// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import type { UpdateProgress, UpdateStatus } from "./tauri";
import { createUpdatesStore } from "./updates-store";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}
const status = (operationId = 1, available = true): UpdateStatus => ({
  operationId,
  configured: true,
  available,
  currentVersion: "1.0.0",
  endpoint: "https://example.com/latest.json",
  checkedAt: 1792656000000,
  version: available ? "2.0.0" : null,
  body: null,
  date: null,
});
const progress = (
  operationId: number,
  stage: UpdateProgress["stage"],
  patch: Partial<UpdateProgress> = {},
): UpdateProgress => ({
  operationId,
  stage,
  downloaded: null,
  total: null,
  status: null,
  error: null,
  ...patch,
});
function setup() {
  let listener: ((value: UpdateProgress) => void) | undefined;
  const stop = vi.fn();
  const backend = {
    check: vi.fn(async () => status()),
    install: vi.fn(async () => {}),
    snapshot: vi.fn(async (): Promise<UpdateProgress | null> => null),
    listen: vi.fn(async (handler: (value: UpdateProgress) => void) => {
      listener = handler;
      return stop;
    }),
  };
  const store = createUpdatesStore(backend);
  return {
    store,
    backend,
    stop,
    send: (value: UpdateProgress) => listener?.(value),
  };
}

describe("multi-window updater state", () => {
  it("restores missed operations on return without reusing approval or initiating a command", async () => {
    const { store, backend } = setup();
    backend.snapshot
      .mockResolvedValueOnce(progress(1, "checked", { status: status() }))
      .mockResolvedValueOnce(
        progress(2, "failed", {
          error: {
            code: "UPDATE_CHECK_TIMEOUT",
            message: "timeout",
            retryable: true,
          },
        }),
      )
      .mockRejectedValueOnce(new Error("unavailable"))
      .mockResolvedValueOnce(progress(1, "checked", { status: status() }))
      .mockResolvedValueOnce(progress(3, "installed"));
    await store.restoreUpdateStatus();
    expect(store.getSnapshot()).toMatchObject({
      phase: "ready",
      operationId: 1,
    });
    await store.restoreUpdateStatus();
    const failed = store.getSnapshot();
    expect(failed).toMatchObject({
      phase: "error",
      operationId: 2,
      status: null,
    });
    await store.restoreUpdateStatus();
    await store.restoreUpdateStatus();
    expect(store.getSnapshot()).toBe(failed);
    await store.restoreUpdateStatus();
    await store.restoreUpdateStatus();
    expect(store.getSnapshot()).toMatchObject({
      phase: "installed",
      operationId: 3,
    });
    expect(backend.snapshot).toHaveBeenCalledTimes(5);
    expect(backend.check).not.toHaveBeenCalled();
    expect(backend.install).not.toHaveBeenCalled();
  });

  it("catches up an observed operation on return without retrying or granting approval", async () => {
    const { store, backend, send } = setup();
    await store.attachUpdateEvents();
    send(progress(2, "downloading", { downloaded: 20, total: 100 }));
    backend.snapshot.mockResolvedValueOnce(
      progress(2, "downloading", { downloaded: 75 }),
    );
    await store.restoreUpdateStatus();
    expect(store.getSnapshot().progress).toMatchObject({
      downloaded: 75,
      total: 100,
    });
    send(progress(2, "installing"));
    const read = deferred<UpdateProgress>();
    backend.snapshot.mockReturnValueOnce(read.promise);
    const returning = store.restoreUpdateStatus();
    const refocused = store.restoreUpdateStatus();
    expect(backend.snapshot).toHaveBeenCalledTimes(3);
    read.resolve(progress(2, "installed"));
    await Promise.all([returning, refocused]);
    expect(store.getSnapshot().phase).toBe("installed");
    expect(backend.check).not.toHaveBeenCalled();
    expect(backend.install).not.toHaveBeenCalled();
  });

  it("keeps a new check in charge when a focus readback arrives late", async () => {
    const { store, backend, send } = setup();
    await store.attachUpdateEvents();
    send(progress(2, "checking"));
    const read = deferred<UpdateProgress>();
    backend.snapshot.mockReturnValueOnce(read.promise);
    const returning = store.restoreUpdateStatus();
    expect(backend.snapshot).toHaveBeenCalledTimes(2);
    send(progress(2, "checked", { status: status(2) }));
    const check = deferred<UpdateStatus>();
    backend.check.mockReturnValueOnce(check.promise);
    const pending = store.checkUpdates();
    read.resolve(progress(3, "checked", { status: status(3) }));
    await returning;
    expect(store.getSnapshot()).toMatchObject({
      phase: "checking",
      status: null,
    });
    check.resolve(status(4, false));
    await pending;
    expect(store.getSnapshot()).toMatchObject({
      phase: "ready",
      operationId: 4,
      status: { available: false },
    });
  });

  it("drops a returning window's snapshot once a manual check has started", async () => {
    const { store, backend } = setup();
    const stale = deferred<UpdateProgress>();
    const check = deferred<UpdateStatus>();
    backend.snapshot.mockReturnValueOnce(stale.promise);
    backend.check.mockReturnValueOnce(check.promise);
    const restoring = store.restoreUpdateStatus();
    const checking = store.checkUpdates();
    await store.restoreUpdateStatus();
    expect(backend.snapshot).toHaveBeenCalledOnce();
    stale.resolve(progress(1, "checked", { status: status() }));
    await restoring;
    expect(store.getSnapshot()).toMatchObject({
      phase: "checking",
      status: null,
    });
    check.resolve(status(2, false));
    await checking;
    expect(store.getSnapshot()).toMatchObject({
      phase: "ready",
      operationId: 2,
      status: { available: false },
    });
  });

  it("refreshes an unanswered check before any broadcast and ignores the delayed reply", async () => {
    const env = setup();
    const check = deferred<UpdateStatus>();
    env.backend.check.mockReturnValueOnce(check.promise);
    const pending = env.store.checkUpdates();
    env.backend.snapshot.mockResolvedValueOnce(null);
    expect(await env.store.refreshUpdateStatus()).toBe(false);
    expect(env.store.getSnapshot().phase).toBe("checking");
    env.backend.snapshot.mockResolvedValueOnce(
      progress(1, "checked", { status: status(1) }),
    );
    expect(await env.store.refreshUpdateStatus()).toBe(true);
    expect(env.store.getSnapshot()).toMatchObject({
      phase: "ready",
      operationId: 1,
      status: status(1),
    });
    check.reject(new Error("lost reply"));
    await pending;
    expect(env.store.getSnapshot().phase).toBe("ready");
    expect(env.backend.check).toHaveBeenCalledOnce();
    expect(env.backend.install).not.toHaveBeenCalled();
  });

  it("recovers a missed check failure from the native snapshot and retries only on request", async () => {
    const env = setup();
    await env.store.attachUpdateEvents();
    await env.store.checkUpdates();
    const check = deferred<UpdateStatus>();
    env.backend.check.mockReturnValueOnce(check.promise);
    const pending = env.store.checkUpdates();
    env.send(progress(2, "checking"));
    const error = {
      code: "UPDATE_CHECK_TIMEOUT",
      message: "timeout",
      retryable: true,
    } as const;
    env.backend.snapshot.mockResolvedValueOnce(
      progress(2, "failed", { error }),
    );
    check.reject(new Error("reply lost"));
    await pending;
    expect(env.store.getSnapshot()).toMatchObject({
      operationId: 2,
      phase: "error",
      status: null,
      error,
    });
    expect(env.backend.snapshot).toHaveBeenCalledTimes(2);
    expect(env.backend.check).toHaveBeenCalledTimes(2);
    await env.store.installUpdate(1);
    expect(env.backend.install).not.toHaveBeenCalled();
    env.backend.check.mockResolvedValueOnce(status(3, false));
    await env.store.checkUpdates();
    expect(env.store.getSnapshot()).toMatchObject({
      operationId: 3,
      phase: "ready",
      status: status(3, false),
    });
  });

  it("keeps the active operation refreshable when a check reply and automatic readback fail", async () => {
    const env = setup();
    await env.store.attachUpdateEvents();
    const check = deferred<UpdateStatus>();
    env.backend.check.mockReturnValueOnce(check.promise);
    const pending = env.store.checkUpdates();
    env.send(progress(2, "checking"));
    env.backend.snapshot.mockRejectedValueOnce(
      new Error("snapshot unavailable"),
    );
    check.reject({ code: "UPDATE_BUSY" });
    await pending;
    expect(env.backend.snapshot).toHaveBeenCalledTimes(2);
    expect(env.store.getSnapshot()).toMatchObject({
      phase: "checking",
      operationId: 2,
      error: null,
    });
    env.backend.snapshot.mockResolvedValueOnce(
      progress(2, "checked", { status: status(2) }),
    );
    expect(await env.store.refreshUpdateStatus()).toBe(true);
    expect(env.store.getSnapshot()).toMatchObject({
      phase: "ready",
      status: status(2),
    });
    expect(env.backend.check).toHaveBeenCalledOnce();
  });

  it("ignores a late check readback after the user has started a new check", async () => {
    const env = setup();
    await env.store.attachUpdateEvents();
    const read = deferred<UpdateProgress | null>();
    const next = deferred<UpdateStatus>();
    env.backend.check
      .mockRejectedValueOnce(new Error("offline"))
      .mockReturnValueOnce(next.promise);
    env.backend.snapshot.mockReturnValueOnce(read.promise);
    const pending = env.store.checkUpdates();
    env.send(progress(1, "checking"));
    await Promise.resolve();
    expect(env.backend.snapshot).toHaveBeenCalledTimes(2);
    env.send(progress(1, "failed"));
    const retry = env.store.checkUpdates();
    read.resolve(progress(1, "failed"));
    await pending;
    expect(env.store.getSnapshot()).toMatchObject({
      phase: "checking",
      error: null,
    });
    next.resolve(status(2));
    await retry;
    expect(env.store.getSnapshot()).toMatchObject({
      phase: "ready",
      status: status(2),
    });
  });

  it("requires a newer snapshot before the first install broadcast and keeps its cancellation", async () => {
    const env = setup();
    await env.store.checkUpdates();
    const install = deferred<void>();
    env.backend.install.mockReturnValueOnce(install.promise);
    const pending = env.store.installUpdate(1);
    env.backend.snapshot.mockResolvedValueOnce(
      progress(1, "checked", { status: status(1) }),
    );
    expect(await env.store.refreshUpdateStatus()).toBe(false);
    expect(env.store.getSnapshot()).toMatchObject({
      phase: "downloading",
      progress: null,
    });
    env.backend.snapshot.mockResolvedValueOnce(
      progress(2, "cancelled", { status: status(2) }),
    );
    expect(await env.store.refreshUpdateStatus()).toBe(true);
    expect(env.store.getSnapshot()).toMatchObject({
      phase: "ready",
      operationId: 2,
      status: status(2),
    });
    await env.store.installUpdate(1);
    install.reject({ code: "USER_CANCELLED" });
    await pending;
    expect(env.store.getSnapshot().operationId).toBe(2);
    expect(env.backend.install).toHaveBeenCalledOnce();
    expect(env.backend.check).toHaveBeenCalledOnce();
  });

  it("recovers a stalled install on demand after the first snapshot failed", async () => {
    const env = setup();
    await env.store.attachUpdateEvents();
    await env.store.checkUpdates();
    const install = deferred<void>();
    env.backend.install.mockReturnValueOnce(install.promise);
    const pending = env.store.installUpdate(1);
    env.send(progress(2, "installing"));
    env.backend.snapshot.mockRejectedValueOnce(new Error("missing snapshot"));
    install.resolve();
    await pending;
    expect(env.store.getSnapshot().phase).toBe("installing");
    const read = deferred<UpdateProgress | null>();
    env.backend.snapshot.mockReturnValueOnce(read.promise);
    const first = env.store.refreshUpdateStatus();
    const second = env.store.refreshUpdateStatus();
    expect(env.backend.snapshot).toHaveBeenCalledTimes(3);
    read.resolve(progress(2, "installed"));
    expect(await Promise.all([first, second])).toEqual([true, true]);
    expect(env.store.getSnapshot().phase).toBe("installed");
    await env.store.refreshUpdateStatus();
    expect(env.backend.snapshot).toHaveBeenCalledTimes(3);
    expect(env.backend.install).toHaveBeenCalledOnce();
    expect(env.backend.check).toHaveBeenCalledOnce();
  });

  it("shares an automatic read failure with manual refresh and allows a retry", async () => {
    const { store, backend, send } = setup();
    await store.attachUpdateEvents();
    send(progress(2, "installing"));
    const read = deferred<UpdateProgress | null>();
    backend.snapshot.mockReturnValueOnce(read.promise);
    const automatic = store.restoreUpdateStatus();
    const manual = store.refreshUpdateStatus();
    expect(backend.snapshot).toHaveBeenCalledTimes(2);
    read.reject(new Error("offline"));
    await automatic;
    expect(await manual).toBe(false);
    expect(store.getSnapshot().phase).toBe("installing");
    backend.snapshot.mockResolvedValueOnce(progress(2, "installed"));
    expect(await store.refreshUpdateStatus()).toBe(true);
    expect(store.getSnapshot().phase).toBe("installed");
    expect(backend.install).not.toHaveBeenCalled();
    expect(backend.check).not.toHaveBeenCalled();
  });

  it("releases only the read owned by the completed operation", async () => {
    const { store, backend, send } = setup();
    await store.attachUpdateEvents();
    send(progress(2, "downloading"));
    const old = deferred<UpdateProgress | null>();
    const next = deferred<UpdateProgress | null>();
    backend.snapshot
      .mockReturnValueOnce(old.promise)
      .mockReturnValueOnce(next.promise);
    const stale = store.refreshUpdateStatus();
    send(progress(2, "cancelled"));
    send(progress(3, "installing"));
    const current = store.refreshUpdateStatus();
    expect(backend.snapshot).toHaveBeenCalledTimes(3);
    old.resolve(progress(2, "failed"));
    await stale;
    expect(store.getSnapshot().phase).toBe("installing");
    const joined = store.refreshUpdateStatus();
    expect(backend.snapshot).toHaveBeenCalledTimes(3);
    next.resolve(progress(3, "installed"));
    expect(await Promise.all([current, joined])).toEqual([true, true]);
    expect(store.getSnapshot().phase).toBe("installed");
  });

  it("reports missing progress without dropping active state and ignores failures after newer events", async () => {
    const env = setup();
    await env.store.attachUpdateEvents();
    env.send(progress(2, "downloading", { downloaded: 42 }));
    env.backend.snapshot.mockResolvedValueOnce(progress(1, "checked"));
    expect(await env.store.refreshUpdateStatus()).toBe(false);
    expect(env.store.getSnapshot().progress?.downloaded).toBe(42);
    const read = deferred<UpdateProgress | null>();
    env.backend.snapshot.mockReturnValueOnce(read.promise);
    const pending = env.store.refreshUpdateStatus();
    env.send(progress(2, "cancelled", { status: status(2) }));
    read.reject(new Error("stale"));
    expect(await pending).toBe(true);
    expect(env.store.getSnapshot().phase).toBe("ready");
    expect(env.backend.install).not.toHaveBeenCalled();
    expect(env.backend.check).not.toHaveBeenCalled();
  });

  it("recovers a missed install event from the new native operation", async () => {
    const env = setup();
    await env.store.attachUpdateEvents();
    await env.store.checkUpdates();
    const install = deferred<void>();
    env.backend.install.mockReturnValueOnce(install.promise);
    const pending = env.store.installUpdate(1);
    env.send(progress(1, "checked", { status: status(1) }));
    expect(env.store.getSnapshot().phase).toBe("downloading");
    env.send(progress(2, "installing"));
    env.backend.snapshot.mockResolvedValueOnce(progress(2, "installed"));
    install.resolve();
    await pending;
    expect(env.store.getSnapshot()).toMatchObject({
      phase: "installed",
      operationId: 2,
    });
  });

  it("does not offer restart when the Windows coordinator only accepted installation", async () => {
    const env = setup();
    await env.store.attachUpdateEvents();
    await env.store.checkUpdates();
    env.backend.snapshot.mockResolvedValueOnce(
      progress(2, "installing", { status: status(2) }),
    );
    await env.store.installUpdate(1);
    expect(env.store.getSnapshot()).toMatchObject({
      phase: "installing",
      operationId: 2,
    });
    env.send(progress(2, "installed"));
    expect(env.store.getSnapshot().phase).toBe("installed");
  });

  it("does not treat a successful call and old snapshot as proof of installation", async () => {
    const env = setup();
    await env.store.checkUpdates();
    env.backend.snapshot.mockResolvedValueOnce(
      progress(1, "checked", { status: status(1) }),
    );
    await env.store.installUpdate(1);
    expect(env.store.getSnapshot()).toMatchObject({
      phase: "error",
      status: null,
      error: { code: "UPDATE_STATUS_UNKNOWN" },
    });
    await env.store.installUpdate(1);
    expect(env.backend.install).toHaveBeenCalledOnce();
  });

  it("restores the new confirmation ID after missing the cancellation and ignores a late readback", async () => {
    const env = setup();
    await env.store.attachUpdateEvents();
    await env.store.checkUpdates();
    env.backend.install.mockRejectedValueOnce({ code: "USER_CANCELLED" });
    env.backend.snapshot.mockResolvedValueOnce(
      progress(2, "cancelled", { status: status(2) }),
    );
    await env.store.installUpdate(1);
    expect(env.store.getSnapshot()).toMatchObject({
      phase: "ready",
      operationId: 2,
    });
    await env.store.installUpdate(1);
    expect(env.backend.install).toHaveBeenCalledOnce();
    const read = deferred<UpdateProgress | null>();
    env.backend.snapshot.mockReturnValueOnce(read.promise);
    const next = env.store.installUpdate(2);
    await Promise.resolve();
    expect(env.backend.snapshot).toHaveBeenCalledTimes(3);
    env.send(progress(4, "checked", { status: status(4, false) }));
    read.resolve(progress(3, "failed"));
    await next;
    expect(env.store.getSnapshot()).toMatchObject({
      phase: "ready",
      operationId: 4,
      status: { available: false },
    });
  });

  it("restores the available update in all windows after a cancelled install event", async () => {
    const env = setup();
    await env.store.attachUpdateEvents();
    await env.store.checkUpdates();
    env.send(progress(2, "downloading", { status: status(2) }));
    env.send(progress(2, "cancelled", { status: status(2) }));
    expect(env.store.getSnapshot()).toMatchObject({
      phase: "ready",
      operationId: 2,
      error: null,
      status: { available: true },
    });
    env.send(progress(2, "downloading"));
    expect(env.store.getSnapshot().phase).toBe("ready");
  });
  it("accepts one fresh confirmation before the previous cancellation reply settles", async () => {
    const env = setup();
    await env.store.attachUpdateEvents();
    await env.store.checkUpdates();
    const previous = deferred<void>();
    const current = deferred<void>();
    env.backend.install
      .mockReturnValueOnce(previous.promise)
      .mockReturnValueOnce(current.promise);
    const first = env.store.installUpdate(1);
    env.send(progress(2, "cancelled", { status: status(2) }));
    await env.store.installUpdate(1);
    const next = env.store.installUpdate(2);
    expect(env.backend.install.mock.calls).toEqual([[1], [2]]);
    env.send(progress(3, "downloading", { downloaded: 42, status: status(3) }));
    const reads = env.backend.snapshot.mock.calls.length;
    previous.reject({ code: "USER_CANCELLED" });
    await first;
    expect(env.backend.snapshot).toHaveBeenCalledTimes(reads);
    await env.store.installUpdate(2);
    await env.store.checkUpdates();
    expect(env.backend.install).toHaveBeenCalledTimes(2);
    expect(env.backend.check).toHaveBeenCalledOnce();
    expect(env.store.getSnapshot()).toMatchObject({
      phase: "downloading",
      operationId: 3,
      progress: { downloaded: 42 },
    });
    env.send(progress(3, "installed"));
    current.resolve();
    await next;
    expect(env.store.getSnapshot().phase).toBe("installed");
  });

  it("allows retry after a failure broadcast while ignoring the old check reply", async () => {
    const env = setup();
    await env.store.attachUpdateEvents();
    const previous = deferred<UpdateStatus>();
    const current = deferred<UpdateStatus>();
    env.backend.check
      .mockReturnValueOnce(previous.promise)
      .mockReturnValueOnce(current.promise);
    const first = env.store.checkUpdates();
    env.send(progress(1, "failed"));
    const next = env.store.checkUpdates();
    expect(env.backend.check).toHaveBeenCalledTimes(2);
    previous.reject(new Error("old failure"));
    await first;
    await env.store.checkUpdates();
    expect(env.backend.check).toHaveBeenCalledTimes(2);
    expect(env.store.getSnapshot().phase).toBe("checking");
    current.resolve(status(2, false));
    await next;
    expect(env.store.getSnapshot()).toMatchObject({
      phase: "ready",
      operationId: 2,
      status: { available: false },
    });
  });

  it("requires a new confirmation after a recheck or cancellation, even for the same version", async () => {
    const env = setup();
    await env.store.attachUpdateEvents();
    await env.store.checkUpdates();
    env.send(progress(2, "checked", { status: status(2) }));
    await env.store.installUpdate(1);
    expect(env.backend.install).not.toHaveBeenCalled();
    expect(env.store.getSnapshot()).toMatchObject({
      phase: "ready",
      operationId: 2,
    });
    env.send(progress(3, "cancelled", { status: status(3) }));
    await env.store.installUpdate(2);
    expect(env.backend.install).not.toHaveBeenCalled();
    await env.store.installUpdate(3);
    expect(env.backend.install).toHaveBeenCalledExactlyOnceWith(3);
  });
  it("requires a new check when both cancellation broadcast and readback are unavailable", async () => {
    const env = setup();
    await env.store.checkUpdates();
    env.backend.install.mockRejectedValueOnce({ code: "USER_CANCELLED" });
    env.backend.snapshot.mockRejectedValueOnce(new Error("no snapshot"));
    await env.store.installUpdate(1);
    expect(env.store.getSnapshot()).toMatchObject({
      phase: "error",
      status: null,
      error: { code: "UPDATE_CANDIDATE_CHANGED" },
    });
    await env.store.installUpdate(1);
    expect(env.backend.install).toHaveBeenCalledOnce();
  });
  it("hydrates release metadata during an active download and clears the prior operation's release", async () => {
    const env = setup();
    env.backend.snapshot.mockResolvedValueOnce(
      progress(2, "downloading", {
        status: status(2),
        downloaded: 20,
        total: 100,
      }),
    );
    await env.store.attachUpdateEvents();
    await Promise.resolve();
    expect(env.store.getSnapshot()).toMatchObject({
      phase: "downloading",
      status: { operationId: 2, version: "2.0.0" },
    });
    env.send(progress(3, "downloading"));
    expect(env.store.getSnapshot()).toMatchObject({
      operationId: 3,
      status: null,
    });
  });
  it("ignores a delayed local install response once a newer operation owns the state", async () => {
    const env = setup();
    await env.store.attachUpdateEvents();
    await env.store.checkUpdates();
    const install = deferred<void>();
    env.backend.install.mockReturnValueOnce(install.promise);
    const pending = env.store.installUpdate(1);
    env.send(progress(2, "checked", { status: status(2, false) }));
    install.resolve();
    await pending;
    expect(env.store.getSnapshot()).toMatchObject({
      phase: "ready",
      operationId: 2,
      status: { available: false },
    });
  });
  it("deduplicates checks and replaces stale availability after a failed recheck", async () => {
    const env = setup();
    await env.store.checkUpdates();
    const check = deferred<UpdateStatus>();
    env.backend.check.mockReturnValueOnce(check.promise);
    const pending = env.store.checkUpdates();
    await env.store.checkUpdates();
    expect(env.backend.check).toHaveBeenCalledTimes(2);
    expect(env.store.getSnapshot()).toMatchObject({
      phase: "checking",
      status: null,
    });
    check.reject(new Error("offline"));
    await pending;
    await env.store.installUpdate(1);
    expect(env.store.getSnapshot().phase).toBe("error");
    expect(env.backend.install).not.toHaveBeenCalled();
  });

  it("requires a fresh check after an installation failure consumes the native update", async () => {
    const env = setup();
    await env.store.checkUpdates();
    env.backend.install.mockRejectedValueOnce(new Error("download failed"));
    await env.store.installUpdate(1);
    expect(env.store.getSnapshot()).toMatchObject({
      phase: "error",
      status: null,
    });
    await env.store.installUpdate(1);
    expect(env.backend.install).toHaveBeenCalledOnce();
    env.backend.check.mockResolvedValueOnce(status(2));
    await env.store.checkUpdates();
    const install = deferred<void>();
    env.backend.install.mockReturnValueOnce(install.promise);
    const first = env.store.installUpdate(2);
    await env.store.installUpdate(2);
    expect(env.backend.install).toHaveBeenCalledTimes(2);
    env.backend.snapshot.mockResolvedValueOnce(progress(3, "installed"));
    install.resolve();
    await first;
    expect(env.store.getSnapshot().phase).toBe("installed");
  });

  it("keeps download bytes and stages monotonic and makes installation terminal", async () => {
    const env = setup();
    await env.store.attachUpdateEvents();
    env.send(progress(2, "downloading", { downloaded: 80, total: 100 }));
    env.send(progress(2, "downloading", { downloaded: 20 }));
    expect(env.store.getSnapshot().progress).toMatchObject({
      downloaded: 80,
      total: 100,
    });
    env.send(progress(2, "installing"));
    env.send(progress(2, "downloading", { downloaded: 100, total: 100 }));
    expect(env.store.getSnapshot().phase).toBe("installing");
    env.send(progress(2, "installed"));
    env.send(progress(1, "failed"));
    env.send(progress(3, "checking"));
    await env.store.checkUpdates();
    expect(env.store.getSnapshot().phase).toBe("installed");
    expect(env.backend.check).not.toHaveBeenCalled();
  });

  it("recovers other windows from failed operations and ignores late packets from prior attempts", async () => {
    const env = setup();
    await env.store.attachUpdateEvents();
    env.send(progress(5, "installing"));
    const error = {
      code: "UPDATE_INSTALL_FAILED" as const,
      message: "failed",
      retryable: true,
    };
    env.send(progress(5, "failed", { error }));
    env.send(progress(5, "downloading", { downloaded: 10 }));
    expect(env.store.getSnapshot()).toMatchObject({
      phase: "error",
      status: null,
      error,
    });
    env.send(progress(6, "checking"));
    env.send(progress(6, "checked", { status: status(6) }));
    env.send(progress(5, "failed", { error }));
    expect(env.store.getSnapshot()).toMatchObject({
      phase: "ready",
      status: { operationId: 6, available: true },
      error: null,
    });
  });

  it("does not overwrite a newer remote operation with a delayed local check response", async () => {
    const env = setup();
    await env.store.attachUpdateEvents();
    const check = deferred<UpdateStatus>();
    env.backend.check.mockReturnValueOnce(check.promise);
    const pending = env.store.checkUpdates();
    env.send(progress(1, "checked", { status: status(1) }));
    env.send(progress(2, "downloading", { downloaded: 10 }));
    check.resolve(status(1));
    await pending;
    expect(env.store.getSnapshot()).toMatchObject({
      phase: "downloading",
      operationId: 2,
    });
  });

  it.each([
    "before subscription",
    "during subscription",
    "during snapshot",
  ] as const)(
    "does not let startup restore a prior approval when checking %s",
    async (timing) => {
      const { store, backend } = setup();
      const hydration = deferred<UpdateProgress | null>();
      const reply = deferred<UpdateStatus>();
      backend.snapshot.mockReturnValueOnce(hydration.promise);
      backend.check.mockReturnValueOnce(reply.promise);
      const pending =
        timing === "before subscription" ? store.checkUpdates() : undefined;
      const attaching = store.attachUpdateEvents();
      if (timing === "during snapshot") await attaching;
      const checking = pending ?? store.checkUpdates();
      const stop = await attaching;
      hydration.resolve(progress(7, "checked", { status: status(7) }));
      await Promise.resolve();
      expect(store.getSnapshot()).toMatchObject({
        phase: "checking",
        status: null,
      });
      await store.installUpdate(7);
      expect(backend.install).not.toHaveBeenCalled();
      const timeout = { code: "UPDATE_CHECK_TIMEOUT" };
      reply.reject(timeout);
      await checking;
      expect(store.getSnapshot()).toMatchObject({
        phase: "error",
        status: null,
        error: timeout,
      });
      backend.check.mockResolvedValueOnce(status(9, false));
      await store.checkUpdates();
      expect(store.getSnapshot()).toMatchObject({
        phase: "ready",
        status: status(9, false),
      });
      stop();
    },
  );

  it("subscribes before hydration and ignores stale hydration snapshots", async () => {
    const env = setup();
    const hydration = deferred<UpdateProgress | null>();
    env.backend.snapshot.mockReturnValueOnce(hydration.promise);
    await env.store.attachUpdateEvents();
    env.send(progress(3, "installing"));
    hydration.resolve(progress(2, "checking"));
    await Promise.resolve();
    expect(env.store.getSnapshot()).toMatchObject({
      phase: "installing",
      operationId: 3,
    });
    expect(env.backend.listen.mock.invocationCallOrder[0]).toBeLessThan(
      env.backend.snapshot.mock.invocationCallOrder[0]!,
    );
  });

  it("drops nonfinite progress and prevents callbacks after listener cleanup", async () => {
    const env = setup();
    const stop = await env.store.attachUpdateEvents();
    env.send(progress(-1, "installed"));
    expect(env.store.getSnapshot().phase).toBe("idle");
    env.send(progress(1, "downloading", { downloaded: NaN, total: Infinity }));
    expect(env.store.getSnapshot().progress).toMatchObject({
      downloaded: null,
      total: null,
    });
    stop();
    stop();
    const previous = env.store.getSnapshot();
    env.send(progress(2, "installed"));
    expect(env.store.getSnapshot()).toBe(previous);
    expect(env.stop).toHaveBeenCalledOnce();
  });

  it.each(["installing", "installed"] as const)(
    "recovers a missed %s broadcast when another window owns the update",
    async (stage) => {
      const env = setup();
      await env.store.checkUpdates();
      env.backend.check.mockRejectedValueOnce({ code: "UPDATE_BUSY" });
      env.backend.snapshot.mockResolvedValueOnce(
        progress(2, stage, { status: status(2) }),
      );
      await env.store.checkUpdates();
      expect(env.store.getSnapshot()).toMatchObject({
        phase: stage,
        operationId: 2,
        error: null,
      });
      await env.store.checkUpdates();
      expect(env.backend.check).toHaveBeenCalledTimes(2);
      expect(env.backend.snapshot).toHaveBeenCalledOnce();
      expect(env.backend.install).not.toHaveBeenCalled();
    },
  );

  it("does not restore old approval or overwrite a newer event during busy recovery", async () => {
    const env = setup();
    await env.store.attachUpdateEvents();
    await env.store.checkUpdates();
    const busy = { code: "UPDATE_BUSY" };
    env.backend.check.mockRejectedValue(busy);
    env.backend.snapshot.mockResolvedValueOnce(
      progress(1, "checked", { status: status(1) }),
    );
    await env.store.checkUpdates();
    expect(env.store.getSnapshot()).toMatchObject({
      phase: "error",
      status: null,
      error: busy,
    });
    env.backend.snapshot.mockRejectedValueOnce(new Error("no snapshot"));
    await env.store.checkUpdates();
    expect(env.store.getSnapshot()).toMatchObject({
      phase: "error",
      status: null,
      error: busy,
    });
    const snapshot = deferred<UpdateProgress>();
    env.backend.snapshot.mockReturnValueOnce(snapshot.promise);
    const pending = env.store.checkUpdates();
    await Promise.resolve();
    env.send(progress(3, "installed"));
    snapshot.resolve(progress(2, "checking"));
    await pending;
    expect(env.store.getSnapshot()).toMatchObject({
      phase: "installed",
      operationId: 3,
    });
  });

  it("does not turn another window's active operation into an error when a local request is rejected", async () => {
    const env = setup();
    await env.store.attachUpdateEvents();
    const check = deferred<UpdateStatus>();
    env.backend.check.mockReturnValueOnce(check.promise);
    const pending = env.store.checkUpdates();
    env.send(progress(2, "installing"));
    check.reject({ code: "UPDATE_BUSY" });
    await pending;
    expect(env.store.getSnapshot()).toMatchObject({
      phase: "installing",
      error: null,
    });
    env.send(
      progress(2, "failed", {
        error: {
          code: "UPDATE_INSTALL_FAILED",
          message: "failed",
          retryable: true,
        },
      }),
    );
    env.backend.check.mockResolvedValueOnce(status(3, false));
    await env.store.checkUpdates();
    expect(env.store.getSnapshot()).toMatchObject({
      phase: "ready",
      status: { available: false },
    });
  });
});
