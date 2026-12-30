/// <reference lib="dom" />
import {
  reviewActiveInstall,
  startDesktopInstall,
} from "../update-workbench-navigation";
import { seedConfiguredUpdateBuild } from "./update-build.fixture";
import { defaults, clientDefaults } from "./json-fixtures";
import { desktopStatusFixture } from "./desktop-status.fixture";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { auditAccessibility } from "./accessibility";
import AxeBuilder from "@axe-core/playwright";
import { en } from "../../src/i18n/en";
import { zhCN } from "../../src/i18n/zh-CN";
import { device } from "../../src/features/workbench/device-library.test-fixtures";
import { operation, session } from "../../src/features/workbench/test-fixtures";
import type {
  Query,
  QueryResult,
  RpcRequest,
  SharedSettings,
  WorkspaceDocument,
} from "@serial-workbench/contracts";
import type {
  ClientStateSnapshot,
  ClientWindowState,
  DesktopAttachment,
  DiagnosticsReport,
  HostSettingsEffectsReceipt,
  LocalDocumentIntent,
  RecoveryStatus,
  UpdateProgress,
  UpdateStatus,
  WindowGeometry,
} from "../../src/lib/generated/bindings";

type UpdateNotesFixture = {
  openedUrls: string[];
  unexpectedCommands: string[];
  executedHtml: boolean;
  hostQueries: string[];
  subscriptions: string[];
  lifecycleReplies: { id: number; approved: boolean }[];
  reviewInstall(id: number): void;
  holdDecline?: boolean;
  acknowledgeDecline?: () => void;
  holdCancellation?: boolean;
  releaseCancellation?: () => void;
  clientStateReads: number;
  updateSnapshotReads: number;
  failSnapshotReads: number;
  holdRefresh?: boolean;
  finishRefresh?: () => void;
  checkCalls: number;
  holdCheck?: boolean;
  missCheckFailure?: true | "all";
  releaseInitialSnapshot?: () => void;
  finishCheck?: () => void;
  settingsSaveCalls: number;
  finishSettingsSave?: (ok: boolean | "future") => void;
  installCalls: number;
  recoveryCalls: number;
  holdRecovery?: boolean;
  finishRecovery?: () => void;
  relaunchCalls: number;
  holdRelaunch?: boolean;
  rejectRelaunch?: () => void;
  updateProgress(value: UpdateProgress, broadcast?: boolean): void;
  completeInstall(reviewId?: number): void;
};

declare global {
  interface Window {
    updateNotesFixture: UpdateNotesFixture;
    stageRecoveryRetry?: () => Promise<RecoveryStatus>;
  }
}

const releaseUrl = "https://example.com/releases/v2.0.0?source=update-notes";
const longReleaseUrl = `https://example.com/releases/${"release-notes-".repeat(24)}`;
const longNotes = [
  "## Release highlights",
  "",
  "A **readable** release with Markdown formatting.",
  "",
  "- Added a release notes dialog.",
  "- Fixed update status presentation.",
  "",
  "1. Review the changes.",
  "2. Install when ready.",
  "",
  "| Change | Result |",
  "| --- | --- |",
  "| Features | A dedicated notes dialog |",
  "| Fixes | Stable layout in a small window |",
  `| Compatibility | \`${"host_contract_".repeat(24)}\` |`,
  "",
  "```json",
  JSON.stringify({
    release: "2.0.0",
    description: "Long code content ".repeat(30),
  }),
  "```",
  "",
  `[Full release details](${releaseUrl})`,
  "",
  `[${longReleaseUrl}](${longReleaseUrl})`,
  "",
  "[Unsafe protocol](javascript:window.updateNotesFixture.executedHtml=true)",
  "",
  "![Remote release illustration](https://release-notes-fixture.invalid/remote.png)",
  "",
  "<script>window.updateNotesFixture.executedHtml = true</script>",
  '<button id="release-notes-raw-html" onclick="window.updateNotesFixture.executedHtml = true">Raw HTML control</button>',
  '<img src="https://release-notes-fixture.invalid/raw.png" onerror="window.updateNotesFixture.executedHtml = true">',
  "",
  ...Array.from({ length: 28 }, (_, index) =>
    [
      `### Change ${index + 1}`,
      "",
      "This release keeps the complete description available inside the dialog. " +
        "Details remain readable while the title and close control stay in view. ".repeat(
          3,
        ),
      "",
    ].join("\n"),
  ),
  "## End of release notes",
].join("\n");

