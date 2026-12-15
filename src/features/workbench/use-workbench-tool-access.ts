import { useCallback } from "react";
import type {
  HostContextValue,
  HostInvocation,
} from "@/providers/host-context";

// 文件传输与其他工具共享同一份动作目录、授权检查和观察规则。
export function useWorkbenchToolAccess(host: HostContextValue) {
  const catalog = host.state.catalog;
  const watchHostActions = host.watchActions;
  const attachmentKey = JSON.stringify([
    host.connection?.attachment.hostId,
    host.connection?.attachment.instanceEpoch,
    host.connection?.generation,
  ]);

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
  const invoke: HostContextValue["invoke"] = async (input, signal) => {
    await requireAllowed(input, signal);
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
