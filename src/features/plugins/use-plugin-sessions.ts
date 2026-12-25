import { useMemo, useState } from "react";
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

// 只在首次进入时默认选中唯一连接。重连或其他设备离线都不应改变按键的目标。
export function usePluginSessionChoice(
  sessions: ReturnType<typeof usePluginSessions>,
  initial?: string,
) {
  const [selected, select] = useState(
    () => initial ?? (sessions.length === 1 ? (sessions[0]?.key ?? "") : ""),
  );
  const current = sessions.find((item) => item.key === selected);
  return { current, select, missing: !!selected && !current };
}