async function seedUpdateFixture(
  page: Page,
  {
    body,
    language = "en",
    theme = "light",
    version = "2.0.0",
    activeSession = false,
    activeTasks = 0,
    coldStart,
    holdInitialSnapshot = false,
    recovery = { active: false, reason: null, pending: false, archiveId: null },
  }: {
    body: string | null;
    language?: "en" | "zh";
    theme?: "light" | "dark";
    version?: string;
    activeSession?: boolean;
    activeTasks?: number;
    coldStart?: "fresh" | "opted-in";
    holdInitialSnapshot?: boolean;
    recovery?: RecoveryStatus;
  },
) {
  await seedConfiguredUpdateBuild(page);
  const status: UpdateStatus = {
    operationId: 1,
    configured: true,
    available: true,
    currentVersion: "1.0.0",
    endpoint: "https://example.com/latest.json",
    checkedAt: 1730000000000,
    version,
    body,
    date: "2026-10-28T00:00:00Z",
  };
  const snapshot: UpdateProgress = {
    operationId: status.operationId,
    stage: "checked",
    downloaded: null,
    total: null,
    status,
    error: null,
  };
  const desktopStatus = desktopStatusFixture();
  const diagnostics: DiagnosticsReport = {
    formatVersion: "0.1",
    collectedAt: "2026-10-28T00:00:00Z",
    appVersion: status.currentVersion,
    tauriVersion: "2.0.0",
    platform: "browser-fixture",
    architecture: "test",
    windowLabel: "main",
    settingsRevision: "1",
    configuration: {
      language: "en",
      networkMode: "system",
      runInBackground: false,
    },
    desktop: desktopStatus,
    autostartEnabled: false,
    updaterConfigured: status.configured,
    recentLogs: "",
  };
  const viewport = page.viewportSize();
  const geometry: WindowGeometry = {
    width: viewport?.width ?? 1120,
    height: viewport?.height ?? 740,
    minWidth: 880,
    minHeight: 600,
    maxWidth: 1920,
    maxHeight: 1040,
    defaultWidth: 1120,
    defaultHeight: 740,
  };
  const attachment: DesktopAttachment = {
    generation: "1",
    attachment: {
      hostId: "release-notes-host",
      instanceEpoch: "1",
      protocolVersion: "1.0",
      catalogVersion: "1",
      actorId: "release-notes-actor",
      clientId: "release-notes-client",
      requestContext: "fixture-context",
      requestContextAcceptUntil: "2099-01-01T00:00:00Z",
      limits: {
        maxRequestBytes: "1048576",
        maxPageItems: "100",
        maxBatchBytes: "1048576",
        maxReaderQueueBytes: "1048576",
        resultRetentionMs: "60000",
        maxLeaseTtlMs: "60000",
      },
    },
  };
  const hostId = attachment.attachment.hostId;
  const settingsScope = {
    scopeId: "settings.shared",
    target: { hostId, kind: "settings", id: "shared" },
  };
  const workspaceScope = {
    scopeId: "workspace.default",
    target: { hostId, kind: "workspace", id: "default" },
  };
  const settingsDocument = {
    scope: settingsScope,
    document: {
      revision: "1",
      value: {
        ...(defaults.settings as SharedSettings),
        language,
        theme,
        motion: "reduced" as const,
        ...(coldStart === "opted-in" && { autoCheckUpdates: true }),
      },
    },
  };
  const workspaceDocument = {
    scope: workspaceScope,
    document: { revision: "1", value: defaults.workspace as WorkspaceDocument },
  };
  // 传入完整快照，初始化脚本只读取定位作用域所需的字段，避免递归展开整个契约。
  const current: Pick<
    ReturnType<typeof session>,
    "sessionId" | "sessionEpoch" | "revision"
  > | null = activeSession ? session() : null;
  const activityScopes = current
    ? [
        {
          scopeId: "session:" + current.sessionId,
          target: {
            hostId,
            kind: "session" as const,
            id: current.sessionId,
            sessionId: current.sessionId,
            sessionEpoch: current.sessionEpoch,
          },
        },
        {
          scopeId: "host.operations",
          target: { hostId, kind: "host" as const, id: hostId },
        },
      ]
    : [];
  const queryResults = {
    "state.scopes": {
      kind: "scopes",
      value: { scopes: [settingsScope, workspaceScope, ...activityScopes] },
    },
    "catalog.list": {
      kind: "catalog",
      value: { catalogVersion: "1", items: [] },
    },
    "device.list": {
      kind: "devices",
      value: {
        devices: activeSession
          ? [{ ...device("device"), hostId, systemName: "COM42" }]
          : [],
        stale: false,
      },
    },
    "settings.read": { kind: "settings", value: settingsDocument },
    "workspace.read": { kind: "workspace", value: workspaceDocument },
  } satisfies Record<string, QueryResult>;
  const clientState = {
    formatVersion: "0.1",
    revision: "1",
    state: {
      ...(clientDefaults as ClientWindowState),
      preferences: {
        ...(clientDefaults as ClientWindowState).preferences,
        sidebarCollapsed: geometry.width < 600,
      },
      currentPage: "settings",
    },
  } satisfies ClientStateSnapshot;
  const effects: HostSettingsEffectsReceipt = {
    hostId,
    instanceEpoch: attachment.attachment.instanceEpoch,
    revision: settingsDocument.document.revision,
    effects: { trayLanguage: true, networkMode: true, runInBackground: true },
  };
  // Exercise the production browser UI with controlled IPC, not native behavior.
  await page.addInitScript(
    ({
      hostAttachment,
      hostQueryResults,
      currentSession,
      taskSummaries,
      settingsState,
      workspaceState,
      initialClientState,
      settingsEffects,
      saveOperation,
      updateSnapshot,
      holdInitialSnapshot,
      coldStart,
      recoveryStatus,
      appVersion,
      desktop,
      diagnosticsReport,
      windowGeometry,
    }) => {
      let clientSnapshot = initialClientState;
      let recoveryState = recoveryStatus;
      let finishInstall: (() => void) | undefined;
      let cancelInstall: (() => void) | undefined;
      const listeners = new Map<number, string>();
      function emit(event: string, payload: unknown) {
        for (const [id, name] of listeners)
          if (name === event) callbacks.get(id)?.({ event, id, payload });
      }
      let nextSubscription = 1;
      const callbacks = new Map<number, (value: unknown) => void>();
      const initialUpdate = updateSnapshot.status;
      let firstReads: Promise<void> | undefined;
      let nextCallback = 1;
      const fixture: UpdateNotesFixture = {
        openedUrls: [],
        unexpectedCommands: [],
        executedHtml: false,
        hostQueries: [],
        subscriptions: [],
        lifecycleReplies: [],
        reviewInstall(id) {
          fixture.updateProgress({
            ...updateSnapshot,
            operationId: updateSnapshot.operationId + 1,
            stage: "downloading",
            downloaded: 1000,
            total: 1000,
          });
          emit("app://lifecycle-request", {
            id,
            action: "install-update",
            windows: ["main"],
          });
        },
        clientStateReads: 0,
        updateSnapshotReads: 0,
        failSnapshotReads: 0,
        settingsSaveCalls: 0,
        checkCalls: 0,
        installCalls: 0,
        recoveryCalls: 0,
        relaunchCalls: 0,
        updateProgress(payload, broadcast = true) {
          // Rust carries release metadata into install progress under the new ID.
          const release = payload.status ?? updateSnapshot.status;
          updateSnapshot = {
            ...payload,
            status: release && { ...release, operationId: payload.operationId },
          };
          if (broadcast) emit("app://update-progress", updateSnapshot);
        },
        completeInstall(reviewId) {
          if (reviewId !== undefined) {
            emit("app://lifecycle-executing", reviewId);
            fixture.updateProgress({ ...updateSnapshot, stage: "installing" });
            emit("app://lifecycle-finished", reviewId);
            fixture.updateProgress({ ...updateSnapshot, stage: "installed" });
          } else {
            // Native state was saved but this window missed the final broadcast.
            updateSnapshot = { ...updateSnapshot, stage: "installed" };
          }
          finishInstall?.();
          finishInstall = undefined;
        },
      };
      Object.assign(window, {
        updateNotesFixture: fixture,
        __TAURI_EVENT_PLUGIN_INTERNALS__: {
          unregisterListener: (_event: string, id: number) => {
            listeners.delete(id);
            callbacks.delete(id);
          },
        },
        __TAURI_INTERNALS__: {
          metadata: {
            currentWindow: { label: "main" },
            currentWebview: { label: "main", windowLabel: "main" },
          },
          transformCallback(callback: (value: unknown) => void) {
            const id = nextCallback++;
            callbacks.set(id, callback);
            return id;
          },
          unregisterCallback: (id: number) => callbacks.delete(id),
          async invoke(command: string, args: Record<string, unknown> = {}) {
            switch (command) {
              case "plugin:event|listen":
                if (
                  typeof args.event === "string" &&
                  typeof args.handler === "number"
                )
                  listeners.set(args.handler, args.event);
                return args.handler;
              case "plugin:event|unlisten":
                if (typeof args.eventId === "number")
                  listeners.delete(args.eventId);
                return null;
              case "plugin:notification|register_listener":
              case "plugin:notification|remove_listener":
              case "complete_frontend_startup":
              case "set_window_work_state":
              case "save_workspace_route":
                return null;
              case "plugin:window|is_maximized":
              case "plugin:window|is_fullscreen":
              case "get_autostart_enabled":
                return false;
              case "plugin:app|version":
                return appVersion;
              case "plugin:app|tauri_version":
                return "2.0.0";
              case "host_local_attachment":
              case "host_attachment":
                return hostAttachment;
              case "host_apply_document_intent": {
                const intent = args.intent as LocalDocumentIntent;
                if (
                  intent.kind !== "settingsSave" ||
                  !intent.params.value.autoCheckUpdates
                )
                  break;
                if (intent.expectedRevision !== settingsState.document.revision)
                  throw { code: "CONFLICT" };
                fixture.settingsSaveCalls++;
                const saved = await new Promise<boolean | "future">(
                  (resolve) => {
                    fixture.finishSettingsSave = resolve;
                  },
                );
                delete fixture.finishSettingsSave;
                if (saved === "future") throw { code: "FUTURE_FORMAT" };
                if (!saved) throw { code: "STORAGE_UNAVAILABLE" };
                settingsState.document.revision = String(
                  BigInt(settingsState.document.revision) + 1n,
                );
                settingsState.document.value.autoCheckUpdates =
                  intent.params.value.autoCheckUpdates;
                settingsEffects.revision = settingsState.document.revision;
                return {
                  ...saveOperation,
                  result: { kind: "settings", value: settingsState },
                };
              }
              case "host_request": {
                const request = args.request as RpcRequest;
                if (request.method !== "action.query") break;
                const query = request.params;
                fixture.hostQueries.push(query.actionId);
                if (query.actionId === "settings.read")
                  return {
                    ok: true,
                    result: { kind: "settings", value: settingsState },
                  };
                if (query.actionId === "operation.get") {
                  const task = taskSummaries.find(
                    (item) => item.operationId === query.params.operationId,
                  );
                  if (!task) break;
                  return {
                    ok: true,
                    result: {
                      kind: "operation",
                      value: {
                        operation: {
                          ...task,
                          requestId:
                            "00000000-0000-4000-8000-" +
                            String(taskSummaries.indexOf(task) + 2).padStart(
                              12,
                              "0",
                            ),
                          rootOperationId: task.operationId,
                          childHighWatermark: "0",
                          admission: {
                            kind: "request",
                            requestContextDigest: "0".repeat(64),
                          },
                          owner: { kind: "host", id: task.executionHostId },
                        },
                      },
                    },
                  };
                }
                if (query.actionId === "state.snapshot") {
                  const scopeId = query.params.scopeId;
                  const activity =
                    currentSession &&
                    scopeId === "session:" + currentSession.sessionId
                      ? currentSession
                      : null;
                  const state =
                    scopeId === settingsState.scope.scopeId
                      ? settingsState
                      : scopeId === workspaceState.scope.scopeId
                        ? workspaceState
                        : null;
                  if (!state && !activity && scopeId !== "host.operations")
                    break;
                  return {
                    ok: true,
                    result: {
                      kind: "snapshot",
                      value: {
                        hostId: hostAttachment.attachment.hostId,
                        instanceEpoch: hostAttachment.attachment.instanceEpoch,
                        revision:
                          state?.document.revision ?? activity?.revision ?? "1",
                        cursor: {
                          hostId: hostAttachment.attachment.hostId,
                          instanceEpoch:
                            hostAttachment.attachment.instanceEpoch,
                          scopeId,
                          position: activity?.revision ?? "0",
                        },
                        state: state ?? activity ?? { items: taskSummaries },
                      },
                    },
                  };
                }
                const result =
                  hostQueryResults[
                    query.actionId as keyof typeof hostQueryResults
                  ];
                if (result) return { ok: true, result };
                break;
              }
              case "host_subscribe":
                fixture.subscriptions.push(
                  String((args.request as Query).params.scopeId),
                );
                return `release-notes-subscription-${nextSubscription++}`;
              case "host_unsubscribe":
                return null;
              case "client_state_read":
                fixture.clientStateReads++;
                return clientSnapshot;
              case "client_state_save":
                if (args.expectedRevision !== clientSnapshot.revision)
                  throw { code: "CONFLICT" };
                clientSnapshot = {
                  ...clientSnapshot,
                  revision: String(BigInt(clientSnapshot.revision) + 1n),
                  state: args.state as ClientStateSnapshot["state"],
                };
                return clientSnapshot;
              case "apply_host_settings_effects":
                return settingsEffects;
              case "get_desktop_status":
                return desktop;
              case "get_diagnostics_report":
                return diagnosticsReport;
              case "get_window_geometry":
                return windowGeometry;
              case "recovery_status":
                return recoveryState;
              case "stage_recovery":
                fixture.recoveryCalls++;
                if (fixture.recoveryCalls === 1)
                  throw { code: "STORAGE_IO", message: "fixture private path" };
                if (window.stageRecoveryRetry)
                  return window.stageRecoveryRetry();
                if (fixture.holdRecovery) {
                  await new Promise<void>((resolve) => {
                    fixture.finishRecovery = resolve;
                  });
                  delete fixture.finishRecovery;
                }
                recoveryState = { ...recoveryState, pending: true };
                return recoveryState;
              case "relaunch_app":
                fixture.relaunchCalls++;
                if (fixture.holdRelaunch) {
                  fixture.holdRelaunch = false;
                  await new Promise<void>((_, reject) => {
                    fixture.rejectRelaunch = () =>
                      reject({
                        code: "STORAGE_IO",
                        message: "fixture private path",
                      });
                  });
                }
                return null;
              case "get_workspace":
                // Shell route restoration still uses this registered command.
                return {
                  routes: { main: `/${clientSnapshot.state.currentPage}` },
                  secondaryOpen: false,
                };
              case "activation_snapshot":
                return [];
              case "get_update_snapshot":
                fixture.updateSnapshotReads++;
                // 窗口订阅与设置页挂载都会读取。让两次请求都保留启动时的旧结果。
                if (holdInitialSnapshot && fixture.checkCalls === 0) {
                  const initial = updateSnapshot;
                  firstReads ??= new Promise<void>((resolve) => {
                    fixture.releaseInitialSnapshot = resolve;
                  });
                  await firstReads;
                  delete fixture.releaseInitialSnapshot;
                  return initial;
                }
                if (fixture.holdRefresh) {
                  fixture.holdRefresh = false;
                  await new Promise<void>((resolve) => {
                    fixture.finishRefresh = resolve;
                  });
                  delete fixture.finishRefresh;
                }
                if (fixture.failSnapshotReads > 0) {
                  fixture.failSnapshotReads--;
                  throw new Error("Snapshot unavailable");
                }
                // A checked snapshot would leave idle and suppress the startup check.
                if (coldStart && fixture.checkCalls === 0) return null;
                return updateSnapshot;
              case "check_for_update":
                fixture.checkCalls++;
                if (updateSnapshot.stage === "installed")
                  throw {
                    code: "UPDATE_BUSY",
                    message: "Restart required",
                    retryable: false,
                  };
                if (fixture.missCheckFailure) {
                  const operationId = updateSnapshot.operationId + 1;
                  updateSnapshot = {
                    operationId,
                    stage: "checking",
                    status: null,
                    error: null,
                    downloaded: null,
                    total: null,
                  };
                  if (fixture.missCheckFailure !== "all")
                    emit("app://update-progress", updateSnapshot);
                  if (fixture.checkCalls === 1) {
                    const error = {
                      code: "UPDATE_CHECK_TIMEOUT",
                      message: "timeout",
                      retryable: true,
                    } as const;
                    updateSnapshot = {
                      ...updateSnapshot,
                      stage: "failed",
                      error,
                    };
                    throw error;
                  }
                  if (!initialUpdate)
                    throw new Error("Expected a prior update");
                  const result = {
                    ...initialUpdate,
                    operationId,
                    available: false,
                    version: null,
                    body: null,
                  };
                  fixture.updateProgress({
                    ...updateSnapshot,
                    stage: "checked",
                    status: result,
                  });
                  return result;
                }
                if (fixture.holdCheck) {
                  await new Promise<void>((resolve) => {
                    fixture.finishCheck = resolve;
                  });
                  delete fixture.finishCheck;
                }
                if (coldStart && fixture.checkCalls > 1)
                  fixture.updateProgress(
                    {
                      ...updateSnapshot,
                      operationId: updateSnapshot.operationId + 1,
                    },
                    false,
                  );
                return updateSnapshot.status;
              case "download_and_install_update":
                if (args.operationId !== updateSnapshot?.operationId)
                  throw new Error("Missing or stale update confirmation");
                fixture.installCalls++;
                return new Promise<null>((resolve, reject) => {
                  finishInstall = () => resolve(null);
                  cancelInstall = () =>
                    reject({
                      code: "USER_CANCELLED",
                      message: "Install later",
                    });
                });
              case "respond_lifecycle": {
                const { id, approved } = args;
                if (typeof id !== "number" || typeof approved !== "boolean")
                  break;
                fixture.lifecycleReplies.push({ id, approved });
                if (!approved) {
                  if (fixture.holdDecline) {
                    fixture.holdDecline = false;
                    await new Promise<void>((resolve) => {
                      fixture.acknowledgeDecline = resolve;
                    });
                  }
                  emit("app://lifecycle-finished", id);
                  fixture.updateProgress({
                    ...updateSnapshot,
                    stage: "cancelled",
                    downloaded: null,
                    total: null,
                  });
                  if (fixture.holdCancellation) {
                    fixture.holdCancellation = false;
                    fixture.releaseCancellation = cancelInstall;
                  } else cancelInstall?.();
                }
                return null;
              }
              case "plugin:opener|open_url":
                if (typeof args.url !== "string")
                  throw new Error("Expected an external URL string");
                fixture.openedUrls.push(args.url);
                return null;
            }
            fixture.unexpectedCommands.push(command);
            throw new Error(`Unexpected IPC fixture command: ${command}`);
          },
        },
      });
    },
    {
      hostAttachment: attachment,
      hostQueryResults: queryResults,
      currentSession: current,
      taskSummaries: Array.from({ length: activeTasks }, (_, index) => ({
        operationId: "internal-task-" + index,
        executionHostId: hostId,
        actorId: "client",
        actionId: index === 0 ? "capture.start" : "session.tx",
        target: {
          kind: "session",
          hostId,
          id: "session",
          sessionId: "session",
          sessionEpoch: "1",
        },
        executionMode: "interactive",
        state: index === 0 ? "running" : "queued",
        revision: "1",
        revealTarget: {
          pageId: "workbench",
          sessionId: "session",
          panelId: "send",
        },
        acceptedAt: "2026-11-08T00:00:00Z",
      })),
      settingsState: settingsDocument,
      workspaceState: workspaceDocument,
      initialClientState: clientState,
      settingsEffects: effects,
      saveOperation: {
        ...operation("save-settings"),
        requestId: "00000000-0000-4000-8000-000000000001",
        executionHostId: hostId,
        actorId: attachment.attachment.actorId,
        actionId: "settings.save",
        target: settingsScope.target,
        revealTarget: { pageId: "settings" },
      } as Record<string, unknown>,
      updateSnapshot: snapshot,
      holdInitialSnapshot,
      coldStart,
      recoveryStatus: recovery,
      appVersion: status.currentVersion,
      desktop: desktopStatus,
      diagnosticsReport: diagnostics,
      windowGeometry: geometry,
    },
  );
}

