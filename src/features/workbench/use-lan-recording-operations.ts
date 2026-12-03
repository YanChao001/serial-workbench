import { useEffect, useState } from "react";
import {
  ContractValidationError,
  type Operation,
} from "@serial-workbench/contracts";
import type { HostConnection } from "@/lib/host-client";

export function isRunningRecording(operation: Operation) {
  return (
    operation.state === "queued" ||
    operation.state === "running" ||
    operation.state === "cancel_requested"
  );
}

const noOperations: readonly Operation[] = [];

export function useLanRecordingOperations(
  connection: HostConnection | undefined,
  panelOpen: boolean,
  acceptedId: string | undefined,
) {
  const [snapshot, setSnapshot] = useState<{
    connection: HostConnection;
    observedId?: string;
    operations: readonly Operation[];
    error?: unknown;
  }>();
  useEffect(() => {
    if (!connection) return;
    const host = connection;
    const controller = new AbortController();
    const { signal } = controller;
    const { hostId, actorId } = host.attachment;
    let pending = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let active = acceptedId !== undefined;
    async function read() {
      if (signal.aborted || pending || document.hidden) return;
      pending = true;
      try {
        const result = await host.client.query(
          host.buildQuery("lan.recording.operations", host.hostTarget),
          signal,
        );
        if (
          result.kind !== "lan_recording_operations" ||
          result.value.operations.some(
            (operation) =>
              operation.executionHostId !== hostId ||
              operation.actorId !== actorId ||
              operation.actionId !== "lan.recording.start" ||
              operation.target.hostId !== hostId ||
              operation.target.kind !== "session" ||
              operation.target.sessionId !== operation.target.id ||
              operation.target.sessionEpoch === undefined,
          )
        )
          throw new ContractValidationError();
        active = result.value.operations.some(isRunningRecording);
        if (!signal.aborted)
          setSnapshot({
            connection: host,
            observedId: acceptedId,
            operations: result.value.operations,
          });
      } catch (error: unknown) {
        if (!signal.aborted)
          setSnapshot({ connection: host, operations: noOperations, error });
      } finally {
        pending = false;
        if (!signal.aborted && !document.hidden && (panelOpen || active))
          timer = setTimeout(() => void read(), 1000);
      }
    }
    function visibility() {
      clearTimeout(timer);
      if (!document.hidden) void read();
    }
    document.addEventListener("visibilitychange", visibility);
    void read();
    return () => {
      controller.abort();
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [connection, panelOpen, acceptedId]);
  const current = snapshot?.connection === connection ? snapshot : undefined;
  return {
    operations: current?.operations ?? noOperations,
    error: current?.error,
    pending: !current || current.observedId !== acceptedId,
  };
}
