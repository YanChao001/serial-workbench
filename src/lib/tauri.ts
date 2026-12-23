// Host errors preserve Core codes independently of the desktop system error enum.
import { getPlatform } from "./platform";
import {
  ContractValidationError,
  parseReply,
} from "@serial-workbench/contracts";
import type {
  BrowserAccessState,
  HostError,
  LanAccessParams,
  SerialBridgeParams,
  LanAccessResult,
  LanRoute,
  NodeMarketSearchParams,
  NodeMarketSearchResult,
  ObjectRef,
  OpenParams,
  Query,
  RawBatch,
  RpcReply,
  RpcRequest,
  WireFrame,
  SessionSnapshot,
  ScriptDebugIntent,
  ScriptDebugResult,
  U64,
  Operation,
  SerialToolRecipeList,
  ToolHandoffParams,
  OpenOcdProfileList,
  OpenOcdAdaptersParams,
  OpenOcdAdaptersResult,
  OpenOcdTargetParams,
  OpenOcdTargetResult,
  OpenOcdFlashParams,
  UsbDfuFlashParams,
  UsbDfuProfileList,
  UsbDfuTargetsParams,
  UsbDfuTargetsResult,
  VirtualSerialPairs,
  Target,
} from "@serial-workbench/contracts";
import type {
  DesktopAttachment,
  DeliveryStream,
  NodeViewPresentation,
  LanTransferSource,
  LanTransferOptions,
  TransferDrop,
  ShortcutBinding,
  GlobalSendBinding,
  GlobalSendEvent,
} from "./generated/bindings";
import { HostRequestError } from "@serial-workbench/host-client";
import type {
  DesktopStatus,
  ClientStateSnapshot_Serialize as ClientStateSnapshot,
  ClientWindowState_Deserialize as ClientWindowStateInput,
  HostSettingsEffectsReceipt,
  DiagnosticsReport,
  NativeError as NativeFailure,
  UpdateProgress,
  UpdateStatus,
  WindowGeometry,
  FileResourceRole,
  CaptureNameHint,
  SelectedFileResource,
  MediaResolution,
  LocalDocumentIntent_Deserialize,
  LocalBrowserAccess,
  LocalVirtualPairChange,
  LocalNodeIntent_Deserialize,
  LocalScriptIntent_Deserialize,
  LocalCredentialIntent_Deserialize,
  LocalCredentialSequenceIntent_Deserialize,
  LocalCredentialSave,
  ConnectionSequenceIntent,
  ConnectionSequenceIntentResult_Serialize,
} from "./generated/bindings";

export type {
  TransferDrop,
  LocalBrowserAccess,
  LocalVirtualPairChange,
  ClientPreferences,
  ClientStateSnapshot_Serialize as ClientStateSnapshot,
  ClientWindowState_Serialize as ClientWindowState,
  ClientWindowState_Deserialize as ClientWindowStateInput,
  HostSettingsEffectsReceipt,
  DesktopStatus,
  DiagnosticsReport,
  FrontendError,
  UpdateProgress,
  UpdateStatus,
  WindowGeometry,
  FileResourceRole,
  CaptureNameHint,
  SelectedFileResource,
  MediaResolution,
  LocalNodeIntent_Deserialize as LocalNodeIntent,
  LocalScriptIntent_Deserialize as LocalScriptIntent,
  LocalCredentialIntent_Deserialize as LocalCredentialIntent,
  LocalCredentialSequenceIntent_Deserialize as LocalCredentialSequenceIntent,
  LocalCredentialSave,
  ConnectionSequenceIntent,
  ConnectionSequenceIntentResult_Serialize as ConnectionSequenceIntentResult,
} from "./generated/bindings";

export function readClientState(): Promise<ClientStateSnapshot> {
  return callNative((commands) => commands.clientStateRead());
}

export function hostBrowserAccess(
  generation: U64,
  intent: LocalBrowserAccess,
): Promise<BrowserAccessState> {
  return callHost((commands) => commands.hostBrowserAccess(generation, intent));
}

export function hostListVirtualSerialPairs(
  generation: U64,
): Promise<VirtualSerialPairs> {
  return callHost((commands) =>
    commands.hostListVirtualSerialPairs(generation),
  );
}

export function hostChangeVirtualSerialPair(
  generation: U64,
  change: LocalVirtualPairChange,
): Promise<Operation> {
  return callHost((commands) =>
    commands.hostChangeVirtualSerialPair(generation, change),
  );
}