async function expectNativeFixtureReady(page: Page) {
  await expect
    .poll(() => page.evaluate(() => window.updateNotesFixture.hostQueries))
    .toEqual(
      expect.arrayContaining([
        "state.scopes",
        "catalog.list",
        "device.list",
        "workspace.read",
        "settings.read",
        "state.snapshot",
      ]),
    );
  await expect
    .poll(() => page.evaluate(() => window.updateNotesFixture.clientStateReads))
    .toBeGreaterThan(0);
}

test("retry switching to a newer settings format keeps keyboard access without another write", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 360, height: 520 });
  await seedUpdateFixture(page, { body: null, coldStart: "fresh" });
  await page.goto("./#/settings?section=updates");
  await expectNativeFixtureReady(page);
  const saving = () =>
    page.evaluate(() => !!window.updateNotesFixture.finishSettingsSave);
  await page
    .locator("#settings-updates")
    .getByRole("switch", { name: en["updates.autoCheck"], exact: true })
    .click();
  await expect.poll(saving).toBe(true);
  await page.evaluate(() =>
    window.updateNotesFixture.finishSettingsSave?.(false),
  );
  const retry = page.getByRole("button", {
    name: en["common.retry"],
    exact: true,
  });
  const warning = page.getByRole("button", {
    name: en["settings.persistenceFuture"],
  });
  const details = page.getByRole("dialog", {
    name: en["settings.persistenceFuture"],
  });
  await retry.focus();
  await page.keyboard.down("Enter");
  try {
    await expect.poll(saving).toBe(true);
    await page.evaluate(() =>
      window.updateNotesFixture.finishSettingsSave?.("future"),
    );
    await expect(warning).toBeVisible();
    await expect(retry).toHaveCount(0);
    await expect(warning).toBeFocused();
    await page.keyboard.down("Enter");
    await expect(details).toBeHidden();
  } finally {
    await page.keyboard.up("Enter");
  }
  await page.keyboard.press("Enter");
  await expect(details).toBeVisible();
  await expect(details).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath("settings-future.png") });
  await page.keyboard.press("Escape");
  await expect(details).toBeHidden();
  await expect(warning).toBeFocused();
  const reset = page.getByRole("button", {
    name: en["common.reset"],
    exact: true,
  });
  await expect(reset).toBeDisabled();
  await expect(reset).toHaveAccessibleDescription(
    en["settings.persistenceFuture"],
  );
  await expect(
    page
      .getByRole("alert")
      .filter({ hasText: en["settings.persistenceFuture"] }),
  ).toHaveCount(0, { timeout: 10000 });
  await reset.scrollIntoViewIfNeeded();
  await expect(reset).toBeInViewport({ ratio: 1 });
  const hint = page.locator("#settings-reset-hint");
  await expect(hint).toBeInViewport({ ratio: 1 });
  const bounds = await hint.boundingBox();
  const control = await reset.boundingBox();
  if (!bounds || !control) throw new Error("Missing reset layout");
  expect(control.y).toBeGreaterThanOrEqual(bounds.y + bounds.height);
  expect(Math.abs(control.x - bounds.x)).toBeLessThan(2);
  await page.screenshot({
    path: info.outputPath("settings-reset-blocked.png"),
  });
  expect(await saving()).toBe(false);
  expect(
    await page.evaluate(() => window.updateNotesFixture.settingsSaveCalls),
  ).toBe(2);
  expect(await page.evaluate(() => window.updateNotesFixture.checkCalls)).toBe(
    0,
  );
});

