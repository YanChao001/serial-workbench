import {
  ContractValidationError,
  parseReply,
  validateCursor,
} from "@serial-workbench/contracts";
import type {
  Cursor,
  Query,
  SessionSnapshot,
  Target,
} from "@serial-workbench/contracts";
import { HostRequestError, waitForHost } from "@serial-workbench/host-client";
import { sameCursorScope } from "@/lib/stream-source";
import type { HostConnection } from "./host-client";
import type { HostStreamView } from "@/providers/host-context";
import { nativeErrorCode } from "./native-error";
import { reportClientError } from "./report-error";
import { parseU64, U64_MAX } from "./u64";
import { createRawCredit } from "./host-raw-credit";
import {
  DEFAULT_RECEIVE_IDLE_MS,
  ReceiveHistoryBuffer,
  receiveHistoryLimits,
  subscribeReceiveHistoryLimits,
  type ReceiveHistory,
  type ReceiveIdleMs,
} from "./receive-history";
const immediateReceiveBytes = 1024n;
const rawNotificationIdleMs = 100;
function failure(code: string, message: string) {
  return new HostRequestError({ code, message, retryable: false });
}
class RemoteRawFailure extends Error {
  constructor(readonly original: unknown) {
    super("Remote Raw request failed");
  }
}
class RawReplyContractError extends ContractValidationError {
  constructor(readonly actionId: string) {
    super(`Invalid Host RPC reply (${actionId})`);
  }
}
type ReaderResume = {
  view: HostStreamView;
  history: ReceiveHistoryBuffer;
  cursor?: Cursor;
  recoveries: number;
  oldest?: Cursor;
};

type PreviousEpoch = NonNullable<HostStreamView["previousEpoch"]>;

function resizePreviousEpoch(
  previous: PreviousEpoch,
  limits: Readonly<ReceiveHistory>,
) {
  // 仅在用户调整容量时重建，沿用接收区的分段、字节裁剪和已移除位置。
  const history = new ReceiveHistoryBuffer(limits);
  Object.assign(history.removed, previous.removed);
  history.append(previous.items);
  return history.trimmed
    ? {
        ...previous,
        items: history.items(),
        trimmed: true,
        removed: { ...history.removed },
      }
    : previous;
}