export function hostOpenNodeView(
  generation: U64,
  operationId: string,
  viewId: string,
  presentation: NodeViewPresentation,
): Promise<string> {
  return callHost((commands) =>
    commands.hostOpenNodeView(generation, operationId, viewId, presentation),
  );
}

export async function hostCloseNodeView(id: string): Promise<void> {
  await callHost((commands) => commands.hostCloseNodeView(id));
}
export function hostSaveChartArtifact(
  generation: U64,
  operationId: string,
): Promise<boolean> {
  return callHost((commands) =>
    commands.hostSaveChartSvg(generation, operationId),
  );
}
export function saveClientState(
  state: ClientWindowStateInput,
  expectedRevision: U64,
): Promise<ClientStateSnapshot> {
  return callNative((commands) =>
    commands.clientStateSave(state, expectedRevision),
  );
}
export function applyHostSettingsEffects(): Promise<HostSettingsEffectsReceipt> {
  return callHost((commands) => commands.applyHostSettingsEffects());
}
export function chooseFileResource(
  role: FileResourceRole,
  generation: U64,
  captureNameHint?: CaptureNameHint,
): Promise<SelectedFileResource | null> {
  return callHost((commands) =>
    commands.chooseFileResource(role, generation, captureNameHint ?? null),
  );
}
export function chooseLanTransferSource(
  generation: U64,
  target: Target,
): Promise<LanTransferSource | null> {
  return callHost((commands) =>
    commands.chooseLanTransferSource(generation, target),
  );
}
export function readLanTransferSample(
  generation: U64,
  ticket: U64,
  offset: U64,
  length: U64,
): Promise<string> {
  return callHost((commands) =>
    commands.readLanTransferSample(generation, ticket, offset, length),
  );
}
export async function releaseLanTransferSource(
  generation: U64,
  ticket: U64,
): Promise<void> {
  await callHost((commands) =>
    commands.releaseLanTransferSource(generation, ticket),
  );
}
export function sendLanTransferSource(
  generation: U64,
  ticket: U64,
  options: LanTransferOptions,
  expectedRevision?: U64,
): Promise<Operation> {
  return callHost((commands) =>
    commands.sendLanTransferSource(
      generation,
      ticket,
      options,
      expectedRevision ?? null,
    ),
  );
}

export function claimTransferDrop(
  generation: U64,
  ticket: U64,
): Promise<SelectedFileResource | null> {
  return callHost((commands) => commands.claimTransferDrop(generation, ticket));
}

export function mediaResolve(
  reference: ObjectRef,
  generation: U64,
): Promise<MediaResolution> {
  return callHost((commands) => commands.mediaResolve(reference, generation));
}
export async function mediaRelease(
  ticket: string,
  generation: U64,
): Promise<void> {
  await callHost((commands) => commands.mediaRelease(ticket, generation));
}
export function hostConnectionSequenceIntent(
  generation: U64,
  intent: ConnectionSequenceIntent,
): Promise<ConnectionSequenceIntentResult_Serialize> {
  return callHost((commands) =>
    commands.hostConnectionSequenceIntent(generation, intent),
  );
}

export function hostConnectDevice(
  generation: U64,
  deviceId: string,
  params: OpenParams,
): Promise<SessionSnapshot> {
  return callHost((commands) =>
    commands.hostConnectDevice(generation, deviceId, params),
  );
}

function parseHostOperation(operation: unknown): Operation {
  const reply = parseReply({ ok: true, result: { operation } });
  if (!reply.ok || !("operation" in reply.result))
    throw new ContractValidationError();
  return reply.result.operation;
}

export async function hostFirmwareRecipes(
  generation: U64,
  target: Target,
): Promise<SerialToolRecipeList> {
  const value = await callHost((commands) =>
    commands.hostFirmwareRecipes(generation, target),
  );
  const reply = parseReply({
    ok: true,
    result: { kind: "serial_tool_recipes", value },
  });
  if (
    !reply.ok ||
    !("kind" in reply.result) ||
    reply.result.kind !== "serial_tool_recipes"
  )
    throw new ContractValidationError();
  return reply.result.value;
}

export async function hostStartFirmware(
  generation: U64,
  target: Target,
  requestId: string,
  params: ToolHandoffParams,
): Promise<Operation> {
  return parseHostOperation(
    await callHost((commands) =>
      commands.hostStartFirmware(generation, target, requestId, params),
    ),
  );
}