test("an unsaved startup preference cannot trigger a background update check", async ({
  page,
}) => {
  await page.clock.install();
  await seedUpdateFixture(page, { body: null, coldStart: "fresh" });
  await page.goto("./#/settings?section=updates");
  await expectNativeFixtureReady(page);
  const automatic = page
    .locator("#settings-updates")
    .getByRole("switch", { name: en["updates.autoCheck"], exact: true });
  await expect(automatic).not.toBeChecked();
  await automatic.click();
  await expect(automatic).toBeChecked();
  const saving = () =>
    page.evaluate(() => !!window.updateNotesFixture.finishSettingsSave);
  const checks = () =>
    page.evaluate(() => window.updateNotesFixture.checkCalls);
  await expect.poll(saving).toBe(true);
  try {
    await page.clock.runFor(3500);
    expect(await checks()).toBe(0);
  } finally {
    await page.evaluate(() =>
      window.updateNotesFixture.finishSettingsSave?.(false),
    );
  }
  await expect.poll(saving).toBe(false);
  await expect(
    page
      .getByRole("alert")
      .filter({ hasText: en["settings.persistenceError"] }),
  ).toBeVisible();
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: en["settings.persistenceError"] }),
  ).toHaveCount(0);
  const retry = page.getByRole("button", {
    name: en["common.retry"],
    exact: true,
  });
  await retry.focus();
  await page.clock.runFor(6000);
  await expect(
    page
      .getByRole("alert")
      .filter({ hasText: en["settings.persistenceError"] }),
  ).toHaveCount(0);
  await expect(retry).toBeFocused();
  await expect(retry).toHaveAttribute("title", en["settings.persistenceError"]);
  await expect(retry).toHaveAccessibleDescription(
    en["settings.persistenceError"],
  );
  expect(await checks()).toBe(0);
  await page.keyboard.down("Enter");
  try {
    await expect.poll(saving).toBe(true);
    await expect(retry).toBeFocused();
    await expect(retry).toBeDisabled();
    await page.evaluate(() =>
      window.updateNotesFixture.finishSettingsSave?.(false),
    );
    await expect(retry).toBeEnabled();
    await expect(retry).toBeFocused();
    await page.keyboard.down("Enter");
    await page.clock.runFor(3500);
    expect(await saving()).toBe(false);
    expect(await checks()).toBe(0);
  } finally {
    await page.keyboard.up("Enter");
  }
  await page.keyboard.press("Enter");
  await expect.poll(saving).toBe(true);
  await page.evaluate(() =>
    window.updateNotesFixture.finishSettingsSave?.(true),
  );
  await expect(retry).toBeHidden();
  await expect(
    page.getByRole("searchbox", { name: en["settings.search"] }),
  ).toBeFocused();
  await expect(automatic).toBeChecked();
  await page.clock.runFor(3500);
  await expect.poll(checks).toBe(1);
});

for (const preference of ["fresh", "opted-in"] as const) {
  test(`desktop startup checks a configured update server only after opt-in (${preference})`, async ({
    page,
  }) => {
    await page.clock.install();
    await seedUpdateFixture(page, { body: null, coldStart: preference });
    await page.goto("./#/settings?section=updates");
    await expectNativeFixtureReady(page);
    await expect
      .poll(() =>
        page.evaluate(() => window.updateNotesFixture.updateSnapshotReads),
      )
      .toBeGreaterThan(0);
    const updates = page.locator("#settings-updates");
    const automatic = updates.getByRole("switch", {
      name: en["updates.autoCheck"],
      exact: true,
    });
    await expect(automatic).toBeEnabled();
    await expect(automatic).toBeChecked({ checked: preference === "opted-in" });
    expect(await page.evaluate(() => document.hidden)).toBe(false);
    const checks = () =>
      page.evaluate(() => window.updateNotesFixture.checkCalls);
    if (preference === "opted-in") await automatic.focus();
    await page.clock.runFor(3500);
    if (preference === "opted-in") {
      await expect.poll(checks).toBe(1);
      await page.clock.runFor(3500);
      expect(await checks()).toBe(1);
      await expect(automatic).toBeFocused();
      return;
    }
    expect(await checks()).toBe(0);
    const check = updates.getByRole("button", {
      name: en["updates.check"],
      exact: true,
    });
    const snapshotReads = () =>
      page.evaluate(() => window.updateNotesFixture.updateSnapshotReads);
    const before = await snapshotReads();
    await page.evaluate(() => {
      window.updateNotesFixture.holdCheck = true;
    });
    await check.focus();
    try {
      await page.keyboard.down("Enter");
      const checking = updates.getByText(en["updates.checking"], {
        exact: true,
      });
      await expect(checking).toBeVisible();
      await expect
        .poll(() =>
          page.evaluate(() => !!window.updateNotesFixture.finishCheck),
        )
        .toBe(true);
      await page.keyboard.down("Enter");
      expect(await snapshotReads()).toBe(before);
      await expect(checking).toBeFocused();
      await page.evaluate(() => {
        window.updateNotesFixture.holdCheck = false;
        window.updateNotesFixture.finishCheck?.();
      });
      const result = updates.getByText(
        en["updates.available"].replace("{version}", "2.0.0"),
      );
      await expect(result).toBeFocused();
      await page.keyboard.down("Enter");
      expect(await checks()).toBe(1);
      expect(await snapshotReads()).toBe(before);
    } finally {
      await page.keyboard.up("Enter");
    }
    await check.focus();
    try {
      await page.keyboard.down("Enter");
      await expect.poll(checks).toBe(2);
      await expect(check).toBeVisible();
      await page.keyboard.down("Enter");
      expect(await checks()).toBe(2);
    } finally {
      await page.keyboard.up("Enter");
    }
    await expect(automatic).not.toBeChecked();
  });
}

for (const theme of ["light", "dark"] as const) {
  test(`long release notes render safely and scroll inside the dialog in ${theme}`, async ({
    page,
  }, testInfo) => {
    const remoteRequests: string[] = [];
    await page.route(
      "https://release-notes-fixture.invalid/**",
      async (route) => {
        remoteRequests.push(route.request().url());
        await route.abort();
      },
    );
    await page.setViewportSize({ width: 880, height: 600 });
    await seedUpdateFixture(page, { body: longNotes, theme });
    await page.goto("./#/settings?section=updates");
    await expectNativeFixtureReady(page);
    await expect(page.locator("html")).toHaveAttribute(
      "data-accent",
      defaults.settings.accent,
    );
    await expect(page.locator("html")).toHaveCSS("color-scheme", theme);
    const trigger = page
      .locator("#settings-updates")
      .getByRole("button", { name: "Release notes", exact: true });
    await expect(trigger).toBeEnabled();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(
      page.getByRole("heading", { name: "Release highlights", exact: true }),
    ).toHaveCount(0);

    await trigger.click();
    const dialog = page.getByRole("dialog", {
      name: "Release notes · 2.0.0",
      exact: true,
    });
    const notes = dialog.getByRole("region", {
      name: "Release notes",
      exact: true,
    });
    const viewport = dialog.locator('[data-slot="scroll-area-viewport"]');
    const title = dialog.getByRole("heading", {
      name: "Release notes · 2.0.0",
      exact: true,
    });
    const close = dialog.getByRole("button", { name: "Close", exact: true });
    await expect(dialog).toBeVisible();
    await expect(
      notes.getByRole("heading", { name: "Release highlights", exact: true }),
    ).toBeVisible();
    await expect(notes.locator("ul > li")).toHaveText([
      "Added a release notes dialog.",
      "Fixed update status presentation.",
    ]);
    await expect(notes.locator("ol > li")).toHaveText([
      "Review the changes.",
      "Install when ready.",
    ]);
    await expect(notes.getByRole("table")).toHaveCount(1);
    await expect(notes.getByRole("columnheader")).toHaveText([
      "Change",
      "Result",
    ]);
    await expect(
      notes.getByRole("cell", { name: "Features", exact: true }),
    ).toHaveCount(1);
    await expect(notes.locator("pre code")).toContainText('"release":"2.0.0"');
    await expect(notes.locator("strong")).toHaveText("readable");
    await page.evaluate(() => document.fonts.ready);

    const layout = await dialog.evaluate((element) => {
      const box = element.getBoundingClientRect();
      return {
        left: box.left,
        top: box.top,
        right: box.right,
        bottom: box.bottom,
        viewportWidth: innerWidth,
        viewportHeight: innerHeight,
        documentWidth: document.documentElement.scrollWidth,
        bodyWidth: document.body.scrollWidth,
      };
    });
    expect(layout.left).toBeGreaterThanOrEqual(15);
    expect(layout.top).toBeGreaterThanOrEqual(15);
    expect(layout.right).toBeLessThanOrEqual(layout.viewportWidth - 15);
    expect(layout.bottom).toBeLessThanOrEqual(layout.viewportHeight - 15);
    expect(layout.documentWidth).toBeLessThanOrEqual(layout.viewportWidth + 1);
    expect(layout.bodyWidth).toBeLessThanOrEqual(layout.viewportWidth + 1);
    const scrollSize = await viewport.evaluate((element) => ({
      height: element.clientHeight,
      scrollHeight: element.scrollHeight,
      width: element.clientWidth,
      scrollWidth: element.scrollWidth,
    }));
    expect(scrollSize.height).toBeGreaterThan(100);
    expect(scrollSize.scrollHeight).toBeGreaterThan(scrollSize.height * 2);
    expect(scrollSize.scrollWidth).toBeLessThanOrEqual(scrollSize.width + 1);

    await expect(
      notes.locator("img, script, #release-notes-raw-html"),
    ).toHaveCount(0);
    await expect(
      notes.getByRole("link", { name: "Unsafe protocol" }),
    ).toHaveCount(0);
    await expect(
      notes.getByText("Unsafe protocol", { exact: true }),
    ).toBeVisible();
    await expect(notes.getByText(/Remote release illustration/)).toBeVisible();
    const external = notes.getByRole("link", {
      name: "Full release details",
      exact: true,
    });
    await expect(external).toHaveAttribute("href", releaseUrl);
    await expect(external).toHaveAttribute("rel", "noopener noreferrer");
    await external.focus();
    await external.dispatchEvent("compositionstart");
    await page.keyboard.press("Enter");
    await external.dispatchEvent("compositionend");
    await notes.focus();
    await page.keyboard.down("Enter");
    await external.focus();
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    expect(
      await page.evaluate(() => window.updateNotesFixture.openedUrls),
    ).toEqual([]);
    await external.click();
    await expect
      .poll(() => page.evaluate(() => window.updateNotesFixture.openedUrls))
      .toEqual([releaseUrl]);
    expect(page.context().pages()).toHaveLength(1);

    const scan = await new AxeBuilder({ page })
      .include('[role="dialog"]')
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    expect(scan.violations).toEqual([]);

    await notes.focus();
    await viewport.evaluate((element) => {
      element.scrollTop = 0;
    });
    await notes.press("PageDown");
    await expect
      .poll(() => viewport.evaluate((element) => element.scrollTop))
      .toBeGreaterThan(0);
    await viewport.evaluate((element) => {
      element.scrollTop = element.scrollHeight;
    });
    await expect(
      notes.getByRole("heading", {
        name: "End of release notes",
        exact: true,
      }),
    ).toBeInViewport();
    await expect(title).toBeInViewport();
    await expect(close).toBeInViewport();
    expect(await dialog.evaluate((element) => element.scrollTop)).toBe(0);
    await page.screenshot({ path: testInfo.outputPath("release-notes.png") });

    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(trigger).toBeFocused();
    await trigger.click();
    await expect(dialog).toBeVisible();
    await close.click();
    await expect(dialog).toHaveCount(0);
    await expect(trigger).toBeFocused();
    expect(remoteRequests).toEqual([]);
    expect(
      await page.evaluate(() => ({
        executedHtml: window.updateNotesFixture.executedHtml,
        unexpectedCommands: window.updateNotesFixture.unexpectedCommands,
      })),
    ).toEqual({ executedHtml: false, unexpectedCommands: [] });
  });
}