export function createSessionReaders(
  connection: HostConnection,
  onUpdate: (
    sessionId: string,
    view: HostStreamView | undefined,
    immediateReceive?: boolean,
    readView?: () => HostStreamView,
  ) => void,
  pendingAuthorization?: (
    session: SessionSnapshot,
  ) => Promise<unknown> | undefined,
  onConfirmedSession?: (session: SessionSnapshot) => void,
) {
  let disposed = false;
  const fixedEpoch = new WeakSet<() => void>();
  const readers = new Map<
    string,
    {
      epoch: string;
      controller: AbortController;
      listeners: Set<() => void>;
      snapshot: () => ReaderResume;
      previousDisplay: () => PreviousEpoch | undefined;
      authorizedAgain: () => void;
      failureCode: () => string | undefined;
      observeSession: (next: SessionSnapshot) => void;
      retire: () => void;
      resize: (limits: Readonly<ReceiveHistory>) => void;
      setReceiveIdleMs: (value: ReceiveIdleMs) => void;
    }
  >();
  function sessionTarget(session: SessionSnapshot): Target {
    return {
      hostId: connection.attachment.hostId,
      kind: "session",
      id: session.sessionId,
      sessionId: session.sessionId,
      sessionEpoch: session.sessionEpoch,
    };
  }
  async function rawQuery(query: Query, signal: AbortSignal) {
    const value = await connection.transport
      .rawRequest({ method: "action.query", params: query }, signal)
      .catch((error: unknown) => {
        throw new RemoteRawFailure(error);
      });
    let reply: ReturnType<typeof parseReply>;
    try {
      reply = parseReply(value);
    } catch (error) {
      if (error instanceof ContractValidationError)
        throw new RawReplyContractError(query.actionId);
      throw error;
    }
    if (!reply.ok)
      throw new RemoteRawFailure(new HostRequestError(reply.error));
    if (!("kind" in reply.result))
      throw new RawReplyContractError(query.actionId);
    return reply.result;
  }
  function startReader(
    session: SessionSnapshot,
    notifications: Set<() => void>,
    resume?: ReaderResume,
    previousEpoch?: PreviousEpoch,
  ) {
    const controller = new AbortController();
    let authorizedAgain = false;
    let closed = session.state === "closed";
    let latestRevision = session.revision;
    let checkingTerminal = false;
    let terminalChecked = false;
    const originalHost = connection.attachment.hostId;
    const originalInstance = connection.attachment.instanceEpoch;
    const originalGeneration = connection.generation;
    const originalTarget = sessionTarget(session);
    const sameAttachment = () =>
      connection.generation === originalGeneration &&
      connection.attachment.hostId === originalHost &&
      connection.attachment.instanceEpoch === originalInstance;
    const history =
      resume?.history ??
      new ReceiveHistoryBuffer(undefined, { preserveSource: true });
    let historyChanged = false;
    let latestReaderGap: HostStreamView["latestReaderGap"];
    let latestSourceGap: HostStreamView["latestSourceGap"];
    let historyHidden =
      nativeErrorCode(resume?.view.error) === "PERMISSION_DENIED";
    const entry = {
      epoch: session.sessionEpoch,
      controller,
      listeners: notifications,
      authorizedAgain: () => {
        authorizedAgain = true;
      },
      failureCode: () => nativeErrorCode(view.error),
      observeSession: (next: SessionSnapshot) => {
        if (BigInt(next.revision) > BigInt(latestRevision))
          latestRevision = next.revision;
        if (next.state !== "open" && previousEpoch) {
          previousEpoch = undefined;
          if (view.previousEpoch) {
            view = { ...view, previousEpoch: undefined };
            publish();
          }
        }
      },
      retire: () => {
        closed = true;
        controller.abort();
        endSourceAccess();
      },
      resize: (limits: Readonly<ReceiveHistory>) => {
        if (!owned()) return;
        const changed = history.setLimits(limits);
        const resized =
          previousEpoch && resizePreviousEpoch(previousEpoch, limits);
        if (!changed && resized === previousEpoch) return;
        previousEpoch = resized;
        if (view.previousEpoch) view = { ...view, previousEpoch };
        historyChanged ||= changed;
        publish();
      },
      setReceiveIdleMs: (value: ReceiveIdleMs) => {
        if (!current() || !history.setReceiveIdleMs(value)) return;
        view = { ...view, receiveIdleMs: value };
        publish();
      },
      snapshot: (): ReaderResume => ({
        view: readView(),
        history,
        cursor: resumeCursor,
        recoveries: 0,
      }),
      previousDisplay: (): PreviousEpoch | undefined => {
        if (closed || !authorized || historyHidden || !sameAttachment()) return;
        const items = historyChanged ? history.items() : view.items;
        if (!items.length) return;
        return {
          sessionEpoch: session.sessionEpoch,
          items,
          trimmed: history.trimmed,
          removed: { ...history.removed },
        };
      },
    };
    readers.set(session.sessionId, entry);
    const owned = () => !disposed && readers.get(session.sessionId) === entry;
    const current = () =>
      owned() && !closed && !checkingTerminal && !controller.signal.aborted;
    let view: HostStreamView = resume
      ? {
          ...resume.view,
          sourceSubscriptionId: undefined,
          latestReaderGap: undefined,
          latestSourceGap: undefined,
        }
      : {
          items: [],
          error: null,
          trimmed: false,
          receiveIdleMs: DEFAULT_RECEIVE_IDLE_MS,
        };
    let resumeCursor = resume?.cursor;
    let recoveries = resume?.recoveries ?? 0;
    let authorized = false;
    const readView = () => {
      if (historyChanged && !historyHidden) {
        view = {
          ...view,
          items: history.items(),
          historyUsage: history.usage(),
          sourceItems: history.sourceItems(),
          sourceRemoved: { ...history.sourceRemoved },
          latestSourceGap: view.sourceSubscriptionId
            ? latestSourceGap
            : undefined,
          latestReaderGap: view.sourceSubscriptionId
            ? latestReaderGap
            : undefined,
          trimmed: history.trimmed,
          removed: { ...history.removed },
        };
        historyChanged = false;
      }
      return view;
    };
    const publish = (immediateReceive = false, deferHistory = false) => {
      if (!owned()) return;
      onUpdate(
        session.sessionId,
        deferHistory ? view : readView(),
        immediateReceive,
        deferHistory ? readView : undefined,
      );
      for (const notify of notifications) notify();
    };
    const endSourceAccess = () => {
      previousEpoch = undefined;
      if (!view.sourceSubscriptionId) return;
      view = {
        ...view,
        sourceSubscriptionId: undefined,
        latestReaderGap: undefined,
        latestSourceGap: undefined,
        previousEpoch: undefined,
      };
      publish();
    };
    const fail = (error: unknown) => {
      if (!current()) return;
      if (
        error instanceof HostRequestError &&
        error.code === "PERMISSION_DENIED" &&
        (authorizedAgain ||
          pendingAuthorization?.(session) !== undefined ||
          ((authorized || resume !== undefined) && resumeCursor)) &&
        recoveries < 3
      ) {
        // 用户成功授权时旧初始读可能仍在途；只重新验权一次，不累积授权次数。
        // 已有游标按已处理位置接续，未获得过游标的旧读从新授权的当前位置开始。
        endSourceAccess();
        controller.abort();
        startReader(session, notifications, {
          view: readView(),
          history,
          cursor: resumeCursor,
          recoveries: recoveries + 1,
        });
        return;
      }
      const numeric = (value: string) =>
        parseU64(value) !== undefined ? value : undefined;
      reportClientError(
        {
          message:
            nativeErrorCode(error) ??
            (error instanceof ContractValidationError
              ? "CONTRACT_INVALID"
              : "UNKNOWN"),
        },
        JSON.stringify({
          scope: "Host raw reader",
          actionId:
            error instanceof RawReplyContractError ? error.actionId : undefined,
          contractMessage:
            error instanceof ContractValidationError
              ? error.message
              : undefined,
          generation: numeric(connection.generation),
          instanceEpoch: numeric(connection.attachment.instanceEpoch),
          sessionEpoch: numeric(session.sessionEpoch),
        }),
      );
      // 仅明确拒读后隐藏显示和原始记录。同代缓存与游标留在读者内，供重新授权接续。
      if (nativeErrorCode(error) === "PERMISSION_DENIED") historyHidden = true;
      view = {
        ...(historyHidden
          ? { items: [], trimmed: false, receiveIdleMs: view.receiveIdleMs }
          : view),
        error: error instanceof Error ? error : new Error(String(error)),
        sourceSubscriptionId: undefined,
        latestReaderGap: undefined,
        latestSourceGap: undefined,
        previousEpoch: undefined,
      };
      previousEpoch = undefined;
      publish();
      controller.abort();
    };
    const confirmClosedTerminal = (error: unknown) => {
      if (!current() || terminalChecked) return;
      endSourceAccess();
      terminalChecked = true;
      checkingTerminal = true;
      const confirmation = new AbortController();
      const abort = () => confirmation.abort();
      controller.signal.addEventListener("abort", abort, { once: true });
      const timeout = setTimeout(abort, 5000);
      void (async () => {
        try {
          // Control 查询只执行一次；不把 Raw 终态或本地身份错误当作关闭完成。
          const reply = parseReply(
            await waitForHost(
              connection.transport.request(
                {
                  method: "action.query",
                  params: connection.buildQuery("session.get", originalTarget),
                },
                confirmation.signal,
              ),
              confirmation.signal,
            ),
          );
          if (
            !owned() ||
            closed ||
            controller.signal.aborted ||
            !sameAttachment()
          )
            return;
          if (
            reply.ok &&
            "kind" in reply.result &&
            reply.result.kind === "session" &&
            reply.result.value.sessionId === session.sessionId &&
            reply.result.value.sessionEpoch === session.sessionEpoch &&
            BigInt(reply.result.value.revision) >= BigInt(latestRevision) &&
            reply.result.value.state === "closed"
          ) {
            entry.retire();
            // 同一身份的 Control 证据也要更新连接控件，避免仍显示可发送/断开。
            onConfirmedSession?.(reply.result.value);
            return;
          }
        } catch {
          // 不确定、失败或超时均保留原始 Raw 错误，不以查询错误替换。
        } finally {
          clearTimeout(timeout);
          controller.signal.removeEventListener("abort", abort);
        }
        checkingTerminal = false;
        fail(error);
      })();
    };
    const failRemoteRequest = (error: unknown) => {
      if (!(error instanceof RemoteRawFailure)) {
        fail(error);
        return;
      }
      const code = nativeErrorCode(error.original);
      if (
        code === "EPOCH_MISMATCH" ||
        code === "BACKEND_DISCONNECTED" ||
        code === "HOST_BUSY"
      )
        confirmClosedTerminal(error.original);
      else fail(error.original);
    };
    publish();
    if (closed) {
      controller.abort();
      return entry;
    }
    void (async () => {
      const pending = pendingAuthorization?.(session);
      if (pending) {
        // Open 的会话投影可能早于 Native 会话授权。等同设备的实际意图结束，
        // 再独立验权；失败也不自动授权、打开或发送。
        await waitForHost(
          pending.then(
            () => undefined,
            () => undefined,
          ),
          controller.signal,
        );
        if (!current()) return;
      }
      const reference = await rawQuery(
        connection.buildQuery("stream.cursor", sessionTarget(session)),
        controller.signal,
      );
      if (reference.kind !== "stream_cursor")
        throw new RawReplyContractError("stream.cursor");
      if (!current()) return;
      const { target, cursor } = reference.value;
      if (
        !sameAttachment() ||
        target.hostId !== originalTarget.hostId ||
        target.kind !== originalTarget.kind ||
        target.id !== originalTarget.id ||
        target.sessionId !== session.sessionId ||
        target.sessionEpoch !== session.sessionEpoch ||
        cursor.hostId !== connection.attachment.hostId ||
        cursor.instanceEpoch !== connection.attachment.instanceEpoch
      )
        throw new ContractValidationError(
          "Raw cursor belongs to another attachment",
        );
      resumeCursor ??= cursor;
      const committed = resumeCursor;
      let last = resume?.oldest ?? committed;
      if (!sameCursorScope(committed, cursor) || !sameCursorScope(last, cursor))
        throw failure("EPOCH_MISMATCH", "Raw stream source changed");
      if (resume?.oldest && BigInt(last.position) > BigInt(cursor.position))
        throw failure(
          "CURSOR_EXPIRED",
          "Raw recovery cursor is ahead of source",
        );
      // 通道可能在打开 Promise 完成前交付首批。仅在首次有效交付或成功打开时提交缺口。
      const commitGap = () => {
        if (resumeCursor?.position === last.position) return;
        latestReaderGap = history.append([
          {
            kind: "reader_gap",
            gap: {
              hostId: last.hostId,
              instanceEpoch: last.instanceEpoch,
              sessionId: session.sessionId,
              sessionEpoch: session.sessionEpoch,
              reason: "reader_overflow",
              missingEventRange: {
                start: (BigInt(committed.position) + 1n).toString(),
                end: (BigInt(last.position) + 1n).toString(),
              },
            },
          },
        ]);
        resumeCursor = last;
        historyChanged = true;
      };
      authorized = true;
      const identity: { subscriptionId?: string } = {};
      const credit = createRawCredit(
        connection.attachment.limits,
        async (params) => {
          const receipt = await rawQuery(
            connection.buildQuery("stream.credit", target, params),
            controller.signal,
          );
          if (receipt.kind !== "stream_credit")
            throw new RawReplyContractError("stream.credit");
          return receipt.value;
        },
        current,
      );
      const request = connection.buildQuery("stream.subscribe", target, {
        scopeId: cursor.scopeId,
        after: last,
        // queueBytes 同时承担当次 reader 的队列、待确认帧及编码内存，
        // 不能缩成 wire credit；碎片数据的内存开销远高于正文。
        queueBytes: credit.queueBytes,
        initialCreditBytes: credit.initialCreditBytes,
        overflowPolicy: "drop_with_gap",
      });
      // 空闲时间属于本次订阅。其他端口和旧代的接收不能延后首个小块。
      let lastRawUpdateAt = -Infinity;
      const channel = await connection.transport
        .openRawChannel(
          request,
          (batch) => {
            if (!current()) return;
            if (
              identity.subscriptionId &&
              batch.subscriptionId !== identity.subscriptionId
            )
              throw new ContractValidationError("Raw subscription changed");
            if (
              !sameAttachment() ||
              !sameCursorScope(batch.cursor, last) ||
              !sameCursorScope(batch.previousCursor, last) ||
              batch.previousCursor.position !== last.position
            )
              throw failure("CURSOR_EXPIRED", "Raw stream cursor gap");
            let sourceGap: HostStreamView["latestSourceGap"];
            for (const item of batch.items) {
              if (item.kind === "source" && item.event.kind === "gap")
                sourceGap = item.event;
              const identity = item.kind === "source" ? item.event : item.gap;
              if (
                identity.sessionId !== session.sessionId ||
                identity.sessionEpoch !== session.sessionEpoch ||
                identity.hostId !== cursor.hostId ||
                identity.instanceEpoch !== cursor.instanceEpoch
              )
                throw failure("EPOCH_MISMATCH", "Raw stream session changed");
            }
            commitGap();
            latestReaderGap = history.append(batch.items) ?? latestReaderGap;
            latestSourceGap = sourceGap ?? latestSourceGap;
            last = batch.cursor;
            resumeCursor = last;
            historyChanged = true;
            const first = batch.items[0];
            const received =
              first?.kind === "source" && first.event.kind === "rx"
                ? first.event.payload
                : undefined;
            const now = performance.now();
            const afterIdle = now - lastRawUpdateAt >= rawNotificationIdleMs;
            lastRawUpdateAt = now;
            publish(
              afterIdle &&
                batch.items.length === 1 &&
                received !== undefined &&
                BigInt(received.byteEnd) - BigInt(received.byteStart) <=
                  immediateReceiveBytes,
              true,
            );
            credit.consumed(batch.cursor);
            void credit.flush(identity.subscriptionId).catch(failRemoteRequest);
          },
          (frame) => {
            if (!current()) return;
            if (
              frame.requestId !== request.requestId ||
              frame.channel !== "raw"
            )
              throw new ContractValidationError(
                `Raw lifecycle identity changed (${frame.channel}/${frame.body.type})`,
              );
            if (frame.body.type === "subscriptionEnded") {
              if (
                identity.subscriptionId &&
                frame.body.subscriptionId !== identity.subscriptionId
              )
                throw new ContractValidationError(
                  "Raw lifecycle belongs to another subscription",
                );
              const error = new HostRequestError(frame.body.error);
              if (error.code === "EPOCH_MISMATCH") confirmClosedTerminal(error);
              else fail(error);
            } else if (frame.body.type === "error")
              fail(new HostRequestError(frame.body.error));
            else
              throw new ContractValidationError(
                "Unexpected raw lifecycle frame",
              );
          },
          controller.signal,
          fail,
        )
        .catch((error: unknown) => {
          // 仅处理订阅接纳前明确返回的源淘汰。复查权限与当前快照后再接续，不猜测字节范围。
          if (
            current() &&
            sameAttachment() &&
            recoveries < 3 &&
            resumeCursor === committed &&
            error instanceof HostRequestError &&
            error.code === "CURSOR_EXPIRED"
          ) {
            const details = error.details.details;
            const oldest: unknown = details?.oldestCursor;
            if (
              details?.snapshotRequired === true &&
              details.scopeId === last.scopeId &&
              validateCursor(oldest) &&
              sameCursorScope(oldest, last) &&
              BigInt(oldest.position) > BigInt(last.position) &&
              BigInt(oldest.position) < U64_MAX
            ) {
              controller.abort();
              startReader(
                session,
                notifications,
                {
                  view: readView(),
                  history,
                  cursor: committed,
                  oldest,
                  recoveries: recoveries + 1,
                },
                previousEpoch,
              );
              return;
            }
          }
          throw new RemoteRawFailure(error);
        });
      if (!channel) return;
      identity.subscriptionId = channel.subscriptionId;
      if (!current()) {
        channel.unsubscribe();
        return;
      }
      controller.signal.addEventListener("abort", channel.unsubscribe, {
        once: true,
      });
      if (!sameAttachment())
        throw failure("EPOCH_MISMATCH", "Raw attachment changed");
      commitGap();
      if (historyHidden) {
        historyHidden = false;
        historyChanged = true;
      }
      const snapshot = readView();
      view = {
        ...snapshot,
        error: null,
        historyUsage: snapshot.historyUsage ?? history.usage(),
        sourceItems: snapshot.sourceItems ?? history.sourceItems(),
        sourceSubscriptionId: channel.subscriptionId,
        latestReaderGap,
        latestSourceGap,
        previousEpoch,
      };
      publish();
      await credit.flush(channel.subscriptionId);
      if (current()) recoveries = 0;
    })().catch(failRemoteRequest);
    return entry;
  }
  function watch(
    session: SessionSnapshot,
    listener: () => void,
    currentEpochOnly = false,
  ): () => void {
    const sessionId = session.sessionId;
    if (disposed) return () => {};
    const notify = () => listener();
    const existing = readers.get(sessionId);
    const entry = existing ?? startReader(session, new Set());
    if (currentEpochOnly) fixedEpoch.add(notify);
    entry.listeners.add(notify);
    return () => {
      const current = readers.get(sessionId);
      if (!current) return;
      current.listeners.delete(notify);
      if (current.listeners.size === 0) {
        current.controller.abort();
        readers.delete(sessionId);
        onUpdate(sessionId, undefined);
      }
    };
  }
  const unsubscribeLimits = subscribeReceiveHistoryLimits(() => {
    for (const reader of readers.values())
      reader.resize(receiveHistoryLimits());
  });
  return {
    watch,
    setReceiveIdleMs(
      sessionId: string,
      sessionEpoch: string,
      value: ReceiveIdleMs,
    ) {
      const reader = readers.get(sessionId);
      if (reader?.epoch === sessionEpoch) reader.setReceiveIdleMs(value);
    },
    /** 只在用户显式授权成功后恢复已停止的同代 reader，不重放任何写入。 */
    retryAuthorized(session: SessionSnapshot) {
      const reader = readers.get(session.sessionId);
      if (
        session.state === "closed" ||
        !reader ||
        reader.epoch !== session.sessionEpoch ||
        reader.listeners.size === 0
      )
        return;
      if (!reader.controller.signal.aborted) {
        reader.authorizedAgain();
        return;
      }
      if (reader.failureCode() !== "PERMISSION_DENIED") return;
      startReader(session, reader.listeners, reader.snapshot());
    },
    update(session: SessionSnapshot, previous?: SessionSnapshot) {
      const reader = readers.get(session.sessionId);
      if (!reader) return;
      if (reader.epoch === session.sessionEpoch) {
        if (session.state === "closed") reader.retire();
        else reader.observeSession(session);
        return;
      }
      // Host 重新打开时先发布 open，再发布 idle。以旧代的重连事实识别交接，
      // 只保留上一代显示快照，待新代独立取得 Raw 订阅后才交给界面。
      const previousEpoch =
        previous?.sessionEpoch === reader.epoch &&
        previous.sessionId === session.sessionId &&
        previous.deviceId === session.deviceId &&
        previous.state === "disconnected" &&
        (previous.reconnect?.state === "waiting" ||
          previous.reconnect?.state === "attempting") &&
        session.state === "open" &&
        BigInt(session.sessionEpoch) === BigInt(reader.epoch) + 1n &&
        !pendingAuthorization?.(session)
          ? reader.previousDisplay()
          : undefined;
      reader.controller.abort();
      readers.delete(session.sessionId);
      onUpdate(session.sessionId, undefined);
      for (const notify of reader.listeners)
        if (fixedEpoch.has(notify)) reader.listeners.delete(notify);
      if (reader.listeners.size > 0)
        startReader(session, reader.listeners, undefined, previousEpoch);
    },
    dispose() {
      disposed = true;
      unsubscribeLimits();
      for (const reader of readers.values()) reader.controller.abort();
      readers.clear();
    },
  };
}