export async function hostUsbDfuProfiles(
  generation: U64,
  target: Target,
): Promise<UsbDfuProfileList> {
  const value = await callHost((commands) =>
    commands.hostUsbDfuProfiles(generation, target),
  );
  const reply = parseReply({
    ok: true,
    result: { kind: "usb_dfu_profiles", value },
  });
  if (
    !reply.ok ||
    !("kind" in reply.result) ||
    reply.result.kind !== "usb_dfu_profiles"
  )
    throw new ContractValidationError();
  return reply.result.value;
}

export async function hostUsbDfuTargets(
  generation: U64,
  target: Target,
  params: UsbDfuTargetsParams,
): Promise<UsbDfuTargetsResult> {
  const value = await callHost((commands) =>
    commands.hostUsbDfuTargets(generation, target, params),
  );
  const reply = parseReply({
    ok: true,
    result: { kind: "usb_dfu_targets", value },
  });
  if (
    !reply.ok ||
    !("kind" in reply.result) ||
    reply.result.kind !== "usb_dfu_targets"
  )
    throw new ContractValidationError();
  return reply.result.value;
}

export async function hostStartUsbDfu(
  generation: U64,
  target: Target,
  requestId: string,
  params: UsbDfuFlashParams,
): Promise<Operation> {
  return parseHostOperation(
    await callHost((commands) =>
      commands.hostStartUsbDfu(generation, target, requestId, params),
    ),
  );
}

export async function hostOpenOcdProfiles(
  generation: U64,
  target: Target,
): Promise<OpenOcdProfileList> {
  const value = await callHost((commands) =>
    commands.hostOpenOcdProfiles(generation, target),
  );
  const reply = parseReply({
    ok: true,
    result: { kind: "open_ocd_profiles", value },
  });
  if (
    !reply.ok ||
    !("kind" in reply.result) ||
    reply.result.kind !== "open_ocd_profiles"
  )
    throw new ContractValidationError();
  return reply.result.value;
}

export async function hostOpenOcdAdapters(
  generation: U64,
  target: Target,
  params: OpenOcdAdaptersParams,
): Promise<OpenOcdAdaptersResult> {
  const value = await callHost((commands) =>
    commands.hostOpenOcdAdapters(generation, target, params),
  );
  const reply = parseReply({
    ok: true,
    result: { kind: "open_ocd_adapters", value },
  });
  if (
    !reply.ok ||
    !("kind" in reply.result) ||
    reply.result.kind !== "open_ocd_adapters"
  )
    throw new ContractValidationError();
  return reply.result.value;
}

export async function hostOpenOcdTarget(
  generation: U64,
  target: Target,
  params: OpenOcdTargetParams,
): Promise<OpenOcdTargetResult> {
  const value = await callHost((commands) =>
    commands.hostOpenOcdTarget(generation, target, params),
  );
  const reply = parseReply({
    ok: true,
    result: { kind: "open_ocd_target", value },
  });
  if (
    !reply.ok ||
    !("kind" in reply.result) ||
    reply.result.kind !== "open_ocd_target"
  )
    throw new ContractValidationError();
  return reply.result.value;
}

export async function hostStartOpenOcd(
  generation: U64,
  target: Target,
  requestId: string,
  params: OpenOcdFlashParams,
): Promise<Operation> {
  return parseHostOperation(
    await callHost((commands) =>
      commands.hostStartOpenOcd(generation, target, requestId, params),
    ),
  );
}

export async function hostFirmwareOperation(
  generation: U64,
  target: Target,
  requestId: string,
  cancel = false,
): Promise<Operation | null> {
  const operation = await callHost((commands) =>
    commands.hostFirmwareOperation(generation, target, requestId, cancel),
  );
  return operation === null ? null : parseHostOperation(operation);
}

export async function hostTakeoverSession(
  generation: U64,
  target: Target,
  actorId: string,
): Promise<Operation> {
  return parseHostOperation(
    await callHost((commands) =>
      commands.hostTakeoverSession(generation, target, actorId),
    ),
  );
}

export async function hostDecideBrowserTakeover(
  generation: U64,
  takeoverId: string,
  approve: boolean,
): Promise<void> {
  await callHost((commands) =>
    commands.hostDecideBrowserTakeover(generation, takeoverId, approve),
  );
}

export async function hostOpenCommandLibrary(
  generation: string,
  workspaceId: string,
) {
  const value = await callHost((commands) =>
    commands.hostOpenCommandLibrary(generation, workspaceId),
  );
  const reply = parseReply({
    ok: true,
    result: { kind: "command_library", value },
  });
  if (
    !reply.ok ||
    !("kind" in reply.result) ||
    reply.result.kind !== "command_library"
  )
    throw new ContractValidationError();
  return reply.result.value;
}

