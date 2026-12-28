import { useCallback, useMemo } from "react";
import type { Target } from "@serial-workbench/contracts";
import type {
  HostContextValue,
  HostInvocation,
} from "@/providers/host-context";
import { deviceNames } from "./device-names";

// 用完整目录消歧。展示名不参与命令路由，设备缺失时由调用方保留原会话标识。
export function useToolDevice(
  host: HostContextValue,
  hostId?: string,
  deviceId?: string,
) {
  const devices = host.state.devices;
  return useMemo(() => {
    const device = devices.find(
      (item) => item.hostId === hostId && item.deviceId === deviceId,
    );
    return { device, label: device && deviceNames(devices).label(device) };
  }, [devices, hostId, deviceId]);
}

export function toolAttachmentKey(connection: HostContextValue["connection"]) {
  return JSON.stringify([
    connection?.attachment.hostId,
    connection?.attachment.instanceEpoch,
    connection?.generation,
  ]);
}

export function sessionToolKey(attachmentKey: string, target?: Target) {
  return JSON.stringify([
    attachmentKey,
    target?.hostId,
    target?.id,
    target?.sessionEpoch,
  ]);
}

// 文件传输与其他工具共享同一份动作目录、授权检查和观察规则。
export function useWorkbenchToolAccess(host: HostContextValue) {
  const catalog = host.state.catalog;
  const watchHostActions = host.watchActions;
  const attachmentKey = toolAttachmentKey(host.connection);

  const supports = useCallback(
    (input: Pick<HostInvocation, "actionId" | "target">) =>
      catalog.some(
        (spec) =>
          spec.actionId === input.actionId &&
          spec.targetKinds.includes(input.target.kind),
      ),
    [catalog],
  );
  const requireAllowed = async (
    input: HostInvocation,
    signal?: AbortSignal,
  ) => {
    if (!supports(input)) throw new Error("ACTION_UNAVAILABLE");
    const check = await host.checkAction(
      { actionId: input.actionId, target: input.target, params: input.params },
      signal,
    );
    signal?.throwIfAborted();
    if (!check.allowed) throw { code: "PERMISSION_DENIED" };
  };
  const invoke = async (
    input: HostInvocation,
    signal?: AbortSignal,
    onSubmitting?: () => void,
  ) => {
    await requireAllowed(input, signal);
    signal?.throwIfAborted();
    onSubmitting?.();
    return host.invoke(input, signal);
  };

  const watchActions = useCallback<HostContextValue["watchActions"]>(
    (inputs, listener) =>
      watchHostActions(inputs, (values) =>
        listener(
          values.map((value) =>
            supports(value.input)
              ? value
              : {
                  ...value,
                  result: {
                    actionId: value.input.actionId,
                    target: value.input.target,
                    allowed: false,
                  },
                },
          ),
        ),
      ),
    [watchHostActions, supports],
  );

  return { attachmentKey, requireAllowed, invoke, watchActions };
}
