import { useEffect, useEffectEvent } from "react";
import { toast } from "sonner";
import type { Translate } from "@/i18n/translate";
import { isRecord } from "@/lib/settings-model";
import { CircleAlertIcon } from "lucide-react";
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
    <p
      role="alert"
      data-surface="solid"
      className="flex items-start gap-2 rounded-lg border border-destructive/30 px-3 py-2 text-sm"
    >
      <CircleAlertIcon
        aria-hidden="true"
        className="size-4 shrink-0 text-destructive"
      />
      {pluginErrorText(error, message, t)}
    </p>
  );
}

export function pluginErrorText(
  error: unknown,
  message: MessageKey,
  t: Translate,
) {
  if (isRecord(error)) {
    if (error.code === "NODE_RUNTIME_MISSING")
      return t("plugins.runtimeMissing");
    if (
      error.code === "PERMISSION_DENIED" &&
      isRecord(error.details) &&
      error.details.reason === "productSourceKey"
    )
      return t("plugins.productSourceChanged");
  }
  return t(message);
}

export function PluginNotice({
  error,
  message = "plugins.loadError",
  retry,
}: {
  error: unknown;
  message?: MessageKey;
  retry?: () => void;
}) {
  const { t } = useI18n();
  const description = pluginErrorText(error, message, t);
  const retryLabel = t("common.retry");
  const canRetry = Boolean(retry);
  const retryLatest = useEffectEvent(() => retry?.());
  useEffect(() => {
    if (!error) return;
    const id = toast.error(description, {
      action: canRetry
        ? { label: retryLabel, onClick: () => retryLatest() }
        : undefined,
    });
    return () => {
      toast.dismiss(id);
    };
  }, [error, description, canRetry, retryLabel]);
  return null;
}