export async function hostApplyDocumentIntent(
  generation: U64,
  intent: LocalDocumentIntent_Deserialize,
): Promise<Operation> {
  const operation = await callHost((commands) =>
    commands.hostApplyDocumentIntent(generation, intent),
  );
  return parseHostOperation(operation);
}

export async function hostApplyNodeIntent(
  generation: U64,
  intent: LocalNodeIntent_Deserialize,
): Promise<Operation> {
  const operation = await callHost((commands) =>
    commands.hostApplyNodeIntent(generation, intent),
  );
  return parseHostOperation(operation);
}

export async function hostSearchNodeMarket(
  generation: U64,
  params: NodeMarketSearchParams,
): Promise<NodeMarketSearchResult> {
  const page: unknown = await callHost((commands) =>
    commands.hostSearchNodeMarket(generation, params),
  );
  const reply = parseReply({
    ok: true,
    result: { kind: "node_market_search", value: page },
  });
  if (
    !reply.ok ||
    !("kind" in reply.result) ||
    reply.result.kind !== "node_market_search"
  )
    throw new ContractValidationError();
  return reply.result.value;
}

export async function hostCancelNodeMarketInstall(
  generation: U64,
  operationId: string,
): Promise<Operation> {
  const operation = await callHost((commands) =>
    commands.hostCancelNodeMarketInstall(generation, operationId),
  );
  return parseHostOperation(operation);
}

export async function hostRunConfirmedScript(
  generation: U64,
  intent: LocalScriptIntent_Deserialize,
): Promise<Operation> {
  const operation = await callHost((commands) =>
    commands.hostRunConfirmedScript(generation, intent),
  );
  return parseHostOperation(operation);
}

export async function hostSendConfirmedCredential(
  generation: U64,
  intent: LocalCredentialIntent_Deserialize,
): Promise<Operation> {
  const operation = await callHost((commands) =>
    commands.hostSendConfirmedCredential(generation, intent),
  );
  return parseHostOperation(operation);
}

export async function hostRunConfirmedCredentialSequence(
  generation: U64,
  intent: LocalCredentialSequenceIntent_Deserialize,
): Promise<Operation> {
  const operation = await callHost((commands) =>
    commands.hostRunConfirmedCredentialSequence(generation, intent),
  );
  return parseHostOperation(operation);
}

export function hostSaveSerialCredential(
  generation: U64,
  intent: LocalCredentialSave,
) {
  return callHost((commands) =>
    commands.hostSaveSerialCredential(generation, intent),
  );
}

export function hostScriptDebug(
  generation: U64,
  operationId: string,
  intent: ScriptDebugIntent,
): Promise<ScriptDebugResult> {
  return callHost((commands) =>
    commands.hostScriptDebug(
      generation,
      crypto.randomUUID(),
      operationId,
      intent,
    ),
  );
}

export class NativeBridgeError extends Error {
  readonly code: NativeFailure["code"];
  readonly retryable: boolean;

  constructor(failure: NativeFailure) {
    super(failure.message);
    this.name = "NativeBridgeError";
    this.code = failure.code;
    this.retryable = failure.retryable;
  }
}

type NativeCommands = (typeof import("./generated/bindings"))["commands"];

async function callNative<T>(
  call: (
    commands: NativeCommands,
  ) => Promise<
    { status: "ok"; data: T } | { status: "error"; error: NativeFailure }
  >,
): Promise<T> {
  if (!isTauri())
    throw new NativeBridgeError({
      code: "PLATFORM_UNAVAILABLE",
      message: "Start the desktop app with pnpm app:dev to use this feature.",
      retryable: false,
    });
  const { commands } = await import("./generated/bindings");
  const result = await call(commands);
  if (result.status === "error") throw new NativeBridgeError(result.error);
  return result.data;
}

/**
 * 系统能力的唯一出口。
 *
 * 手写应用代码只在此文件 import `@tauri-apps/*`；生成绑定是底层例外。
 * ESLint 同时检查静态与动态导入。
 * 页面、组件、hooks 只调用这里导出的函数，不直接碰 Tauri API。
 */

/** 判断当前是否运行在 Tauri 窗口里（而非普通浏览器预览）。 */
export function isTauri(): boolean {
  return "__TAURI_INTERNALS__" in window;
}

export type {
  OfflineFixtureIntent,
  OfflineFixtureOutcome,
} from "./generated/bindings";

export function offlineFixture(
  intent: import("./generated/bindings").OfflineFixtureIntent,
): Promise<import("./generated/bindings").OfflineFixtureOutcome | null> {
  return callHost((commands) => commands.offlineFixture(intent));
}

