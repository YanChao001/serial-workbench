import type { HostContextValue } from "@/providers/host-context";
import type { WriteWaitMode } from "@/lib/generated/bindings";
import { sendWaitMs } from "./send-wait";
import { canWriteSession } from "./session-write";
import type {
  CaptureStartParams,
  FileTransferParams,
  ObjectRef,
  ReplayOpenParams,
  ReplayPeerOpenParams,
  Target,
} from "@serial-workbench/contracts";
export type FileActionHost = Pick<
  HostContextValue,
  "state" | "pickFile" | "invoke" | "connection" | "lanFileTransfer"
>;
export function createWorkbenchFileActions(
  current: () => FileActionHost,
  waitMode: (hostId: string, deviceId: string) => WriteWaitMode = () =>
    "automatic",
) {
  function sessionTarget(sessionId: string) {
    const host = current();
    const session = host.state.sessions.find(
      (value) => value.sessionId === sessionId,
    );
    if (!session || session.state !== "open")
      throw new Error("SESSION_NOT_OPEN");
    const hostId =
      host.state.devices.find((value) => value.deviceId === session.deviceId)
        ?.hostId ?? host.connection?.attachment.hostId;
    if (!hostId) throw new Error("HOST_UNAVAILABLE");
    const target: Target = {
      hostId,
      kind: "session",
      id: session.sessionId,
      sessionId: session.sessionId,
      sessionEpoch: session.sessionEpoch,
    };
    return { host, session, target };
  }
  function sameSession(
    before: ReturnType<typeof sessionTarget>,
    file?: ObjectRef,
  ) {
    const latest = sessionTarget(before.session.sessionId);
    if (
      before.target.hostId !== latest.target.hostId ||
      before.session.sessionEpoch !== latest.session.sessionEpoch ||
      before.host.connection?.generation !== latest.host.connection?.generation
    )
      throw new Error("EPOCH_MISMATCH");
    if (file && file.hostId !== latest.target.hostId)
      throw new Error("HOST_MISMATCH");
    return latest;
  }
  function requireFileSend({ session }: ReturnType<typeof sessionTarget>) {
    if (canWriteSession(session)) return;
    if (session.readOnly) throw { code: "READ_ONLY" };
    if (session.txGate === "configuration_pending")
      throw { code: "CONFIGURATION_PENDING" };
    if (session.txGate === "control_unknown") throw { code: "CONTROL_UNKNOWN" };
    if (session.txGate !== "ready") throw { code: "BACKEND_DISCONNECTED" };
    throw { code: "FILE_PROTOCOL_CONFLICT" };
  }
  function fileWriteWait(
    { session, target }: ReturnType<typeof sessionTarget>,
    length: string,
  ) {
    const bytes = BigInt(length);
    return sendWaitMs(
      session.configuration,
      Number(bytes < 4096n ? bytes : 4096n),
      waitMode(target.hostId, session.deviceId),
    );
  }
  async function openRecording(
    actionId: "replay.open" | "replay.peer.open",
    signal?: AbortSignal,
    onSubmitting?: () => void,
  ) {
    signal?.throwIfAborted();
    const host = current();
    const selected = await host.pickFile(
      actionId === "replay.peer.open" ? "capturePeerSource" : "captureSource",
      signal,
    );
    signal?.throwIfAborted();
    if (!selected) return;
    const latest = current();
    if (
      host.connection?.generation !== latest.connection?.generation ||
      host.connection?.attachment.hostId !==
        latest.connection?.attachment.hostId ||
      host.connection?.attachment.instanceEpoch !==
        latest.connection?.attachment.instanceEpoch
    )
      throw new Error("EPOCH_MISMATCH");
    onSubmitting?.();
    return submitReplay(
      latest,
      actionId,
      selected.reference,
      selected.name,
      signal,
    );
  }
  async function submitReplay(
    host: FileActionHost,
    actionId: "replay.open" | "replay.peer.open",
    reference: ObjectRef,
    name: string,
    signal?: AbortSignal,
  ) {
    const params: ReplayOpenParams | ReplayPeerOpenParams = {
      captureRef: reference,
      ...(actionId === "replay.open" ? { mode: "original_timing" } : {}),
    };
    const accepted = await host.invoke(
      {
        actionId,
        target: {
          hostId: reference.hostId,
          kind: reference.kind,
          id: reference.id,
        },
        params,
        executionMode: "independent",
      },
      signal,
    );
    return { ...accepted, recordingName: name };
  }
  return {
    replay: (signal?: AbortSignal, onSubmitting?: () => void) =>
      openRecording("replay.open", signal, onSubmitting),
    replayReference(reference: ObjectRef, name: string, signal?: AbortSignal) {
      signal?.throwIfAborted();
      const host = current();
      if (
        !host.connection?.lanRoute ||
        reference.hostId !== host.connection.attachment.hostId ||
        reference.kind !== "capture" ||
        !reference.revision
      )
        throw { code: "PERMISSION_DENIED" };
      return submitReplay(host, "replay.open", reference, name, signal);
    },
    replayPeer: (signal?: AbortSignal, onSubmitting?: () => void) =>
      openRecording("replay.peer.open", signal, onSubmitting),

    async send(sessionId: string, signal?: AbortSignal) {
      signal?.throwIfAborted();
      const before = sessionTarget(sessionId);
      requireFileSend(before);
      if (before.host.connection?.lanRoute) {
        const transfer = before.host.lanFileTransfer;
        if (!transfer) throw { code: "UNSUPPORTED_CAPABILITY" };
        const source = await transfer.choose(before.target, signal);
        if (!source) {
          signal?.throwIfAborted();
          return;
        }
        try {
          signal?.throwIfAborted();
          const latest = sameSession(before);
          requireFileSend(latest);
          await transfer.send(
            source.ticket,
            {
              offset: "0",
              length: source.length,
              chunkBytes: "4096",
              bytesPerSecond: "1048576",
              interChunkMs: "0",
              writeWaitMs: fileWriteWait(latest, source.length),
            },
            signal,
          );
        } finally {
          void transfer.release(source.ticket).catch(() => {});
        }
        return;
      }
      const selected = await before.host.pickFile("source", signal);
      signal?.throwIfAborted();
      if (!selected) return;
      const latest = sameSession(before, selected.reference);
      requireFileSend(latest);
      const { host, target } = latest;
      const params: FileTransferParams = {
        sourceRef: selected.reference,
        offset: "0",
        length: selected.length,
        chunkBytes: "4096",
        bytesPerSecond: "1048576",
        interChunkMs: "0",
        writeWaitMs: fileWriteWait(latest, selected.length),
      };
      await host.invoke(
        {
          actionId: "transfer.file",
          target,
          params,
          executionMode: "independent",
        },
        signal,
      );
    },
    async capture(sessionId: string, signal?: AbortSignal) {
      signal?.throwIfAborted();
      const currentSession = sessionTarget(sessionId);
      if (currentSession.host.connection?.lanRoute)
        return currentSession.host.invoke(
          {
            actionId: "lan.recording.start",
            target: currentSession.target,
            params: {},
            executionMode: "independent",
          },
          signal,
        );
      const selected = await currentSession.host.pickFile(
        "captureTarget",
        signal,
        sessionId,
      );
      signal?.throwIfAborted();
      if (!selected) return;
      const { host, target } = sameSession(currentSession, selected.reference);
      const params: CaptureStartParams = {
        targetRef: selected.reference,
        sessionRefs: [target],
        mode: "raw",
        overflowPolicy: "stop",
        writeMode: "create_new",
      };
      return host.invoke(
        {
          actionId: "capture.start",
          target: {
            hostId: selected.reference.hostId,
            kind: selected.reference.kind,
            id: selected.reference.id,
          },
          params,
          executionMode: "independent",
        },
        signal,
      );
    },
  };
}
