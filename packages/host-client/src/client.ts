import {
  ContractValidationError,
  parseReply,
  parseHostToClientFrame,
} from "@serial-workbench/contracts";
import type {
  AttachResult,
  Call,
  Delta,
  HostError,
  Operation,
  Query,
  QueryResult,
  RpcRequest,
  Snapshot,
  Target,
} from "@serial-workbench/contracts";
import { createProjection } from "./projection";
import { hostAbortError, waitForHost } from "./wait";

export type HostTransport = {
  getAttachment(): AttachResult;
  resolveScope(scopeId: string): Target;
  request(request: RpcRequest, signal?: AbortSignal): Promise<unknown>;
  openChannel(
    request: Query,
    onFrame: (value: unknown) => void,
    signal?: AbortSignal,
  ): Promise<{ subscriptionId: string; unsubscribe: () => void }>;
};
export class HostRequestError extends Error {
  readonly code: string;
  readonly retryable: boolean;
  readonly details: HostError;
  constructor(error: HostError) {
    super(error.message);
    this.name = "HostRequestError";
    this.code = error.code;
    this.retryable = error.retryable;
    this.details = error;
  }
}
export class ProjectionError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "ProjectionError";
  }
}
export type ProjectionEvent =
  | { type: "snapshot"; snapshot: Snapshot }
  | { type: "delta"; delta: Delta }
  | { type: "error"; error: Error };