for (const fixture of [
  {
    language: "en",
    body: null,
    trigger: "Release notes",
    title: "Release notes · 2.0.0",
    empty: "No notes for this version.",
    close: "Close",
  },
  {
    language: "zh",
    body: " \n\t ",
    trigger: "版本说明",
    title: "版本说明 · 2.0.0",
    empty: "此版本暂无说明。",
    close: "关闭",
  },
] as const) {
  test(`release notes explain an empty body in ${fixture.language}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 880, height: 600 });
    await seedUpdateFixture(page, fixture);
    await page.goto("./#/settings?section=updates");
    await expectNativeFixtureReady(page);
    const trigger = page
      .locator("#settings-updates")
      .getByRole("button", { name: fixture.trigger, exact: true });
    await expect(trigger).toBeEnabled();
    await expect(page.getByText(fixture.empty, { exact: true })).toHaveCount(0);
    await trigger.click();
    const dialog = page.getByRole("dialog", {
      name: fixture.title,
      exact: true,
    });
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByText(fixture.empty, { exact: true }),
    ).toBeVisible();
    await expect(
      dialog.getByRole("region", { name: fixture.trigger, exact: true }),
    ).toBeVisible();
    await dialog
      .getByRole("button", { name: fixture.close, exact: true })
      .click();
    await expect(dialog).toHaveCount(0);
    await expect(trigger).toBeFocused();
    expect(
      await page.evaluate(() => window.updateNotesFixture.unexpectedCommands),
    ).toEqual([]);
  });
}

test("a delayed startup snapshot cannot replace a failed check or restore installation", async ({
  page,
}) => {
  await seedUpdateFixture(page, {
    body: "Old release",
    holdInitialSnapshot: true,
  });
  await page.goto("./#/settings?section=updates");
  await expectNativeFixtureReady(page);
  const updates = page.locator("#settings-updates");
  const actions = updates.getByTestId("updates-actions");
  const status = updates.getByRole("status");
  const install = actions.getByRole("button", { name: en["updates.install"] });
  await expect
    .poll(() =>
      page.evaluate(() => !!window.updateNotesFixture.releaseInitialSnapshot),
    )
    .toBe(true);
  await expect
    .poll(() =>
      page.evaluate(() => window.updateNotesFixture.updateSnapshotReads),
    )
    .toBeGreaterThanOrEqual(2);
  await expect(install).toHaveCount(0);
  await page.evaluate(() => {
    window.updateNotesFixture.missCheckFailure = "all";
  });
  await actions
    .getByRole("button", { name: en["updates.check"], exact: true })
    .press("Enter");
  await expect(status).toHaveText(en["updates.checkTimeout"]);
  await page.evaluate(() =>
    window.updateNotesFixture.releaseInitialSnapshot?.(),
  );
  await expect
    .poll(() =>
      page.evaluate(() => !!window.updateNotesFixture.releaseInitialSnapshot),
    )
    .toBe(false);
  await expect(install).toHaveCount(0);
  await expect(status).toHaveText(en["updates.checkTimeout"]);
  await actions
    .getByRole("button", { name: en["common.retry"] })
    .press("Enter");
  await expect(status).toHaveText(en["updates.latest"]);
  expect(
    await page.evaluate(() => {
      const { checkCalls, installCalls, relaunchCalls } =
        window.updateNotesFixture;
      return [checkCalls, installCalls, relaunchCalls];
    }),
  ).toEqual([2, 0, 0]);
});

test("failed checks recover without repeating the network call or restoring stale install actions", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 400, height: 510 });
  await seedUpdateFixture(page, { body: "Changes", language: "zh" });
  await page.goto("./#/settings?section=updates");
  await expectNativeFixtureReady(page);
  const updates = page.locator("#settings-updates");
  const status = updates.getByRole("status");
  const actions = updates.getByTestId("updates-actions");
  const install = actions.getByRole("button", {
    name: zhCN["updates.install"],
  });
  await expect(install).toBeEnabled();
  const reads = await page.evaluate(() => {
    const fixture = window.updateNotesFixture;
    fixture.missCheckFailure = true;
    return fixture.updateSnapshotReads;
  });
  await actions
    .getByRole("button", { name: zhCN["updates.check"] })
    .press("Enter");
  await expect(status).toHaveText(zhCN["updates.checkTimeout"]);
  await expect(status).toBeFocused();
  await expect(install).toHaveCount(0);
  const retry = actions.getByRole("button", { name: zhCN["common.retry"] });
  await expect(retry).toBeEnabled();
  await updates.screenshot({ path: info.outputPath("update-check-retry.png") });
  const counts = () =>
    page.evaluate(() => {
      const { checkCalls, updateSnapshotReads, installCalls, relaunchCalls } =
        window.updateNotesFixture;
      return { checkCalls, updateSnapshotReads, installCalls, relaunchCalls };
    });
  const expected = {
    checkCalls: 1,
    updateSnapshotReads: reads + 1,
    installCalls: 0,
    relaunchCalls: 0,
  };
  expect(await counts()).toEqual(expected);
  await retry.press("Enter");
  await expect(status).toHaveText(zhCN["updates.latest"]);
  await expect(status).toBeFocused();
  expect(await counts()).toEqual({ ...expected, checkCalls: 2 });
  await expect(install).toHaveCount(0);
});

for (const via of [
  "window focus",
  "busy response",
  "focus during install",
] as const) {
  const name =
    via === "focus during install"
      ? "returning during an install recovers its missed completion without taking focus"
      : `a window missing the entire install restores restart via ${via}`;
  test(name, async ({ page }) => {
    await seedUpdateFixture(page, { body: "Changes", language: "zh" });
    await page.goto("./#/settings?section=updates");
    await expectNativeFixtureReady(page);
    const updates = page.locator("#settings-updates");
    const actions = updates.getByTestId("updates-actions");
    const status = updates.getByRole("status");
    const install = actions.getByRole("button", {
      name: zhCN["updates.install"],
    });
    await expect(install).toBeEnabled();
    if (via === "focus during install") {
      await page.evaluate(() => {
        window.updateNotesFixture.updateProgress({
          operationId: 2,
          stage: "installing",
          downloaded: null,
          total: null,
          status: null,
          error: null,
        });
      });
      await expect(status).toHaveText(zhCN["updates.installing"]);
      await status.focus();
    }
    const reads = await page.evaluate(() => {
      const fixture = window.updateNotesFixture;
      fixture.updateProgress(
        {
          operationId: 2,
          stage: "installed",
          downloaded: null,
          total: null,
          status: null,
          error: null,
        },
        false,
      );
      return fixture.updateSnapshotReads;
    });
    if (via !== "busy response") {
      await page.evaluate(() => {
        window.dispatchEvent(new Event("focus"));
      });
    } else {
      await actions
        .getByRole("button", { name: zhCN["updates.check"] })
        .press("Enter");
    }
    await expect(status).toHaveText(zhCN["updates.installed"]);
    if (via !== "window focus") await expect(status).toBeFocused();
    await expect(install).toHaveCount(0);
    await expect(
      actions.getByRole("button", { name: zhCN["updates.restart"] }),
    ).toBeEnabled();
    await expect(actions.getByTestId("check-updates")).toBeDisabled();
    expect(
      await page.evaluate(() => {
        const { checkCalls, updateSnapshotReads, installCalls, relaunchCalls } =
          window.updateNotesFixture;
        return { checkCalls, updateSnapshotReads, installCalls, relaunchCalls };
      }),
    ).toEqual({
      checkCalls: via === "busy response" ? 1 : 0,
      updateSnapshotReads: reads + 1,
      installCalls: 0,
      relaunchCalls: 0,
    });
  });
}

test("refreshing a stalled update reads only local progress after a lost broadcast and failed snapshots", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 400, height: 510 });
  await seedUpdateFixture(page, { body: "Changes", language: "zh" });
  await page.goto("./#/settings?section=updates");
  await expectNativeFixtureReady(page);
  const updates = page.locator("#settings-updates");
  const actions = updates.getByTestId("updates-actions");
  const status = updates.getByRole("status");
  const install = actions.getByRole("button", {
    name: zhCN["updates.install"],
  });
  await install.click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: zhCN["updates.install"] })
    .click();
  await expect(status).toBeFocused();
  const reads = await page.evaluate(() => {
    const fixture = window.updateNotesFixture;
    fixture.updateProgress({
      operationId: 2,
      stage: "installing",
      downloaded: null,
      total: null,
      status: null,
      error: null,
    });
    fixture.failSnapshotReads = 2;
    fixture.completeInstall();
    return fixture.updateSnapshotReads;
  });
  await expect
    .poll(() =>
      page.evaluate(() => window.updateNotesFixture.updateSnapshotReads),
    )
    .toBe(reads + 1);
  await expect(status).toHaveText(zhCN["updates.installing"]);
  const refresh = actions.getByRole("button", { name: "刷新状态" });
  async function focusRefresh() {
    await expect(status).toBeFocused();
    await page.keyboard.press("Tab");
    if (
      await actions
        .getByRole("button", { name: zhCN["updates.releaseNotes"] })
        .isVisible()
    )
      await page.keyboard.press("Tab");
    await expect(refresh).toBeFocused();
  }
  await focusRefresh();
  // 窗口恢复已在读取本机状态，手动刷新应等到同一次读取结算。
  await page.evaluate(() => {
    window.updateNotesFixture.holdRefresh = true;
    window.dispatchEvent(new Event("focus"));
  });
  await expect
    .poll(() => page.evaluate(() => !!window.updateNotesFixture.finishRefresh))
    .toBe(true);
  await page.keyboard.press("Enter");
  await expect(refresh).toBeDisabled();
  await expect(status).toBeFocused();
  await page.evaluate(() => window.updateNotesFixture.finishRefresh?.());
  await expect(
    updates.getByText("暂时无法读取本机更新状态，请稍后刷新。"),
  ).toBeVisible();
  await expect(install).toBeDisabled();
  await expect(
    actions.getByRole("button", { name: zhCN["updates.restart"] }),
  ).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("update-refresh.png") });
  await auditAccessibility(page, info, "update-refresh");
  await focusRefresh();
  await page.keyboard.press("Space");
  await expect(status).toHaveText(zhCN["updates.installed"]);
  await expect(status).toBeFocused();
  await expect(
    actions.getByRole("button", { name: zhCN["updates.restart"] }),
  ).toBeEnabled();
  expect(
    await page.evaluate(() => {
      const { installCalls, checkCalls, relaunchCalls, updateSnapshotReads } =
        window.updateNotesFixture;
      return { installCalls, checkCalls, relaunchCalls, updateSnapshotReads };
    }),
  ).toEqual({
    installCalls: 1,
    checkCalls: 0,
    relaunchCalls: 0,
    updateSnapshotReads: reads + 3,
  });
});

test("narrow updates keep the download stage visible and focus it after confirmation", async ({
  page,
}, info) => {
  const version = "2.0.0+" + "fixturebuild".repeat(12);
  await page.setViewportSize({ width: 400, height: 510 });
  await seedUpdateFixture(page, { body: "Changes", version, theme: "dark" });
  await page.goto("./#/settings?section=updates");
  await expectNativeFixtureReady(page);
  const updates = page.locator("#settings-updates");
  const status = updates.getByRole("status");
  const actions = updates.getByTestId("updates-actions");
  const install = actions.getByRole("button", { name: en["updates.install"] });
  await expect(status).toContainText(version);
  await expect(install).toBeEnabled();
  const [feedback, actionRow] = await Promise.all([
    status.boundingBox(),
    actions.boundingBox(),
  ]);
  if (!feedback || !actionRow) throw new Error("Missing update summary");
  expect(actionRow.y).toBeGreaterThanOrEqual(feedback.y + feedback.height);
  expect(
    await updates.evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
  ).toBe(true);
  const notes = actions.getByRole("button", {
    name: en["updates.releaseNotes"],
  });
  await notes.click();
  const dialog = page.getByRole("dialog", {
    name: en["updates.releaseNotesTitle"].replace("{version}", version),
    exact: true,
  });
  await expect(dialog).toBeVisible();
  expect(
    await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
  ).toBe(true);
  await dialog
    .getByRole("button", { name: en["common.close"], exact: true })
    .click();
  await expect(notes).toBeFocused();

  async function holdThroughDialog(
    trigger: Locator,
    dialog: Locator,
    name: string,
  ) {
    await trigger.focus();
    await page.keyboard.down("Enter");
    await expect(
      dialog.getByRole("button", { name: en["common.cancel"] }),
    ).toBeFocused();
    await page.keyboard.press("Tab");
    const proceed = dialog.getByRole("button", { name });
    await expect(proceed).toBeFocused();
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    return proceed;
  }

  const confirm = page.getByRole("dialog", {
    name: en["updates.installConfirmTitle"],
  });
  const download = await holdThroughDialog(
    install,
    confirm,
    en["updates.install"],
  );
  expect(
    await page.evaluate(() => window.updateNotesFixture.installCalls),
  ).toBe(0);
  await expect(download).toBeFocused();
  const summary = en["updates.installVersions"]
    .replace("{current}", "1.0.0")
    .replace("{target}", version);
  await expect(confirm.getByText(summary, { exact: true })).toBeInViewport();
  await expect(confirm).toHaveAccessibleDescription(
    summary + " " + en["updates.installConfirmDescription"],
  );
  expect(
    await confirm.evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
  ).toBe(true);
  await expect(download).toBeInViewport({ ratio: 1 });
  await page.screenshot({
    path: test.info().outputPath("install-versions.png"),
  });
  await page.keyboard.press("Enter");
  await expect(confirm).toBeHidden();
  await expect(status).toBeFocused();
  await expect(install).toBeDisabled();
  const progress = updates.getByRole("progressbar", {
    name: en["updates.install"],
  });
  await expect(progress).toBeVisible();
  await expect(progress).not.toHaveAttribute("aria-valuenow");
  const refresh = actions.getByRole("button", {
    name: en["updates.refreshStatus"],
  });
  await expect(refresh).toBeEnabled();
  await expect(updates.getByRole("alert")).toHaveCount(0);
  // 原生尚未分配新的安装编号。上次检查的快照不能恢复成可安装状态。
  await refresh.press("Enter");
  await expect(updates.getByText(en["updates.refreshFailed"])).toBeVisible();
  await expect(install).toBeDisabled();
  await page.evaluate(() =>
    window.updateNotesFixture.updateProgress(
      {
        operationId: 2,
        stage: "downloading",
        downloaded: 340,
        total: 1000,
        status: null,
        error: null,
      },
      false,
    ),
  );
  await expect(progress).not.toHaveAttribute("aria-valuenow");
  await refresh.press("Space");
  await expect(status).toHaveText("Downloading 34%");
  await expect(status).toBeFocused();
  await expect(updates.getByText(en["updates.refreshFailed"])).toHaveCount(0);
  expect(await page.evaluate(() => window.updateNotesFixture.checkCalls)).toBe(
    0,
  );
  await expect(progress).toHaveAttribute("aria-valuenow", "34");
  await page.screenshot({
    path: info.outputPath("update-download-narrow.png"),
  });
  await page.evaluate(() =>
    window.updateNotesFixture.updateProgress({
      operationId: 2,
      stage: "installing",
      downloaded: null,
      total: null,
      status: null,
      error: null,
    }),
  );
  await expect(status).toHaveText(en["updates.installing"]);
  await expect(progress).toHaveCount(0);
  await expect(install).toBeDisabled();
  const reads = await page.evaluate(
    () => window.updateNotesFixture.updateSnapshotReads,
  );
  await page.evaluate(() => window.updateNotesFixture.completeInstall());
  await expect
    .poll(() =>
      page.evaluate(() => window.updateNotesFixture.updateSnapshotReads),
    )
    .toBe(reads + 1);
  await expect(status).toHaveText(en["updates.installed"]);
  await expect(
    actions.getByRole("button", { name: en["updates.restart"] }),
  ).toBeEnabled();
  expect(
    await page.evaluate(() => window.updateNotesFixture.installCalls),
  ).toBe(1);
  // 模拟请求被接纳后，另一窗口取消重启，当前窗口仍可重新确认。
  const restart = actions.getByRole("button", { name: en["updates.restart"] });
  const restartDialog = page.getByRole("dialog", {
    name: en["updates.restart"],
  });
  for (const attempt of [1, 2]) {
    const action = await holdThroughDialog(
      restart,
      restartDialog,
      en["updates.restart"],
    );
    expect(
      await page.evaluate(() => window.updateNotesFixture.relaunchCalls),
    ).toBe(attempt - 1);
    await expect(action).toBeFocused();
    await page.keyboard.down("Enter");
    await expect(restartDialog).toBeHidden();
    await expect(restart).toBeFocused();
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    await expect(restartDialog).toHaveCount(0);
    expect(
      await page.evaluate(() => window.updateNotesFixture.relaunchCalls),
    ).toBe(attempt);
  }
  expect(
    await page.evaluate(() => window.updateNotesFixture.unexpectedCommands),
  ).toEqual([]);
});

for (const language of ["en", "zh"] as const) {
  test(`installed update keeps its target and restart request through a delayed failure (${language})`, async ({
    page,
  }, info) => {
    const zh = language === "zh";
    const messages = zh ? zhCN : en;
    const version = "2.0.0+" + "build".repeat(13);
    await page.setViewportSize({ width: zh ? 388 : 680, height: 550 });
    await seedUpdateFixture(page, {
      body: null,
      language,
      theme: zh ? "light" : "dark",
      version,
    });
    await page.goto("./#/settings?section=updates");
    await expectNativeFixtureReady(page);
    const region = page.locator("#settings-updates");
    await expect(region.getByRole("status")).toContainText(version);
    await page.evaluate(() =>
      window.updateNotesFixture.updateProgress({
        operationId: 2,
        stage: "downloading",
        downloaded: 999,
        total: 1000,
        status: null,
        error: null,
      }),
    );
    const progress = region.getByRole("progressbar");
    await expect(progress).toBeVisible();
    await expect(progress).toHaveAttribute("aria-valuenow", "99");
    await expect(progress).toHaveAttribute(
      "aria-valuetext",
      messages["updates.downloading"].replace("{progress}", "99%"),
    );
    await page.evaluate(() => {
      const fixture = window.updateNotesFixture;
      fixture.holdRelaunch = true;
      fixture.updateProgress({
        operationId: 2,
        stage: "installed",
        downloaded: null,
        total: null,
        status: null,
        error: null,
      });
    });
    const name = messages["updates.restart"];
    const open = region.getByRole("button", { name, exact: true });
    await open.press("Enter");
    const dialog = page.getByRole("dialog", { name, exact: true });
    const action = dialog.getByRole("button", { name, exact: true });
    await expect(
      dialog.getByRole("button", { name: messages["common.cancel"] }),
    ).toBeFocused();
    await expect(dialog).toHaveAccessibleDescription(
      messages["updates.restartVersion"].replace("{version}", version) +
        " " +
        messages["updates.restartDescription"],
    );
    await action.press("Enter");
    await expect
      .poll(() =>
        page.evaluate(() => !!window.updateNotesFixture.rejectRelaunch),
      )
      .toBe(true);
    await expect(dialog.getByRole("status")).toHaveText(
      messages["updates.requestingRestart"],
    );
    await expect(action).toBeDisabled();
    await expect(
      dialog.getByRole("button", { name: messages["common.cancel"] }),
    ).toBeDisabled();
    await expect(
      dialog.getByRole("button", { name: messages["common.close"] }),
    ).toHaveCount(0);
    expect(
      await dialog.evaluate((node) => node.scrollWidth - node.clientWidth),
    ).toBeLessThanOrEqual(1);
    await dialog.screenshot({ path: info.outputPath("restart-wait.png") });
    await page.keyboard.press("Escape");
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Enter");
    await page.evaluate(() => window.updateNotesFixture.rejectRelaunch?.());
    await expect(dialog.getByRole("alert")).toHaveText(messages["errors.IO"]);
    await expect(dialog).not.toContainText("fixture private path");
    await expect(action).toBeFocused();
    await dialog.screenshot({ path: info.outputPath("restart-failed.png") });
    await page.keyboard.press("Enter");
    await expect(dialog).toBeHidden();
    await expect(open).toBeFocused();
    expect(
      await page.evaluate(() => {
        const { relaunchCalls, installCalls, checkCalls, unexpectedCommands } =
          window.updateNotesFixture;
        return [relaunchCalls, installCalls, checkCalls, unexpectedCommands];
      }),
    ).toEqual([2, 0, 0, []]);
  });
}

test("installation review scrolls through current tasks without acting on them", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 420, height: 460 });
  await seedUpdateFixture(page, {
    body: null,
    activeSession: true,
    activeTasks: 18,
  });
  await page.goto("./#/settings?section=updates");
  await expectNativeFixtureReady(page);
  await expect
    .poll(() => page.evaluate(() => window.updateNotesFixture.subscriptions))
    .toEqual(expect.arrayContaining(["session:session", "host.operations"]));
  await startDesktopInstall(page);
  await page.evaluate(() => window.updateNotesFixture.reviewInstall(73));
  const dialog = page.getByRole("dialog", {
    name: en["lifecycle.installTitle"],
  });
  await expect(dialog.getByRole("status")).toContainText("Unfinished tasks 18");
  await dialog
    .getByText(en["lifecycle.installDetails"], { exact: true })
    .press("Enter");
  const region = dialog.getByRole("region", {
    name: en["lifecycle.installDetails"],
  });
  const rows = region
    .getByRole("list", { name: en["workbench.tasks"] })
    .getByRole("listitem");
  await expect(rows).toHaveCount(18);
  await expect(rows.first()).toContainText("Session 1");
  await expect(region).toContainText("Start capture · Running");
  await expect(region).not.toContainText("internal-task-");
  await page.keyboard.press("Tab");
  await expect(region).toBeFocused();
  await region.press("End");
  await expect(rows.last()).toBeInViewport({ ratio: 1 });
  await expect(
    dialog.getByRole("button", { name: en["lifecycle.installLater"] }),
  ).toBeInViewport({ ratio: 1 });
  await dialog.screenshot({ path: info.outputPath("install-tasks.png") });
  expect(
    await page.evaluate(() => window.updateNotesFixture.lifecycleReplies),
  ).toEqual([]);
  await page.keyboard.press("Escape");
  await expect
    .poll(() => page.evaluate(() => window.updateNotesFixture.lifecycleReplies))
    .toEqual([{ id: 73, approved: false }]);
});

for (const [language, approve] of [
  ["en", false],
  ["zh", true],
] as const) {
  test(`install later keeps an active session open and allows a fresh confirmation (${language}, ${approve ? "continue" : "defer again"})`, async ({
    page,
  }) => {
    const messages = language === "en" ? en : zhCN;
    await page.setViewportSize({ width: 420, height: 620 });
    await seedUpdateFixture(page, {
      body: null,
      activeSession: true,
      language,
    });
    await page.goto("./#/settings?section=updates");
    await expectNativeFixtureReady(page);
    await expect
      .poll(() => page.evaluate(() => window.updateNotesFixture.subscriptions))
      .toEqual(expect.arrayContaining(["session:session", "host.operations"]));
    const install = page
      .getByTestId("updates-actions")
      .getByRole("button", { name: messages["updates.install"] });
    const start = async (attempt: number) => {
      await startDesktopInstall(page);
      await expect
        .poll(() => page.evaluate(() => window.updateNotesFixture.installCalls))
        .toBe(attempt);
      await page.evaluate(
        (id) => window.updateNotesFixture.reviewInstall(id),
        41 + attempt,
      );
      return reviewActiveInstall(page);
    };
    const replies = () =>
      page.evaluate(() => window.updateNotesFixture.lifecycleReplies);
    const initial = await start(1);
    expect(initial.id).toBe("42");
    expect(await replies()).toEqual([]);
    await expect(initial.later).toBeFocused();
    const summary = initial.dialog.getByText(
      messages["lifecycle.installDetails"],
      { exact: true },
    );
    await initial.later.press("Shift+Tab");
    await expect(summary).toBeFocused();
    await summary.press("Enter");
    const ports = initial.dialog.getByRole("list", {
      name: messages["workbench.sessions"],
    });
    await expect(ports).toContainText("COM42");
    await expect(ports).toContainText(messages["workbench.connected"]);
    await expect(initial.proceed).toBeInViewport({ ratio: 1 });
    expect(await replies()).toEqual([]);
    await initial.dialog.screenshot({
      path: test.info().outputPath("install-activity.png"),
    });
    await page.evaluate((hold) => {
      window.updateNotesFixture.holdDecline = true;
      window.updateNotesFixture.holdCancellation = hold;
    }, approve);
    const close = initial.dialog.getByRole("button", {
      name: messages["common.close"],
      exact: true,
    });
    await expect(close).toBeVisible();
    await initial.later.press("Enter");
    await expect(
      initial.dialog.getByText(messages["lifecycle.cancelling"]),
    ).toBeVisible();
    await expect(
      initial.dialog.locator("[data-lifecycle-status]"),
    ).toBeFocused();
    await expect(initial.later).toBeDisabled();
    await expect(initial.proceed).toBeDisabled();
    await expect(close).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(initial.dialog).toBeVisible();
    // The dialog enters cancelling before the native bridge receives the reply.
    await expect.poll(replies).toEqual([{ id: 42, approved: false }]);
    await initial.dialog.screenshot({
      path: test.info().outputPath("install-cancelling.png"),
    });
    await page.evaluate(() => {
      const release = window.updateNotesFixture.acknowledgeDecline;
      if (!release) throw new Error("Missing pending deferral");
      release();
    });
    await expect(initial.dialog).toBeHidden();
    expect(await replies()).toEqual([{ id: 42, approved: false }]);
    await expect(install).toBeEnabled();
    expect(
      await page.evaluate(() => window.updateNotesFixture.installCalls),
    ).toBe(1);
    const retry = await start(2);
    expect(retry.id).toBe("43");
    expect(await replies()).toEqual([{ id: 42, approved: false }]);
    if (approve) {
      await page.evaluate(() => {
        const release = window.updateNotesFixture.releaseCancellation;
        if (!release) throw new Error("Missing previous cancellation");
        release();
      });
      await expect(retry.dialog).toBeVisible();
      await retry.proceed.press("Enter");
      await expect(
        retry.dialog.getByText(messages["lifecycle.waiting"]),
      ).toBeVisible();
      await expect.poll(replies).toEqual([
        { id: 42, approved: false },
        { id: 43, approved: true },
      ]);
      await page.evaluate(() => window.updateNotesFixture.completeInstall(43));
      await expect(retry.dialog).toBeHidden();
      await expect(
        page.getByText(messages["updates.installed"], { exact: true }),
      ).toBeVisible();
      await expect(
        page.getByRole("button", {
          name: messages["updates.restart"],
          exact: true,
        }),
      ).toBeEnabled();
    } else {
      await retry.later.click();
      await expect(retry.dialog).toBeHidden();
      await expect(install).toBeEnabled();
    }
    expect(await replies()).toEqual([
      { id: 42, approved: false },
      { id: 43, approved: approve },
    ]);
    expect(
      await page.evaluate(() => window.updateNotesFixture.relaunchCalls),
    ).toBe(0);
    expect(
      await page.evaluate(() => window.updateNotesFixture.unexpectedCommands),
    ).toEqual([]);
  });
}

for (const language of ["zh", "en"] as const) {
  test(`startup recovery settles a retry after leaving the page (${language})`, async ({
    page,
  }, info) => {
    const t = language === "zh" ? zhCN : en;
    const origin = language === "zh" ? "recovery" : "diagnostics";
    const away = origin === "recovery" ? "diagnostics" : "recovery";
    await page.setViewportSize({
      width: language === "zh" ? 390 : 880,
      height: 576,
    });
    const reason =
      language === "zh" ? "无法读取原设置" : "Original settings unreadable";
    const archiveId = "previous-recovery";
    await seedUpdateFixture(page, {
      language,
      body: null,
      theme: language === "zh" ? "dark" : "light",
      recovery: { active: true, pending: false, reason, archiveId },
    });
    await page.goto("./#/recovery");
    const schedule = page.getByRole("button", {
      name: t["recovery.schedule"],
      exact: true,
    });
    await expect(schedule).toBeVisible();
    if (origin === "diagnostics") {
      await page.goto("./#/diagnostics");
      await expect(page.locator("#diagnostics-recovery")).toBeVisible();
    }
    await schedule.click();
    const dialog = page.getByRole("dialog", {
      name: t["recovery.confirmTitle"],
    });
    const action = dialog.getByRole("button", { name: t["recovery.confirm"] });
    await action.press("Enter");
    await expect(dialog.getByRole("alert")).toBeVisible();
    await page.evaluate(() => {
      window.updateNotesFixture.holdRecovery = true;
    });
    await action.press("Enter");
    await expect(dialog.getByRole("status")).toHaveText(
      t["recovery.preparing"],
    );
    await page.goto("./#/" + away);
    await expect(dialog).toBeHidden();
    await expect(schedule).toBeDisabled();
    await expect(
      page.getByRole("status").filter({ hasText: t["recovery.preparing"] }),
    ).toBeVisible();
    await page.evaluate(() => window.updateNotesFixture.finishRecovery?.());
    await expect
      .poll(() =>
        page.evaluate(() => !!window.updateNotesFixture.finishRecovery),
      )
      .toBe(false);
    const restart = page.getByRole("button", { name: t["recovery.restart"] });
    await expect(restart).toBeEnabled();
    await expect(restart).not.toBeFocused();
    await page.goto("./#/" + origin);
    await expect(page.locator("#diagnostics-recovery")).toBeVisible({
      visible: origin === "diagnostics",
    });
    await expect(dialog).toBeHidden({ timeout: 2400 });
    await expect(restart).toBeEnabled({ timeout: 2400 });
    await expect(restart).not.toBeFocused();
    await expect(
      page
        .getByRole("region", { name: t["recovery.isolated"] })
        .getByText(reason, { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText(new RegExp(archiveId)).filter({ visible: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("status").filter({ hasText: t["recovery.pending"] }),
    ).toBeVisible();
    await page.screenshot({
      path: info.outputPath("recovery-return-" + language + ".png"),
    });
    expect(
      await page.evaluate(() => {
        const { recoveryCalls, relaunchCalls, unexpectedCommands } =
          window.updateNotesFixture;
        return [recoveryCalls, relaunchCalls, unexpectedCommands];
      }),
    ).toEqual([2, 0, []]);
  });
}

test("startup recovery reads the accepted retry after the requesting window closes", async ({
  page,
  context,
}, info) => {
  const closing = await context.newPage();
  const recovery: RecoveryStatus = {
    active: true,
    pending: false,
    reason: "Original settings unreadable",
    archiveId: "preserved-originals",
  };
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let writes = 0;
  await closing.exposeFunction("stageRecoveryRetry", async () => {
    writes++;
    await held;
    recovery.pending = true;
    return recovery;
  });
  await seedUpdateFixture(closing, { body: null, language: "en", recovery });
  await closing.goto("./#/recovery");
  await closing
    .getByRole("button", { name: en["recovery.schedule"], exact: true })
    .click();
  const dialog = closing.getByRole("dialog", {
    name: en["recovery.confirmTitle"],
  });
  const action = dialog.getByRole("button", { name: en["recovery.confirm"] });
  await action.press("Enter");
  await expect(dialog.getByRole("alert")).toBeVisible();
  await action.press("Enter");
  await expect.poll(() => writes).toBe(1);
  await expect(action).toBeDisabled();
  await expect(dialog.getByRole("status")).toHaveText(en["recovery.preparing"]);
  expect(
    await closing.evaluate(() => window.updateNotesFixture.relaunchCalls),
  ).toBe(0);
  await closing.close();
  release();
  await expect.poll(() => recovery.pending).toBe(true);
  await seedUpdateFixture(page, { body: null, language: "en", recovery });
  await page.goto("./#/recovery");
  const restart = page.getByRole("button", { name: en["recovery.restart"] });
  await expect(restart).toBeEnabled();
  await expect(restart).not.toBeFocused();
  await expect(page.getByText(/preserved-originals/)).toBeVisible();
  await expect(page.getByText(en["recovery.pending"])).toBeVisible();
  await expect(
    page.getByRole("button", { name: en["recovery.schedule"], exact: true }),
  ).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("reopened.png") });
  expect(
    await page.evaluate(() => {
      const { recoveryCalls, relaunchCalls, unexpectedCommands } =
        window.updateNotesFixture;
      return [recoveryCalls, relaunchCalls, unexpectedCommands];
    }),
  ).toEqual([0, 0, []]);
  expect(writes).toBe(1);
});

test("startup recovery requires a fresh Enter for restart after a delayed retry", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 408, height: 560 });
  await seedUpdateFixture(page, {
    body: null,
    language: "en",
    theme: "dark",
    recovery: {
      active: true,
      reason: "Cannot open original settings",
      pending: false,
      archiveId: null,
    },
  });
  await page.goto("./#/recovery");
  const schedule = page.getByRole("button", {
    name: en["recovery.schedule"],
    exact: true,
  });
  const dialog = page.getByRole("dialog", {
    name: en["recovery.confirmTitle"],
  });
  const action = dialog.getByRole("button", { name: en["recovery.confirm"] });
  const cancel = dialog.getByRole("button", { name: en["common.cancel"] });
  const restart = page.getByRole("button", { name: en["recovery.restart"] });
  const counters = () =>
    page.evaluate(() => {
      const fixture = window.updateNotesFixture;
      return [fixture.recoveryCalls, fixture.relaunchCalls];
    });
  await schedule.focus();
  await page.keyboard.down("Enter");
  await expect(cancel).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(action).toBeFocused();
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  expect(await counters()).toEqual([0, 0]);
  await page.keyboard.press("Escape");
  await expect(schedule).toBeFocused();
  expect(await counters()).toEqual([0, 0]);
  await schedule.press("Enter");
  await action.focus();
  await page.keyboard.down("Enter");
  await expect(dialog.getByRole("alert")).toBeVisible();
  await expect(action).toBeFocused();
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  expect(await counters()).toEqual([1, 0]);
  await page.evaluate(() => {
    window.updateNotesFixture.holdRecovery = true;
  });
  await page.keyboard.down("Enter");
  await expect.poll(counters).toEqual([2, 0]);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("status")).toHaveText(en["recovery.preparing"]);
  await expect(
    dialog.getByRole("button", { name: en["common.close"] }),
  ).toHaveCount(0);
  await expect(action).toBeDisabled();
  await expect(cancel).toBeDisabled();
  await dialog.screenshot({ path: info.outputPath("recovery-wait.png") });
  await page.evaluate(() => window.updateNotesFixture.finishRecovery?.());
  await expect(restart).toBeFocused();
  await page.screenshot({ path: info.outputPath("recovery-pending.png") });
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  expect(await counters()).toEqual([2, 0]);
  await restart.press("Enter");
  await expect.poll(counters).toEqual([2, 1]);
});

test("narrow startup recovery shows the error in place and focuses the scheduled restart", async ({
  page,
}, info) => {
  const reason = "测试配置无法读取 " + "C:/fixture-profile/".repeat(28);
  await page.setViewportSize({ width: 410, height: 560 });
  await seedUpdateFixture(page, {
    body: null,
    language: "zh",
    recovery: {
      active: true,
      reason,
      pending: false,
      archiveId: "fixture-archive",
    },
  });
  await page.goto("./#/recovery");
  const explanation = page.getByRole("region", {
    name: zhCN["recovery.isolated"],
  });
  await expect(explanation.getByText(reason)).toBeVisible();
  expect(
    await explanation.evaluate(
      (node) =>
        node.scrollWidth <= node.clientWidth + 1 &&
        node.scrollHeight > node.clientHeight,
    ),
  ).toBe(true);
  const schedule = page.getByRole("button", {
    name: zhCN["recovery.schedule"],
    exact: true,
  });
  await schedule.click();
  const confirm = page.getByRole("dialog", {
    name: zhCN["recovery.confirmTitle"],
  });
  const action = confirm.getByRole("button", {
    name: zhCN["recovery.confirm"],
  });
  await action.click();
  await expect(confirm.getByRole("alert")).toHaveText(zhCN["errors.IO"]);
  await expect(confirm.getByRole("alert")).toBeVisible();
  await expect(action).toBeEnabled();
  await page.screenshot({ path: info.outputPath("recovery-retry-narrow.png") });
  await action.click();
  await expect(confirm).toBeHidden();
  const restart = page.getByRole("button", { name: zhCN["recovery.restart"] });
  await expect(restart).toBeFocused();
  await expect(
    page.getByRole("status").filter({ hasText: zhCN["recovery.pending"] }),
  ).toBeVisible();
  expect(
    await page.evaluate(() => window.updateNotesFixture.relaunchCalls),
  ).toBe(0);
  await restart.press("Enter");
  await expect
    .poll(() => page.evaluate(() => window.updateNotesFixture.relaunchCalls))
    .toBe(1);
  expect(
    await page.evaluate(() => window.updateNotesFixture.recoveryCalls),
  ).toBe(2);
  expect(
    await page.evaluate(() => window.updateNotesFixture.unexpectedCommands),
  ).toEqual([]);
});

for (const language of ["zh", "en"] as const) {
  test(`help command separates update navigation and an explicit check (${language})`, async ({
    page,
  }, info) => {
    const t = language === "zh" ? zhCN : en;
    await seedUpdateFixture(page, {
      body: null,
      language,
      theme: language === "zh" ? "dark" : "light",
    });
    await page.goto("./#/settings");
    const checks = () =>
      page.evaluate(() => window.updateNotesFixture.checkCalls);
    await expect(page.getByTestId("check-updates")).toBeVisible();
    const palette = page.getByRole("dialog", { name: t["commands.title"] });
    const search = palette.getByRole("combobox");
    await page.keyboard.press("Control+k");
    await search.fill(t["updates.check"]);
    await page.screenshot({
      path: info.outputPath("update-command-" + language + ".png"),
    });
    const opts = palette.getByRole("option");
    await expect(opts.first()).toHaveAttribute("aria-selected", "true");
    const matches = await opts.allTextContents();
    await search.press("Enter");
    await expect(palette).toBeHidden();
    expect({ matches, checks: await checks() }).toEqual({
      matches: [t["updates.title"], t["commands.checkUpdates"]],
      checks: 0,
    });
    await expect(page.locator("#settings-updates-check")).toBeFocused();
    await page.keyboard.press("Control+k");
    await search.fill(t["commands.checkUpdates"]);
    await expect(opts).toHaveCount(1);
    await search.press("Enter");
    await expect.poll(checks).toBe(1);
    await expect(page.locator("#settings-updates")).toBeFocused();
    expect(
      await page.evaluate(() => window.updateNotesFixture.installCalls),
    ).toBe(0);
  });
}