/** 原生通过系统对话框保存；浏览器仅发起本地文件下载。取消保存不算成功。 */
export async function saveTextExport(
  name: string,
  content: string,
): Promise<string | null> {
  if (isTauri())
    return callNative((commands) => commands.saveTextExport(name, content));
  const url = URL.createObjectURL(
    new Blob([content], {
      type: name.endsWith(".json")
        ? "application/json;charset=utf-8"
        : name.endsWith(".html")
          ? "text/html;charset=utf-8"
          : name.endsWith(".svg")
            ? "image/svg+xml;charset=utf-8"
            : "text/plain;charset=utf-8",
    }),
  );
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  // 下载导航异步消费 URL；延后释放，避免点击后立刻撤销导致空下载。
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return name;
}

export type SampleProjectArtifact =
  import("./generated/bindings").SampleProjectArtifact;

export function saveSampleProjectArtifact(
  artifact: SampleProjectArtifact,
): Promise<string | null> {
  return callNative((commands) => commands.saveSampleProjectArtifact(artifact));
}

/** 用系统默认浏览器打开外链；在浏览器预览时退化为新标签页。 */
export async function openExternal(url: string): Promise<void> {
  const target = new URL(url);
  if (target.protocol !== "https:" && target.protocol !== "http:") {
    throw new Error("只允许打开 http(s) 外链");
  }
  if (!isTauri()) {
    // noopener 即使成功打开也会返回 null，不能用返回值判断弹窗是否被拦截
    window.open(target.href, "_blank", "noopener,noreferrer");
    return;
  }
  const { openUrl } = await import("@tauri-apps/plugin-opener");
  await openUrl(target.href);
}

/** 通知 Rust 当前窗口首帧已完成，再显示并聚焦该窗口。 */
export async function revealWindow(): Promise<void> {
  if (!isTauri()) return;
  try {
    await callNative((commands) => commands.completeFrontendStartup());
  } catch (error) {
    // 这里不抛：窗口没能显示时 Rust 侧的 3 秒兜底仍会生效
    console.error("显示窗口失败", error);
  }
}

/** 最小化主窗口。 */
export async function minimizeWindow(): Promise<void> {
  if (!isTauri()) return;
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  await getCurrentWindow().minimize();
}

/** 在最大化与还原之间切换，返回切换后的状态。 */
export async function toggleMaximizeWindow(): Promise<boolean> {
  if (!isTauri()) return false;
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  const window_ = getCurrentWindow();
  await window_.toggleMaximize();
  return window_.isMaximized();
}

/** 关闭主窗口。 */
export async function closeWindow(): Promise<void> {
  if (!isTauri()) return;
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  await getCurrentWindow().close();
}

/** 读取主窗口是否最大化。 */
export async function isWindowMaximized(): Promise<boolean> {
  if (!isTauri()) return false;
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  return getCurrentWindow().isMaximized();
}

export async function isWindowFullscreen(): Promise<boolean> {
  if (!isTauri()) return !!document.fullscreenElement;
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  return getCurrentWindow().isFullscreen();
}

/** 浏览器采用真实 Fullscreen API；拒绝或不支持时由调用方显示错误。 */
export async function setWindowFullscreen(fullscreen: boolean): Promise<void> {
  if (!isTauri()) {
    if (fullscreen) await document.documentElement.requestFullscreen();
    else if (document.fullscreenElement) await document.exitFullscreen();
    return;
  }
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  await getCurrentWindow().setFullscreen(fullscreen);
}

/** 订阅窗口尺寸变化，返回取消订阅函数。 */
export async function onWindowResized(
  handler: () => void,
): Promise<() => void> {
  if (!isTauri()) return () => {};
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  return getCurrentWindow().onResized(handler);
}

/** 订阅窗口移动，用于刷新当前显示器的尺寸约束。 */
export async function onWindowMoved(handler: () => void): Promise<() => void> {
  if (!isTauri()) return () => {};
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  return getCurrentWindow().onMoved(handler);
}

/** 读取当前窗口的正常尺寸和当前显示器允许的逻辑像素范围。 */
export function getWindowGeometry(): Promise<WindowGeometry> {
  return callNative((commands) => commands.getWindowGeometry());
}

/** 应用并持久化当前窗口尺寸，最大化或全屏时先还原。 */
export function setWindowSize(
  width: number,
  height: number,
): Promise<WindowGeometry> {
  return callNative((commands) => commands.setWindowSize(width, height));
}

/** 恢复所有窗口的配置默认尺寸，可同时将窗口移至各自显示器中央。 */
export function resetWindowGeometry(center = false): Promise<WindowGeometry> {
  return callNative((commands) => commands.resetWindowGeometry(center));
}