export type HostClient = {
  query(query: Query, signal?: AbortSignal): Promise<QueryResult>;
  invoke(call: Call, signal?: AbortSignal): Promise<Operation>;
  subscribe(
    scopeId: string,
    listener: (event: ProjectionEvent) => void,
    signal?: AbortSignal,
  ): Promise<() => void>;
};
export function createHostClient(transport: HostTransport): HostClient {
  async function send(request: RpcRequest, signal?: AbortSignal) {
    if (signal?.aborted) throw hostAbortError();
    const reply = parseReply(
      await waitForHost(transport.request(request, signal), signal),
    );
    if (!reply.ok) throw new HostRequestError(reply.error);
    return reply.result;
  }
  async function query(
    query: Query,
    signal?: AbortSignal,
  ): Promise<QueryResult> {
    const result = await send(
      { method: "action.query", params: query },
      signal,
    );
    if (!("kind" in result)) throw new ContractValidationError();
    return result;
  }
  return {
    query,
    async invoke(call, signal) {
      const result = await send(
        { method: "action.invoke", params: call },
        signal,
      );
      if (!("operation" in result)) throw new ContractValidationError();
      return result.operation;
    },
    async subscribe(scopeId, listener, signal) {
      let closed = false;
      let unsubscribe: (() => void) | undefined;
      let generation = 0;
      const close = () => {
        if (closed) return;
        closed = true;
        generation++;
        signal?.removeEventListener("abort", close);
        unsubscribe?.();
        unsubscribe = undefined;
      };
      if (signal?.aborted) throw hostAbortError();
      signal?.addEventListener("abort", close, { once: true });
      async function start(recoveryAttempts = 0): Promise<void> {
        const thisGeneration = ++generation;
        let recoveries = recoveryAttempts;
        const isCurrent = () => !closed && generation === thisGeneration;
        const attachment = transport.getAttachment();
        const sameAttachment = () => {
          const current = transport.getAttachment();
          return (
            current.hostId === attachment.hostId &&
            current.instanceEpoch === attachment.instanceEpoch &&
            current.actorId === attachment.actorId &&
            current.clientId === attachment.clientId
          );
        };
        const target = transport.resolveScope(scopeId);
        const makeQuery = (
          actionId: string,
          params: Query["params"],
        ): Query => ({
          protocolVersion: attachment.protocolVersion,
          hostId: attachment.hostId,
          instanceEpoch: attachment.instanceEpoch,
          actorId: attachment.actorId,
          requestId: crypto.randomUUID(),
          actionId,
          target,
          params,
          revealTarget: { pageId: "workbench" },
        });
        let result: QueryResult;
        try {
          result = await query(
            makeQuery("state.snapshot", { scopeId }),
            signal,
          );
        } catch (error) {
          // 恢复查询也可能撞上下一次授权变更，继续消耗同一预算重新验权。
          if (
            !closed &&
            recoveries < 3 &&
            error instanceof HostRequestError &&
            error.code === "PERMISSION_DENIED"
          )
            return start(recoveries + 1);
          throw error;
        }
        if (!isCurrent()) return;
        if (result.kind !== "snapshot") throw new ContractValidationError();
        const snapshot = result.value;
        if (
          snapshot.hostId !== attachment.hostId ||
          snapshot.instanceEpoch !== attachment.instanceEpoch ||
          snapshot.cursor.hostId !== attachment.hostId ||
          snapshot.cursor.instanceEpoch !== attachment.instanceEpoch ||
          snapshot.cursor.scopeId !== scopeId ||
          !sameAttachment()
        )
          throw new ProjectionError(
            "ATTACHMENT_CHANGED",
            "Host attachment or snapshot changed",
          );
        const projection = createProjection(snapshot);
        listener({ type: "snapshot", snapshot });
        if (closed) return;
        const subscriptionQuery = makeQuery("state.subscribe", {
          scopeId,
          after: snapshot.cursor,
        });
        let subscriptionId: string | undefined;
        const buffered: unknown[] = [];
        const fail = (error: Error) => {
          if (isCurrent()) {
            close();
            listener({ type: "error", error });
          }
        };
        const recover = (error: Error) => {
          if (!isCurrent()) return;
          if (recoveries >= 3) {
            fail(error);
            return;
          }
          generation++;
          unsubscribe?.();
          unsubscribe = undefined;
          void start(recoveries + 1).catch((error: unknown) => {
            if (!closed) {
              close();
              listener({
                type: "error",
                error:
                  error instanceof Error ? error : new Error(String(error)),
              });
            }
          });
        };
        const onFrame = (value: unknown) => {
          if (!isCurrent()) return;
          if (!sameAttachment()) {
            fail(
              new ProjectionError(
                "ATTACHMENT_CHANGED",
                "Host attachment changed",
              ),
            );
            return;
          }
          if (!subscriptionId) {
            if (buffered.length >= 256)
              fail(
                new ProjectionError(
                  "STATE_BUFFER_OVERFLOW",
                  "State channel setup overflow",
                ),
              );
            else buffered.push(value);
            return;
          }
          try {
            const frame = parseHostToClientFrame(value);
            if (
              frame.channel !== "state" ||
              frame.requestId !== subscriptionQuery.requestId
            )
              throw new ContractValidationError("Invalid Host state frame");
            if (frame.body.type === "error") {
              fail(new HostRequestError(frame.body.error));
              return;
            }
            if (
              !(
                frame.body.type === "delta" ||
                frame.body.type === "subscriptionEnded"
              ) ||
              frame.body.subscriptionId !== subscriptionId
            )
              throw new ContractValidationError("Invalid Host state frame");
            if (frame.body.type === "subscriptionEnded") {
              if (
                frame.body.error.code === "CURSOR_EXPIRED" ||
                frame.body.error.code === "PERMISSION_DENIED"
              )
                recover(new HostRequestError(frame.body.error));
              else fail(new HostRequestError(frame.body.error));
              return;
            }
            const disposition = projection.accept(frame.body.delta);
            if (disposition === "gap")
              recover(new ProjectionError("CURSOR_GAP", "State cursor gap"));
            else if (disposition === "applied") {
              listener({ type: "delta", delta: frame.body.delta });
            }
          } catch {
            fail(
              new ProjectionError(
                "INVALID_STATE_FRAME",
                "Invalid Host state frame",
              ),
            );
          }
        };
        const pending = transport
          .openChannel(subscriptionQuery, onFrame, signal)
          .then((channel) => {
            // 句柄到达时立即接管或释放，避免等待恢复前取消导致遗漏。
            if (isCurrent()) unsubscribe = channel.unsubscribe;
            else channel.unsubscribe();
            return channel.subscriptionId;
          });
        try {
          subscriptionId = await waitForHost(pending, signal);
        } catch (error) {
          if (
            !closed &&
            error instanceof HostRequestError &&
            (error.code === "CURSOR_EXPIRED" ||
              error.code === "PERMISSION_DENIED") &&
            recoveries < 3
          ) {
            return start(recoveries + 1);
          }
          throw error;
        }
        if (!isCurrent()) return;
        if (!sameAttachment())
          throw new ProjectionError(
            "ATTACHMENT_CHANGED",
            "Host attachment changed",
          );
        for (const frame of buffered) onFrame(frame);
        buffered.length = 0;
        // 仅在处理完启动帧后重置预算，连续建立失败仍共用原预算。
        if (isCurrent()) recoveries = 0;
      }
      try {
        await start();
      } catch (error) {
        close();
        throw error;
      }
      if (closed) throw hostAbortError();
      return close;
    },
  };
}
