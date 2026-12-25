import {
  ContractValidationError,
  parseReply,
  parseSharedSettings,
  type Operation,
  type SettingsDocumentResult,
  type Target,
} from "@serial-workbench/contracts";
import {
  delayWithSignal,
  hostAbortError,
  HostRequestError,
} from "@serial-workbench/host-client";
import type { HostConnection } from "./host-client";

import type { SettingsBackend } from "./settings-sync";
import { hostApplyDocumentIntent } from "./tauri";
import { rpcJsonObject } from "./rpc-json";
import { isOperationActive } from "./operation-state";

export function sharedSettingsTarget(connection: HostConnection): Target {
  return {
    hostId: connection.attachment.hostId,
    kind: "settings",
    id: "shared",
  };
}

/** Shares HostProvider's authenticated connection; only this adapter's channels are owned here. */
export function createHostSettingsBackend(
  connection: HostConnection,
): SettingsBackend & { markExplicitEdit(): void; dispose(): void } {
  const lifetime = new AbortController();
  let explicitEdit = false;
  const stops = new Set<() => void>();
  const target = sharedSettingsTarget(connection);
  function checked(value: SettingsDocumentResult) {
    if (
      value.scope.target.hostId !== target.hostId ||
      value.scope.target.kind !== target.kind ||
      value.scope.target.id !== target.id
    )
      throw new ContractValidationError(
        "Settings belong to another Host target",
      );
    return value;
  }
  function checkedOperation(operation: Operation) {
    if (
      operation.actionId !== "settings.save" ||
      operation.executionHostId !== target.hostId ||
      operation.target.hostId !== target.hostId ||
      operation.target.kind !== target.kind ||
      operation.target.id !== target.id
    )
      throw new ContractValidationError(
        "Operation belongs to another settings target",
      );
    return operation;
  }
  async function read() {
    const result = await connection.client.query(
      connection.buildQuery("settings.read", target),
      lifetime.signal,
    );
    if (result.kind !== "settings") throw new ContractValidationError();
    return checked(result.value);
  }
  return {
    markExplicitEdit() {
      if (!lifetime.signal.aborted) explicitEdit = true;
    },
    async read() {
      return (await read()).document;
    },
    async save(value, expectedRevision) {
      if (lifetime.signal.aborted) throw hostAbortError();
      // 在等待前一次性取走标记，保存期间的新编辑保留给下一次提交。
      const useIntent = explicitEdit;
      explicitEdit = false;
      const params = { value: rpcJsonObject(value) };
      let operation = useIntent
        ? await hostApplyDocumentIntent(connection.generation, {
            kind: "settingsSave",
            expectedRevision,
            params: { value: parseSharedSettings(params.value) },
          })
        : await connection.client.invoke(
            connection.buildCall("settings.save", target, params, {
              expectedRevision,
            }),
            lifetime.signal,
          );
      if (lifetime.signal.aborted) throw hostAbortError();
      checkedOperation(operation);
      const operationId = operation.operationId;
      while (isOperationActive(operation.state)) {
        await delayWithSignal(50, lifetime.signal, hostAbortError);
        const result = await connection.client.query(
          connection.buildQuery("operation.get", connection.hostTarget, {
            operationId,
          }),
          lifetime.signal,
        );
        if (lifetime.signal.aborted) throw hostAbortError();
        if (
          result.kind !== "operation" ||
          result.value.operation.operationId !== operationId
        )
          throw new ContractValidationError();
        operation = checkedOperation(result.value.operation);
      }
      if (operation.error || operation.state !== "succeeded") {
        const error = operation.error
          ? new HostRequestError(operation.error)
          : { code: "OPERATION_ABORTED" };
        if (
          operation.state === "failed" ||
          operation.state === "interrupted" ||
          operation.state === "unknown"
        )
          Object.assign(error, {
            executionHostId: operation.executionHostId,
            operationId: operation.operationId,
          });
        throw error;
      }
      if (operation.result?.kind !== "settings")
        throw new ContractValidationError();
      const document = checked(operation.result.value).document;
      if (BigInt(document.revision) <= BigInt(expectedRevision))
        throw new ContractValidationError(
          "Saved settings revision did not advance",
        );
      return document;
    },
    async subscribe(listener, failed) {
      const { scope } = await read();
      await connection.refreshScopes(lifetime.signal);
      const controller = new AbortController();
      let close: (() => void) | undefined;
      const stop = () => {
        controller.abort();
        close?.();
        stops.delete(stop);
        lifetime.signal.removeEventListener("abort", stop);
      };
      stops.add(stop);
      lifetime.signal.addEventListener("abort", stop, { once: true });
      if (lifetime.signal.aborted) {
        stop();
        throw hostAbortError();
      }
      try {
        close = await connection.client.subscribe(
          scope.scopeId,
          (event) => {
            if (controller.signal.aborted) return;
            if (event.type === "error") {
              failed?.(event.error);
              return;
            }
            try {
              const reply = parseReply({
                ok: true,
                result: {
                  kind: "settings",
                  value:
                    event.type === "snapshot"
                      ? event.snapshot.state
                      : event.delta.payload,
                },
              });
              if (
                !reply.ok ||
                !("kind" in reply.result) ||
                reply.result.kind !== "settings"
              )
                throw new ContractValidationError();
              const value = checked(reply.result.value);
              if (value.scope.scopeId !== scope.scopeId)
                throw new ContractValidationError();
              listener(value.document);
            } catch (error) {
              failed?.(error);
            }
          },
          controller.signal,
        );
        if (controller.signal.aborted) close();
        return stop;
      } catch (error) {
        stop();
        throw error;
      }
    },
    dispose() {
      explicitEdit = false;
      lifetime.abort();
      for (const stop of [...stops]) stop();
    },
  };
}
