import { startTransition, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { getHostClient } from "@/lib/host-client";
import { createHostWorkspace } from "./host-controller";
import type { HostConnection } from "@/lib/host-client";
import { isTauri } from "@/lib/tauri";
import { HostRequestError } from "@serial-workbench/host-client";
import { HostContext } from "./host-context";
import type { HostContextValue, HostState } from "./host-context";

function unavailable(): never {
  throw new Error("Host is not connected");
}
function attachmentFailed(error: unknown) {
  return (
    error instanceof HostRequestError &&
    ["HOST_START_FAILED", "UNAUTHENTICATED", "EPOCH_MISMATCH"].includes(
      error.code,
    )
  );
}
const empty = (status: HostState["status"]): HostContextValue => ({
  state: {
    status,
    error: null,
    devices: [],
    devicesStale: false,
    catalog: [],
    sessions: [],
    operations: [],
    operationSummaries: [],
    operationSummariesReady: false,
    streams: new Map(),
  },
  refresh: async () => unavailable(),
  metrics: async () => unavailable(),
  sessionAnnotations: async () => unavailable(),
  annotateSession: async () => unavailable(),
  sessionMetrics: async () => unavailable(),
  sessionInputs: async () => unavailable(),
  operationInput: async () => unavailable(),
  pickFile: async () => unavailable(),
  trustedConnect: async () => unavailable(),
  readFile: async () => unavailable(),
  fileMetadata: async () => unavailable(),
  readReplayRecord: async () => unavailable(),
  readCaptureTail: async () => unavailable(),
  captureStatus: async () => unavailable(),
  readFileReceipts: async () => unavailable(),
  readReplay: async () => unavailable(),
  searchReplay: async () => unavailable(),
  loadWorkspace: async () => unavailable(),
  listWorkspaces: async () => unavailable(),
  saveWorkspace: async () => unavailable(),
  saveFavorites: async () => unavailable(),
  rebindDevice: async () => unavailable(),
  recentConnections: async () => unavailable(),
  exportWorkspace: async () => unavailable(),
  previewWorkspaceImport: async () => unavailable(),
  inspectWorkspaceConfiguration: async () => unavailable(),
  importWorkspaceConfiguration: async () => unavailable(),
  exportWorkspaceConfiguration: async () => unavailable(),
  refreshOperation: async () => unavailable(),
  waitForOperation: async () => unavailable(),
  checkAction: async () => unavailable(),
  watchActions: (inputs, listener) => {
    listener(inputs.map((input) => ({ input, result: null, error: null })));
    return () => {};
  },
  open: async () => unavailable(),
  send: async () => unavailable(),
  invoke: async () => unavailable(),
  watchSession: () => () => {},
});
function withLocalWorkspace(
  remote: HostContextValue,
  local: HostContextValue,
): HostContextValue {
  return {
    ...remote,
    state: { ...remote.state, workspace: local.state.workspace },
    commandLibrary: local.commandLibrary,
    loadWorkspace: local.loadWorkspace,
    listWorkspaces: local.listWorkspaces,
    saveWorkspace: local.saveWorkspace,
    saveFavorites: local.saveFavorites,
    rebindDevice: local.rebindDevice,
    exportWorkspace: local.exportWorkspace,
    previewWorkspaceImport: local.previewWorkspaceImport,
    readWorkspaceStartupPlan: local.readWorkspaceStartupPlan,
    inspectWorkspaceConfiguration: local.inspectWorkspaceConfiguration,
    importWorkspaceConfiguration: local.importWorkspaceConfiguration,
    exportWorkspaceConfiguration: local.exportWorkspaceConfiguration,
  };
}

export function HostProvider({
  children,
  connect = getHostClient,
  enabled = isTauri(),
  localWorkspace,
}: {
  children: ReactNode;
  connect?: () => Promise<HostConnection>;
  enabled?: boolean;
  localWorkspace?: HostContextValue;
}) {
  const [publication, publishValue] = useState<{
    owner: typeof connect;
    value: HostContextValue;
  }>();
  const value =
    publication?.owner === connect
      ? publication.value
      : empty(enabled ? "connecting" : "preview");
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    const setValue = (value: HostContextValue) =>
      publishValue({ owner: connect, value });
    let workspace: ReturnType<typeof createHostWorkspace> | undefined;
    let attaching: Promise<void> | undefined;
    let removeClosedListener: (() => void) | undefined;
    const disposeWorkspace = () => {
      removeClosedListener?.();
      removeClosedListener = undefined;
      const previous = workspace;
      workspace = undefined;
      previous?.dispose();
    };
    const publish = (owner: typeof workspace, streamOnly = false) => {
      if (active && owner && workspace === owner) {
        const current = owner.getSnapshot();
        if (attachmentFailed(current.state.error)) {
          disposeWorkspace();
          failed(current.state.error);
        } else if (streamOnly) {
          // Frame presentation can yield to a click while Raw keeps receiving.
          startTransition(() => setValue({ ...current, refresh }));
        } else setValue({ ...current, refresh });
      }
    };
    const failed = (error: unknown) => {
      if (active)
        setValue({
          ...empty("error"),
          refresh,
          state: {
            ...empty("error").state,
            error: error instanceof Error ? error : new Error(String(error)),
          },
        });
    };
    const attach = async () => {
      if (!active) return;
      if (attaching) return attaching;
      disposeWorkspace();
      attaching = (async () => {
        const connection = await connect();
        if (!active) {
          connection.dispose();
          return;
        }
        const closed = connection.browser?.closed;
        if (closed?.aborted) {
          connection.dispose();
          const reason: unknown = closed.reason;
          throw reason;
        }
        const attachedWorkspace = createHostWorkspace(connection);
        workspace = attachedWorkspace;
        if (closed) {
          const lost = () => {
            if (workspace !== attachedWorkspace) return;
            const reason: unknown = closed.reason;
            disposeWorkspace();
            failed(reason);
          };
          closed.addEventListener("abort", lost, { once: true });
          removeClosedListener = () =>
            closed.removeEventListener("abort", lost);
        }
        attachedWorkspace.subscribe((streamOnly) =>
          publish(attachedWorkspace, streamOnly),
        );
        publish(attachedWorkspace);
        await attachedWorkspace.refresh();
      })();
      try {
        await attaching;
      } catch (error) {
        if (workspace && !attachmentFailed(error)) {
          // 首次元数据查询失败也保留已认证连接，独立的设置订阅继续工作。
          publish(workspace);
        } else {
          disposeWorkspace();
          failed(error);
        }
      } finally {
        attaching = undefined;
      }
    };
    async function refresh(
      options?: Parameters<HostContextValue["refresh"]>[0],
    ) {
      if (!workspace || attachmentFailed(workspace.getSnapshot().state.error)) {
        await attach();
        if (
          options?.enumerateDevices &&
          active &&
          workspace &&
          !attachmentFailed(workspace.getSnapshot().state.error)
        )
          await refresh(options);
        return;
      }
      const refreshing = workspace;
      try {
        await refreshing.refresh(options);
      } catch (error) {
        if (active && workspace === refreshing && attachmentFailed(error)) {
          disposeWorkspace();
          failed(error);
        }
        throw error;
      }
    }
    void attach();
    return () => {
      active = false;
      disposeWorkspace();
    };
  }, [connect, enabled]);
  return (
    <HostContext
      value={
        localWorkspace
          ? enabled
            ? withLocalWorkspace(value, localWorkspace)
            : localWorkspace
          : value
      }
    >
      {children}
    </HostContext>
  );
}
