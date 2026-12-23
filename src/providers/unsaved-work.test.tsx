import { Activity, useState } from "react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as native from "@/lib/tauri";
import {
  HostContext,
  type HostContextValue,
  type HostState,
} from "./host-context";
import { device } from "@/features/workbench/device-library.test-fixtures";
import { operation, session } from "@/features/workbench/test-fixtures";
import {
  UnsavedWorkProvider,
  UnsavedWorkScope,
  useRequestLeave,
  useUnsavedWork,
  type UnsavedWork,
} from "./unsaved-work";

vi.mock("@/lib/tauri", () => ({
  isTauri: () => true,
  setWindowWorkState: vi.fn(async () => {}),
  respondLifecycle: vi.fn(async () => {}),
  onLifecycleRequest: vi.fn(),
  onLifecycleFinished: vi.fn(),
  onLifecycleExecuting: vi.fn(async () => () => {}),
}));
vi.mock("@/providers/i18n", async () => {
  const { createTranslator } = await import("@/i18n/translate");
  const { en } = await import("@/i18n/en");
  return { useI18n: () => ({ t: createTranslator(en), language: "en" }) };
});
function Work({ work }: { work: UnsavedWork }) {
  useUnsavedWork(work);
  return null;
}
function deferred() {
  let resolve!: () => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<void>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
function CloseTool({
  scope,
  signal,
  onResult,
}: {
  scope: string;
  signal?: AbortSignal;
  onResult: (allowed: boolean) => void;
}) {
  const requestLeave = useRequestLeave();
  return (
    <button onClick={() => void requestLeave(scope, signal).then(onResult)}>
      Close tool
    </button>
  );
}
function localWindow(
  patch: Partial<HostState>,
  work?: UnsavedWork,
  generation = "1",
) {
  const host = {
    connection: { generation, attachment: { hostId: "host" } },
    state: {
      status: "ready",
      devices: [],
      devicesStale: false,
      operationSummariesReady: true,
      sessions: [],
      operationSummaries: [],
      operations: [],
      ...patch,
    },
  } as HostContextValue;
  return (
    <HostContext value={host}>
      <UnsavedWorkProvider>{work && <Work work={work} />}</UnsavedWorkProvider>
    </HostContext>
  );
}

describe("unsaved work lifecycle", () => {
  let request: ((value: native.LifecycleRequest) => void) | undefined;
  let finished: ((id: number) => void) | undefined;
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(native.respondLifecycle).mockResolvedValue(undefined);
    vi.mocked(native.setWindowWorkState).mockResolvedValue(undefined);
    vi.mocked(native.onLifecycleRequest).mockImplementation(async (handler) => {
      request = handler;
      return () => {};
    });
    vi.mocked(native.onLifecycleFinished).mockImplementation(
      async (handler) => {
        finished = handler;
        return () => {};
      },
    );
  });
  afterEach(cleanup);

  it("shows local ports and current tasks without exposing IDs or borrowing another session epoch", async () => {
    const first = { ...session("private-session"), deviceId: "device-a" };
    const second = {
      ...session("retry"),
      deviceId: "device-b",
      state: "disconnected" as const,
      reconnect: { state: "waiting" as const, attempts: "1" },
    };
    const task = {
      ...operation("private-task", first.sessionId),
      actionId: "capture.start",
      state: "queued" as const,
      target: {
        hostId: "host",
        kind: "session" as const,
        id: first.sessionId,
        sessionId: first.sessionId,
        sessionEpoch: "1",
      },
    };
    const patch: Partial<HostState> = {
      devices: [device(), device("device-b")],
      sessions: [first, second],
      operationSummaries: [
        task,
        {
          ...task,
          operationId: "other",
          actionId: "private-plugin-action",
          target: { ...task.target, hostId: "different" },
        },
        {
          ...task,
          operationId: "old",
          actionId: "session.tx",
          target: { ...task.target, sessionEpoch: "9" },
        },
        {
          ...task,
          operationId: "installer",
          actionId: "client.updater.install",
        },
      ],
      operations: [{ ...task, revision: "2", state: "running" }],
    };
    const view = render(localWindow(patch));
    act(() =>
      request?.({ id: 60, action: "install-update", windows: ["main"] }),
    );
    const details = screen.getByText("Review sessions and tasks");
    expect(screen.queryByText("Start capture")).toBeNull();
    fireEvent.click(details);
    const ports = await screen.findByRole("list", { name: "Sessions" });
    const tasks = screen.getByRole("list", { name: "Tasks" });
    expect(ports.children[0]).toHaveTextContent("Session 1 · COM9 · Connected");
    expect(ports.children[1]).toHaveTextContent(
      "Session 2 · COM2 · Waiting to retry",
    );
    expect(tasks.children).toHaveLength(3);
    expect(tasks.children[0]).toHaveTextContent(
      "Start capture · Running · Session 1",
    );
    expect(tasks.children[1]).toHaveTextContent(/^Operation · Queued$/);
    expect(tasks.children[2]).not.toHaveTextContent("Session");
    expect(screen.getByRole("dialog")).not.toHaveTextContent(
      /private-|serial-42|usb\/1/,
    );
    view.rerender(
      localWindow({
        ...patch,
        sessions: [second, first],
        devicesStale: true,
        operations: [{ ...task, revision: "3", state: "cancel_requested" }],
      }),
    );
    expect(tasks.children[0]).toHaveTextContent(
      "Start capture · Stop requested · Session 1",
    );
    expect(ports).not.toHaveTextContent(/COM9|COM2/);
    expect(screen.getByRole("status")).not.toHaveTextContent(
      "Local activity changed",
    );
    view.rerender(
      localWindow({
        ...patch,
        sessions: [{ ...first, sessionEpoch: "2" }, second],
      }),
    );
    expect(tasks.children[0]).not.toHaveTextContent("Session");
    expect(screen.getByRole("status")).toHaveTextContent(
      "Local activity changed",
    );
    screen.getByRole("region", { name: "Review sessions and tasks" }).focus();
    view.rerender(localWindow({ ...patch, error: new Error("private-error") }));
    expect(screen.getByRole("button", { name: "Install later" })).toHaveFocus();
    expect(screen.queryByText("Review sessions and tasks")).toBeNull();
    expect(screen.getByRole("dialog")).not.toHaveTextContent(
      /COM9|Start capture|private-/,
    );
    expect(native.respondLifecycle).not.toHaveBeenCalled();
  });

  it("keeps the expanded review and asks for a decision after the last operation settles", async () => {
    const task = { ...operation(), state: "running" as const };
    const view = render(localWindow({ operations: [task] }));
    act(() =>
      request?.({ id: 61, action: "install-update", windows: ["main"] }),
    );
    const summary = screen.getByText("Review sessions and tasks");
    fireEvent.click(summary);
    await screen.findByRole("list", { name: "Tasks" });
    const region = screen.getByRole("region", {
      name: "Review sessions and tasks",
    });
    region.focus();
    view.rerender(
      localWindow({
        operations: [task],
        operationSummaries: [{ ...task, revision: "2", state: "succeeded" }],
      }),
    );
    expect(region).toHaveFocus();
    expect(
      screen.getByText("No active sessions or unfinished tasks remain."),
    ).toBeVisible();
    expect(screen.queryByRole("list", { name: "Tasks" })).toBeNull();
    expect(native.respondLifecycle).not.toHaveBeenCalled();
  });

  it("keeps an installation on hold when the last active task settles, then lets this window defer it", async () => {
    const view = render(
      localWindow({
        sessions: [
          session(),
          { ...session("closed"), state: "closed" },
          {
            ...session("offline"),
            state: "disconnected",
            reconnect: { state: "waiting", attempts: "1" },
          },
        ],
        operationSummaries: [
          { ...operation("pending"), state: "queued" },
          { ...operation("stopping"), state: "cancel_requested" },
          {
            ...operation("recording"),
            actionId: "capture.start",
            state: "running",
          },
          operation("finished"),
          {
            ...operation("install"),
            actionId: "client.updater.install",
            state: "running",
          },
        ],
      }),
    );
    act(() =>
      request?.({
        id: 41,
        action: "install-update",
        windows: ["main", "secondary"],
      }),
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      "Active sessions 2 · Unfinished tasks 3",
    );
    expect(
      screen.queryByRole("button", { name: "Discard and continue" }),
    ).toBeNull();
    view.rerender(localWindow({}));
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(
        "Active sessions 0 · Unfinished tasks 0",
      ),
    );
    expect(native.respondLifecycle).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Install later" }));
    await waitFor(() =>
      expect(native.respondLifecycle).toHaveBeenCalledWith(41, false),
    );
    expect(native.respondLifecycle).toHaveBeenCalledTimes(1);
    act(() => finished?.(41));
    act(() =>
      request?.({ id: 42, action: "install-update", windows: ["main"] }),
    );
    await waitFor(() =>
      expect(native.respondLifecycle).toHaveBeenCalledWith(42, true),
    );
  });

  it("keeps drafts untouched while declining installation and retries a failed decline", async () => {
    const reply = deferred();
    vi.mocked(native.respondLifecycle).mockReturnValueOnce(reply.promise);
    const work = {
      id: "notes",
      label: "Notes",
      dirty: true,
      save: vi.fn(),
      discard: vi.fn(),
    };
    render(localWindow({ sessions: [session()] }, work));
    act(() =>
      request?.({ id: 51, action: "install-update", windows: ["main"] }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Discard and continue" }),
    );
    expect(work.discard).not.toHaveBeenCalled();
    expect(work.save).not.toHaveBeenCalled();
    expect(native.respondLifecycle).toHaveBeenCalledExactlyOnceWith(51, false);

    await act(async () => reply.reject(new Error("Decline failed")));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Decline failed",
    );
    expect(screen.getByRole("dialog")).toHaveTextContent(work.label);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(vi.mocked(native.respondLifecycle).mock.calls).toEqual([
      [51, false],
      [51, false],
    ]);
    expect(work.discard).not.toHaveBeenCalled();
    expect(work.save).not.toHaveBeenCalled();
  });

  it("ignores duplicate deferral and approval while install later is pending", async () => {
    const reply = deferred();
    vi.mocked(native.respondLifecycle).mockReturnValueOnce(reply.promise);
    render(localWindow({ sessions: [session()] }));
    act(() =>
      request?.({ id: 52, action: "install-update", windows: ["main"] }),
    );
    const later = screen.getByRole("button", { name: "Install later" });
    fireEvent.click(later);
    fireEvent.click(later);
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    fireEvent.click(
      screen.getByRole("button", { name: "Continue installation" }),
    );
    await act(async () => reply.resolve());
    expect(native.respondLifecycle).toHaveBeenCalledExactlyOnceWith(52, false);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it.each(["restart", "close"] as const)(
    "cancels a repeated %s by keyboard while the first dirty report and save are pending",
    async (action) => {
      const report = deferred();
      const saving = deferred();
      const reply = deferred();
      vi.mocked(native.setWindowWorkState).mockReturnValueOnce(report.promise);
      vi.mocked(native.respondLifecycle).mockReturnValueOnce(reply.promise);
      const work = {
        id: "draft",
        label: "Draft",
        dirty: true,
        save: vi.fn<(signal?: AbortSignal) => Promise<void>>(
          () => saving.promise,
        ),
        discard: vi.fn(),
      };
      render(localWindow({}, work));
      await waitFor(() =>
        expect(native.setWindowWorkState).toHaveBeenCalledWith(true),
      );
      const windows = action === "close" ? ["main"] : ["main", "secondary"];
      const deliver = () => request?.({ id: 54, action, windows });
      act(deliver);
      const save = screen.getByRole("button", { name: "Save and continue" });
      save.focus();
      fireEvent.click(save);
      const cancel = screen.getByRole("button", { name: "Cancel" });
      act(deliver);
      const signal = work.save.mock.calls[0]?.[0];
      expect(signal?.aborted).toBe(false);
      expect(cancel).toHaveFocus();
      fireEvent.keyDown(cancel, { key: "Escape", repeat: true });
      fireEvent.keyDown(cancel, { key: "Escape", isComposing: true });
      expect(native.respondLifecycle).not.toHaveBeenCalled();
      fireEvent.keyDown(cancel, { key: "Escape" });
      expect(signal?.aborted).toBe(true);
      act(deliver);
      expect(screen.getByRole("dialog")).toHaveAttribute(
        "data-lifecycle-phase",
        "cancelling",
      );
      await act(async () => reply.resolve());
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      await act(async () => {
        report.resolve();
        saving.resolve();
      });
      act(deliver);
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(native.respondLifecycle).toHaveBeenCalledExactlyOnceWith(
        54,
        false,
      );
      expect(work.save).toHaveBeenCalledOnce();
      expect(work.discard).not.toHaveBeenCalled();
    },
  );

  it("does not auto-approve a cancelled quit when a draft becomes clean", async () => {
    const reply = deferred();
    vi.mocked(native.respondLifecycle).mockReturnValueOnce(reply.promise);
    const work = {
      id: "notes",
      label: "Notes",
      dirty: true,
      save: vi.fn(),
      discard: vi.fn(),
    };
    const view = render(localWindow({}, work));
    const quit = () => request?.({ id: 55, action: "quit", windows: ["main"] });
    act(quit);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    view.rerender(localWindow({}, { ...work, dirty: false }));
    expect(screen.getByRole("dialog")).toHaveAttribute(
      "data-lifecycle-phase",
      "cancelling",
    );
    await act(async () => reply.resolve());
    act(quit);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(native.respondLifecycle).toHaveBeenCalledExactlyOnceWith(55, false);
  });

  it("keeps a newer deferral locked after an older window request finishes", async () => {
    const previous = deferred();
    const current = deferred();
    vi.mocked(native.respondLifecycle)
      .mockReturnValueOnce(previous.promise)
      .mockReturnValueOnce(current.promise);
    render(localWindow({ sessions: [session()] }));
    for (const id of [53, 54]) {
      act(() =>
        request?.({
          id,
          action: "install-update",
          windows: ["main", "secondary"],
        }),
      );
      fireEvent.click(screen.getByRole("button", { name: "Install later" }));
      if (id === 53) act(() => finished?.(id));
    }
    await act(async () => previous.reject(new Error("Request expired")));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("dialog")).toHaveAttribute(
      "data-lifecycle-request",
      "54",
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Continue installation" }),
    );
    await act(async () => current.resolve());
    expect(vi.mocked(native.respondLifecycle).mock.calls).toEqual([
      [53, false],
      [54, false],
    ]);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it.each([
    {
      choice: "Save",
      change: "the Host reconnects with the same activity IDs",
      generation: "2",
      before: { sessions: [session()] },
      patch: {},
      transient: false,
    },
    {
      choice: "Discard",
      change: "a different device takes the session",
      before: { sessions: [session()] },
      patch: { sessions: [{ ...session(), deviceId: "new-device" }] },
      transient: false,
    },
    {
      choice: "Save",
      change: "a different session replaces the active session",
      before: { sessions: [session("A")] },
      patch: { sessions: [session("B")] },
      transient: false,
    },
    {
      choice: "Discard",
      change: "the same session reopens with a new epoch",
      before: { sessions: [session()] },
      patch: { sessions: [{ ...session(), sessionEpoch: "2" }] },
      transient: false,
    },
    {
      choice: "Save",
      change: "a new task replaces the running task",
      before: {
        operations: [{ ...operation("A"), state: "running" as const }],
      },
      patch: {
        operationSummaries: [
          { ...operation("A"), revision: "2" },
          { ...operation("B"), state: "queued" as const },
        ],
      },
      transient: false,
    },
    {
      choice: "Save",
      change: "a session opens",
      patch: { sessions: [session()] },
      transient: false,
    },
    {
      choice: "Discard",
      change: "the Host becomes unavailable",
      patch: { operationSummariesReady: false },
      transient: false,
    },
    {
      choice: "Save",
      change: "a new task starts and ends",
      patch: { operations: [{ ...operation(), state: "running" as const }] },
      transient: true,
    },
  ])(
    "rechecks installation if $change during $choice",
    async ({ choice, patch, transient, before, generation }) => {
      const pending = deferred();
      const work = {
        id: "script",
        label: "Test script",
        dirty: true,
        save: vi.fn(() => pending.promise),
        discard: vi.fn(() => pending.promise),
      };
      const initial = before ?? (transient ? { sessions: [session()] } : {});
      const view = render(localWindow(initial, work));
      act(() =>
        request?.({ id: 50, action: "install-update", windows: ["main"] }),
      );
      fireEvent.click(
        screen.getByRole("button", { name: choice + " and continue" }),
      );
      const action = choice === "Save" ? work.save : work.discard;
      expect(action).toHaveBeenCalledOnce();
      view.rerender(localWindow({ ...initial, ...patch }, work, generation));
      if (transient) view.rerender(localWindow(initial, work));
      await act(async () => {
        pending.resolve();
        await pending.promise;
      });
      expect(native.respondLifecycle).not.toHaveBeenCalled();
      expect(screen.queryByText(work.label)).toBeNull();
      if (before)
        expect(screen.getByRole("status")).toHaveTextContent(
          "Local activity changed",
        );
      const proceed = choice === "Save";
      fireEvent.click(
        screen.getByRole("button", {
          name: proceed ? "Continue installation" : "Install later",
        }),
      );
      await waitFor(() =>
        expect(native.respondLifecycle).toHaveBeenCalledWith(50, proceed),
      );
      expect(native.respondLifecycle).toHaveBeenCalledOnce();
      expect(action).toHaveBeenCalledOnce();
    },
  );

  it("keeps confirmation when only ordering, progress and duplicate projections change", async () => {
    const pending = deferred();
    const save = vi.fn(() => pending.promise);
    const work = {
      id: "script",
      label: "Script",
      dirty: true,
      save,
      discard: vi.fn(),
    };
    const sessions = [session("A"), session("B")];
    const tasks = ["A", "B"].map((id) => ({
      ...operation(id),
      state: "running" as const,
    }));
    const view = render(localWindow({ sessions, operations: tasks }, work));
    act(() =>
      request?.({ id: 51, action: "install-update", windows: ["main"] }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Save and continue" }));
    view.rerender(
      localWindow(
        {
          sessions: [...sessions]
            .reverse()
            .map((value) => ({ ...value, revision: "2" })),
          operations: tasks,
          operationSummaries: [...tasks]
            .reverse()
            .map((value) => ({ ...value, revision: "2" })),
        },
        work,
      ),
    );
    await act(async () => pending.resolve());
    expect(native.respondLifecycle).toHaveBeenCalledWith(51, true);
    expect(native.respondLifecycle).toHaveBeenCalledOnce();
    expect(save).toHaveBeenCalledOnce();
  });

  it("counts a newly admitted task before its projection and uses the latest revision only once", () => {
    const admitted = { ...operation(), state: "running" as const };
    const settled = { ...operation(), revision: "2" };
    const view = render(localWindow({ operations: [admitted] }));
    act(() =>
      request?.({ id: 49, action: "install-update", windows: ["main"] }),
    );
    expect(screen.getByRole("status")).toHaveTextContent("Unfinished tasks 1");
    view.rerender(
      localWindow({ operations: [admitted], operationSummaries: [admitted] }),
    );
    expect(screen.getByRole("status")).toHaveTextContent("Unfinished tasks 1");
    for (const [detail, summary] of [
      [settled, admitted],
      [admitted, settled],
    ] as const) {
      view.rerender(
        localWindow({ operations: [detail], operationSummaries: [summary] }),
      );
      expect(screen.getByRole("status")).toHaveTextContent(
        "Unfinished tasks 0",
      );
    }
    expect(native.respondLifecycle).not.toHaveBeenCalled();
  });

  it("holds an install after a projection error even when the last summary was empty", () => {
    render(localWindow({ error: new Error("Activity disconnected") }));
    act(() =>
      request?.({ id: 48, action: "install-update", windows: ["main"] }),
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      "could not be verified",
    );
    expect(native.respondLifecycle).not.toHaveBeenCalled();
  });

  it("requests an explicit answer when only a session or only a task is active", async () => {
    const view = render(localWindow({ sessions: [session()] }));
    act(() =>
      request?.({ id: 43, action: "install-update", windows: ["main"] }),
    );
    expect(native.respondLifecycle).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole("button", { name: "Continue installation" }),
    );
    await waitFor(() =>
      expect(native.respondLifecycle).toHaveBeenCalledWith(43, true),
    );
    act(() => finished?.(43));
    view.rerender(
      localWindow({
        operationSummaries: [{ ...operation(), state: "cancel_requested" }],
      }),
    );
    act(() =>
      request?.({ id: 44, action: "install-update", windows: ["main"] }),
    );
    expect(screen.getByRole("status")).toHaveTextContent("Unfinished tasks 1");
    expect(native.respondLifecycle).toHaveBeenCalledOnce();
    act(() => finished?.(44));
    act(() => request?.({ id: 45, action: "quit", windows: ["main"] }));
    await waitFor(() =>
      expect(native.respondLifecycle).toHaveBeenCalledWith(45, true),
    );
  });

  it("does not treat an unverified local activity list as idle or lose dirty work on cancellation", async () => {
    const work = {
      id: "script",
      label: "Test script",
      dirty: true,
      save: vi.fn(),
      discard: vi.fn(),
    };
    const view = render(localWindow({ operationSummariesReady: false }, work));
    act(() =>
      request?.({ id: 46, action: "install-update", windows: ["main"] }),
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      "could not be verified",
    );
    expect(screen.getByRole("dialog")).toHaveTextContent(work.label);
    view.rerender(localWindow({ sessions: [session()] }, work));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() =>
      expect(native.respondLifecycle).toHaveBeenCalledWith(46, false),
    );
    expect(work.save).not.toHaveBeenCalled();
    expect(work.discard).not.toHaveBeenCalled();
    act(() => finished?.(46));
    act(() =>
      request?.({ id: 47, action: "install-update", windows: ["main"] }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Save and continue" }));
    await waitFor(() =>
      expect(native.respondLifecycle).toHaveBeenCalledWith(47, true),
    );
    expect(work.save).toHaveBeenCalledOnce();
  });
  it("updates the native work indicator only when a newly opened tool becomes dirty", async () => {
    const work: UnsavedWork = {
      id: "tool-draft",
      label: "Tool draft",
      dirty: false,
      discard: () => {},
    };
    const tree = (value?: UnsavedWork) => (
      <UnsavedWorkProvider>
        {value && <Work work={value} />}
      </UnsavedWorkProvider>
    );
    const view = render(tree());
    const indicator = vi.mocked(native.setWindowWorkState);
    await waitFor(() => expect(indicator).toHaveBeenCalledWith(false));
    indicator.mockClear();

    view.rerender(tree(work));
    expect(indicator).not.toHaveBeenCalled();
    view.rerender(tree({ ...work, dirty: true }));
    await waitFor(() => expect(indicator).toHaveBeenCalledWith(true));
    view.rerender(tree(work));
    await waitFor(() => expect(indicator).toHaveBeenLastCalledWith(false));
  });

  it("keeps a hidden page's dirty work protected and applies discard to its retained state", async () => {
    const discarded = vi.fn();
    function RetainedPage() {
      const [draft, setDraft] = useState("unsaved connected draft");
      useUnsavedWork({
        id: "retained-draft",
        label: "Retained draft",
        dirty: draft !== "",
        discard: () => {
          discarded();
          setDraft("");
        },
      });
      return <input aria-label="Retained draft" value={draft} readOnly />;
    }
    const tree = (mode: "visible" | "hidden") => (
      <UnsavedWorkProvider>
        <Activity mode={mode}>
          <RetainedPage />
        </Activity>
      </UnsavedWorkProvider>
    );
    const view = render(tree("visible"));
    await waitFor(() => expect(native.onLifecycleRequest).toHaveBeenCalled());
    view.rerender(tree("hidden"));
    act(() => request?.({ id: 81, action: "quit", windows: ["main"] }));
    expect(screen.getByRole("dialog")).toHaveTextContent("Retained draft");
    fireEvent.click(
      screen.getByRole("button", { name: "Discard and continue" }),
    );
    await waitFor(() =>
      expect(native.respondLifecycle).toHaveBeenCalledWith(81, true),
    );
    expect(discarded).toHaveBeenCalledOnce();
    act(() => finished?.(81));
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    view.rerender(tree("visible"));
    expect(screen.getByRole("textbox", { name: "Retained draft" })).toHaveValue(
      "",
    );
  });
  it("offers cancellation or explicit discard for a local draft and awaits discard before leaving", async () => {
    const removal = deferred();
    const discard = vi.fn(() => removal.promise);
    const result = vi.fn();
    render(
      <UnsavedWorkProvider>
        <CloseTool scope="connection" onResult={result} />
        <UnsavedWorkScope scope="connection">
          <Work
            work={{
              id: "parameters",
              label: "Parameters",
              dirty: true,
              discard,
            }}
          />
        </UnsavedWorkScope>
      </UnsavedWorkProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Close tool" }));
    expect(
      screen.queryByRole("button", { name: "Save and continue" }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(result).toHaveBeenCalledWith(false));
    expect(discard).not.toHaveBeenCalled();
    result.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Close tool" }));
    const action = screen.getByRole("button", { name: "Discard and continue" });
    expect(fireEvent.keyDown(action, { key: "Enter", repeat: true })).toBe(
      false,
    );
    expect(fireEvent.keyDown(action, { key: "Enter", isComposing: true })).toBe(
      false,
    );
    expect(fireEvent.keyDown(action, { key: "Enter" })).toBe(true);
    fireEvent.click(action);
    expect(discard).toHaveBeenCalledOnce();
    expect(result).not.toHaveBeenCalled();
    await act(async () => removal.resolve());
    await waitFor(() => expect(result).toHaveBeenCalledWith(true));
  });
  it("updates save availability when a dirty draft changes its persistence capability", async () => {
    const save = vi.fn(async () => {});
    const result = vi.fn();
    const work: UnsavedWork = {
      id: "editor",
      label: "Editor",
      dirty: true,
      save,
      discard: () => {},
    };
    const tree = (value: UnsavedWork) => (
      <UnsavedWorkProvider>
        <CloseTool scope="editor" onResult={result} />
        <UnsavedWorkScope scope="editor">
          <Work work={value} />
        </UnsavedWorkScope>
      </UnsavedWorkProvider>
    );
    const view = render(tree(work));
    fireEvent.click(screen.getByRole("button", { name: "Close tool" }));
    expect(
      screen.getByRole("button", { name: "Save and continue" }),
    ).toBeEnabled();
    view.rerender(tree({ ...work, save: undefined }));
    expect(
      screen.queryByRole("button", { name: "Save and continue" }),
    ).not.toBeInTheDocument();
    expect(save).not.toHaveBeenCalled();
    expect(result).not.toHaveBeenCalled();
    view.rerender(tree(work));
    fireEvent.click(screen.getByRole("button", { name: "Save and continue" }));
    await waitFor(() => expect(result).toHaveBeenCalledWith(true));
    expect(save).toHaveBeenCalledOnce();
  });
  it("settles only the requested scope and leaves other work registered", async () => {
    const saved: string[] = [];
    const result = vi.fn();
    render(
      <UnsavedWorkProvider>
        <CloseTool scope="editor" onResult={result} />
        <UnsavedWorkScope scope="editor">
          <Work
            work={{
              id: "editor",
              label: "Editor draft",
              dirty: true,
              save: async () => {
                saved.push("editor");
              },
              discard: () => {},
            }}
          />
        </UnsavedWorkScope>
        <UnsavedWorkScope scope="transfer">
          <Work
            work={{
              id: "transfer",
              label: "Transfer draft",
              dirty: true,
              save: async () => {
                saved.push("transfer");
              },
              discard: () => {},
            }}
          />
        </UnsavedWorkScope>
      </UnsavedWorkProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Close tool" }));
    expect(screen.getByRole("dialog")).toHaveTextContent("Editor draft");
    expect(screen.getByRole("dialog")).not.toHaveTextContent("Transfer draft");
    fireEvent.click(screen.getByRole("button", { name: "Save and continue" }));
    await waitFor(() => expect(result).toHaveBeenCalledWith(true));
    expect(saved).toEqual(["editor"]);
    expect(native.respondLifecycle).not.toHaveBeenCalled();
    expect(native.setWindowWorkState).toHaveBeenLastCalledWith(true);
  });
  it("cancels a scoped close without removing the draft", async () => {
    const result = vi.fn();
    render(
      <UnsavedWorkProvider>
        <CloseTool scope="editor" onResult={result} />
        <UnsavedWorkScope scope="editor">
          <Work
            work={{
              id: "editor",
              label: "Editor draft",
              dirty: true,
              save: async () => {},
              discard: () => {},
            }}
          />
        </UnsavedWorkScope>
      </UnsavedWorkProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Close tool" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(result).toHaveBeenCalledWith(false));
    fireEvent.click(screen.getByRole("button", { name: "Close tool" }));
    expect(screen.getByRole("dialog")).toHaveTextContent("Editor draft");
    const cancel = screen.getByRole("button", { name: "Cancel" });
    cancel.focus();
    fireEvent.keyDown(cancel, { key: "Escape", repeat: true });
    fireEvent.keyDown(cancel, { key: "Escape", isComposing: true });
    expect(screen.getByRole("dialog")).toHaveTextContent("Editor draft");
    expect(result).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(cancel, { key: "Escape" });
    await waitFor(() => expect(result).toHaveBeenCalledTimes(2));
    expect(result).toHaveBeenLastCalledWith(false);
  });
  it("waits for scoped discard and keeps a new edit registered during save", async () => {
    const saving = deferred();
    const result = vi.fn();
    const first = {
      id: "editor",
      label: "Editor draft",
      dirty: true,
      save: () => saving.promise,
      discard: () => {},
    };
    const tree = (work: UnsavedWork) => (
      <UnsavedWorkProvider>
        <CloseTool scope="editor" onResult={result} />
        <UnsavedWorkScope scope="editor">
          <Work work={work} />
        </UnsavedWorkScope>
      </UnsavedWorkProvider>
    );
    const view = render(tree(first));
    fireEvent.click(screen.getByRole("button", { name: "Close tool" }));
    fireEvent.click(screen.getByRole("button", { name: "Save and continue" }));
    const removal = deferred();
    view.rerender(
      tree({
        ...first,
        label: "New editor draft",
        discard: () => removal.promise,
      }),
    );
    await act(async () => saving.resolve());
    expect(result).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toHaveTextContent("New editor draft");
    fireEvent.click(
      screen.getByRole("button", { name: "Discard and continue" }),
    );
    expect(result).not.toHaveBeenCalled();
    await act(async () => removal.resolve());
    await waitFor(() => expect(result).toHaveBeenCalledWith(true));
  });
  it("aborts scoped waiting and ignores its late result after a native request", async () => {
    const saving = deferred();
    const result = vi.fn();
    let writes = 0;
    let saveSignal: AbortSignal | undefined;
    render(
      <UnsavedWorkProvider>
        <CloseTool scope="editor" onResult={result} />
        <UnsavedWorkScope scope="editor">
          <Work
            work={{
              id: "editor",
              label: "Editor draft",
              dirty: true,
              save: (signal) => {
                saveSignal = signal;
                writes++;
                return saving.promise;
              },
              discard: () => {},
            }}
          />
        </UnsavedWorkScope>
      </UnsavedWorkProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Close tool" }));
    fireEvent.click(screen.getByRole("button", { name: "Save and continue" }));
    act(() => request?.({ id: 50, action: "quit", windows: ["main"] }));
    await waitFor(() => expect(result).toHaveBeenCalledWith(false));
    expect(saveSignal?.aborted).toBe(true);
    expect(screen.getByRole("button", { name: "Saving…" })).toBeDisabled();
    expect(writes).toBe(1);
    await act(async () => saving.resolve());
    expect(native.respondLifecycle).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toHaveTextContent("Editor draft");
    fireEvent.click(
      screen.getByRole("button", { name: "Discard and continue" }),
    );
    await waitFor(() =>
      expect(native.respondLifecycle).toHaveBeenCalledWith(50, true),
    );
    expect(result).toHaveBeenCalledTimes(1);
  });
  it("resolves false on external abort and scope unmount while retaining work", async () => {
    const controller = new AbortController();
    const result = vi.fn();
    const work = {
      id: "editor",
      label: "Editor draft",
      dirty: true,
      save: async () => {},
      discard: () => {},
    };
    const tree = (show: boolean, signal?: AbortSignal) => (
      <UnsavedWorkProvider>
        <CloseTool scope="editor" signal={signal} onResult={result} />
        {show && (
          <UnsavedWorkScope scope="editor">
            <Work work={work} />
          </UnsavedWorkScope>
        )}
      </UnsavedWorkProvider>
    );
    const view = render(tree(true, controller.signal));
    fireEvent.click(screen.getByRole("button", { name: "Close tool" }));
    act(() => controller.abort());
    await waitFor(() => expect(result).toHaveBeenLastCalledWith(false));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    view.rerender(tree(true));
    fireEvent.click(screen.getByRole("button", { name: "Close tool" }));
    view.rerender(tree(false));
    await waitFor(() => expect(result).toHaveBeenCalledTimes(2));
    expect(result).toHaveBeenLastCalledWith(false);
    act(() => request?.({ id: 60, action: "quit", windows: ["main"] }));
    expect(screen.getByRole("dialog")).toHaveTextContent("Editor draft");
  });
  it("allows an empty scope without a dialog and rejects an already aborted caller", async () => {
    const result = vi.fn();
    const controller = new AbortController();
    const tree = (signal?: AbortSignal) => (
      <UnsavedWorkProvider>
        <CloseTool scope="empty" signal={signal} onResult={result} />
      </UnsavedWorkProvider>
    );
    const view = render(tree());
    fireEvent.click(screen.getByRole("button", { name: "Close tool" }));
    await waitFor(() => expect(result).toHaveBeenLastCalledWith(true));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    controller.abort();
    view.rerender(tree(controller.signal));
    fireEvent.click(screen.getByRole("button", { name: "Close tool" }));
    await waitFor(() => expect(result).toHaveBeenLastCalledWith(false));
  });
  it("retains scoped work after a failed save and resolves cancellation on provider unmount", async () => {
    const result = vi.fn();
    const view = render(
      <UnsavedWorkProvider>
        <CloseTool scope="editor" onResult={result} />
        <UnsavedWorkScope scope="editor">
          <Work
            work={{
              id: "editor",
              label: "Editor draft",
              dirty: true,
              save: async () => {
                throw new Error("Save rejected");
              },
              discard: () => {},
            }}
          />
        </UnsavedWorkScope>
      </UnsavedWorkProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Close tool" }));
    fireEvent.click(screen.getByRole("button", { name: "Save and continue" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Save rejected");
    expect(screen.getByRole("dialog")).toHaveTextContent("Editor draft");
    expect(result).not.toHaveBeenCalled();
    view.unmount();
    await waitFor(() => expect(result).toHaveBeenCalledWith(false));
    expect(native.respondLifecycle).not.toHaveBeenCalled();
  });
  it("keeps an aborted save locked until it settles and leaves the next close undecided", async () => {
    const saving = deferred();
    const controller = new AbortController();
    const result = vi.fn();
    let writes = 0;
    const work = {
      id: "editor",
      label: "Editor draft",
      dirty: true,
      save: () => {
        writes++;
        return saving.promise;
      },
      discard: () => {},
    };
    const tree = (signal?: AbortSignal) => (
      <UnsavedWorkProvider>
        <CloseTool scope="editor" signal={signal} onResult={result} />
        <UnsavedWorkScope scope="editor">
          <Work work={work} />
        </UnsavedWorkScope>
      </UnsavedWorkProvider>
    );
    const view = render(tree(controller.signal));
    fireEvent.click(screen.getByRole("button", { name: "Close tool" }));
    fireEvent.click(screen.getByRole("button", { name: "Save and continue" }));
    act(() => controller.abort());
    await waitFor(() => expect(result).toHaveBeenCalledWith(false));
    view.rerender(tree());
    fireEvent.click(screen.getByRole("button", { name: "Close tool" }));
    await waitFor(() => expect(result).toHaveBeenCalledTimes(2));
    expect(result.mock.calls).toEqual([[false], [false]]);
    await act(async () => saving.resolve());
    fireEvent.click(screen.getByRole("button", { name: "Close tool" }));
    expect(screen.getByRole("dialog")).toHaveTextContent("Editor draft");
    expect(result).toHaveBeenCalledTimes(2);
    expect(writes).toBe(1);
  });
  it("rejects a scoped close while the native lifecycle owns the save", async () => {
    const saving = deferred();
    const result = vi.fn();
    let writes = 0;
    render(
      <UnsavedWorkProvider>
        <CloseTool scope="editor" onResult={result} />
        <UnsavedWorkScope scope="editor">
          <Work
            work={{
              id: "editor",
              label: "Editor draft",
              dirty: true,
              save: () => {
                writes++;
                return saving.promise;
              },
              discard: () => {},
            }}
          />
        </UnsavedWorkScope>
      </UnsavedWorkProvider>,
    );
    const close = screen.getByRole("button", { name: "Close tool" });
    act(() => request?.({ id: 70, action: "quit", windows: ["main"] }));
    fireEvent.click(screen.getByRole("button", { name: "Save and continue" }));
    fireEvent.click(close);
    await waitFor(() => expect(result).toHaveBeenCalledWith(false));
    expect(screen.getByRole("dialog")).toHaveAttribute(
      "data-lifecycle-request",
      "70",
    );
    expect(writes).toBe(1);
    await act(async () => saving.resolve());
    await waitFor(() =>
      expect(native.respondLifecycle).toHaveBeenCalledWith(70, true),
    );
    expect(result).toHaveBeenCalledTimes(1);
  });
  it("shows one recovery dialog for a background subscription error and retries from it", async () => {
    vi.mocked(native.onLifecycleRequest).mockRejectedValueOnce(
      new Error("Cannot listen"),
    );
    const view = render(
      <UnsavedWorkProvider>
        <span>Workspace</span>
      </UnsavedWorkProvider>,
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Window close protection unavailable",
    });
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Operation failed: Cannot listen",
    );
    expect(screen.getByText("Workspace")).toBeVisible();
    view.rerender(
      <UnsavedWorkProvider>
        <span>Updated workspace</span>
      </UnsavedWorkProvider>,
    );
    expect(screen.getByRole("dialog")).toBe(dialog);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() =>
      expect(native.onLifecycleRequest).toHaveBeenCalledTimes(2),
    );
    await waitFor(() =>
      expect(native.setWindowWorkState).toHaveBeenCalledWith(false),
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
  it("preserves an independent window state failure after another window cancels", async () => {
    const report = deferred();
    vi.mocked(native.setWindowWorkState).mockReturnValueOnce(report.promise);
    render(localWindow({ sessions: [session()] }));
    await waitFor(() => expect(native.setWindowWorkState).toHaveBeenCalled());
    act(() =>
      request?.({
        id: 56,
        action: "install-update",
        windows: ["main", "secondary"],
      }),
    );
    await act(async () =>
      report.reject(new Error("Cannot report draft state")),
    );
    act(() => finished?.(56));
    expect(
      await screen.findByRole("dialog", {
        name: "Window close protection unavailable",
      }),
    ).toHaveTextContent("Cannot report draft state");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() =>
      expect(native.setWindowWorkState).toHaveBeenCalledTimes(2),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(native.respondLifecycle).not.toHaveBeenCalled();
  });

  it("stops automatic approval after an IPC failure and allows an explicit retry", async () => {
    vi.mocked(native.respondLifecycle).mockRejectedValueOnce(
      new Error("Lifecycle response failed"),
    );
    render(<UnsavedWorkProvider>{null}</UnsavedWorkProvider>);
    act(() => request?.({ id: 1, action: "quit", windows: ["main"] }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Lifecycle response failed",
    );
    expect(native.respondLifecycle).toHaveBeenCalledTimes(1);
    expect(
      screen.getByRole("button", { name: "Save and continue" }),
    ).toBeEnabled();

    fireEvent.click(screen.getByRole("button", { name: "Save and continue" }));
    await waitFor(() =>
      expect(native.respondLifecycle).toHaveBeenCalledTimes(2),
    );
    expect(native.respondLifecycle).toHaveBeenLastCalledWith(1, true);
  });
  it("translates structured native failures while retaining unsaved work", async () => {
    render(
      <UnsavedWorkProvider>
        <Work
          work={{
            id: "notes",
            label: "Notes",
            dirty: true,
            save: vi.fn().mockRejectedValue({
              code: "STORAGE_IO",
              message: "Raw native diagnostics",
              retryable: true,
            }),
            discard: vi.fn(),
          }}
        />
      </UnsavedWorkProvider>,
    );
    act(() => request?.({ id: 1, action: "quit", windows: ["main"] }));
    fireEvent.click(screen.getByRole("button", { name: "Save and continue" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not read or write application data",
    );
    expect(screen.getByRole("dialog")).toHaveTextContent("Notes");
    expect(native.respondLifecycle).not.toHaveBeenCalled();
  });
  it("publishes the latest state only after an older report settles and ignores its obsolete failure", async () => {
    const previous = deferred();
    vi.mocked(native.setWindowWorkState).mockReturnValueOnce(previous.promise);
    const view = render(<UnsavedWorkProvider>{null}</UnsavedWorkProvider>);
    await waitFor(() =>
      expect(native.setWindowWorkState).toHaveBeenCalledWith(false),
    );
    view.rerender(
      <UnsavedWorkProvider>
        <Work
          work={{
            id: "notes",
            label: "Notes",
            dirty: true,
            save: vi.fn(),
            discard: vi.fn(),
          }}
        />
      </UnsavedWorkProvider>,
    );
    expect(native.setWindowWorkState).toHaveBeenCalledOnce();
    await act(async () => previous.reject(new Error("Obsolete report failed")));
    expect(native.setWindowWorkState).toHaveBeenLastCalledWith(true);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
  it("keeps all draft names in the dialog while reporting one bounded dirty state", async () => {
    const drafts = Array.from({ length: 24 }, (_, index): UnsavedWork => ({
      id: `draft-${index}`,
      label: `${index} ${"记录".repeat(32)}`,
      dirty: true,
      discard: vi.fn(),
    }));
    render(
      <UnsavedWorkProvider>
        {drafts.map((work) => (
          <Work key={work.id} work={work} />
        ))}
      </UnsavedWorkProvider>,
    );
    await waitFor(() =>
      expect(native.setWindowWorkState).toHaveBeenLastCalledWith(true),
    );
    act(() => request?.({ id: 7, action: "quit", windows: ["main"] }));
    expect(
      screen.getAllByRole("listitem").map((item) => item.textContent),
    ).toEqual(drafts.map(({ label }) => label));
  });
  it("closes on a native cancellation broadcast and ignores a delayed copy of the finished request", async () => {
    render(
      <UnsavedWorkProvider>
        <Work
          work={{
            id: "notes",
            label: "Notes",
            dirty: true,
            save: vi.fn(),
            discard: vi.fn(),
          }}
        />
      </UnsavedWorkProvider>,
    );
    act(() =>
      request?.({ id: 8, action: "quit", windows: ["main", "secondary"] }),
    );
    expect(screen.getByRole("dialog")).toHaveAttribute(
      "data-lifecycle-request",
      "8",
    );
    vi.mocked(native.respondLifecycle).mockRejectedValueOnce(
      new Error("Request expired"),
    );
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Request expired",
    );
    act(() => finished?.(8));
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    act(() =>
      request?.({ id: 8, action: "quit", windows: ["main", "secondary"] }),
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    act(() => finished?.(9));
    act(() => request?.({ id: 9, action: "quit", windows: ["main"] }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    act(() => request?.({ id: 10, action: "quit", windows: ["main"] }));
    expect(screen.getByRole("dialog")).toHaveAttribute(
      "data-lifecycle-request",
      "10",
    );
  });
  it("retains work after leaving the page and waits for its save before approving", async () => {
    const saving = deferred();
    const save = vi.fn<(signal?: AbortSignal) => Promise<void>>(
      () => saving.promise,
    );
    const work = {
      id: "notes",
      label: "Notes",
      dirty: true,
      save,
      discard: vi.fn(),
    };
    const view = render(
      <UnsavedWorkProvider>
        <Work work={work} />
      </UnsavedWorkProvider>,
    );
    await waitFor(() =>
      expect(native.setWindowWorkState).toHaveBeenCalledWith(true),
    );
    view.rerender(
      <UnsavedWorkProvider>
        <span>Another page</span>
      </UnsavedWorkProvider>,
    );
    act(() =>
      request?.({ id: 7, action: "quit", windows: ["main", "secondary"] }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Save and continue" }));
    expect(save).toHaveBeenCalledOnce();
    const signal = save.mock.calls[0]?.[0];
    act(() =>
      request?.({ id: 7, action: "quit", windows: ["main", "secondary"] }),
    );
    expect(signal?.aborted).toBe(false);
    expect(screen.getByRole("button", { name: "Saving…" })).toBeDisabled();
    const status = screen
      .getByRole("dialog")
      .querySelector("[data-lifecycle-status]");
    expect(status).toHaveTextContent("Saving…");
    expect(native.respondLifecycle).not.toHaveBeenCalled();
    await act(async () => saving.resolve());
    await waitFor(() =>
      expect(native.respondLifecycle).toHaveBeenCalledWith(7, true),
    );
    expect(
      screen.getByRole("dialog").querySelector("[data-lifecycle-status]"),
    ).toBe(status);
    expect(status).toHaveTextContent("Waiting");
  });
  it("keeps failed work and the dialog open, then allows cancellation", async () => {
    const save = vi.fn(async () => {
      throw new Error("Disk is full");
    });
    render(
      <UnsavedWorkProvider>
        <Work
          work={{
            id: "files",
            label: "Files",
            dirty: true,
            save,
            discard: vi.fn(),
          }}
        />
      </UnsavedWorkProvider>,
    );
    act(() =>
      request?.({ id: 2, action: "install-update", windows: ["main"] }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Save and continue" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Disk is full");
    expect(native.respondLifecycle).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() =>
      expect(native.respondLifecycle).toHaveBeenCalledWith(2, false),
    );
    expect(native.setWindowWorkState).toHaveBeenLastCalledWith(true);
  });
  it("awaits durable draft removal before approving discard", async () => {
    const removing = deferred();
    const discard = vi.fn(() => removing.promise);
    render(
      <UnsavedWorkProvider>
        <Work
          work={{
            id: "notes",
            label: "Notes",
            dirty: true,
            save: vi.fn(),
            discard,
          }}
        />
      </UnsavedWorkProvider>,
    );
    act(() => request?.({ id: 3, action: "close", windows: ["secondary"] }));
    fireEvent.click(
      screen.getByRole("button", { name: "Discard and continue" }),
    );
    expect(discard).toHaveBeenCalledOnce();
    expect(native.respondLifecycle).not.toHaveBeenCalled();
    await act(async () => removing.resolve());
    await waitFor(() =>
      expect(native.respondLifecycle).toHaveBeenCalledWith(3, true),
    );
  });
});