export type AppInfo = {
  /** 应用版本，来源是 tauri.conf.json */
  version: string;
  /** Tauri 运行时版本 */
  tauriVersion: string;
};

/** 读取应用与运行时版本，浏览器预览下不可用。 */
export async function getAppInfo(): Promise<AppInfo> {
  if (!isTauri()) {
    throw new Error("浏览器预览模式下无法读取运行时信息");
  }
  const app = await import("@tauri-apps/api/app");
  const [version, tauriVersion] = await Promise.all([
    app.getVersion(),
    app.getTauriVersion(),
  ]);
  return { version, tauriVersion };
}

async function onNativeEvent<T>(
  event: string,
  handler: (payload: T) => void,
): Promise<() => void> {
  if (!isTauri()) return () => {};
  const [{ listen }, { getCurrentWindow }] = await Promise.all([
    import("@tauri-apps/api/event"),
    import("@tauri-apps/api/window"),
  ]);
  // 默认 Any 会接收发给其他窗口的事件；广播仍会匹配此窗口目标。
  return listen<T>(event, ({ payload }) => handler(payload), {
    target: { kind: "WebviewWindow", label: getCurrentWindow().label },
  });
}

export function onUpdateProgress(
  handler: (progress: UpdateProgress) => void,
): Promise<() => void> {
  return onNativeEvent("app://update-progress", handler);
}

export function onTransferFileDrop(
  handler: (drop: TransferDrop) => void,
): Promise<() => void> {
  return onNativeEvent("app://transfer-file-drop", handler);
}

export function onHostCatalogChanged(
  handler: (generation: U64) => void,
): Promise<() => void> {
  return onNativeEvent("app://host-catalog-changed", handler);
}

import type {
  SessionWindowRequest,
  SessionWindowTarget,
} from "./generated/bindings";
export type { SessionWindowRequest };
export function onSessionWindow(
  handler: (request: SessionWindowRequest) => void,
) {
  return onNativeEvent("app://session-window", handler);
}
export async function openSessionWindow(target: SessionWindowTarget) {
  await callNative((commands) => commands.openSessionWindow(target));
}
export async function confirmSessionWindow(
  requestId: string,
  accepted: boolean,
) {
  await callNative((commands) =>
    commands.confirmSessionWindow(requestId, accepted),
  );
}

export async function openOtherWindow(): Promise<void> {
  await callNative((commands) => commands.openOtherWindow());
}

/** 请求主窗口回到主屏，沿用托盘找回时的尺寸与定位策略。 */
export async function recoverMainWindow(): Promise<void> {
  await callNative((commands) => commands.recoverMainWindow());
}

export function getDesktopStatus(): Promise<DesktopStatus> {
  return callNative((commands) => commands.getDesktopStatus());
}

export type BackgroundAlertResult =
  import("./generated/bindings").BackgroundAlertResult;
// Linux WebKitGTK 下，页面状态文字变化不一定产生 AT-SPI 公告。
export async function announceAccessibility(message: string) {
  if (!isTauri() || getPlatform() !== "linux") return;
  await callNative((commands) => commands.announceAccessibility(message));
}

export function presentBackgroundRuleAlert(
  message: string,
  activationId: string | null = null,
): Promise<BackgroundAlertResult> {
  return callNative((commands) =>
    commands.presentBackgroundRuleAlert(message, activationId),
  );
}

export function getAutostartEnabled(): Promise<boolean> {
  return callNative((commands) => commands.getAutostartEnabled());
}

export function setAutostartEnabled(enabled: boolean): Promise<boolean> {
  return callNative((commands) => commands.setAutostartEnabled(enabled));
}

function diagnosticText(value: string, limit: number): string {
  // encodeInto 的 read 以 UTF-16 计数，且不会在 UTF-8 字符中间截断。
  const { read } = new TextEncoder().encodeInto(value, new Uint8Array(limit));
  return value.slice(0, read);
}

export async function recordFrontendError(error: {
  message: string;
  stack?: string;
  componentStack?: string;
}): Promise<void> {
  if (!isTauri()) return;
  await callNative((commands) =>
    commands.recordFrontendError({
      message: diagnosticText(error.message, 4096),
      stack: error.stack ? diagnosticText(error.stack, 8192) : null,
      componentStack: error.componentStack
        ? diagnosticText(error.componentStack, 8192)
        : null,
    }),
  );
}

export function getDiagnosticsReport(): Promise<DiagnosticsReport> {
  return callNative((commands) => commands.getDiagnosticsReport());
}

