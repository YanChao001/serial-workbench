import type { HostContextValue } from "@/providers/host-context";
import type { WriteWaitMode } from "@/lib/generated/bindings";
import { sendWaitMs } from "./send-wait";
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
  "state" | "pickFile" | "invoke" | "connection"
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
  async function select(
    sessionId: string,
    role: "source" | "captureTarget",
    signal?: AbortSignal,
  ) {
    signal?.throwIfAborted();
    const before = sessionTarget(sessionId);
    const selected = await (role === "captureTarget"
      ? before.host.pickFile(role, signal, before.session.sessionId)
      : before.host.pickFile(role, signal));
    signal?.throwIfAborted();
    if (!selected) return null;
    const latest = sessionTarget(sessionId);
    if (
      before.target.hostId !== latest.target.hostId ||
      before.session.sessionEpoch !== latest.session.sessionEpoch ||
      before.host.connection?.generation !== latest.host.connection?.generation
    )
      throw new Error("EPOCH_MISMATCH");
    if (selected.reference.hostId !== latest.target.hostId)
      throw new Error("HOST_MISMATCH");
    return { ...latest, selected };
  }
  async function openRecording(
    actionId: "replay.open" | "replay.peer.open",
    signal?: AbortSignal,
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
    replay: (signal?: AbortSignal) => openRecording("replay.open", signal),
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
    replayPeer: (signal?: AbortSignal) =>
      openRecording("replay.peer.open", signal),

    async send(sessionId: string, signal?: AbortSignal) {
      const selection = await select(sessionId, "source", signal);
      if (!selection) return;
      const { host, session, target, selected } = selection;
      const params: FileTransferParams = {
        sourceRef: selected.reference,
        offset: "0",
        length: selected.length,
        chunkBytes: "4096",
        bytesPerSecond: "0",
        interChunkMs: "0",
        writeWaitMs: sendWaitMs(
          session.configuration,
          Number(
            BigInt(selected.length) < 4096n ? BigInt(selected.length) : 4096n,
          ),
          waitMode(target.hostId, session.deviceId),
        ),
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
      const selection = await select(sessionId, "captureTarget", signal);
      if (!selection) return;
      const { host, target, selected } = selection;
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
