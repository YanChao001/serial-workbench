import type {
  DeviceTransportKind,
  ReconnectStatus,
} from "@serial-workbench/contracts";
import type { Translate } from "@/i18n/translate";

export function reconnectPending(status: ReconnectStatus | undefined): boolean {
  return status?.state === "waiting" || status?.state === "attempting";
}

export function reconnectBlocksOpen(
  status: ReconnectStatus | undefined,
): boolean {
  return reconnectPending(status) || status?.state === "requires_rebind";
}

export function reconnectStatusLabels(
  t: Translate,
): Record<ReconnectStatus["state"], string> {
  return {
    idle: t("workbench.guide.idleReconnect"),
    waiting: t("workbench.guide.waitingReconnect"),
    attempting: t("workbench.guide.attemptingReconnect"),
    requires_rebind: t("workbench.guide.rebindRequired"),
    stopped: t("workbench.guide.stoppedReconnect"),
  };
}

export function supportsAutomaticReconnect(
  transport: DeviceTransportKind | undefined,
): boolean {
  return transport === "serial" || transport === "pty";
}
