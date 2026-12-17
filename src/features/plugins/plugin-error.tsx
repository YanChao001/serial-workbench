import { HostRequestError } from "@serial-workbench/host-client";
import type { Translate } from "@/i18n/translate";
import { isRecord } from "@/lib/settings-model";
import { SurfaceState } from "@/components/native-page";
import { ScopedNotice } from "@/components/scoped-notice";
import type { MessageKey } from "@/i18n/zh-CN";
import { useI18n } from "@/providers/i18n";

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
    if (hostError.code === "NODE_RUNTIME_MISSING")
      return t("plugins.runtimeMissing");
    if (
      hostError.code === "PERMISSION_DENIED" &&
      isRecord(hostError.details) &&
      hostError.details.reason === "productSourceKey"
    )
      return t("plugins.productSourceChanged");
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
