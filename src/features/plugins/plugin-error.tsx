import { PluginViewExpiredError } from "./browser-view-assets";
import { nativeErrorCode } from "@/lib/native-error";
import { HostRequestError } from "@serial-workbench/host-client";
import type { Translate } from "@/i18n/translate";
import { isRecord } from "@/lib/settings-model";
import { SurfaceState } from "@/components/native-page";
import { ScopedNotice } from "@/components/scoped-notice";
import type { MessageKey } from "@/i18n/zh-CN";
import { useI18n } from "@/providers/i18n";
import { version as runtimeVersion } from "../../../resources/runtime/node-release.json";

const runtimeMessages = new Map<string, MessageKey>([
  ["NODE_RUNTIME_MISSING", "plugins.runtimeMissing"],
  ["NODE_RUNTIME_DEPENDENCY_MISSING", "plugins.runtimeDependencyMissing"],
  ["NODE_RUNTIME_TARGET_UNSUPPORTED", "plugins.runtimeTargetUnsupported"],
  ["NODE_RUNTIME_INTEGRITY_FAILED", "plugins.runtimeIntegrityFailed"],
  ["NODE_RUNTIME_INCOMPATIBLE", "plugins.runtimeIncompatible"],
  ["NODE_RUNTIME_START_FAILED", "plugins.runtimeStartFailed"],
  ["NODE_RUNTIME_START_TIMEOUT", "plugins.runtimeStartTimeout"],
  ["NODE_BACKEND_INTERRUPTED", "plugins.backendInterrupted"],
  ["NODE_OWNER_EXIT_UNCONFIRMED", "plugins.backendExitUnknown"],
]);

export function PluginError({
  error,
  message = "plugins.loadError",
}: {
  error: unknown;
  message?: MessageKey;
}) {
  const { t } = useI18n();
  if (!error) return null;
  return (
    <SurfaceState failed>{pluginErrorText(error, message, t)}</SurfaceState>
  );
}

export function retiredPluginView(reason: unknown) {
  if (reason instanceof PluginViewExpiredError) return true;
  const code = nativeErrorCode(reason);
  return (
    code === "CATALOG_CHANGED" ||
    code === "NOT_FOUND" ||
    code === "UNSUPPORTED_CAPABILITY"
  );
}

export function pluginErrorText(
  error: unknown,
  message: MessageKey,
  t: Translate,
  action?: string,
) {
  const hostError = error instanceof HostRequestError ? error.details : error;
  if (isRecord(hostError)) {
    if (
      action === "uninstall" &&
      hostError.code === "HOST_BUSY" &&
      hostError.retryable === true
    ) {
      const details = hostError.details;
      if (
        isRecord(details) &&
        details.component === "nodePackage" &&
        details.reason === "installationCodeStillLoaded" &&
        Object.keys(details).length === 2
      )
        return t("plugins.uninstallLoaded");
      return t("plugins.uninstallBusy");
    }
    if (
      message === "plugins.market.searchError" ||
      message === "plugins.market.installError"
    ) {
      const details = hostError.details;
      const reason =
        isRecord(details) && details.component === "marketplace"
          ? details.reason
          : undefined;
      if (
        hostError.code === "INVALID_ARGUMENT" &&
        reason === "signatureEncoding"
      )
        return t("plugins.market.badSignature");
      if (hostError.code === "INTEGRITY_FAILED") {
        switch (reason) {
          case "catalogSignature":
            return t("plugins.market.badSignature");
          case "catalogIdentity":
            return t("plugins.market.wrongCatalog");
          case "catalogValidity":
            return t("plugins.market.invalidTime");
          case "catalogRollback":
            return t("plugins.market.rollback");
          case "archiveMismatch":
          case "packageMismatch":
            return t("plugins.market.wrongPackage");
          default:
            return t("plugins.market.verificationFailed");
        }
      }
    }
    if (typeof hostError.code === "string") {
      const key = runtimeMessages.get(hostError.code);
      if (key)
        return (
          t(key, { version: runtimeVersion }) + " (" + hostError.code + ")"
        );
    }
    if (
      hostError.code === "PERMISSION_DENIED" &&
      isRecord(hostError.details) &&
      hostError.details.reason === "productSourceKey"
    )
      return t("plugins.productSourceChanged");
    if (
      message === "plugins.viewError" ||
      message === "plugins.viewInterrupted"
    ) {
      if (hostError.code === "PERMISSION_DENIED")
        return t("plugins.viewDenied");
      if (retiredPluginView(hostError)) return t("plugins.viewExpired");
    }
  }
  return t(message);
}

export function PluginNotice({
  error,
  message = "plugins.loadError",
}: {
  error: unknown;
  message?: MessageKey;
}) {
  const { t } = useI18n();
  return (
    <ScopedNotice noticeKey={error} level="error">
      {error ? (
        <span role="alert">{pluginErrorText(error, message, t)}</span>
      ) : null}
    </ScopedNotice>
  );
}