export function saveDiagnosticsJson(content: string): Promise<boolean> {
  return callNative((commands) => commands.saveDiagnosticsJson(content));
}

export function checkForUpdate(): Promise<UpdateStatus> {
  return callNative((commands) => commands.checkForUpdate());
}

export function getUpdateSnapshot(): Promise<UpdateProgress | null> {
  return callNative((commands) => commands.getUpdateSnapshot());
}

export async function downloadAndInstallUpdate(
  operationId: number,
): Promise<void> {
  await callNative((commands) =>
    commands.downloadAndInstallUpdate(operationId),
  );
}

export async function relaunchApp(): Promise<void> {
  await callNative((commands) => commands.relaunchApp());
}

export async function quitApp(): Promise<void> {
  await callNative((commands) => commands.quitApp());
}

export async function getCurrentWindowLabel(): Promise<string> {
  if (!isTauri()) return "browser";
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  return getCurrentWindow().label;
}

export type {
  LifecycleAction,
  LifecycleRequest,
  Activation,
  Workspace,
} from "./generated/bindings";

export async function setWindowWorkState(dirty: boolean): Promise<void> {
  // 原生命令按列表是否为空判断关闭保护，完整草稿名称留在当前窗口。
  await callNative((c) => c.setWindowWorkState(dirty ? ["unsaved"] : []));
}
export async function respondLifecycle(
  id: number,
  approved: boolean,
): Promise<void> {
  await callNative((c) => c.respondLifecycle(id, approved));
}
export function onLifecycleRequest(
  handler: (request: import("./generated/bindings").LifecycleRequest) => void,
): Promise<() => void> {
  return onNativeEvent("app://lifecycle-request", handler);
}
export function onLifecycleFinished(
  handler: (id: number) => void,
): Promise<() => void> {
  return onNativeEvent("app://lifecycle-finished", handler);
}
export function onLifecycleExecuting(
  handler: (id: number) => void,
): Promise<() => void> {
  return onNativeEvent("app://lifecycle-executing", handler);
}
export function getActivationSnapshot(): Promise<
  import("./generated/bindings").Activation[]
> {
  return callNative((c) => c.activationSnapshot());
}
export function onActivation(
  handler: (value: import("./generated/bindings").Activation) => void,
): Promise<() => void> {
  return onNativeEvent("app://activation", handler);
}
export function onWorkspaceRoute(
  handler: (route: string) => void,
): Promise<() => void> {
  return onNativeEvent("app://workspace-route", handler);
}
export function getWorkspace(): Promise<
  import("./generated/bindings").Workspace
> {
  return callNative((c) => c.getWorkspace());
}
export async function saveWorkspaceRoute(route: string): Promise<void> {
  await callNative((c) => c.saveWorkspaceRoute(route));
}
export async function restoreWorkspace(): Promise<void> {
  await callNative((c) => c.restoreWorkspace());
}
function requireDesktop(): void {
  if (!isTauri())
    throw new NativeBridgeError({
      code: "PLATFORM_UNAVAILABLE",
      message: "This action requires the desktop application.",
      retryable: false,
    });
}

export type { RecoveryStatus } from "./generated/bindings";
export function recoveryStatus(): Promise<
  import("./generated/bindings").RecoveryStatus
> {
  return callNative((c) => c.recoveryStatus());
}
export function stageRecovery(): Promise<
  import("./generated/bindings").RecoveryStatus
> {
  return callNative((c) => c.stageRecovery());
}
export async function writeSystemClipboard(text: string): Promise<void> {
  requireDesktop();
  const clipboard = await import("@tauri-apps/plugin-clipboard-manager");
  await clipboard.writeText(text);
}
export async function readSystemClipboard(): Promise<string> {
  requireDesktop();
  const clipboard = await import("@tauri-apps/plugin-clipboard-manager");
  return clipboard.readText();
}
export async function sendSystemNotification(
  title: string,
  body: string,
  {
    requestPermission = true,
    signal,
    sound,
  }: {
    requestPermission?: boolean;
    signal?: AbortSignal;
    sound?: string;
  } = {},
): Promise<boolean> {
  requireDesktop();
  const notification = await import("@tauri-apps/plugin-notification");
  signal?.throwIfAborted();
  let granted = await notification.isPermissionGranted();
  signal?.throwIfAborted();
  if (!granted && requestPermission) {
    granted = (await notification.requestPermission()) === "granted";
    // The OS dialog may outlive the page that requested this notification.
    signal?.throwIfAborted();
  }
  if (granted) notification.sendNotification({ title, body, sound });
  return granted;
}
export function onRuleAlertActivated(handler: (id: string) => void) {
  return onNativeEvent<unknown>("app://rule-alert-activated", (id) => {
    if (typeof id === "string" && id) handler(id);
  });
}

