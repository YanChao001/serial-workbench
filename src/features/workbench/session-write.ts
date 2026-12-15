import type { SessionSnapshot } from "@serial-workbench/contracts";

export function fileProtocolOwnsSession(session: SessionSnapshot): boolean {
  const lease = session.lease;
  return (
    lease?.kind === "file_protocol" &&
    (lease.state === "active" || lease.state === "revoking")
  );
}

export function requireNoFileProtocol(session: SessionSnapshot) {
  if (fileProtocolOwnsSession(session))
    throw { code: "FILE_PROTOCOL_CONFLICT" };
}

/** 只判断当前快照能否普通写入。入口授权和 Host 最终仲裁仍各自生效。 */
export function canWriteSession(session: SessionSnapshot): boolean {
  return (
    session.state === "open" &&
    !session.readOnly &&
    session.txGate === "ready" &&
    !fileProtocolOwnsSession(session)
  );
}
