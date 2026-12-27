import type { Translate } from "@/i18n/translate";
import type { MessageKey } from "@/i18n/zh-CN";
import { isRecord } from "./settings-model";
const ERROR_KEYS: Record<string, MessageKey> = {
  ACCESS_DENIED: "nativeError.accessDenied",
  DEVICE_BUSY: "nativeError.deviceBusy",
  TOOL_EXIT_UNCONFIRMED: "nativeError.toolExitUnconfirmed",
  SERIAL_DRIVER_BLOCKED: "workbench.diagnostics.driverBlocked",
  REBIND_TARGET_CHANGED: "workbench.tools.rebindTargetChanged",
  AUTOMATION_SESSION_CHANGED: "nativeError.automationSessionChanged",
  CONFIGURATION_TRIAL: "nativeError.configurationTrial",
  FILE_PROTOCOL_CONFLICT: "nativeError.fileProtocolConflict",
  READBACK_EVIDENCE_UNAVAILABLE: "workbench.readback.notAvailable",
  READBACK_RETRY_UNAVAILABLE: "workbench.readback.retryUnavailable",
  MICROPYTHON_REPL_TIMEOUT: "workbench.deviceFiles.timeout",
  MICROPYTHON_REPL_INVALID: "workbench.deviceFiles.invalidReply",
  MICROPYTHON_REPL_LIMIT: "workbench.deviceFiles.replyLimit",
  MICROPYTHON_FILE_ERROR: "workbench.deviceFiles.deviceError",
  KERMIT_RETRY_LIMIT: "workbench.kermit.retryLimit",
  KERMIT_PEER_STOPPED: "workbench.kermit.peerStopped",
  KERMIT_NEGOTIATION: "workbench.kermit.negotiation",
  KERMIT_BAD_PACKET: "workbench.kermit.badPacket",
  KERMIT_FILE_NAME: "workbench.kermit.fileName",
  KERMIT_DESTINATION_LIMIT: "workbench.kermit.destinationLimit",
  KERMIT_UNSUPPORTED_PACKET: "workbench.kermit.unsupportedPacket",
  XMODEM_RETRY_LIMIT: "workbench.xmodem.retryLimit",
  XMODEM_PEER_CANCELLED: "workbench.xmodem.peerCancelled",
  XMODEM_FRAME_SEQUENCE: "workbench.xmodem.frameSequence",
  XMODEM_LENGTH_MISMATCH: "workbench.xmodem.lengthMismatch",
  XMODEM_DESTINATION_LIMIT: "workbench.xmodem.destinationLimit",
  YMODEM_FILE_NAME: "workbench.ymodem.invalidName",
  YMODEM_HEADER: "workbench.ymodem.invalidHeader",
  YMODEM_BATCH_LIMIT: "workbench.ymodem.tooLarge",
  ZMODEM_TIMEOUT: "workbench.zmodem.retryLimit",
  ZMODEM_RETRY_LIMIT: "workbench.zmodem.retryLimit",
  ZMODEM_PEER_CANCELLED: "workbench.zmodem.peerCancelled",
  ZMODEM_PEER_ABORTED: "workbench.zmodem.peerCancelled",
  ZMODEM_BAD_FRAME: "workbench.zmodem.badFrame",
  ZMODEM_BAD_CHECK: "workbench.zmodem.badCheck",
  ZMODEM_PACKET_LIMIT: "workbench.zmodem.packetLimit",
  ZMODEM_BAD_POSITION: "workbench.zmodem.position",
  ZMODEM_FILE_NAME: "workbench.zmodem.invalidName",
  ZMODEM_FILE_LENGTH: "workbench.zmodem.length",
  ZMODEM_UNSUPPORTED_FRAME: "workbench.zmodem.unsupported",
  ZMODEM_PEER_SKIPPED: "workbench.zmodem.skipped",
  ZMODEM_ARM_EXPIRED: "workbench.zmodem.armExpired",
  LOOPBACK_TARGET_UNAVAILABLE: "loopback.unavailable",
  SCRIPT_TARGET_UNAVAILABLE: "trustedScript.unavailable",
  SCRIPT_SOURCE_CHANGED: "trustedScript.sourceChanged",
  SCRIPT_DEBUG_UNAVAILABLE: "scriptDebug.unavailable",
  INVALID_SCRIPT_SOURCE: "trustedScript.limit",
  SCRIPT_EXECUTION_FAILED: "trustedScript.executionFailed",
  PLUGIN_TRANSPORT_OPEN_FAILED: "nativeError.pluginTransportOpenFailed",
  TLS_CLIENT_IDENTITY_UNAVAILABLE: "nativeError.tlsClientIdentityUnavailable",
  TLS_CLIENT_IDENTITY_UNUSED: "nativeError.tlsClientIdentityUnused",
  HOST_BUSY: "nativeError.hostBusy",
  BROWSER_CONNECTION_CLOSED: "workbench.hostUnavailable",
  BROWSER_ACCESS_CHANGED: "browserAccess.changed",
  BROWSER_ASSETS_UNAVAILABLE: "browserAccess.assetsUnavailable",
  LAN_BIND_FAILED: "lanAccess.bindFailed",
  LAN_SCOPE_REQUIRED: "lanAccess.scopeRequired",
  LAN_PAIRING_CHANGED: "lanAccess.pairingChanged",
  LAN_PEER_CONFLICT: "lanAccess.peerConflict",
  LAN_PEER_NOT_PAIRED: "lanConnection.notPaired",
  LAN_UNAVAILABLE: "lanConnection.unavailable",
  LAN_CONNECTION_UNAVAILABLE: "lanConnection.unavailable",
  LAN_HOST_ID_MISMATCH: "lanConnection.wrongHost",
  SERIAL_BRIDGE_BIND: "serialBridge.bindFailed",
  SERIAL_BRIDGE_ACTIVE: "serialBridge.alreadyListening",
  SERIAL_BRIDGE_SOCKET: "serialBridge.socketClosed",
  SERIAL_BRIDGE_SETTLEMENT: "serialBridge.settlementUnknown",
  TAKEOVER_DECLINED: "browserTakeover.declined",
  TAKEOVER_EXPIRED: "browserTakeover.expired",
  TAKEOVER_PENDING: "browserTakeover.pending",
  LIMIT_EXCEEDED: "nativeError.limitExceeded",
  WORKSPACE_DELETED: "nativeError.workspaceDeleted",
  QUEUE_TIMEOUT: "nativeError.queueTimeout",
  WRITE_TIMEOUT: "nativeError.writeTimeout",
  CONTROL_UNKNOWN: "nativeError.controlUnknown",
  CONTROL_NOT_APPLIED: "nativeError.controlNotApplied",
  DEV_RUNTIME_MISMATCH: "nativeError.devRuntimeMismatch",
  READER_OVERFLOW: "nativeError.readerOverflow",
  REPLAY_CLOCK_UNAVAILABLE: "nativeError.replayClockUnavailable",
  REPLAY_PEER_INELIGIBLE: "workbench.replayPeer.ineligible",
  REPLAY_PEER_LIMIT: "workbench.replayPeer.tooLarge",
  REPLAY_TRANSMIT_LIMIT: "workbench.replayTransmit.limit",
  REPLAY_PREVIEW_CHANGED: "workbench.replayTransmit.changed",
  REPLAY_TRANSMIT_EMPTY: "workbench.replayTransmit.empty",
  REPLAY_SOURCE_AMBIGUOUS: "workbench.replayTransmit.ambiguous",
  WRITE_UNAVAILABLE: "workbench.replayTransmit.unwritable",
  CONFIGURATION_CONFLICT: "nativeError.configurationConflict",
  UNSUPPORTED_CAPABILITY: "errors.UNSUPPORTED",
  REVISION_CONFLICT: "errors.CONFLICT",
  PERMISSION_DENIED: "nativeError.permissionDenied",
  UNAUTHENTICATED: "nativeError.unauthenticated",
  CLIPBOARD_WRITE_FAILED: "nativeError.clipboardWriteFailed",
  INVALID_ARGUMENT: "errors.VALIDATION",
  USER_CANCELLED: "nativeError.userCancelled",
  WORKBENCH_BUSY: "nativeError.busy",
  INPUT_TOO_LONG: "errors.INPUT_TOO_LONG",
  STORAGE_FULL: "commandLibrary.storageFull",
  GROUP_NOT_EMPTY: "commandLibrary.groupNotEmpty",
  INVALID_COMMAND_ARCHIVE: "commandLibrary.invalidArchive",
  TARGET_EXISTS: "nativeError.targetExists",
  CAPTURE_RECOVERY_TARGET_IN_SOURCE:
    "nativeError.captureRecoveryTargetInSource",
  CAPTURE_IO_FAILED: "errors.IO",
  SOURCE_CHANGED: "nativeError.sourceChanged",
  STORAGE_IO: "errors.IO",
  STORAGE_CORRUPT: "errors.IO",
  PLATFORM_UNAVAILABLE: "errors.UNSUPPORTED",
  NATIVE_BUSY: "nativeError.busy",
  AUTOSTART_ERROR: "errors.AUTOSTART_ERROR",
  UPDATE_STATUS_UNKNOWN: "updates.statusUnknown",
  UPDATE_BUSY: "errors.UPDATE_BUSY",
  UPDATE_CANDIDATE_CHANGED: "errors.UPDATE_CANDIDATE_CHANGED",
  UPDATE_CHECK_FAILED: "errors.UPDATE",
  UPDATE_CHECK_TIMEOUT: "updates.checkTimeout",
  UPDATE_FEED_UNAVAILABLE: "updates.feedUnavailable",
  UPDATE_PLATFORM_UNAVAILABLE: "updates.platformUnavailable",
  UPDATE_DOWNLOAD_FAILED: "errors.UPDATE",
  UPDATE_INSTALL_FAILED: "errors.UPDATE",
  UPDATE_HOST_RECOVERY_REQUIRED: "updates.hostRecoveryRequired",
  WINDOW_ERROR: "errors.WINDOW_ERROR",
  VALIDATION: "errors.VALIDATION",
  CONFLICT: "errors.CONFLICT",
  SETTINGS_CONFLICT: "errors.SETTINGS_CONFLICT",
  NOT_FOUND: "errors.NOT_FOUND",
  IO: "errors.IO",
  UPDATE_NOT_CONFIGURED: "errors.UPDATE_NOT_CONFIGURED",
  UPDATE: "errors.UPDATE",
  UNSUPPORTED: "errors.UNSUPPORTED",
  INTERNAL: "errors.INTERNAL",
};
export function errorMessage(error: unknown): string {
  if (isRecord(error) && typeof error.message === "string")
    return error.message;
  if (typeof error === "string") return error;
  return "Unknown error";
}
export function nativeErrorCode(error: unknown): string | undefined {
  return isRecord(error) &&
    typeof error.code === "string" &&
    /^[A-Z][A-Z0-9_]{0,63}$/.test(error.code)
    ? error.code
    : undefined;
}
/** 窗口通用错误用当前动作说明，保留可帮助恢复的具体原因。 */
export function windowErrorText(
  error: unknown,
  t: Translate,
  fallback: MessageKey,
): string {
  const code = nativeErrorCode(error);
  const key =
    code && code !== "WINDOW_ERROR" && Object.hasOwn(ERROR_KEYS, code)
      ? ERROR_KEYS[code]
      : undefined;
  return t(key ?? fallback);
}
export function nativeErrorText(error: unknown, t: Translate): string {
  const key =
    isRecord(error) &&
    typeof error.code === "string" &&
    Object.hasOwn(ERROR_KEYS, error.code)
      ? ERROR_KEYS[error.code]
      : undefined;
  if (key) return t(key);
  if (
    typeof error === "string" ||
    (isRecord(error) && typeof error.message === "string")
  )
    return t("common.operationFailed", { error: errorMessage(error) });
  return t("errors.INTERNAL");
}
