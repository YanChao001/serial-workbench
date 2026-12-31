import {
  cleanup,
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Toaster, toast } from "sonner";
import { clearUserLog, getUserLog } from "@/lib/user-log";
import {
  defaults,
  type CaptureStatusResult,
  type Operation,
} from "@serial-workbench/contracts";
import { I18nContext } from "@/providers/i18n-context";
import { createTranslator } from "@/i18n/translate";
import { en } from "@/i18n/en";
import { zhCN } from "@/i18n/zh-CN";
import { HostRequestError } from "@serial-workbench/host-client";
import {
  createClientDraftStore,
  type ClientDraftPort,
} from "@/features/workbench/client-drafts";
import { snapshotWindowLayout } from "@/features/workbench/window-layout-template";
import { viewDraftKey } from "@/features/workbench/draft-identity";
import { stateScopeKey } from "@/lib/host-scope";
import { HostProvider } from "@/providers/host";
import { UnsavedWorkProvider } from "@/providers/unsaved-work";
import { SettingsProvider } from "@/providers/settings";
import { HostContext, type HostContextValue } from "@/providers/host-context";
import Overview from "./overview";
import { WorkbenchTools } from "@/features/workbench/workbench-tools";
import {
  session,
  operation,
  actionCatalog,
  txItem,
} from "@/features/workbench/test-fixtures";
import * as streamPresentation from "@/features/workbench/stream-presentation";
import {
  browserClientStateStore,
  DEFAULT_CLIENT_STATE,
  type ClientStateSnapshot,
} from "@/lib/client-settings";
import { createHostConnection, type HostNativePort } from "@/lib/host-client";
import { createHostWorkspace } from "@/providers/host-controller";
import { hostConnectDevice, saveTextExport } from "@/lib/tauri";
vi.mock("@/lib/tauri", async (original) => ({
  ...(await original<typeof import("@/lib/tauri")>()),
  saveTextExport: vi.fn(),
  hostConnectDevice: vi.fn(),
}));

afterEach(() => {
  cleanup();
  toast.dismiss();
  clearUserLog();
});
beforeEach(() => {
  sessionStorage.clear();
  render(<Toaster />);
});
const i18n = { language: "en" as const, t: createTranslator(en) };
const chinese = { language: "zh" as const, t: createTranslator(zhCN) };
async function clickEnabledButton(name: string) {
  // 连接动作变为可用时会撤掉旧按钮，以取消之前的按压。
  const button = await waitFor(() => {
    const current = screen.getByRole("button", { name });
    expect(current).toBeEnabled();
    return current;
  });
  fireEvent.click(button);
}
async function connectVirtualSerial() {
  await clickEnabledButton("Open Virtual serial");
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Close session" })).toBeEnabled(),
  );
}
async function chooseWorkspace(name: string) {
  const select = await screen.findByRole("combobox", {
    name: "Choose workspace",
  });
  await waitFor(() => expect(select).toBeEnabled());
  select.focus();
  fireEvent.keyDown(select, { key: "ArrowDown" });
  const option = await screen.findByRole("option", { name });
  option.focus();
  fireEvent.keyDown(option, { key: "Enter" });
}
async function expectWorkspaceName(name: string) {
  const entry = screen.getByRole("button", { name: "Workspace" });
  fireEvent.keyDown(document, { key: "Tab" });
  fireEvent.focus(entry);
  await waitFor(() =>
    expect(entry).toHaveAccessibleDescription(`Workspace: ${name}`),
  );
  fireEvent.blur(entry);
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((accept, fail) => {
    resolve = accept;
    reject = fail;
  });
  return { promise, resolve, reject };
}
function localSnapshot(drafts: Record<string, string>): ClientStateSnapshot {
  return {
    formatVersion: "0.1",
    revision: "4",
    state: { ...structuredClone(DEFAULT_CLIENT_STATE), drafts },
  };
}
function expectDraftLocked(input: HTMLElement) {
  expect(
    input.hasAttribute("disabled") ||
      input.hasAttribute("readonly") ||
      input.closest("[inert]") !== null,
  ).toBe(true);
}

it("shows already restored drafts immediately when returning to the workbench", async () => {
  const host = readyHost();
  const read = vi
    .fn()
    .mockResolvedValueOnce(localSnapshot({ unconnected: "AT?" }))
    .mockImplementation(() => new Promise<ClientStateSnapshot>(() => {}));
  const store = createClientDraftStore({ read, save: vi.fn() });
  const content = (workbench: boolean) => (
    <I18nContext value={i18n}>
      <HostContext value={host}>
        {workbench ? <Overview draftStore={store} /> : <p>Settings page</p>}
      </HostContext>
    </I18nContext>
  );
  const view = render(content(true));
  expect(
    await screen.findByRole("textbox", { name: "Send draft" }),
  ).toHaveValue("AT?");
  view.rerender(content(false));
  view.rerender(content(true));
  expect(screen.getByRole("textbox", { name: "Send draft" })).toHaveValue(
    "AT?",
  );
  expect(read).toHaveBeenCalledTimes(1);
});
const startupError = () =>
  new HostRequestError({
    code: "HOST_START_FAILED",
    message:
      "cargo run --manifest-path D:/private/user/project/Cargo.toml token=private-token failed",
    retryable: true,
  });
function readyHost(): HostContextValue {
  const currentSession = session();
  return {
    state: {
      status: "ready",
      error: null,
      devices: [
        {
          deviceId: "device",
          hostId: "host",
          systemName: "Virtual serial",
          fingerprint: { transport: "virtual", evidence: "unreliable" },
          capabilities: currentSession.capabilities,
        },
      ],
      sessions: [currentSession],
      operations: [],
      operationSummaries: [],
      operationSummariesReady: true,
      streams: new Map(),
      catalog: actionCatalog,
      devicesStale: false,
    },
    refresh: vi.fn(),
    operationInput: vi.fn(),
    pickFile: vi.fn(),
    trustedConnect: vi.fn().mockResolvedValue(currentSession),
    metrics: vi.fn().mockRejectedValue(new Error("METRICS_UNAVAILABLE")),
    captureStatus: vi.fn(),
    readCaptureTail: vi.fn(),
    readFileReceipts: vi.fn(),
    readReplay: vi.fn(),
    searchReplay: vi.fn(),
    readFile: vi.fn(),
    fileMetadata: vi.fn(),
    sessionMetrics: vi.fn(),
    sessionInputs: vi.fn(),
    sessionAnnotations: vi.fn(),
    annotateSession: vi.fn(),
    readReplayRecord: vi.fn(),
    open: vi.fn(),
    send: vi.fn(),
    takeover: vi.fn(),
    invoke: vi.fn(),
    loadWorkspace: vi.fn(),
    listWorkspaces: vi.fn().mockResolvedValue({ workspaces: [] }),
    saveWorkspace: vi.fn(),
    saveFavorites: vi.fn(),
    rebindDevice: vi.fn(),
    recentConnections: vi
      .fn()
      .mockResolvedValue({ revision: "0", entries: [] }),
    exportWorkspace: vi.fn(),
    previewWorkspaceImport: vi.fn(),
    inspectWorkspaceConfiguration: vi.fn(),
    importWorkspaceConfiguration: vi.fn(),
    exportWorkspaceConfiguration: vi.fn(),
    refreshOperation: vi.fn(),
    waitForOperation: vi.fn(),
    checkAction: vi.fn(
      async (
        input: import("@/providers/host-context").HostActionCheckInput,
      ) => ({ actionId: input.actionId, target: input.target, allowed: true }),
    ),
    watchActions: vi.fn((inputs, listener) => {
      listener(
        inputs.map(
          (input: import("@/providers/host-context").HostActionCheckInput) => ({
            input,
            result: {
              actionId: input.actionId,
              target: input.target,
              allowed: true,
            },
            error: null,
          }),
        ),
      );
      return () => {};
    }),
    watchSession: vi.fn(() => () => {}),
  };
}
it("keeps receive rows unchanged when unrelated Host metadata updates", async () => {
  const host = readyHost();
  host.state.streams = new Map([
    ["session", { items: [txItem("tx")], error: null, trimmed: false }],
  ]);
  const time = vi.spyOn(streamPresentation, "compactStreamTime");
  const content = (value: HostContextValue) => (
    <I18nContext value={i18n}>
      <HostContext value={value}>
        <Overview />
      </HostContext>
    </I18nContext>
  );
  try {
    const view = render(content(host));
    await connectVirtualSerial();
    await screen.findByText("Hello");
    time.mockClear();
    for (let index = 0; index < 20; index++)
      view.rerender(
        content({ ...host, state: { ...host.state, operations: [] } }),
      );
    expect(time).not.toHaveBeenCalled();
    expect(screen.getByText("Hello")).toBeVisible();
  } finally {
    time.mockRestore();
  }
});