export async function showRuleAlertWindow() {
  requireDesktop();
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  const current = getCurrentWindow();
  await current.show();
  await current.setFocus();
}

async function callHost<T>(
  call: (
    commands: NativeCommands,
  ) => Promise<
    { status: "ok"; data: T } | { status: "error"; error: HostError }
  >,
): Promise<T> {
  requireDesktop();
  const { commands } = await import("./generated/bindings");
  const result = await call(commands);
  if (result.status === "error") throw new HostRequestError(result.error);
  return result.data;
}
export function hostAttachment(): Promise<DesktopAttachment> {
  return callHost((commands) => commands.hostAttachment());
}
export function hostLocalAttachment(): Promise<DesktopAttachment> {
  return callHost((commands) => commands.hostLocalAttachment());
}
export function hostSelectLanRoute(
  generation: U64 | undefined,
  route: LanRoute | null,
): Promise<DesktopAttachment> {
  return callHost((commands) =>
    commands.hostSelectLanRoute(generation ?? null, route),
  );
}
export function hostLanAccess(
  generation: U64,
  params: LanAccessParams,
): Promise<LanAccessResult> {
  return callHost((commands) => commands.hostLanAccess(generation, params));
}

export function hostManageSerialBridge(
  generation: U64,
  params: SerialBridgeParams,
) {
  return callHost((commands) =>
    commands.hostManageSerialBridge(generation, params),
  );
}
export function hostRequest(
  request: RpcRequest,
  generation: U64,
): Promise<RpcReply> {
  return callHost((commands) => commands.hostRequest(request, generation));
}
export function hostRawRequest(
  request: RpcRequest,
  generation: U64,
): Promise<RpcReply> {
  return callHost((commands) => commands.hostRawRequest(request, generation));
}
export async function hostSubscribe(
  request: Query,
  onFrame: (frame: WireFrame) => void,
  generation: U64,
): Promise<string> {
  requireDesktop();
  const { Channel } = await import("@tauri-apps/api/core");
  const channel = new Channel<WireFrame>(onFrame);
  return callHost((commands) =>
    commands.hostSubscribe(request, channel, generation),
  );
}

export async function configureGlobalSend(
  binding: ShortcutBinding | undefined,
  registration: string,
  description: string,
  onEvent: (event: GlobalSendEvent) => void,
): Promise<GlobalSendBinding> {
  requireDesktop();
  const { Channel } = await import("@tauri-apps/api/core");
  return callNative((commands) =>
    commands.configureGlobalSend(
      binding ?? null,
      registration,
      description,
      new Channel<GlobalSendEvent>(onEvent),
    ),
  );
}

export async function openGlobalSendSettings(
  registration: string,
): Promise<void> {
  requireDesktop();
  await callNative((commands) => commands.openGlobalSendSettings(registration));
}

export async function setGlobalSendTarget(
  registration: string,
  revision: number,
  enabled: boolean,
): Promise<void> {
  requireDesktop();
  const { commands } = await import("./generated/bindings");
  await commands.setGlobalSendTarget(registration, revision, enabled);
}
export async function hostRawSubscribe(
  request: Query,
  onBatch: (batch: RawBatch) => void,
  onLifecycle: (frame: WireFrame) => void,
  generation: U64,
): Promise<string> {
  requireDesktop();
  const { Channel } = await import("@tauri-apps/api/core");
  return callHost((commands) =>
    commands.hostRawSubscribe(
      request,
      new Channel<RawBatch>(onBatch),
      new Channel<WireFrame>(onLifecycle),
      generation,
    ),
  );
}
export async function hostUnsubscribe(
  subscriptionId: string,
  generation: U64,
): Promise<void> {
  await callHost((commands) =>
    commands.hostUnsubscribe(subscriptionId, generation),
  );
}
export async function hostRawUnsubscribe(
  subscriptionId: string,
  generation: U64,
): Promise<void> {
  await callHost((commands) =>
    commands.hostRawUnsubscribe(subscriptionId, generation),
  );
}
export async function hostDeliveryAck(
  generation: U64,
  subscriptionId: string,
  stream: DeliveryStream,
  ordinal: U64,
): Promise<void> {
  await callHost((commands) =>
    commands.hostDeliveryAck(generation, subscriptionId, stream, ordinal),
  );
}
