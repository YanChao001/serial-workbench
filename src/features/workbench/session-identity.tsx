import type { Target } from "@serial-workbench/contracts";
import { useI18n } from "@/providers/i18n";

export function SessionIdentity({ target }: { target: Target }) {
  const { t } = useI18n();
  if (!target.sessionId || !target.sessionEpoch) return null;
  return (
    <p className="text-xs wrap-anywhere text-muted-foreground select-text">
      {t("workbench.sessionIdentity", {
        host: target.hostId,
        session: target.sessionId,
        epoch: target.sessionEpoch,
      })}
    </p>
  );
}