function captureStopFixture() {
  const host = readyHost();
  const reference = {
    hostId: "host",
    kind: "capture",
    id: "live",
    revision: "3",
  };
  const recording: CaptureStatusResult = {
    captureRef: reference,
    ownerOperationId: "capture",
    summary: {
      captureId: "live",
      state: "recording",
      watermarks: { written: "9", flushed: "8", synced: "7", verified: "0" },
      containerComplete: false,
      sourceContinuous: true,
    },
  };
  host.state.operations = [
    {
      ...operation("capture"),
      actionId: "capture.start",
      state: "running",
      result: { kind: "capture_status", value: recording },
    },
  ];
  host.state.operationSummaries = host.state.operations;
  host.captureStatus = vi.fn().mockResolvedValue(recording);
  const accepted: Operation = {
    ...operation("stop"),
    actionId: "capture.stop",
    target: { hostId: "host", kind: "capture", id: "live" },
    state: "queued",
  };
  host.invoke = vi.fn().mockResolvedValue(accepted);
  return { host, reference, recording, accepted };
}
async function openCaptureStop(host: HostContextValue) {
  render(
    <I18nContext value={i18n}>
      <HostContext value={host}>
        <Overview />
      </HostContext>
    </I18nContext>,
  );
  await clickEnabledButton("Capture");
  const stop = await screen.findByRole("button", { name: "Stop capture" });
  await waitFor(() => expect(stop).toBeEnabled());
  return stop;
}
async function attachment(generation: string, hostId = "host") {
  return createHostConnection({
    attachment: vi.fn().mockResolvedValue({
      generation,
      attachment: {
        hostId,
        instanceEpoch: generation,
        protocolVersion: "1.0",
        catalogVersion: "1",
        actorId: "actor",
        clientId: "client",
        requestContext: "signed-context",
        requestContextAcceptUntil: "2026-11-08T00:00:00Z",
        limits: {
          maxRequestBytes: "100000",
          maxPageItems: "100",
          maxBatchBytes: "100000",
          maxReaderQueueBytes: "100000",
          resultRetentionMs: "1000",
          maxLeaseTtlMs: "1000",
        },
      },
    }),
    request: vi.fn<HostNativePort["request"]>(async () => ({
      ok: true,
      result: { kind: "scopes", value: { scopes: [] } },
    })),
    subscribe: vi.fn(),
    unsubscribe: vi.fn().mockResolvedValue(undefined),
    rawRequest: vi.fn(),
    rawSubscribe: vi.fn(),
    rawUnsubscribe: vi.fn().mockResolvedValue(undefined),
    ack: vi.fn().mockResolvedValue(undefined),
  });
}
function workspace(
  id: string,
  name: string,
  revision = "1",
): import("@serial-workbench/contracts").WorkspaceDocumentResult {
  return {
    scope: {
      scopeId: `workspace/${id}`,
      target: { hostId: "host", kind: "workspace", id },
    },
    document: { revision, value: { ...defaults.workspace, name } },
  };
}
describe("Serial Workbench 首页", () => {
  it("keeps cancellation with business tasks and waits for its matching receipt and actual target state", async () => {
    const host = readyHost();
    const task = {
      ...operation("private-task-id"),
      actionId: "transfer.file",
      state: "running" as const,
    };
    host.state.operations = [
      task,
      { ...operation("authorization-log"), actionId: "auth.authorize" },
    ];
    host.state.catalog = [
      ...host.state.catalog,
      {
        ...host.state.catalog[0]!,
        actionId: "operation.cancel",
        targetKinds: ["operation"],
      },
    ];
    const accepted = {
      ...operation("cancel-request"),
      actionId: "operation.cancel",
      state: "queued" as const,
      target: { hostId: "host", kind: "operation", id: task.operationId },
    };
    const done = deferred<import("@serial-workbench/contracts").Operation>();
    host.invoke = vi.fn().mockResolvedValue(accepted);
    host.waitForOperation = vi.fn().mockReturnValue(done.promise);
    const content = () => (
      <I18nContext value={i18n}>
        <HostContext value={host}>
          <Overview />
        </HostContext>
      </I18nContext>
    );
    const view = render(content());
    fireEvent.pointerDown(
      await screen.findByRole("button", { name: en["workbench.tools.more"] }),
      { button: 0, ctrlKey: false },
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "Tasks" }));
    const dialog = screen.getByRole("dialog", { name: "Tasks" });
    const cancel = await within(dialog).findByRole("button", {
      name: "Cancel",
    });
    expect(dialog).not.toHaveTextContent("private-task-id");
    expect(dialog).not.toHaveTextContent("auth.authorize");
    fireEvent.click(cancel);
    await waitFor(() =>
      expect(host.waitForOperation).toHaveBeenCalledWith(
        accepted,
        expect.any(AbortSignal),
      ),
    );
    expect(host.checkAction).toHaveBeenCalledWith(
      {
        actionId: "operation.cancel",
        target: { hostId: "host", kind: "operation", id: task.operationId },
        params: { reason: "user" },
      },
      expect.any(AbortSignal),
    );
    expect(
      within(dialog).getByText(en["workbench.operation.running"]),
    ).toBeVisible();
    await act(async () =>
      done.resolve({
        ...accepted,
        state: "succeeded",
        result: {
          kind: "cancellation_requested",
          value: { operationId: task.operationId, state: "cancel_requested" },
        },
      }),
    );
    expect(
      within(dialog).getByText(en["workbench.operation.running"]),
    ).toBeVisible();
    expect(
      within(dialog).getByText(en["workbench.cancelRequested"]),
    ).toBeVisible();
    expect(cancel).toBeDisabled();
    host.state = {
      ...host.state,
      operations: [{ ...task, state: "cancelled" }],
    };
    view.rerender(content());
    expect(
      within(dialog).getByText(en["workbench.operation.cancelled"]),
    ).toBeVisible();
    expect(within(dialog).queryByRole("button", { name: "Cancel" })).toBeNull();
  });
  it.each(["host", "revision"])(
    "retires a pending startup script when the %s changes",
    async (change) => {
      async function prepare(hostId: string, revision: string) {
        const host = readyHost();
        host.connection = await attachment("1", hostId);
        const base = workspace("startup", "Bench", revision);
        base.scope.target.hostId = hostId;
        host.state = {
          ...host.state,
          workspace: base,
          devices: [],
          sessions: [],
        };
        host.loadWorkspace = vi.fn().mockResolvedValue(base);
        host.readWorkspaceStartupPlan = vi.fn().mockResolvedValue({
          scope: base.scope,
          workspaceRevision: revision,
          scripts: [
            {
              reference: {
                actionId: "example.startup.status",
                packageId: "example.startup",
                version: "1.0.0",
                archiveSha256: "5".repeat(64),
              },
              status: "matched",
              targetKinds: ["host"],
            },
          ],
        });
        return host;
      }
      const first = await prepare("host", "1");
      const next = await prepare(
        change === "host" ? "other" : "host",
        change === "host" ? "1" : "2",
      );
      if (change === "revision") next.connection = first.connection;
      const pending = deferred<Operation>();
      first.invoke = vi.fn().mockReturnValue(pending.promise);
      const content = (host: HostContextValue) => (
        <I18nContext value={i18n}>
          <HostContext value={host}>
            <Overview />
          </HostContext>
        </I18nContext>
      );
      const view = render(content(first));
      await clickEnabledButton("Workspace");
      // 无可连接设备时，工具加载并读回当前工作区的脚本计划后才显示入口。
      await waitFor(
        () =>
          expect(first.readWorkspaceStartupPlan).toHaveBeenCalledWith(
            first.state.workspace,
            expect.objectContaining({ aborted: false }),
          ),
        { timeout: 5000 },
      );
      await clickEnabledButton("Connections & scripts");
      await clickEnabledButton("Select script example.startup.status");
      fireEvent.click(screen.getByRole("combobox", { name: "Run target" }));
      fireEvent.click(
        await screen.findByRole("option", { name: "Current Host" }),
      );
      await clickEnabledButton("Run script");
      await waitFor(() => expect(first.invoke).toHaveBeenCalledOnce());
      const [input, signal] = vi.mocked(first.invoke).mock.calls[0]!;
      expect(input).toMatchObject({
        target: { kind: "host", id: "host", hostId: "host" },
        workspaceStartup: { workspaceId: "startup", workspaceRevision: "1" },
      });
      expect(signal?.aborted).toBe(false);
      view.rerender(
        content({ ...first, state: { ...first.state, operations: [] } }),
      );
      expect(signal?.aborted).toBe(false);
      view.rerender(content(next));
      await waitFor(() => expect(signal?.aborted).toBe(true));
      await act(async () => pending.resolve(operation("old-script-receipt")));
      expect(screen.queryByText(/old-script-receipt/)).toBeNull();
      expect(first.invoke).toHaveBeenCalledOnce();
      expect(next.invoke).not.toHaveBeenCalled();
      expect(next.open).not.toHaveBeenCalled();
      expect(next.send).not.toHaveBeenCalled();
    },
  );
  it("keeps workspace focus during a directory read and offers no routine reload", async () => {
    const host = readyHost();
    host.connection = await attachment("1");
    const base = workspace("reload-current", "Current bench");
    host.state.workspace = base;
    host.loadWorkspace = vi.fn().mockResolvedValue(base);
    const directory =
      deferred<import("@serial-workbench/contracts").WorkspaceListResult>();
    host.listWorkspaces = vi.fn().mockReturnValue(directory.promise);
    render(
      <I18nContext value={i18n}>
        <HostContext value={host}>
          <Overview />
        </HostContext>
      </I18nContext>,
    );
    await clickEnabledButton("Workspace");
    const choice = await screen.findByRole("combobox", {
      name: "Choose workspace",
    });
    expect(choice).toBeEnabled();
    expect(choice).toHaveAttribute("aria-busy", "true");
    await waitFor(() => expect(choice).toHaveFocus());
    await act(async () => directory.resolve({ workspaces: [] }));
    expect(choice).toHaveFocus();
    expect(choice).toHaveAttribute("aria-busy", "false");
    expect(
      screen.queryByRole("button", { name: en["workbench.tools.reload"] }),
    ).not.toBeInTheDocument();
    expect(host.loadWorkspace).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByRole("dialog", { name: "Workspace" }), {
      key: "Escape",
    });
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Workspace" })).toBeNull(),
    );
  });
  it("keeps a connected legacy workspace clean when opening its editor and enriches ports only on explicit layout save", async () => {
    const host = readyHost();
    host.connection = await attachment("1");
    const base = workspace("connected-legacy", "Legacy bench");
    base.document.value = snapshotWindowLayout(
      base.document.value,
      [{ id: "legacy-view", sessionId: "session" }],
      host.state.sessions,
      host.state.devices,
      defaults.settings.terminal,
      {},
    );
    base.document.value.views[0]!.name = "Controller";
    Reflect.deleteProperty(base.document.value.bindings[0]!, "portName");
    const original = structuredClone(base.document.value);
    host.state.workspace = base;
    host.saveWorkspace = vi.fn(async (current, value) => ({
      ...current,
      document: { revision: "2", value },
    }));
    const draftStore = createClientDraftStore({
      read: async () => localSnapshot({}),
      save: vi.fn(),
    });
    render(
      <I18nContext value={i18n}>
        <UnsavedWorkProvider>
          <HostContext value={host}>
            <Overview draftStore={draftStore} />
          </HostContext>
        </UnsavedWorkProvider>
      </I18nContext>,
    );
    await connectVirtualSerial();
    expect(host.saveWorkspace).not.toHaveBeenCalled();
    await clickEnabledButton("Workspace");
    const editor = screen.getByRole("dialog", { name: "Workspace" });
    expect(within(editor).getByRole("button", { name: "Save" })).toBeDisabled();
    expect(base.document.value).toEqual(original);
    fireEvent.keyDown(editor, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(host.saveWorkspace).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole("button", { name: "Save current layout" }),
    );
    await waitFor(() => expect(host.saveWorkspace).toHaveBeenCalledOnce());
    expect(host.saveWorkspace).toHaveBeenCalledWith(
      base,
      {
        ...original,
        bindings: original.bindings.map((binding) => ({
          ...binding,
          portName: "Virtual serial",
        })),
      },
      expect.any(AbortSignal),
    );
    expect(base.document.value).toEqual(original);
    expect(host.trustedConnect).toHaveBeenCalledOnce();
    expect(host.send).not.toHaveBeenCalled();
    expect(host.invoke).not.toHaveBeenCalled();
  });
  it("keeps the active session and draft when the same scope arrives with reordered JSON fields", async () => {
    const host = readyHost();
    host.connection = await attachment("1");
    const base = workspace("default", "Bench");
    base.document.value = snapshotWindowLayout(
      base.document.value,
      [{ id: "saved-view", sessionId: "session" }],
      host.state.sessions,
      host.state.devices,
      defaults.settings.terminal,
      {},
    );
    host.state.workspace = base;
    host.trustedConnect = vi.fn().mockResolvedValue(session());
    const content = (value: HostContextValue) => (
      <I18nContext value={i18n}>
        <HostContext value={value}>
          <Overview />
        </HostContext>
      </I18nContext>
    );
    const view = render(content(host));
    await connectVirtualSerial();
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Close session" }),
      ).toBeEnabled(),
    );
    fireEvent.change(screen.getByRole("textbox", { name: "Send draft" }), {
      target: { value: "KEEP UNSENT" },
    });
    const reordered = {
      ...base,
      scope: {
        target: { id: "default", kind: "workspace", hostId: "host" },
        scopeId: base.scope.scopeId,
      },
    };
    expect(reordered.scope).toEqual(base.scope);
    expect(JSON.stringify(reordered.scope)).not.toBe(
      JSON.stringify(base.scope),
    );
    view.rerender(
      content({ ...host, state: { ...host.state, workspace: reordered } }),
    );
    expect(screen.getByRole("textbox", { name: "Send draft" })).toHaveValue(
      "KEEP UNSENT",
    );
    expect(screen.getByRole("button", { name: "Close session" })).toBeEnabled();
  });

  it("edits and clones a document view from the workspace menu, CAS saves and reopens independent drafts on one session", async () => {
    const ready = readyHost();
    let saved = workspace("chosen", "Bench");
    saved.document.value = snapshotWindowLayout(
      saved.document.value,
      [{ id: "saved-view", sessionId: "session" }],
      ready.state.sessions,
      ready.state.devices,
      defaults.settings.terminal,
      {},
    );
    const connection = await attachment("9");
    vi.spyOn(connection.client, "query").mockImplementation(async (query) => {
      if (query.actionId === "workspace.read")
        return { kind: "workspace", value: saved };
      throw new Error(query.actionId);
    });
    vi.spyOn(connection, "refreshScopes").mockResolvedValue([]);
    const applyDocumentIntent =
      vi.fn<typeof import("@/lib/tauri").hostApplyDocumentIntent>();
    applyDocumentIntent.mockImplementation(async (_generation, intent) => {
      if (
        intent.kind !== "workspaceSave" ||
        intent.workspaceId !== "chosen" ||
        intent.expectedRevision !== saved.document.revision
      )
        throw new Error("CAS mismatch");
      saved = {
        ...saved,
        document: { revision: "2", value: intent.params.value },
      };
      return {
        ...operation(),
        actionId: "workspace.save",
        target: saved.scope.target,
        result: { kind: "workspace", value: saved },
      };
    });
    const controller = createHostWorkspace(connection, {
      connectDevice: vi.fn(),
      chooseFile: vi.fn(),
      applyDocumentIntent,
    });
    await controller.loadWorkspace("chosen");
    const host = {
      ...ready,
      ...controller.getSnapshot(),
      state: { ...ready.state, workspace: saved },
    };
    const content = () => (
      <I18nContext value={i18n}>
        <HostContext value={host}>
          <Overview />
        </HostContext>
      </I18nContext>
    );
    const view = render(content());
    await clickEnabledButton("Workspace");
    expect(screen.getByRole("combobox", { name: "Views" })).toBeInTheDocument();
    fireEvent.change(screen.getByRole("textbox", { name: "View name" }), {
      target: { value: "Original view" },
    });
    fireEvent.keyDown(screen.getByRole("button", { name: "View actions" }), {
      key: "ArrowDown",
    });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Copy view" }));
    fireEvent.change(screen.getByRole("textbox", { name: "View name" }), {
      target: { value: "Clone view" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(saved.document.revision).toBe("2"));
    expect(applyDocumentIntent).toHaveBeenCalledWith(
      "9",
      expect.objectContaining({ expectedRevision: "1", workspaceId: "chosen" }),
    );
    expect(saved.document.value.views.map((value) => value.name)).toEqual([
      "Original view",
      "Clone view",
    ]);
    expect(saved.document.value.bindings).toHaveLength(2);
    expect(saved.document.value.bindings[1]?.deviceId).toBe("device");
    view.unmount();
    host.state.workspace = saved;
    render(content());
    fireEvent.click(await screen.findByRole("tab", { name: "Original view" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Send draft" }), {
      target: { value: "ORIGINAL" },
    });
    fireEvent.click(screen.getByRole("tab", { name: "Clone view" }));
    expect(screen.getByRole("textbox", { name: "Send draft" })).toHaveValue("");
    fireEvent.change(screen.getByRole("textbox", { name: "Send draft" }), {
      target: { value: "CLONE" },
    });
    fireEvent.click(screen.getByRole("tab", { name: "Original view" }));
    expect(screen.getByRole("textbox", { name: "Send draft" })).toHaveValue(
      "ORIGINAL",
    );
    expect(ready.open).not.toHaveBeenCalled();
    controller.dispose();
  });

  it.each(["saved.json", null])(
    "exports the Host JSON envelope through the file facade (result %s)",
    async (path) => {
      const host = readyHost();
      host.state.workspace = workspace("export", "Export bench");
      const json =
        '{"formatVersion":"0.1","kind":"workspace","value":{"name":"original envelope"}}';
      host.exportWorkspace = vi.fn().mockResolvedValue({ json });
      vi.mocked(saveTextExport).mockReset().mockResolvedValue(path);
      render(
        <I18nContext value={i18n}>
          <HostContext value={host}>
            <Overview />
          </HostContext>
        </I18nContext>,
      );
      await clickEnabledButton("Workspace");
      fireEvent.click(screen.getByRole("button", { name: "Files" }));
      fireEvent.click(screen.getByRole("button", { name: "Export" }));
      await waitFor(() =>
        expect(saveTextExport).toHaveBeenCalledWith(
          "workspace-configuration.json",
          json,
        ),
      );
      expect(
        screen.queryByRole("textbox", { name: "Exported workspace JSON" }),
      ).not.toBeInTheDocument();
    },
  );
  it("reports a real file export failure and keeps the current workspace draft", async () => {
    const host = readyHost();
    host.state.workspace = workspace("export-error", "Export bench");
    host.exportWorkspace = vi
      .fn()
      .mockResolvedValue({ json: "saved envelope" });
    vi.mocked(saveTextExport)
      .mockReset()
      .mockRejectedValue(new Error("File write failed"));
    render(
      <I18nContext value={i18n}>
        <HostContext value={host}>
          <Overview />
        </HostContext>
      </I18nContext>,
    );
    await clickEnabledButton("Workspace");
    fireEvent.change(screen.getByRole("textbox", { name: "Workspace name" }), {
      target: { value: "Unsaved local name" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Files" }));
    const exportAction = screen.getByRole("button", {
      name: "Export",
    });
    await waitFor(() => expect(exportAction).toBeEnabled());
    await act(async () => fireEvent.click(exportAction));
    await waitFor(() =>
      expect(saveTextExport).toHaveBeenCalledWith(
        "workspace-configuration.json",
        "saved envelope",
      ),
    );
    await waitFor(() => expect(screen.getByRole("alert")).toBeVisible());
    expect(screen.getByRole("alert")).not.toHaveTextContent(
      "File write failed",
    );
    expect(screen.getByRole("textbox", { name: "Workspace name" })).toHaveValue(
      "Unsaved local name",
    );
    expect(
      screen.queryByRole("textbox", { name: "Exported workspace JSON" }),
    ).not.toBeInTheDocument();
  });
  it("ignores a file export completing after the workspace target changes", async () => {
    const host = readyHost();
    host.state.workspace = workspace("old-export", "Old bench");
    host.exportWorkspace = vi.fn().mockResolvedValue({ json: "old envelope" });
    const saved = deferred<string | null>();
    vi.mocked(saveTextExport).mockReset().mockReturnValue(saved.promise);
    const content = (value: HostContextValue) => (
      <I18nContext value={i18n}>
        <HostContext value={value}>
          <Overview />
        </HostContext>
      </I18nContext>
    );
    const view = render(content(host));
    await clickEnabledButton("Workspace");
    fireEvent.click(screen.getByRole("button", { name: "Files" }));
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    await waitFor(() => expect(saveTextExport).toHaveBeenCalledOnce());
    const signal = vi.mocked(host.exportWorkspace).mock.calls[0]![1];
    view.rerender(
      content({
        ...host,
        state: {
          ...host.state,
          workspace: workspace("new-export", "New bench"),
        },
      }),
    );
    expect(signal?.aborted).toBe(true);
    await act(async () => saved.resolve("old-export.json"));
    expect(
      screen.queryByRole("textbox", { name: "Exported workspace JSON" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("old envelope")).not.toBeInTheDocument();
  });
  it("keeps current editing and disables Host actions when menu Refresh loses an established attachment", async () => {
    const connection = await attachment("8");
    const current = session();
    vi.mocked(hostConnectDevice).mockResolvedValueOnce(current);
    const scope = {
      scopeId: "session/current",
      target: {
        hostId: "host",
        kind: "session",
        id: current.sessionId,
        sessionId: current.sessionId,
        sessionEpoch: current.sessionEpoch,
      },
    };
    vi.spyOn(connection, "refreshScopes").mockResolvedValue([scope]);
    let projection: Parameters<
      typeof connection.client.subscribe
    >[1] = () => {};
    vi.spyOn(connection.client, "subscribe").mockImplementation(
      async (_scope, listener) => {
        projection = listener;
        listener({
          type: "snapshot",
          snapshot: {
            hostId: "host",
            instanceEpoch: "8",
            revision: "1",
            cursor: {
              hostId: "host",
              instanceEpoch: "8",
              scopeId: scope.scopeId,
              position: "0",
            },
            state: JSON.parse(JSON.stringify(current)),
          },
        });
        return () => {};
      },
    );
    vi.spyOn(connection.transport, "rawRequest").mockReturnValue(
      new Promise(() => {}),
    );
    let failRefresh = false;
    const loadedWorkspace = workspace("default", "Bench");
    vi.spyOn(connection.client, "query").mockImplementation(async (query) => {
      switch (query.actionId) {
        case "catalog.list":
          if (failRefresh) throw startupError();
          return {
            kind: "catalog",
            value: { catalogVersion: "1", items: actionCatalog },
          };
        case "device.list":
          return {
            kind: "devices",
            value: { devices: readyHost().state.devices, stale: false },
          };
        case "workspace.read":
          return { kind: "workspace", value: loadedWorkspace };
        case "action.check":
          return {
            kind: "action_check",
            value: {
              actionId: String(query.params.actionId),
              target: query.target,
              allowed: true,
            },
          };
        default:
          throw new Error(`Unexpected test query ${query.actionId}`);
      }
    });
    const connect = vi.fn(async () => connection);
    const port = {
      read: vi.fn().mockResolvedValue(localSnapshot({})),
      save: vi.fn().mockResolvedValue(localSnapshot({})),
    };
    const view = render(
      <I18nContext value={i18n}>
        <HostProvider enabled connect={connect}>
          <Overview draftStore={createClientDraftStore(port)} />
        </HostProvider>
      </I18nContext>,
    );
    const open = await screen.findByRole("button", {
      name: "Open Virtual serial",
    });
    await waitFor(() => expect(open).toBeEnabled());
    fireEvent.click(open);
    await screen.findByRole("tab", { selected: true });
    const tabId = screen.getByRole("tab", { selected: true }).id;
    fireEvent.change(screen.getByRole("textbox", { name: "Send draft" }), {
      target: { value: "CURRENT EDIT" },
    });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Send" })).toBeEnabled(),
    );
    failRefresh = true;
    fireEvent.keyDown(screen.getByRole("combobox", { name: "Choose device" }), {
      key: "Enter",
    });
    await screen.findByText(
      "The local service could not connect. Please retry.",
    );
    act(() =>
      projection({ type: "error", error: new Error("late old projection") }),
    );
    expect(
      await screen.findByText(
        "The local service could not connect. Please retry.",
      ),
    ).toBeVisible();
    expect(
      screen.queryByText(/cargo run|private-token|D:\/private/),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("tab", { selected: true })).toHaveAttribute(
      "id",
      tabId,
    );
    expect(screen.getByRole("textbox", { name: "Send draft" })).toHaveValue(
      "CURRENT EDIT",
    );
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "New view" })).toBeDisabled();
    expect(
      screen.queryByRole("button", { name: "Open" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Retry local service connection" }),
    ).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Save drafts" }));
    await waitFor(() =>
      expect(port.save).toHaveBeenCalledWith(
        expect.objectContaining({
          drafts: {
            [viewDraftKey(
              stateScopeKey(loadedWorkspace.scope),
              "session-session",
            )]: "CURRENT EDIT",
          },
        }),
        "4",
      ),
    );
    expect(connect).toHaveBeenCalledOnce();
    view.unmount();
  });
  it("distinguishes a workbench refresh failure from a lost host connection", async () => {
    const host = readyHost();
    host.state.error = new HostRequestError({
      code: "NOT_FOUND",
      message: "private task details",
      retryable: false,
    });
    render(
      <I18nContext value={chinese}>
        <HostContext value={host}>
          <Overview />
        </HostContext>
      </I18nContext>,
    );
    expect(await screen.findByText("部分工作台数据未能更新")).toBeVisible();
    expect(
      screen.queryByText("本机服务连接失败，请重试。"),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("private task details")).not.toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "选择设备" })).toBeEnabled();
    expect(getUserLog()).toContainEqual(
      expect.objectContaining({
        code: "NOT_FOUND",
        message: "部分工作台数据未能更新",
      }),
    );
  });

  it("keeps device-picker refresh failures localized, records their code and preserves the connected draft", async () => {
    const host = readyHost();
    const failure = new HostRequestError({
      code: "PERMISSION_DENIED",
      message:
        "cargo run --secret=EXPLICIT_FIXTURE_SECRET C:/private/fixture-user",
      retryable: false,
    });
    host.refresh = vi.fn().mockRejectedValue(failure);
    const view = (value: HostContextValue) => (
      <I18nContext value={i18n}>
        <HostContext value={value}>
          <Overview />
        </HostContext>
      </I18nContext>
    );
    const { rerender } = render(view(host));
    await connectVirtualSerial();
    fireEvent.change(screen.getByRole("textbox", { name: "Send draft" }), {
      target: { value: "CURRENT EDIT" },
    });
    fireEvent.keyDown(screen.getByRole("combobox", { name: "Choose device" }), {
      key: "Enter",
    });
    expect(host.refresh).toHaveBeenCalledWith({ enumerateDevices: true });
    // 控制器同时发布保留连接的设备目录错误。
    rerender(
      view({
        ...host,
        state: { ...host.state, error: failure, errorSource: "deviceRefresh" },
      }),
    );
    const list = screen.getByRole("listbox");
    expect(list).toHaveAttribute("aria-live", "polite");
    expect(list).toHaveAccessibleDescription(
      `${en["workbench.deviceRefreshFailed"]} ${en["nativeError.permissionDenied"]}`,
    );
    expect(list).not.toHaveTextContent("PERMISSION_DENIED");
    expect(getUserLog()).toContainEqual(
      expect.objectContaining({
        module: "connection",
        count: 1,
        context: en["workbench.deviceRefreshFailed"],
        code: "PERMISSION_DENIED",
        message: en["nativeError.permissionDenied"],
      }),
    );
    fireEvent.keyDown(screen.getByRole("listbox"), { key: "Escape" });
    expect(
      getUserLog().filter((entry) => entry.code === "PERMISSION_DENIED"),
    ).toHaveLength(1);
    expect(host.send).not.toHaveBeenCalled();
    expect(
      screen.queryByText(/EXPLICIT_FIXTURE_SECRET|cargo run|C:\/private/),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText("The local service could not connect. Please retry."),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Send draft" })).toHaveValue(
      "CURRENT EDIT",
    );
    expect(screen.getByRole("button", { name: "Send" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Close session" })).toBeEnabled();
  });
  it("keeps the local workbench on first Host failure and retries only by explicit action", async () => {
    const retry = deferred<Awaited<ReturnType<typeof createHostConnection>>>();
    const connect = vi
      .fn()
      .mockRejectedValueOnce(startupError())
      .mockImplementationOnce(() => retry.promise);
    const port = {
      read: vi
        .fn()
        .mockResolvedValue(localSnapshot({ unconnected: "STATUS?" })),
      save: vi.fn(),
    };
    render(
      <I18nContext value={chinese}>
        <HostProvider enabled connect={connect}>
          <Overview draftStore={createClientDraftStore(port)} />
        </HostProvider>
      </I18nContext>,
    );
    const draft = await screen.findByRole("textbox", { name: "发送草稿" });
    expect(draft).toHaveValue("STATUS?");
    expect(draft).toBeEnabled();
    expect(await screen.findByText("本机服务连接失败，请重试。")).toBeVisible();
    expect(screen.getByRole("heading", { name: "接收" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "发送" })).toBeDisabled();
    expect(screen.getByRole("combobox", { name: "选择设备" })).toBeDisabled();
    expect(
      screen.queryByRole("button", { name: "打开" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "新建视图" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(/cargo run|private-token|D:\/private/),
    ).not.toBeInTheDocument();
    expect(connect).toHaveBeenCalledOnce();
    const button = screen.getByRole("button", { name: "重试连接本机服务" });
    button.focus();
    expect(button).toHaveFocus();
    fireEvent.change(draft, { target: { value: "KEEP ME" } });
    fireEvent.click(button);
    await waitFor(() => expect(connect).toHaveBeenCalledTimes(2));
    // 重试按钮保持焦点，延迟出现的提示气泡也会显示同一文案。
    expect(
      await screen.findByText("正在重新连接本机服务…", { selector: "p" }),
    ).toBeVisible();
    expect(button).toHaveAccessibleName("正在重新连接本机服务…");
    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(button).toHaveFocus();
    fireEvent.click(button);
    expect(connect).toHaveBeenCalledTimes(2);
    await act(async () => retry.reject(startupError()));
    expect(button).toHaveFocus();
    expect(button).toHaveAttribute("aria-disabled", "false");
    expect(await screen.findByText("本机服务连接失败，请重试。")).toBeVisible();
    expect(screen.getByRole("textbox", { name: "发送草稿" })).toHaveValue(
      "KEEP ME",
    );
    expect(port.save).not.toHaveBeenCalled();
    expect(connect).toHaveBeenCalledTimes(2);
    expect(
      screen.queryByRole("link", { name: "诊断与恢复" }),
    ).not.toBeInTheDocument();
  });
  it("shows recovered local drafts during the first Host connection", async () => {
    const connecting =
      deferred<Awaited<ReturnType<typeof createHostConnection>>>();
    const connect = vi.fn(() => connecting.promise);
    render(
      <I18nContext value={chinese}>
        <HostProvider enabled connect={connect}>
          <Overview
            draftStore={createClientDraftStore({
              read: async () => localSnapshot({ unconnected: "RESTORED" }),
              save: vi.fn(),
            })}
          />
        </HostProvider>
      </I18nContext>,
    );
    await waitFor(() =>
      expect(screen.getByRole("textbox", { name: "发送草稿" })).toHaveValue(
        "RESTORED",
      ),
    );
    expect(await screen.findByText("正在连接本机服务…")).toBeVisible();
    const connectionLog = () =>
      getUserLog().filter((entry) => entry.module === "connection");
    expect(connectionLog()).toEqual([]);
    expect(screen.getByRole("button", { name: "发送" })).toBeDisabled();
    expect(
      screen.queryByText(/状态: connecting|状态：connecting/),
    ).not.toBeInTheDocument();
    expect(connect).toHaveBeenCalledOnce();
    await act(async () => connecting.reject(startupError()));
    expect(connectionLog()).toEqual([
      expect.objectContaining({
        level: "error",
        message: "本机服务连接失败，请重试。",
        count: 1,
      }),
    ]);
  });
  it.each(["ready", "failed"] as const)(
    "keeps the full workbench mounted through delayed draft recovery and a %s Host startup",
    async (outcome) => {
      const reading = deferred<ClientStateSnapshot>();
      const connecting =
        deferred<Awaited<ReturnType<typeof createHostConnection>>>();
      const connect = vi.fn(() => connecting.promise);
      const port = { read: vi.fn(() => reading.promise), save: vi.fn() };
      const connection = await attachment("9");
      vi.spyOn(connection, "refreshScopes").mockResolvedValue([]);
      vi.spyOn(connection.client, "query").mockImplementation(async (query) => {
        switch (query.actionId) {
          case "catalog.list":
            return {
              kind: "catalog",
              value: { catalogVersion: "1", items: actionCatalog },
            };
          case "device.list":
            return {
              kind: "devices",
              value: { devices: readyHost().state.devices, stale: false },
            };
          case "workspace.read":
            return { kind: "workspace", value: workspace("default", "Bench") };
          case "action.check":
            return {
              kind: "action_check",
              value: {
                actionId: String(query.params.actionId),
                target: query.target,
                allowed: true,
              },
            };
          default:
            throw new Error(`Unexpected startup query ${query.actionId}`);
        }
      });
      const view = render(
        <I18nContext value={i18n}>
          <HostProvider enabled connect={connect}>
            <Overview draftStore={createClientDraftStore(port)} />
          </HostProvider>
        </I18nContext>,
      );
      const shell = screen.getByTestId("serial-workbench-shell");
      const draft = screen.getByRole("textbox", { name: "Send draft" });
      const receive = screen.getByRole("region", { name: "Receive" });
      expect(receive).toBeVisible();
      expectDraftLocked(draft);
      expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
      expect(
        screen.getByRole("button", { name: "Save drafts" }),
      ).toBeDisabled();
      const progress = await screen.findByText(
        "Connecting to the local service…",
      );
      const selector = screen.getByRole("combobox", { name: "Choose device" });
      expect(selector).toBeDisabled();
      expect(selector).toHaveTextContent("Connecting…");
      expect(progress.closest("[data-sonner-toast]")).not.toBeNull();
      expect(
        within(shell).queryByText("Waiting for the local service to respond."),
      ).not.toBeInTheDocument();
      expect(port.save).not.toHaveBeenCalled();

      await act(async () =>
        reading.resolve(localSnapshot({ unconnected: "RESTORED ORIGINAL" })),
      );
      expect(screen.getByRole("textbox", { name: "Send draft" })).toBe(draft);
      expect(screen.getByRole("region", { name: "Receive" })).toBe(receive);
      expect(draft).toHaveValue("RESTORED ORIGINAL");
      expect(draft).toBeEnabled();
      expect(draft).not.toHaveAttribute("readonly");
      expect(draft.closest("[inert]")).toBeNull();
      fireEvent.change(draft, { target: { value: "EDITED WHILE CONNECTING" } });
      expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
      expect(
        screen.getByRole("combobox", { name: "Choose device" }),
      ).toBeDisabled();

      await act(async () => {
        if (outcome === "ready") connecting.resolve(connection);
        else connecting.reject(startupError());
      });
      await waitFor(() =>
        expect(
          screen.queryByText("Connecting to the local service…"),
        ).not.toBeInTheDocument(),
      );
      expect(screen.getByRole("textbox", { name: "Send draft" })).toBe(draft);
      expect(screen.getByRole("region", { name: "Receive" })).toBe(receive);
      expect(draft).toHaveValue("EDITED WHILE CONNECTING");
      if (outcome === "ready") {
        await waitFor(() =>
          expect(
            screen.getByRole("button", { name: "Open Virtual serial" }),
          ).toBeEnabled(),
        );
        expect(
          screen.queryByText(
            "The local service could not connect. Please retry.",
          ),
        ).not.toBeInTheDocument();
      } else {
        const failure = await screen.findByText(
          "The local service could not connect. Please retry.",
        );
        expect(failure.closest("[data-sonner-toast]")).not.toBeNull();
        expect(selector).toHaveTextContent("Service offline");
        expect(
          screen.getByRole("button", {
            name: "Retry local service connection",
          }),
        ).toBeEnabled();
        expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
      }
      expect(port.save).not.toHaveBeenCalled();
      expect(connect).toHaveBeenCalledOnce();
      view.unmount();
      expect(
        screen.queryByText("Connecting to the local service…"),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByText(
          "The local service could not connect. Please retry.",
        ),
      ).not.toBeInTheDocument();
      if (outcome === "failed") connection.dispose();
    },
  );
  it("waits for the real local draft read before exposing editing or saving", async () => {
    const reading = deferred<ClientStateSnapshot>();
    const port = { read: vi.fn(() => reading.promise), save: vi.fn() };
    const connect = vi.fn().mockRejectedValue(startupError());
    render(
      <I18nContext value={chinese}>
        <HostProvider enabled connect={connect}>
          <Overview draftStore={createClientDraftStore(port)} />
        </HostProvider>
      </I18nContext>,
    );
    await waitFor(() => expect(port.read).toHaveBeenCalledOnce());
    await waitFor(() =>
      expect(screen.getByText("正在恢复本地草稿…")).toBeVisible(),
    );
    expectDraftLocked(screen.getByRole("textbox", { name: "发送草稿" }));
    expect(screen.getByRole("button", { name: "保存草稿" })).toBeDisabled();
    expect(port.save).not.toHaveBeenCalled();
    await act(async () =>
      reading.resolve(localSnapshot({ unconnected: "ORIGINAL" })),
    );
    expect(
      await screen.findByRole("textbox", { name: "发送草稿" }),
    ).toHaveValue("ORIGINAL");
    expect(port.save).not.toHaveBeenCalled();
  });
  it("hydrates every saved view after the Host is ready without replacing the editor or dropping other draft keys", async () => {
    const host = readyHost();
    const document = snapshotWindowLayout(
      { ...defaults.workspace, name: "Recovered bench" },
      [
        { id: "first", sessionId: "session" },
        { id: "second", sessionId: "session" },
      ],
      host.state.sessions,
      host.state.devices,
      defaults.settings.terminal,
      {},
    );
    document.views[0]!.name = "First saved view";
    document.views[1]!.name = "Second saved view";
    host.state.workspace = {
      ...workspace("default", "Recovered bench"),
      document: { revision: "1", value: document },
    };
    const draftScope = stateScopeKey(host.state.workspace.scope);
    const reading = deferred<ClientStateSnapshot>();
    const port = {
      read: vi.fn(() => reading.promise),
      save: vi.fn<ClientDraftPort["save"]>(async (state) =>
        localSnapshot(state.drafts),
      ),
    };
    render(
      <I18nContext value={i18n}>
        <HostContext value={host}>
          <Overview draftStore={createClientDraftStore(port)} />
        </HostContext>
      </I18nContext>,
    );
    const draft = screen.getByRole("textbox", { name: "Send draft" });
    const receive = screen.getByRole("region", { name: "Receive" });
    expectDraftLocked(draft);
    expect(screen.getByRole("button", { name: "Save drafts" })).toBeDisabled();
    const tools = ["Workspace", "Devices", "Capture and replay tools"];
    for (const name of tools)
      expect(screen.getByRole("button", { name })).toBeDisabled();
    expect(port.save).not.toHaveBeenCalled();
    await act(async () =>
      reading.resolve(
        localSnapshot({
          unconnected: "UNBOUND SAVED",
          first: "FIRST SAVED",
          second: "SECOND SAVED",
        }),
      ),
    );
    expect(screen.getByRole("textbox", { name: "Send draft" })).toBe(draft);
    expect(screen.getByRole("region", { name: "Receive" })).toBe(receive);
    for (const name of tools)
      expect(screen.getByRole("button", { name })).toBeEnabled();
    fireEvent.click(screen.getByRole("tab", { name: "First saved view" }));
    expect(screen.getByRole("textbox", { name: "Send draft" })).toHaveValue(
      "FIRST SAVED",
    );
    fireEvent.click(screen.getByRole("tab", { name: "Second saved view" }));
    const selectedDraft = screen.getByRole("textbox", { name: "Send draft" });
    expect(selectedDraft).toHaveValue("SECOND SAVED");
    fireEvent.change(selectedDraft, { target: { value: "SECOND EDIT" } });
    fireEvent.click(screen.getByRole("button", { name: "Save drafts" }));
    await waitFor(() =>
      expect(port.save).toHaveBeenCalledWith(
        expect.objectContaining({
          drafts: {
            unconnected: "UNBOUND SAVED",
            [viewDraftKey(draftScope, "first")]: "FIRST SAVED",
            [viewDraftKey(draftScope, "second")]: "SECOND EDIT",
          },
        }),
        "4",
      ),
    );
    expect(host.trustedConnect).not.toHaveBeenCalled();
    expect(host.send).not.toHaveBeenCalled();
  });
  it("preserves unread and future local drafts until an explicit successful recovery", async () => {
    const snapshot = localSnapshot({ unconnected: "ORIGINAL" });
    const port = {
      read: vi
        .fn()
        .mockRejectedValueOnce({ code: "STORAGE_IO" })
        .mockResolvedValueOnce({ ...snapshot, formatVersion: "9.0" })
        .mockResolvedValue(snapshot),
      save: vi.fn(),
    };
    const connect = vi.fn().mockRejectedValue(startupError());
    render(
      <I18nContext value={chinese}>
        <HostProvider enabled connect={connect}>
          <Overview draftStore={createClientDraftStore(port)} />
        </HostProvider>
      </I18nContext>,
    );
    await waitFor(() =>
      expect(
        screen.getByText(
          "本地草稿未恢复，原件已保留。请重试或前往设置中的诊断与恢复。",
        ),
      ).toBeVisible(),
    );
    expectDraftLocked(screen.getByRole("textbox", { name: "发送草稿" }));
    expect(screen.getByRole("button", { name: "保存草稿" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "重试恢复草稿" }));
    await waitFor(() => expect(port.read).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(
        screen.getByText(
          "本地草稿未恢复，原件已保留。请重试或前往设置中的诊断与恢复。",
        ),
      ).toBeVisible(),
    );
    expectDraftLocked(screen.getByRole("textbox", { name: "发送草稿" }));
    expect(port.save).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "重试恢复草稿" }));
    expect(
      await screen.findByRole("textbox", { name: "发送草稿" }),
    ).toHaveValue("ORIGINAL");
    expect(port.save).not.toHaveBeenCalled();
    expect(connect).toHaveBeenCalledOnce();
  });
  it("keeps the preconnection draft visible when the real workspace arrives without overwriting its saved drafts", async () => {
    const online = readyHost();
    const document = snapshotWindowLayout(
      { ...defaults.workspace, name: "Restored bench" },
      [{ id: "saved-view", sessionId: "session" }],
      online.state.sessions,
      online.state.devices,
      defaults.settings.terminal,
      {},
    );
    document.views.push({
      ...document.views[0]!,
      id: "unconnected",
      name: "Saved unconnected ID",
    });
    online.saveWorkspace = vi.fn(async (base, value) => ({
      ...base,
      document: { revision: "2", value },
    }));
    const offline = readyHost();
    offline.state = {
      ...offline.state,
      status: "error",
      error: startupError(),
      devices: [],
      sessions: [],
      catalog: [],
    };
    const storage = browserClientStateStore();
    const before = storage.read();
    storage.save(
      {
        ...before.state,
        drafts: {
          unconnected: "ORIGINAL",
          "saved-view": "SAVED VIEW DRAFT",
        },
      },
      before.revision,
    );
    const port = {
      read: vi.fn(async () => storage.read()),
      save: vi.fn<ClientDraftPort["save"]>(async (state, revision) =>
        storage.save(state, revision),
      ),
    };
    const draftStore = createClientDraftStore(port);
    const content = (host: HostContextValue) => (
      <I18nContext value={i18n}>
        <HostContext value={host}>
          <Overview draftStore={draftStore} />
        </HostContext>
      </I18nContext>
    );
    const view = render(content(offline));
    const editor = await screen.findByRole("textbox", { name: "Send draft" });
    await waitFor(() => {
      expect(editor).not.toHaveAttribute("readonly");
      expect(editor).toHaveValue("ORIGINAL");
    });
    fireEvent.change(editor, { target: { value: "EDITED BEFORE CONNECT" } });
    expect(editor).toHaveValue("EDITED BEFORE CONNECT");
    online.state.workspace = {
      ...workspace("default", "Restored bench"),
      document: { revision: "1", value: document },
    };
    const draftScope = stateScopeKey(online.state.workspace.scope);
    view.rerender(content(online));
    expect(
      screen.getByRole("button", { name: "Workspace" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Send draft" })).toHaveValue(
      "EDITED BEFORE CONNECT",
    );
    const local = screen.getByRole("tab", { name: "Send draft" });
    expect(local).toHaveAttribute("aria-selected", "true");
    const tabs = screen.getAllByRole("tab");
    expect(tabs).toHaveLength(3);
    expect(new Set(tabs.map((tab) => tab.id)).size).toBe(3);
    expect(
      screen.getByRole("button", { name: "Save current layout" }),
    ).toBeDisabled();
    expect(
      await screen.findByText(
        "The current draft has no device binding. Connect before saving the window layout. Drafts can be saved separately.",
      ),
    ).toBeVisible();
    fireEvent.click(
      screen.getByRole("button", { name: "Save current layout" }),
    );
    expect(online.saveWorkspace).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("tab", { name: document.views[0]!.name }));
    expect(screen.getByRole("textbox", { name: "Send draft" })).toHaveValue(
      "SAVED VIEW DRAFT",
    );
    const colliding = screen.getByRole("tab", { name: "Saved unconnected ID" });
    fireEvent.click(colliding);
    fireEvent.change(screen.getByRole("textbox", { name: "Send draft" }), {
      target: { value: "REAL VIEW EDIT" },
    });
    fireEvent.click(local);
    expect(screen.getByRole("textbox", { name: "Send draft" })).toHaveValue(
      "EDITED BEFORE CONNECT",
    );
    fireEvent.change(screen.getByRole("textbox", { name: "Send draft" }), {
      target: { value: "LOCAL AFTER WORKSPACE" },
    });
    fireEvent.click(colliding);
    expect(screen.getByRole("textbox", { name: "Send draft" })).toHaveValue(
      "REAL VIEW EDIT",
    );
    fireEvent.change(screen.getByRole("textbox", { name: "Send draft" }), {
      target: { value: "REAL SECOND EDIT" },
    });
    fireEvent.click(local);
    expect(screen.getByRole("textbox", { name: "Send draft" })).toHaveValue(
      "LOCAL AFTER WORKSPACE",
    );
    fireEvent.click(screen.getByRole("button", { name: "Save drafts" }));
    await waitFor(() =>
      expect(port.save).toHaveBeenCalledWith(
        expect.objectContaining({
          drafts: {
            unconnected: "LOCAL AFTER WORKSPACE",
            [viewDraftKey(draftScope, "unconnected")]: "REAL SECOND EDIT",
            [viewDraftKey(draftScope, "saved-view")]: "SAVED VIEW DRAFT",
          },
        }),
        "1",
      ),
    );
    expect(online.trustedConnect).not.toHaveBeenCalled();
    expect(online.send).not.toHaveBeenCalled();
    expect(online.invoke).not.toHaveBeenCalled();
    await connectVirtualSerial();
    expect(
      screen.queryByRole("tab", { name: "Send draft" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Send draft" })).toHaveValue(
      "SAVED VIEW DRAFT",
    );
    const saveLayout = screen.getByRole("button", {
      name: "Save current layout",
    });
    expect(saveLayout).toBeEnabled();
    fireEvent.click(saveLayout);
    await waitFor(() =>
      expect(online.saveWorkspace).toHaveBeenCalledWith(
        online.state.workspace,
        expect.objectContaining({
          views: expect.arrayContaining(
            document.views.map((view) =>
              expect.objectContaining({ id: view.id }),
            ),
          ),
        }),
        expect.any(AbortSignal),
      ),
    );
    expect(
      vi.mocked(online.saveWorkspace).mock.calls[0]![1].views,
    ).toHaveLength(2);
    view.unmount();
    const restored = render(content(offline));
    expect(
      await screen.findByRole("textbox", { name: "Send draft" }),
    ).toHaveValue("LOCAL AFTER WORKSPACE");
    restored.rerender(content(online));
    fireEvent.click(screen.getByRole("tab", { name: "Saved unconnected ID" }));
    expect(screen.getByRole("textbox", { name: "Send draft" })).toHaveValue(
      "REAL SECOND EDIT",
    );
    fireEvent.click(screen.getByRole("tab", { name: "Send draft" }));
    expect(screen.getByRole("textbox", { name: "Send draft" })).toHaveValue(
      "LOCAL AFTER WORKSPACE",
    );
    expect(screen.getByRole("button", { name: "Save drafts" })).toBeDisabled();
  });
  it.each([false, true])(
    "restores an unconnected-named view draft independently from the local draft (separate saved value: %s)",
    async (hasSeparateValue) => {
      const host = readyHost();
      const document = snapshotWindowLayout(
        { ...defaults.workspace, name: "Restored bench" },
        [{ id: "unconnected", sessionId: "session" }],
        host.state.sessions,
        host.state.devices,
        defaults.settings.terminal,
        {},
      );
      host.state.workspace = {
        ...workspace("default", "Restored bench"),
        document: { revision: "1", value: document },
      };
      const draftScope = stateScopeKey(host.state.workspace.scope);
      const port = {
        read: vi.fn().mockResolvedValue(
          localSnapshot({
            unconnected: "LOCAL ORIGINAL",
            ...(hasSeparateValue ? { "view/unconnected": "VIEW SAVED" } : {}),
          }),
        ),
        save: vi.fn().mockResolvedValue(localSnapshot({})),
      };
      render(
        <I18nContext value={i18n}>
          <HostContext value={host}>
            <Overview draftStore={createClientDraftStore(port)} />
          </HostContext>
        </I18nContext>,
      );
      const draft = await screen.findByRole("textbox", { name: "Send draft" });
      expect(draft).toHaveValue(
        hasSeparateValue ? "VIEW SAVED" : "LOCAL ORIGINAL",
      );
      expect(
        screen.getByRole("button", { name: "Save drafts" }),
      ).toBeDisabled();
      fireEvent.change(draft, { target: { value: "VIEW CHANGED" } });
      fireEvent.click(screen.getByRole("button", { name: "Save drafts" }));
      await waitFor(() =>
        expect(port.save).toHaveBeenCalledWith(
          expect.objectContaining({
            drafts: {
              unconnected: "LOCAL ORIGINAL",
              [viewDraftKey(draftScope, "unconnected")]: "VIEW CHANGED",
            },
          }),
          "4",
        ),
      );
      expect(host.send).not.toHaveBeenCalled();
      expect(host.invoke).not.toHaveBeenCalled();
    },
  );
  it("moves a new local composition to the independent unconnected-named view on explicit connection", async () => {
    const online = readyHost();
    const document = snapshotWindowLayout(
      defaults.workspace,
      [{ id: "unconnected", sessionId: "session" }],
      online.state.sessions,
      online.state.devices,
      defaults.settings.terminal,
      {},
    );
    online.state.workspace = {
      ...workspace("default", "Bench"),
      document: { revision: "1", value: document },
    };
    const draftScope = stateScopeKey(online.state.workspace.scope);
    const offline = readyHost();
    offline.state = {
      ...offline.state,
      status: "error",
      error: startupError(),
      devices: [],
      sessions: [],
      catalog: [],
    };
    const port = {
      read: vi.fn().mockResolvedValue(localSnapshot({})),
      save: vi.fn().mockResolvedValue(localSnapshot({})),
    };
    const draftStore = createClientDraftStore(port);
    const content = (host: HostContextValue) => (
      <I18nContext value={i18n}>
        <HostContext value={host}>
          <Overview draftStore={draftStore} />
        </HostContext>
      </I18nContext>
    );
    const view = render(content(offline));
    fireEvent.change(
      await screen.findByRole("textbox", { name: "Send draft" }),
      { target: { value: "ATTACH LOCAL" } },
    );
    view.rerender(content(online));
    expect(screen.getByRole("textbox", { name: "Send draft" })).toHaveValue(
      "ATTACH LOCAL",
    );
    await connectVirtualSerial();
    expect(
      screen.queryByRole("tab", { name: "Send draft" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Send draft" })).toHaveValue(
      "ATTACH LOCAL",
    );
    fireEvent.click(screen.getByRole("button", { name: "Save drafts" }));
    await waitFor(() =>
      expect(port.save).toHaveBeenCalledWith(
        expect.objectContaining({
          drafts: {
            [viewDraftKey(draftScope, "unconnected")]: "ATTACH LOCAL",
          },
        }),
        "4",
      ),
    );
    expect(online.send).not.toHaveBeenCalled();
  });
  it("keeps current editing visible after a ready Host loses its attachment and workspace", async () => {
    const online = readyHost();
    online.connection = await attachment("ready");
    online.state.workspace = workspace("default", "Bench");
    const draftScope = stateScopeKey(online.state.workspace.scope);
    const port = {
      read: vi.fn().mockResolvedValue(localSnapshot({})),
      save: vi.fn().mockResolvedValue(localSnapshot({})),
    };
    const draftStore = createClientDraftStore(port);
    const content = (host: HostContextValue) => (
      <I18nContext value={i18n}>
        <HostContext value={host}>
          <Overview draftStore={draftStore} />
        </HostContext>
      </I18nContext>
    );
    const view = render(content(online));
    await connectVirtualSerial();
    fireEvent.change(screen.getByRole("textbox", { name: "Send draft" }), {
      target: { value: "CURRENT EDIT" },
    });
    const offline = readyHost();
    offline.state = {
      ...offline.state,
      status: "error",
      error: startupError(),
      devices: [],
      sessions: [],
      catalog: [],
    };
    view.rerender(content(offline));
    expect(screen.getByRole("textbox", { name: "Send draft" })).toHaveValue(
      "CURRENT EDIT",
    );
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Save drafts" }));
    await waitFor(() =>
      expect(port.save).toHaveBeenCalledWith(
        expect.objectContaining({
          drafts: {
            [viewDraftKey(draftScope, "session-session")]: "CURRENT EDIT",
          },
        }),
        "4",
      ),
    );
    expect(offline.watchSession).not.toHaveBeenCalled();
    expect(offline.checkAction).not.toHaveBeenCalled();
    expect(offline.invoke).not.toHaveBeenCalled();
  });
  it("keeps loaded workspace B active when an earlier save of A returns its real receipt", async () => {
    const host = readyHost();
    host.connection = await attachment("1");
    const first = workspace("a", "Bench A"),
      next = workspace("b", "Bench B");
    host.state.workspace = first;
    let finish!: (
      value: import("@serial-workbench/contracts").WorkspaceDocumentResult,
    ) => void;
    host.saveWorkspace = vi.fn(
      () =>
        new Promise<
          import("@serial-workbench/contracts").WorkspaceDocumentResult
        >((resolve) => {
          finish = resolve;
        }),
    );
    host.loadWorkspace = vi.fn().mockResolvedValue(next);
    host.listWorkspaces = vi.fn().mockResolvedValue({
      workspaces: [first, next].map((item) => ({
        scope: item.scope,
        name: item.document.value.name,
        revision: item.document.revision,
      })),
    });
    render(
      <I18nContext value={i18n}>
        <HostContext value={host}>
          <Overview />
        </HostContext>
      </I18nContext>,
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Save current layout" }),
    );
    await clickEnabledButton("Workspace");
    await chooseWorkspace("Bench B");
    await waitFor(() => expect(host.loadWorkspace).toHaveBeenCalled());
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    await expectWorkspaceName("Bench B");
    await act(async () => finish(workspace("a", "Late A", "2")));
    await expectWorkspaceName("Bench B");
  });
  it("does not reuse a saved base or late receipt across an attachment generation", async () => {
    const host = readyHost();
    host.connection = await attachment("1");
    host.state.workspace = workspace("a", "Old attachment");
    let finish!: (
      value: import("@serial-workbench/contracts").WorkspaceDocumentResult,
    ) => void;
    host.saveWorkspace = vi
      .fn()
      .mockResolvedValueOnce(workspace("a", "Saved old attachment", "2"))
      .mockImplementationOnce(
        () =>
          new Promise<
            import("@serial-workbench/contracts").WorkspaceDocumentResult
          >((resolve) => {
            finish = resolve;
          }),
      );
    const content = (current: HostContextValue) => (
      <I18nContext value={i18n}>
        <HostContext value={current}>
          <Overview />
        </HostContext>
      </I18nContext>
    );
    const view = render(content(host));
    fireEvent.click(
      await screen.findByRole("button", { name: "Save current layout" }),
    );
    await screen.findByRole("button", { name: "Workspace" });
    fireEvent.click(
      screen.getByRole("button", { name: "Save current layout" }),
    );
    const next = { ...readyHost(), connection: await attachment("2") };
    next.state.workspace = workspace("a", "New attachment");
    view.rerender(content(next));
    await expectWorkspaceName("New attachment");
    await act(async () => finish(workspace("a", "Late old attachment", "3")));
    await expectWorkspaceName("New attachment");
  });
  it("edits and connects the selected device B while session A remains active", async () => {
    const host = readyHost();
    host.state.devices = [
      ...host.state.devices,
      {
        ...host.state.devices[0]!,
        deviceId: "other-device",
        systemName: "Other serial",
      },
    ];
    host.trustedConnect = vi.fn(async (deviceId: string) => {
      const opened =
        deviceId === "device"
          ? session()
          : {
              ...session("other-session"),
              deviceId: "other-device",
            };
      host.state.sessions = [
        ...host.state.sessions.filter(
          (value) => value.sessionId !== opened.sessionId,
        ),
        opened,
      ];
      return opened;
    });
    render(
      <I18nContext value={i18n}>
        <HostContext value={host}>
          <Overview />
        </HostContext>
      </I18nContext>,
    );
    await connectVirtualSerial();
    const choice = screen.getByRole("combobox", { name: "Choose device" });
    choice.focus();
    fireEvent.keyDown(choice, { key: "ArrowDown" });
    const option = await screen.findByRole("option", { name: "Other serial" });
    option.focus();
    fireEvent.keyDown(option, { key: "Enter" });
    fireEvent.click(
      screen.getByRole("button", { name: /^Connection parameters/ }),
    );
    expect(screen.getByLabelText("Baud rate")).toHaveValue(
      defaults.serialConfiguration.baudRate,
    );
    fireEvent.change(screen.getByLabelText("Baud rate"), {
      target: { value: "230400" },
    });
    expect(
      screen.queryByRole("button", { name: "Use for next connection" }),
    ).toBeNull();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Open Other serial" }));
    await waitFor(() =>
      expect(host.trustedConnect).toHaveBeenCalledWith(
        "other-device",
        expect.any(AbortSignal),
        expect.objectContaining({ baudRate: "230400" }),
      ),
    );
    expect(host.invoke).not.toHaveBeenCalled();
    await screen.findByRole("tab", { name: "Other serial" });
    expect(screen.getAllByRole("tab")).toHaveLength(2);
    expect(
      screen.getByRole("tab", { name: "Virtual serial" }),
    ).toBeInTheDocument();
  });
  it("applies requested serial parameters to the next explicit native connection", async () => {
    const host = readyHost();
    host.state.sessions = [];
    host.trustedConnect = vi.fn().mockResolvedValue(session());
    render(
      <I18nContext value={i18n}>
        <HostContext value={host}>
          <Overview />
        </HostContext>
      </I18nContext>,
    );
    fireEvent.click(
      await screen.findByRole("button", { name: /^Connection parameters/ }),
    );
    fireEvent.change(screen.getByLabelText("Baud rate"), {
      target: { value: "9600" },
    });
    expect(
      screen.queryByRole("button", { name: "Use for next connection" }),
    ).toBeNull();
    expect(host.invoke).not.toHaveBeenCalled();
    expect(host.trustedConnect).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Open Virtual serial" }),
    );
    await waitFor(() =>
      expect(host.trustedConnect).toHaveBeenCalledWith(
        "device",
        expect.any(AbortSignal),
        expect.objectContaining({ baudRate: "9600" }),
      ),
    );
  });
  it("automatically restores valid per-device parameters after remount without saving invalid input", async () => {
    const host = readyHost();
    host.state.sessions = [];
    host.trustedConnect = vi.fn(async (_device, _signal, configuration) => ({
      ...session(),
      configuration: configuration ?? defaults.serialConfiguration,
    }));
    const content = () => (
      <I18nContext value={i18n}>
        <HostContext value={host}>
          <SettingsProvider>
            <Overview />
          </SettingsProvider>
        </HostContext>
      </I18nContext>
    );
    const view = render(content());
    const parameters = await screen.findByRole("button", {
      name: /^Connection parameters/,
    });
    await waitFor(() => expect(parameters).toBeEnabled());
    fireEvent.click(parameters);
    const baud = screen.getByLabelText("Baud rate");
    await waitFor(() => expect(baud).toBeEnabled());
    fireEvent.change(baud, { target: { value: "230400" } });
    const storage = browserClientStateStore();
    await waitFor(() =>
      expect(storage.read().state.connectionDefaults).toEqual([
        expect.objectContaining({
          hostId: "host",
          deviceId: "device",
          configuration: expect.objectContaining({ baudRate: "230400" }),
        }),
      ]),
    );
    fireEvent.change(baud, { target: { value: "0" } });
    await act(async () => {});
    expect(
      storage.read().state.connectionDefaults?.[0]?.configuration.baudRate,
    ).toBe("230400");
    view.unmount();
    render(content());
    await clickEnabledButton("Open Virtual serial");
    await waitFor(() =>
      expect(host.trustedConnect).toHaveBeenCalledWith(
        "device",
        expect.any(AbortSignal),
        expect.objectContaining({ baudRate: "230400" }),
      ),
    );
  });
  it("acknowledges a saved workspace revision without replacing edits made while saving", async () => {
    const host = readyHost();
    const base = {
      scope: {
        scopeId: "workspace/default",
        target: { hostId: "host", kind: "workspace", id: "default" },
      },
      document: { revision: "1", value: defaults.workspace },
    };
    host.state.workspace = base;
    let finish!: (
      value: import("@serial-workbench/contracts").WorkspaceDocumentResult,
    ) => void;
    host.saveWorkspace = vi.fn(
      () =>
        new Promise<
          import("@serial-workbench/contracts").WorkspaceDocumentResult
        >((resolve) => {
          finish = resolve;
        }),
    );
    render(
      <I18nContext value={i18n}>
        <HostContext value={host}>
          <Overview />
        </HostContext>
      </I18nContext>,
    );
    await clickEnabledButton("Workspace");
    fireEvent.change(screen.getByRole("textbox", { name: "Workspace name" }), {
      target: { value: "Submitted" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Workspace name" }), {
      target: { value: "Newer draft" },
    });
    await act(async () =>
      finish({
        ...base,
        document: {
          revision: "2",
          value: { ...defaults.workspace, name: "Submitted" },
        },
      }),
    );
    expect(screen.getByRole("textbox", { name: "Workspace name" })).toHaveValue(
      "Newer draft",
    );
    expect(host.saveWorkspace).toHaveBeenCalledWith(
      base,
      expect.objectContaining({ name: "Submitted" }),
      expect.any(AbortSignal),
    );
  });
  it("loads a workspace without connecting, sending, or starting an operation", async () => {
    const host = readyHost();
    host.state.workspace = {
      scope: {
        scopeId: "workspace/default",
        target: { hostId: "host", kind: "workspace", id: "default" },
      },
      document: { revision: "1", value: defaults.workspace },
    };
    host.listWorkspaces = vi.fn().mockResolvedValue({
      workspaces: [
        {
          scope: workspace("next", "Other bench").scope,
          name: "Other bench",
          revision: "3",
        },
      ],
    });
    host.loadWorkspace = vi.fn().mockResolvedValue({
      scope: {
        scopeId: "workspace/next",
        target: { hostId: "host", kind: "workspace", id: "next" },
      },
      document: {
        revision: "3",
        value: { ...defaults.workspace, name: "Other bench" },
      },
    });
    render(
      <I18nContext value={i18n}>
        <HostContext value={host}>
          <Overview />
        </HostContext>
      </I18nContext>,
    );
    await clickEnabledButton("Workspace");
    await chooseWorkspace("Other bench");
    await waitFor(() =>
      expect(host.loadWorkspace).toHaveBeenCalledWith(
        "next",
        expect.any(AbortSignal),
      ),
    );
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(
      screen.getByRole("button", { name: "Workspace" }),
    ).toBeInTheDocument();
    expect(host.trustedConnect).not.toHaveBeenCalled();
    expect(host.invoke).not.toHaveBeenCalled();
    expect(host.send).not.toHaveBeenCalled();
  });
  it("routes file and capture buttons through the trusted picker and real independent Host actions", async () => {
    const host = readyHost();
    host.pickFile = vi.fn().mockResolvedValue({
      reference: {
        hostId: "host",
        kind: "file",
        id: "selected",
        revision: "4",
      },
      name: "data.bin",
      length: "12",
      mime: "application/octet-stream",
    });
    host.invoke = vi.fn().mockResolvedValue(operation());
    render(
      <I18nContext value={i18n}>
        <HostContext value={host}>
          <Overview />
        </HostContext>
      </I18nContext>,
    );
    await connectVirtualSerial();
    fireEvent.click(screen.getByRole("button", { name: "Send file" }));
    await waitFor(() =>
      expect(host.invoke).toHaveBeenCalledWith(
        expect.objectContaining({
          actionId: "transfer.file",
          executionMode: "independent",
          params: expect.objectContaining({
            length: "12",
            sourceRef: {
              hostId: "host",
              kind: "file",
              id: "selected",
              revision: "4",
            },
          }),
        }),
        expect.any(AbortSignal),
      ),
    );
    expect(host.pickFile).toHaveBeenCalledWith(
      "source",
      expect.any(AbortSignal),
    );
    await clickEnabledButton("Capture");
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Start capture" }),
      ).toBeEnabled(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Start capture" }));
    await waitFor(() =>
      expect(host.invoke).toHaveBeenCalledWith(
        expect.objectContaining({
          actionId: "capture.start",
          executionMode: "independent",
        }),
        expect.any(AbortSignal),
      ),
    );
    expect(host.pickFile).toHaveBeenCalledWith(
      "captureTarget",
      expect.any(AbortSignal),
      "session",
    );
  });
  it("uses the live capture reference and explicit independent stop through the Provider", async () => {
    const host = readyHost();
    const reference = { hostId: "host", kind: "capture", id: "live" };
    host.state.operations = [
      {
        ...operation("capture"),
        actionId: "capture.start",
        state: "running",
        result: { kind: "reference", value: { resultRef: reference } },
      },
    ];
    host.state.operationSummaries = host.state.operations;
    host.captureStatus = vi.fn().mockResolvedValue({
      captureRef: reference,
      summary: {
        captureId: "live",
        state: "recording",
        watermarks: {
          written: "9",
          flushed: "8",
          synced: "7",
          verified: "0",
        },
        containerComplete: false,
        sourceContinuous: true,
      },
    });
    const accepted: Operation = {
      ...operation("stop"),
      actionId: "capture.stop",
      target: reference,
      state: "succeeded",
    };
    host.invoke = vi.fn().mockResolvedValue(accepted);
    host.waitForOperation = vi.fn().mockResolvedValue(accepted);
    render(
      <I18nContext value={i18n}>
        <HostContext value={host}>
          <Overview />
        </HostContext>
      </I18nContext>,
    );
    await clickEnabledButton("Capture");
    const stop = await screen.findByRole("button", { name: "Stop capture" });
    await waitFor(() => expect(stop).toBeEnabled());
    fireEvent.click(stop);
    await waitFor(() =>
      expect(host.invoke).toHaveBeenCalledWith(
        {
          actionId: "capture.stop",
          target: reference,
          params: { captureRef: reference },
          executionMode: "independent",
        },
        expect.any(AbortSignal),
      ),
    );
  });
  it.each(["failed", "cancelled", "unknown", "interrupted"] as const)(
    "restores capture stop after the admitted stop operation ends %s",
    async (state) => {
      const { host, accepted } = captureStopFixture();
      const waiting = deferred<Operation>();
      host.waitForOperation = vi.fn().mockReturnValue(waiting.promise);
      const stop = await openCaptureStop(host);
      fireEvent.click(stop);
      await waitFor(() =>
        expect(host.waitForOperation).toHaveBeenCalledWith(
          accepted,
          expect.any(AbortSignal),
        ),
      );
      expect(stop).toBeDisabled();
      await act(async () =>
        waiting.resolve({
          ...accepted,
          state,
          ...(state === "failed"
            ? {
                error: {
                  code: "IO",
                  message: "private/recording/path",
                  retryable: false,
                },
              }
            : {}),
        }),
      );
      await waitFor(() => expect(stop).toBeEnabled());
      expect(screen.getByRole("status")).toHaveTextContent("Recording");
      expect(document.body).not.toHaveTextContent("private/recording/path");
      fireEvent.click(stop);
      await waitFor(() => expect(host.invoke).toHaveBeenCalledTimes(2));
    },
  );
  it("keeps successful capture stop waiting separate from the recording's actual state", async () => {
    const { host, accepted } = captureStopFixture();
    const waiting = deferred<Operation>();
    host.waitForOperation = vi.fn().mockReturnValue(waiting.promise);
    const stop = await openCaptureStop(host);
    fireEvent.click(stop);
    await waitFor(() =>
      expect(host.waitForOperation).toHaveBeenCalledWith(
        accepted,
        expect.any(AbortSignal),
      ),
    );
    expect(stop).toHaveAttribute("aria-busy", "true");
    await act(async () => waiting.resolve({ ...accepted, state: "succeeded" }));
    await waitFor(() => expect(stop).toHaveAttribute("aria-busy", "false"));
    expect(stop).toBeDisabled();
    expect(screen.getByText("Recording", { exact: true })).toHaveAttribute(
      "role",
      "status",
    );
    expect(
      screen.getByText("Waiting for recording to stop", { exact: true }),
    ).toHaveAttribute("role", "status");
    expect(host.invoke).toHaveBeenCalledOnce();
  });
  it.each([
    {
      name: "operation ID",
      patch: (receipt: Operation) => ({
        ...receipt,
        operationId: "another-stop",
      }),
    },
    {
      name: "action",
      patch: (receipt: Operation) => ({
        ...receipt,
        actionId: "capture.start",
      }),
    },
    {
      name: "execution Host",
      patch: (receipt: Operation) => ({
        ...receipt,
        executionHostId: "other-host",
      }),
    },
    {
      name: "target Host",
      patch: (receipt: Operation) => ({
        ...receipt,
        target: { ...receipt.target, hostId: "other-host" },
      }),
    },
    {
      name: "target kind",
      patch: (receipt: Operation) => ({
        ...receipt,
        target: { ...receipt.target, kind: "file" },
      }),
    },
    {
      name: "target ID",
      patch: (receipt: Operation) => ({
        ...receipt,
        target: { ...receipt.target, id: "other-capture" },
      }),
    },
    {
      name: "session ID",
      patch: (receipt: Operation) => ({
        ...receipt,
        target: { ...receipt.target, sessionId: "unexpected" },
      }),
    },
    {
      name: "session epoch",
      patch: (receipt: Operation) => ({
        ...receipt,
        target: { ...receipt.target, sessionEpoch: "42" },
      }),
    },
  ])(
    "rejects a capture stop terminal receipt with a mismatching $name",
    async ({ patch }) => {
      const { host, accepted } = captureStopFixture();
      host.waitForOperation = vi
        .fn()
        .mockResolvedValue(patch({ ...accepted, state: "succeeded" }));
      const stop = await openCaptureStop(host);
      fireEvent.click(stop);
      await waitFor(() => expect(host.waitForOperation).toHaveBeenCalledOnce());
      await waitFor(() => expect(stop).toBeEnabled());
      expect(screen.getByRole("status")).toHaveTextContent("Recording");
      expect(host.invoke).toHaveBeenCalledOnce();
    },
  );
  it("rejects an admitted capture stop for a different target before starting a wait", async () => {
    const { host, accepted } = captureStopFixture();
    host.invoke = vi.fn().mockResolvedValue({
      ...accepted,
      target: { ...accepted.target, sessionEpoch: "42" },
    });
    const stop = await openCaptureStop(host);
    fireEvent.click(stop);
    await waitFor(() => expect(host.invoke).toHaveBeenCalledOnce());
    await waitFor(() => expect(stop).toBeEnabled());
    expect(host.waitForOperation).not.toHaveBeenCalled();
    expect(screen.getByRole("status")).toHaveTextContent("Recording");
  });
  it("cancels capture stop waiting on dialog close and ignores its late completion", async () => {
    const { host, accepted } = captureStopFixture();
    const waiting = deferred<Operation>();
    host.waitForOperation = vi.fn().mockReturnValue(waiting.promise);
    const stop = await openCaptureStop(host);
    fireEvent.click(stop);
    await waitFor(() => expect(host.waitForOperation).toHaveBeenCalledOnce());
    const signal = vi.mocked(host.waitForOperation).mock.calls[0]![1];
    expect(signal?.aborted).toBe(false);
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(signal?.aborted).toBe(true);
    await act(async () => waiting.resolve({ ...accepted, state: "succeeded" }));
    await clickEnabledButton("Capture");
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Stop capture" }),
      ).toBeEnabled(),
    );
    expect(screen.getByRole("status")).toHaveTextContent("Recording");
    expect(host.invoke).toHaveBeenCalledOnce();
  });
  it("浏览器草稿保存使用同一sessionStorage窗口状态并保留偏好", async () => {
    const storage = browserClientStateStore();
    const initial = storage.read();
    storage.save(
      {
        ...initial.state,
        preferences: { ...initial.state.preferences, menuBar: false },
        drafts: { "session-session": "STATUS?" },
      },
      initial.revision,
    );
    const host = readyHost();
    render(
      <I18nContext value={i18n}>
        <HostContext value={host}>
          <Overview />
        </HostContext>
      </I18nContext>,
    );
    await connectVirtualSerial();
    expect(screen.getByRole("textbox", { name: "Send draft" })).toHaveValue(
      "STATUS?",
    );
    fireEvent.change(screen.getByRole("textbox", { name: "Send draft" }), {
      target: { value: "VERSION?" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save drafts" }));
    await waitFor(() =>
      expect(storage.read().state.drafts).toEqual({
        "session-session": "VERSION?",
      }),
    );
    expect(storage.read().state.preferences.menuBar).toBe(false);
    expect(host.send).not.toHaveBeenCalled();
  });
  it("恢复窗口草稿并通过统一存储保存，不调用发送", async () => {
    const currentSession = session();
    const host: HostContextValue = {
      state: {
        status: "ready",
        error: null,
        devices: [
          {
            deviceId: "device",
            hostId: "host",
            systemName: "Virtual serial",
            fingerprint: { transport: "virtual", evidence: "unreliable" },
            capabilities: currentSession.capabilities,
          },
        ],
        sessions: [currentSession],
        operations: [],
        operationSummaries: [],
        operationSummariesReady: true,
        streams: new Map(),
        catalog: actionCatalog,
        devicesStale: false,
      },
      refresh: vi.fn(),
      operationInput: vi.fn(),
      pickFile: vi.fn(),
      trustedConnect: vi.fn().mockResolvedValue(currentSession),
      metrics: vi.fn().mockRejectedValue(new Error("METRICS_UNAVAILABLE")),
      captureStatus: vi.fn(),
      readCaptureTail: vi.fn(),
      readFileReceipts: vi.fn(),
      readReplay: vi.fn(),
      searchReplay: vi.fn(),
      readFile: vi.fn(),
      fileMetadata: vi.fn(),
      sessionMetrics: vi.fn(),
      sessionInputs: vi.fn(),
      sessionAnnotations: vi.fn(),
      annotateSession: vi.fn(),
      readReplayRecord: vi.fn(),
      open: vi.fn(),
      send: vi.fn(),
      takeover: vi.fn(),
      invoke: vi.fn(),
      loadWorkspace: vi.fn(),
      listWorkspaces: vi.fn().mockResolvedValue({ workspaces: [] }),
      saveWorkspace: vi.fn(),
      saveFavorites: vi.fn(),
      rebindDevice: vi.fn(),
      recentConnections: vi
        .fn()
        .mockResolvedValue({ revision: "0", entries: [] }),
      exportWorkspace: vi.fn(),
      previewWorkspaceImport: vi.fn(),
      inspectWorkspaceConfiguration: vi.fn(),
      importWorkspaceConfiguration: vi.fn(),
      exportWorkspaceConfiguration: vi.fn(),
      refreshOperation: vi.fn(),
      waitForOperation: vi.fn(),
      checkAction: vi.fn(
        async (
          input: import("@/providers/host-context").HostActionCheckInput,
        ) => ({
          actionId: input.actionId,
          target: input.target,
          allowed: true,
        }),
      ),
      watchActions: vi.fn((inputs, listener) => {
        listener(
          inputs.map(
            (
              input: import("@/providers/host-context").HostActionCheckInput,
            ) => ({
              input,
              result: {
                actionId: input.actionId,
                target: input.target,
                allowed: true,
              },
              error: null,
            }),
          ),
        );
        return () => {};
      }),
      watchSession: vi.fn(() => () => {}),
    };
    const draftStore = {
      getSnapshot: () => undefined,
      read: vi.fn(async () => ({ "session-session": "STATUS?" })),
      save: vi.fn().mockResolvedValue(undefined),
    };
    render(
      <I18nContext value={i18n}>
        <HostContext value={host}>
          <Overview draftStore={draftStore} />
        </HostContext>
      </I18nContext>,
    );
    await connectVirtualSerial();
    expect(screen.getByRole("textbox", { name: "Send draft" })).toHaveValue(
      "STATUS?",
    );
    fireEvent.change(screen.getByRole("textbox", { name: "Send draft" }), {
      target: { value: "VERSION?" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save drafts" }));
    await waitFor(() =>
      expect(draftStore.save).toHaveBeenCalledWith(
        { "session-session": "VERSION?" },
        expect.any(AbortSignal),
        expect.any(Function),
      ),
    );
    expect(host.send).not.toHaveBeenCalled();
  });
  it("等待默认工作区后恢复布局，并在连接错误时保留页面状态", async () => {
    const host: HostContextValue = {
      state: {
        status: "connecting",
        error: null,
        devices: [],
        sessions: [],
        operations: [],
        operationSummaries: [],
        operationSummariesReady: false,
        streams: new Map(),
        catalog: actionCatalog,
        devicesStale: false,
      },
      refresh: vi.fn(),
      operationInput: vi.fn(),
      pickFile: vi.fn(),
      trustedConnect: vi.fn(),
      metrics: vi.fn().mockRejectedValue(new Error("METRICS_UNAVAILABLE")),
      captureStatus: vi.fn(),
      readCaptureTail: vi.fn(),
      readFileReceipts: vi.fn(),
      readReplay: vi.fn(),
      searchReplay: vi.fn(),
      readFile: vi.fn(),
      fileMetadata: vi.fn(),
      sessionMetrics: vi.fn(),
      sessionInputs: vi.fn(),
      sessionAnnotations: vi.fn(),
      annotateSession: vi.fn(),
      readReplayRecord: vi.fn(),
      open: vi.fn(),
      send: vi.fn(),
      takeover: vi.fn(),
      invoke: vi.fn(),
      loadWorkspace: vi.fn(),
      listWorkspaces: vi.fn().mockResolvedValue({ workspaces: [] }),
      saveWorkspace: vi.fn(),
      saveFavorites: vi.fn(),
      rebindDevice: vi.fn(),
      recentConnections: vi
        .fn()
        .mockResolvedValue({ revision: "0", entries: [] }),
      exportWorkspace: vi.fn(),
      previewWorkspaceImport: vi.fn(),
      inspectWorkspaceConfiguration: vi.fn(),
      importWorkspaceConfiguration: vi.fn(),
      exportWorkspaceConfiguration: vi.fn(),
      refreshOperation: vi.fn(),
      waitForOperation: vi.fn(),
      checkAction: vi.fn(
        async (
          input: import("@/providers/host-context").HostActionCheckInput,
        ) => ({
          actionId: input.actionId,
          target: input.target,
          allowed: true,
        }),
      ),
      watchActions: vi.fn((inputs, listener) => {
        listener(
          inputs.map(
            (
              input: import("@/providers/host-context").HostActionCheckInput,
            ) => ({
              input,
              result: {
                actionId: input.actionId,
                target: input.target,
                allowed: true,
              },
              error: null,
            }),
          ),
        );
        return () => {};
      }),
      watchSession: vi.fn(() => () => {}),
    };
    const content = () => (
      <I18nContext value={i18n}>
        <HostContext value={{ ...host }}>
          <Overview />
        </HostContext>
      </I18nContext>
    );
    const view = render(content());
    expect(screen.queryByRole("separator")).not.toBeInTheDocument();
    const selector = () =>
      screen.getByRole("combobox", { name: "Choose device" });
    expect(selector()).toHaveTextContent("Connecting…");
    host.state = {
      ...host.state,
      status: "ready",
      workspace: {
        document: {
          revision: "1",
          value: {
            ...defaults.workspace,
            layout: { sidebarWidth: 300, panelHeight: 240 },
          },
        },
        scope: {
          scopeId: "workspace/default",
          target: { hostId: "host", kind: "workspace", id: "default" },
        },
      },
    };
    view.rerender(content());
    expect(
      await screen.findByRole("button", { name: "Workspace" }),
    ).toBeInTheDocument();
    expect(selector()).toHaveTextContent("No serial ports");
    host.state = {
      ...host.state,
      status: "error",
      error: new Error("connection closed"),
    };
    view.rerender(content());
    expect(selector()).toHaveTextContent("Service offline");
    expect(
      screen.getByRole("button", { name: "Workspace" }),
    ).toBeInTheDocument();
  });
  it("浏览器呈现真实空状态且禁用未连接Host的操作", async () => {
    localStorage.clear();
    render(
      <I18nContext value={i18n}>
        <HostProvider enabled={false}>
          <Overview />
        </HostProvider>
      </I18nContext>,
    );
    expect(screen.getByTestId("serial-workbench-shell")).toBeInTheDocument();
    expect(screen.queryByTestId("showroom")).not.toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    fireEvent.pointerDown(
      await screen.findByRole("button", { name: "Workspace menu" }),
      { button: 0, ctrlKey: false },
    );
    expect(
      screen.queryByRole("menuitem", { name: "Refresh" }),
    ).not.toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    expect(
      screen.getByRole("combobox", { name: "Choose device" }),
    ).toBeDisabled();
    expect(screen.queryByRole("tab")).not.toBeInTheDocument();
    expect(
      (await screen.findAllByText("No serial ports"))[0],
    ).toBeInTheDocument();
  });
});

it("keeps the same capture observation when its active session parent renders again", async () => {
  const host = readyHost();
  const reference = {
    hostId: "host",
    kind: "file",
    id: "target",
    revision: "3",
  };
  host.pickFile = vi.fn().mockResolvedValue({
    reference,
    name: "capture-target",
    mime: "application/octet-stream",
    length: "0",
  });
  host.fileMetadata = vi.fn().mockResolvedValue({
    fileRef: reference,
    purpose: "capture_target",
    length: "0",
    fingerprint: "c".repeat(64),
  });
  const current = session();
  const target = {
    hostId: "host",
    kind: "session",
    id: current.sessionId,
    sessionId: current.sessionId,
    sessionEpoch: current.sessionEpoch,
  };
  const context = {
    session: current,
    target,
    configuration: current.configuration,
    configurationKey: "session:1",
    recentConnections: {
      value: undefined,
      error: undefined,
      loading: false,
      attempt: 0,
      retry: vi.fn(),
    },
    writeWaitMode: "automatic" as const,
    onWriteWaitModeChange: vi.fn(),
    onConfigurationChange: vi.fn(),
    onInspectMetrics: vi.fn(),
    onInspectBytes: vi.fn(),
    beforeReplace: async () => true,
    trackCapture: async (
      start: (
        signal?: AbortSignal,
      ) => Promise<import("@serial-workbench/contracts").Operation | undefined>,
      signal?: AbortSignal,
    ) => start(signal),
    isReplay: false,
    items: [],
  };
  const content = (
    changes: Partial<
      import("@/features/workbench/workspace-layout").WorkbenchToolContext
    > = {},
  ) => (
    <I18nContext value={i18n}>
      <WorkbenchTools
        tool="captureTools"
        context={{ ...context, target: { ...target }, ...changes }}
        host={host}
        onChange={vi.fn()}
        onAcknowledged={vi.fn()}
        onLoaded={vi.fn()}
      />
    </I18nContext>
  );
  const view = render(content());
  fireEvent.click(
    await screen.findByRole("button", { name: "Select capture destination" }),
  );
  await waitFor(() =>
    expect(screen.getByRole("textbox", { name: "Recording file" })).toHaveValue(
      "capture-target",
    ),
  );
  await waitFor(() => expect(host.fileMetadata).toHaveBeenCalledOnce());
  await act(async () => {});
  const before = vi
    .mocked(host.watchActions)
    .mock.calls.filter(([inputs]) =>
      inputs.some((input) => input.actionId === "capture.start"),
    );
  expect(before.length).toBeGreaterThan(0);
  view.rerender(content());
  const after = vi
    .mocked(host.watchActions)
    .mock.calls.filter(([inputs]) =>
      inputs.some((input) => input.actionId === "capture.start"),
    );
  expect(after).toHaveLength(before.length);
  const nextTarget = { ...target, sessionEpoch: "2" };
  view.rerender(
    content({ target: nextTarget, session: { ...current, sessionEpoch: "2" } }),
  );
  const observed = vi
    .mocked(host.watchActions)
    .mock.calls.flatMap(([inputs]) => inputs)
    .filter((input) => input.actionId === "capture.start");
  expect(observed.at(-1)?.params).toMatchObject({ sessionRefs: [nextTarget] });
  for (const changes of [
    { session: { ...current, state: "disconnected" as const } },
    { session: { ...current, readOnly: true } },
    { isReplay: true },
  ]) {
    view.rerender(content(changes));
    expect(
      screen.getByRole("button", { name: "Start capture" }),
    ).toBeDisabled();
    view.rerender(content());
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Start capture" }),
      ).toBeEnabled(),
    );
  }
});

it.each(["quick", "tools"])(
  "retains %s capture's real result reference until explicit CAS save and restores its readonly tail",
  async (entry) => {
    const host = readyHost();
    host.connection = await attachment("1");
    const base = workspace("captures", "Capture bench");
    host.state.workspace = base;
    const reference = {
      hostId: "host",
      kind: "capture",
      id: "created",
      revision: "2",
    };
    const destination = {
      hostId: "host",
      kind: "file",
      id: "destination",
      revision: "1",
    };
    host.pickFile = vi.fn().mockResolvedValue({
      reference: destination,
      name: "capture-target",
      length: "0",
      mime: "application/octet-stream",
    });
    host.fileMetadata = vi.fn().mockResolvedValue({
      fileRef: destination,
      purpose: "capture_target",
      length: "0",
      fingerprint: "a".repeat(64),
    });
    const capture = {
      ...operation("created-here"),
      actionId: "capture.start",
      state: "running" as const,
      result: { kind: "reference" as const, value: { resultRef: reference } },
    };
    host.invoke = vi.fn().mockResolvedValue(capture);
    host.readCaptureTail = vi.fn().mockResolvedValue({
      captureRef: reference,
      sourceFingerprint: "b".repeat(64),
      state: "complete",
      verifiedPrefix: "0",
      firstRecord: "1",
      containerComplete: true,
      sourceContinuous: true,
      records: [],
    });
    let saved = base;
    host.saveWorkspace = vi.fn(async (_before, value) => {
      saved = { ...base, document: { revision: "2", value } };
      return saved;
    });
    const content = () => (
      <I18nContext value={i18n}>
        <HostContext value={host}>
          <Overview />
        </HostContext>
      </I18nContext>
    );
    const view = render(content());
    await connectVirtualSerial();
    if (entry === "quick") await clickEnabledButton("Capture");
    else {
      fireEvent.pointerDown(
        screen.getByRole("button", { name: "Workspace menu" }),
        { button: 0, ctrlKey: false },
      );
      fireEvent.click(
        await screen.findByRole("menuitem", {
          name: "Capture and replay tools",
        }),
      );
      fireEvent.click(
        await screen.findByRole("button", {
          name: "Select capture destination",
        }),
      );
      await waitFor(() =>
        expect(
          screen.getByRole("textbox", { name: "Recording file" }),
        ).toHaveValue("capture-target"),
      );
    }
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Start capture" }),
      ).toBeEnabled(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Start capture" }));
    await waitFor(() =>
      expect(host.invoke).toHaveBeenCalledWith(
        expect.objectContaining({ actionId: "capture.start" }),
        expect.any(AbortSignal),
      ),
    );
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    const tab = await screen.findByRole("tab", { name: /Recording 1/ });
    expect(host.saveWorkspace).not.toHaveBeenCalled();
    fireEvent.click(tab);
    await waitFor(() =>
      expect(host.readCaptureTail).toHaveBeenCalledWith(
        reference,
        expect.any(AbortSignal),
      ),
    );
    expect(
      screen.getByRole("button", { name: /Connection parameters/ }),
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Save current layout" }),
    ).toBeEnabled();
    fireEvent.click(
      screen.getByRole("button", { name: "Save current layout" }),
    );
    await waitFor(() =>
      expect(host.saveWorkspace).toHaveBeenCalledWith(
        base,
        expect.objectContaining({
          captures: [reference],
          views: expect.any(Array),
        }),
        expect.any(AbortSignal),
      ),
    );
    expect(
      saved.document.value.views.every(
        (value) => !value.id.includes("capture/"),
      ),
    ).toBe(true);
    view.unmount();
    host.state = { ...host.state, workspace: saved, operations: [] };
    render(content());
    fireEvent.click(await screen.findByRole("tab", { name: /Recording 1/ }));
    expect(await screen.findByText("No verified records")).toBeInTheDocument();
    expect(host.send).not.toHaveBeenCalled();
    expect(host.open).not.toHaveBeenCalled();
  },
);

describe("workspace layout receipts", () => {
  async function renderLayout() {
    const host = readyHost();
    host.connection = await attachment("1");
    const base = workspace("shared", "Bench");
    host.state.workspace = base;
    const save = vi.fn<HostContextValue["saveWorkspace"]>();
    host.saveWorkspace = save;
    const content = () => (
      <I18nContext value={i18n}>
        <UnsavedWorkProvider>
          <HostContext value={{ ...host }}>
            <Overview />
          </HostContext>
        </UnsavedWorkProvider>
      </I18nContext>
    );
    const view = render(content());
    const receive = (next: typeof base) => {
      host.state = { ...host.state, workspace: next };
      view.rerender(content());
    };
    return { host, base, save, receive };
  }

  async function saveLayout() {
    const layout = await renderLayout();
    const receipt = deferred<ReturnType<typeof workspace>>();
    layout.save.mockReturnValueOnce(receipt.promise);
    await clickEnabledButton("Save current layout");
    await waitFor(() => expect(layout.save).toHaveBeenCalledOnce());
    const confirm = () =>
      act(async () => receipt.resolve(workspace("shared", "Bench", "2")));
    return { ...layout, confirm };
  }

  function sharedRecording(host: HostContextValue) {
    const shared = workspace("shared", "Remote bench", "3");
    const reference = {
      hostId: "host",
      kind: "capture",
      id: "recovered",
      revision: "1",
    };
    shared.document.value.captures = [reference];
    host.readCaptureTail = vi.fn().mockResolvedValue({
      captureRef: reference,
      sourceFingerprint: "a".repeat(64),
      state: "complete",
      verifiedPrefix: "0",
      firstRecord: "1",
      containerComplete: true,
      sourceContinuous: true,
      records: [],
    });
    return { shared, reference };
  }

  it.each(["before", "after"])(
    "keeps a shared recording when a newer revision arrives %s the layout receipt",
    async (timing) => {
      const { host, save, confirm, receive } = await saveLayout();
      const { shared, reference } = sharedRecording(host);
      if (timing === "before") receive(shared);
      await confirm();
      if (timing === "after") receive(shared);

      save.mockImplementationOnce(async (current, value) => ({
        ...current,
        document: { revision: "4", value },
      }));
      await clickEnabledButton("Save current layout");
      await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
      const [base, saved] = save.mock.calls[1]!;
      expect(base.document.revision).toBe("3");
      expect(saved.captures).toEqual([reference]);
      expect(saved.name).toBe("Remote bench");
      expect(screen.getByRole("tab", { name: /Recording 1/ })).toBeVisible();
      expect(host.trustedConnect).not.toHaveBeenCalled();
      expect(host.invoke).not.toHaveBeenCalled();
      expect(host.send).not.toHaveBeenCalled();
    },
  );

  it("keeps the latest recording after manually undoing a name edit and closing the editor", async () => {
    const { host, base, save, receive } = await renderLayout();
    const { shared, reference } = sharedRecording(host);
    await clickEnabledButton("Workspace");
    const editor = await screen.findByRole("dialog", { name: "Workspace" });
    const name = await within(editor).findByRole("textbox", {
      name: "Workspace name",
    });
    fireEvent.change(name, { target: { value: "Local edit" } });
    receive(shared);
    expect(name).toHaveValue("Local edit");
    fireEvent.change(name, { target: { value: base.document.value.name } });
    expect(name).toHaveValue(base.document.value.name);
    expect(within(editor).getByRole("button", { name: "Save" })).toBeDisabled();
    fireEvent.keyDown(editor, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(save).not.toHaveBeenCalled();

    save.mockImplementationOnce(async (current, value) => ({
      ...current,
      document: { revision: "4", value },
    }));
    await clickEnabledButton("Save current layout");
    await waitFor(() => expect(save).toHaveBeenCalledOnce());
    const [target, saved] = save.mock.calls[0]!;
    expect(target.document.revision).toBe("3");
    expect(saved.captures).toEqual([reference]);
    expect(saved.name).toBe("Remote bench");
    expect(screen.getByRole("tab", { name: /Recording 1/ })).toBeVisible();
  });

  it("keeps edits made during a layout save on their original revision", async () => {
    const { base, save, confirm, receive } = await saveLayout();
    await clickEnabledButton("Workspace");
    const name = await screen.findByRole("textbox", { name: "Workspace name" });
    fireEvent.change(name, { target: { value: "Local edit" } });
    await confirm();
    receive(workspace("shared", "Remote bench", "3"));
    expect(name).toHaveValue("Local edit");

    save.mockRejectedValueOnce({ code: "REVISION_CONFLICT" });
    await clickEnabledButton("Save");
    await screen.findByText(en["workbench.tools.conflict"]);
    expect(save).toHaveBeenNthCalledWith(
      2,
      base,
      expect.objectContaining({ name: "Local edit" }),
      expect.any(AbortSignal),
    );
    expect(name).toHaveValue("Local edit");
  });
});

it.each(["owned-reference", "pending-status"])(
  "keeps %s capture ownership across a same-workspace CAS revision and saves its late real reference",
  async (timing) => {
    const host = readyHost();
    host.connection = await attachment("1");
    const base = workspace("capture-cas", "Capture CAS");
    host.state.workspace = base;
    const reference = {
      hostId: "host",
      kind: "capture",
      id: "late-capture",
      revision: "2",
    };
    const completed: CaptureStatusResult = {
      captureRef: reference,
      summary: {
        captureId: reference.id,
        state: "complete",
        watermarks: { written: "2", flushed: "2", synced: "2", verified: "2" },
        containerComplete: true,
        sourceContinuous: true,
      },
    };
    host.captureStatus = vi.fn().mockResolvedValue({
      ...completed,
      summary: {
        ...completed.summary,
        state: "recording",
        containerComplete: false,
      },
    });
    host.pickFile = vi.fn().mockResolvedValue({
      reference: {
        hostId: "host",
        kind: "file",
        id: "capture-target",
        revision: "1",
      },
      name: "capture-target",
      length: "0",
      mime: "application/octet-stream",
    });
    const accepted: import("@serial-workbench/contracts").Operation = {
      ...operation("capture-cas"),
      actionId: "capture.start",
      state: "running",
    };
    const receipt = deferred<import("@serial-workbench/contracts").Operation>();
    host.invoke = vi
      .fn()
      .mockImplementation(() =>
        timing === "owned-reference"
          ? Promise.resolve(accepted)
          : receipt.promise,
      );
    host.saveWorkspace = vi.fn(async (before, value) => ({
      ...before,
      document: {
        revision: String(BigInt(before.document.revision) + 1n),
        value,
      },
    }));
    const content = () => (
      <I18nContext value={i18n}>
        <HostContext value={host}>
          <Overview />
        </HostContext>
      </I18nContext>
    );
    const view = render(content());
    await connectVirtualSerial();
    await clickEnabledButton("Capture");
    fireEvent.click(screen.getByRole("button", { name: "Start capture" }));
    await waitFor(() =>
      expect(host.invoke).toHaveBeenCalledWith(
        expect.objectContaining({ actionId: "capture.start" }),
        expect.any(AbortSignal),
      ),
    );
    if (timing === "owned-reference")
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Start capture" }),
        ).toBeEnabled(),
      );
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Save current layout" }),
    );
    await waitFor(() => expect(host.saveWorkspace).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Save current layout" }),
      ).toBeEnabled(),
    );
    expect(vi.mocked(host.saveWorkspace).mock.calls[0]?.[1].captures).toEqual(
      [],
    );
    if (timing === "owned-reference") {
      host.state = {
        ...host.state,
        operations: [
          {
            ...accepted,
            result: { kind: "reference", value: { resultRef: reference } },
          },
        ],
      };
      view.rerender(content());
    } else
      await act(async () =>
        receipt.resolve({
          ...accepted,
          state: "succeeded",
          result: {
            kind: "capture_status",
            value: completed,
          },
        }),
      );
    await screen.findByRole("tab", { name: /Recording 1/ });
    fireEvent.click(
      screen.getByRole("button", { name: "Save current layout" }),
    );
    await waitFor(() => expect(host.saveWorkspace).toHaveBeenCalledTimes(2));
    expect(
      vi.mocked(host.saveWorkspace).mock.calls[1]?.[0].document.revision,
    ).toBe("2");
    expect(vi.mocked(host.saveWorkspace).mock.calls[1]?.[1].captures).toEqual([
      reference,
    ]);
  },
);

it.each(["workspace", "attachment", "selection"])(
  "rejects an old capture start receipt after the %s owner boundary changes",
  async (boundary) => {
    const host = readyHost();
    host.connection = await attachment("1");
    const base = workspace("capture-owner", "Capture owner");
    host.state.workspace = base;
    const receipt = deferred<import("@serial-workbench/contracts").Operation>();
    const reference = {
      hostId: "host",
      kind: "capture",
      id: "old-owner-capture",
      revision: "2",
    };
    host.pickFile = vi.fn().mockResolvedValue({
      reference: {
        hostId: "host",
        kind: "file",
        id: "capture-target",
        revision: "1",
      },
      name: "capture-target",
      length: "0",
      mime: "application/octet-stream",
    });
    host.invoke = vi.fn().mockReturnValue(receipt.promise);
    const content = () => (
      <I18nContext value={i18n}>
        <HostContext value={host}>
          <Overview />
        </HostContext>
      </I18nContext>
    );
    const view = render(content());
    await connectVirtualSerial();
    await clickEnabledButton("Capture");
    fireEvent.click(screen.getByRole("button", { name: "Start capture" }));
    await waitFor(() => expect(host.invoke).toHaveBeenCalledOnce());
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    if (boundary === "workspace") {
      host.state = {
        ...host.state,
        workspace: workspace("other-owner", "Other owner"),
      };
      view.rerender(content());
    } else if (boundary === "attachment") {
      host.connection = await attachment("2");
      view.rerender(content());
    } else {
      const other = workspace("alternate-owner", "Alternate owner");
      host.listWorkspaces = vi.fn().mockResolvedValue({
        workspaces: [base, other].map(({ scope, document }) => ({
          scope,
          name: document.value.name,
          revision: document.revision,
        })),
      });
      host.loadWorkspace = vi
        .fn()
        .mockImplementation(async (id: string) =>
          id === base.scope.target.id ? base : other,
        );
      await clickEnabledButton("Workspace");
      for (const name of ["Alternate owner", "Capture owner"]) {
        fireEvent.click(
          await screen.findByRole("combobox", { name: "Choose workspace" }),
        );
        fireEvent.click(await screen.findByRole("option", { name }));
        await waitFor(() =>
          expect(
            screen.getByRole("textbox", { name: "Workspace name" }),
          ).toHaveValue(name),
        );
      }
      expect(host.loadWorkspace).toHaveBeenCalledTimes(2);
      fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
      await waitFor(() =>
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
      );
    }
    await act(async () =>
      receipt.resolve({
        ...operation("old-owner"),
        actionId: "capture.start",
        state: "running",
        result: { kind: "reference", value: { resultRef: reference } },
      }),
    );
    expect(
      screen.queryByRole("tab", { name: /Recording 1/ }),
    ).not.toBeInTheDocument();
  },
);

it("edits and restores the unconnected draft from a capture without persisting the full capture id or changing device drafts", async () => {
  const host = readyHost();
  host.connection = await attachment("1");
  const base = workspace("capture-drafts", "Draft bench");
  const reference = {
    hostId: "host",
    kind: "capture",
    id: "x".repeat(128),
    revision: "2",
  };
  const document = snapshotWindowLayout(
    base.document.value,
    [{ id: "saved-device", sessionId: "session" }],
    host.state.sessions,
    host.state.devices,
    defaults.settings.terminal,
    {},
  );
  document.views[0]!.name = "Device view";
  document.captures = [reference];
  host.state.workspace = {
    ...base,
    document: { revision: "1", value: document },
  };
  host.readCaptureTail = vi.fn().mockResolvedValue({
    captureRef: reference,
    sourceFingerprint: "a".repeat(64),
    state: "complete",
    verifiedPrefix: "0",
    firstRecord: "1",
    containerComplete: true,
    sourceContinuous: true,
    records: [],
  });
  const storage = browserClientStateStore(),
    before = storage.read();
  storage.save(
    {
      ...before.state,
      drafts: { unconnected: "UNBOUND", "saved-device": "DEVICE" },
    },
    before.revision,
  );
  const recovery = deferred<ClientStateSnapshot>();
  const draftStore = createClientDraftStore({
    read: () => recovery.promise,
    save: async (value, revision) => storage.save(value, revision),
  });
  const content = () => (
    <I18nContext value={i18n}>
      <HostContext value={host}>
        <Overview draftStore={draftStore} />
      </HostContext>
    </I18nContext>
  );
  const view = render(content());
  expectDraftLocked(screen.getByRole("textbox", { name: "Send draft" }));
  await act(async () => recovery.resolve(storage.read()));
  expect(
    screen.getByRole("tab", { name: "Send draft", selected: true }),
  ).toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: "Send draft" })).toHaveValue(
    "UNBOUND",
  );
  fireEvent.click(await screen.findByRole("tab", { name: /Recording 1/ }));
  const input = screen.getByRole("textbox", { name: "Send draft" });
  expect(input).toHaveValue("UNBOUND");
  expect(input).not.toHaveAttribute("readonly");
  expect(screen.getByText("Unconnected draft")).toBeInTheDocument();
  fireEvent.change(input, { target: { value: "UNBOUND EDIT" } });
  expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Send file" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "New view" })).toBeDisabled();
  expect(
    screen.getByRole("button", { name: /Connection parameters/ }),
  ).toBeDisabled();
  fireEvent.keyDown(input, { key: "Enter", ctrlKey: true });
  fireEvent.click(screen.getByRole("button", { name: "Save drafts" }));
  await waitFor(() =>
    expect(storage.read().state.drafts).toEqual({
      unconnected: "UNBOUND EDIT",
      [viewDraftKey(stateScopeKey(base.scope), "saved-device")]: "DEVICE",
    }),
  );
  expect(
    Object.keys(storage.read().state.drafts).every(
      (key) =>
        new TextEncoder().encode(key).length <= 128 &&
        !key.startsWith("capture/"),
    ),
  ).toBe(true);
  fireEvent.click(screen.getByRole("tab", { name: "Device view" }));
  expect(screen.getByRole("textbox", { name: "Send draft" })).toHaveValue(
    "DEVICE",
  );
  view.unmount();
  render(content());
  fireEvent.click(await screen.findByRole("tab", { name: /Recording 1/ }));
  expect(screen.getByRole("textbox", { name: "Send draft" })).toHaveValue(
    "UNBOUND EDIT",
  );
  expect(host.send).not.toHaveBeenCalled();
  expect(host.invoke).not.toHaveBeenCalled();
  expect(host.trustedConnect).not.toHaveBeenCalled();
});
