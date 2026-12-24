import type { DictKey } from "@/providers/i18n";
import type { SessionSnapshot } from "@serial-workbench/contracts";

export function sessionWriteConflict(session: SessionSnapshot) {
  const lease = session.lease;
  if (!lease || (lease.state !== "active" && lease.state !== "revoking"))
    return;
  if (lease.kind === "file_protocol") return "fileProtocolConflict";
  if (lease.kind === "configuration_trial") return "configurationTrial";
}

export function requireNoWriteConflict(session: SessionSnapshot) {
  const conflict = sessionWriteConflict(session);
  if (conflict)
    throw {
      code:
        conflict === "fileProtocolConflict"
          ? "FILE_PROTOCOL_CONFLICT"
          : "CONFIGURATION_TRIAL",
    };
}

const gateLabels = {
  configuration_pending: "workbench.configurationPending",
  control_unknown: "workbench.controlUnknown",
  closing: "workbench.closing",
  disconnected: "workbench.disconnected",
} as const;

export function sessionWriteRestriction(
  session: SessionSnapshot,
): DictKey | undefined {
  if (session.state !== "open")
    return session.state === "closing"
      ? "workbench.closing"
      : "workbench.disconnected";
  if (session.readOnly) return "workbench.readOnly";
  if (session.txGate !== "ready") return gateLabels[session.txGate];
  const conflict = sessionWriteConflict(session);
  if (conflict) return `nativeError.${conflict}`;
}

/** 只判断当前快照能否普通写入。入口授权和 Host 最终仲裁仍各自生效。 */
export function canWriteSession(session: SessionSnapshot): boolean {
  return !sessionWriteRestriction(session);
}
