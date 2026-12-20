import { useMemo } from "react";
import { useHost } from "@/providers/host-context";
import { deviceLabelsById } from "../workbench/device-names";

export function usePluginSessions(hostId: string) {
  const {
    state: { devices, sessions },
  } = useHost();
  return useMemo(() => {
    const names = deviceLabelsById(devices);
    return sessions
      .filter((s) => s.state === "open")
      .map(({ deviceId, sessionId, sessionEpoch }) => ({
        key: JSON.stringify([sessionId, sessionEpoch]),
        label: `${names.get(deviceId) ?? deviceId} · ${sessionId} / ${sessionEpoch}`,
        target: {
          kind: "session",
          hostId,
          id: sessionId,
          sessionId,
          sessionEpoch,
        },
      }));
  }, [devices, sessions, hostId]);
}
