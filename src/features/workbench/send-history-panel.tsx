import { formatHex } from "@serial-workbench/host-client";
import type { Operation, Target } from "@serial-workbench/contracts";
import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { guardActionEnter } from "@/commands/guard-action-enter";
import { GuardedActionButton } from "./guarded-action-button";
import { WorkbenchListFilter } from "./workbench-list-filter";
import { useI18n } from "@/providers/i18n";
import type {
  HostActionCheckInput,
  HostContextValue,
} from "@/providers/host-context";
import type { OperationInputReader } from "./operation-input";
import {
  filterHistoryRows,
  maxHistoryBatch,
  readHistoryPayload,
  resendHistoryBatch,
  type HistoryPayload,
  type SendHistoryRow,
} from "./send-history-model";
import { useToolActionAvailability } from "./use-tool-action-availability";
import type { WorkbenchLabels } from "./labels";

const pageSize = 40;

type Destination = {
  target: Target;
  revision: string;
  port: string;
  send: (bytes: Uint8Array, signal: AbortSignal) => Promise<Operation>;
  wait: HostContextValue["waitForOperation"];
};

function PayloadBytes({ bytes }: { bytes: Uint8Array }) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  return (
    <details onToggle={(event) => setExpanded(event.currentTarget.open)}>
      <summary>
        {t("sendHistory.bytes", { count: bytes.length })} ·{" "}
        <code>
          {formatHex(bytes.subarray(0, 12))}
          {bytes.length > 12 ? " …" : ""}
        </code>
      </summary>
      {expanded && (
        <pre
          className="max-h-32 overflow-auto whitespace-pre-wrap break-all"
          tabIndex={0}
        >
          {formatHex(bytes)}
        </pre>
      )}
    </details>
  );
}

export function SendHistoryPanel({
  rows,
  pinned,
  onPin,
  pinError,
  pinSaving,
  pinRetry,
  onRestorePin,
  readingPin,
  hostId,
  destination,
  shared,
  writeNotice,
  turnaround,
  read,
  watchActions,
  labels,
}: {
  rows: readonly SendHistoryRow[];
  pinned: ReadonlySet<string>;
  onPin?: (id: string) => void;
  pinError?: string;
  pinSaving?: boolean;
  pinRetry?: () => void;
  onRestorePin?: (id: string) => void;
  readingPin?: string;
  hostId: string;
  destination?: Destination;
  shared?: "session" | "revoked";
  writeNotice?: string;
  turnaround?: { enabled: boolean; issue?: string };
  read: OperationInputReader;
  watchActions: HostContextValue["watchActions"];
  labels: WorkbenchLabels;
}) {
  const { t } = useI18n();
  const destinationId = useId();
  const firstChoice = useRef<HTMLInputElement>(null);
  const panel = useRef<HTMLElement>(null);
  const reveal = useRef<{ id: string; trigger: HTMLButtonElement } | null>(
    null,
  );
  const [search, setSearch] = useState("");
  const [count, setCount] = useState(pageSize);
  const [selected, setSelected] = useState<string[]>([]);
  const [preview, setPreview] = useState<HistoryPayload[]>();
  const [phase, setPhase] = useState<"idle" | "reading" | "sending">("idle");
  const [status, setStatus] = useState<
    "unavailable" | "sent" | "stopped" | "interrupted"
  >();
  const [confirmed, setConfirmed] = useState(0);
  const [lastAccepted, setLastAccepted] = useState<string>();
  const [previousStop, setPreviousStop] = useState<{
    id: string;
    count: number;
  }>();
  const previousStopId = useId();
  const pending = useRef<AbortController | null>(null);
  const previewButton = useRef<HTMLButtonElement>(null);
  const batchButton = useRef<HTMLButtonElement>(null);
  useLayoutEffect(
    () => () => {
      pending.current?.abort();
      pending.current = null;
    },
    [],
  );
  const inputs = useMemo<HostActionCheckInput[]>(
    () =>
      selected.map((operationId) => ({
        actionId: "operation.input",
        target: { hostId, kind: "host", id: hostId },
        params: { operationId },
      })),
    [hostId, selected],
  );
  const allowed = useToolActionAvailability(inputs, watchActions);
  const readable = inputs.length > 0 && inputs.every(allowed);
  const busy = phase !== "idle";
  const retainedIds = new Set(
    rows.map(({ operation }) => operation.operationId),
  );
  const allRetained = selected.every((id) => retainedIds.has(id));
  const revoked = shared === "revoked";
  const sourceAvailable = !revoked && readable && allRetained;
  const issue =
    turnaround?.issue ??
    (turnaround?.enabled && selected.length > 1
      ? t("rs485.singleOnly")
      : undefined);
  const writable = !!destination && !issue;
  const confirmScope = JSON.stringify([
    destination?.revision,
    writable,
    selected,
  ]);
  // 停止针对已启动的批次，普通会话刷新不能让按下的停止按钮失效。
  const [batchScope, setBatchScope] = useState("");
  useLayoutEffect(() => {
    if (revoked && selected.length) setSelected([]);
    if (!sourceAvailable) {
      setPreview(undefined);
      pending.current?.abort();
      // 首次读取也可能尚未返回。恢复权限后允许重新预览，旧结果不再拥有面板。
      if (phase === "reading") {
        pending.current = null;
        setPhase("idle");
        setStatus(revoked ? undefined : "unavailable");
      }
    } else if (phase === "sending" && !writable) {
      // 保留已接纳操作的编号，恢复写入资格不自动续发。
      pending.current?.abort();
    }
  }, [sourceAvailable, writable, phase, revoked, selected.length]);
  const matching = filterHistoryRows(rows, search);
  const visible = matching.slice(0, count);
  const outside = selected.filter(
    (id) => !visible.some((row) => row.operation.operationId === id),
  ).length;
  const firstSelectable =
    selected.length < maxHistoryBatch
      ? visible[0]
      : visible.find((row) => selected.includes(row.operation.operationId));
  const unavailablePins = [...pinned].filter((id) => !retainedIds.has(id));

  function focusSearch() {
    panel.current
      ?.querySelector<HTMLInputElement>('input[type="search"]')
      ?.focus();
  }

  // 读取固定项可能晚到。只接替原按钮上的焦点，不打断用户在别处的操作。
  useLayoutEffect(() => {
    const request = reveal.current;
    if (!request) return;
    const { id, trigger } = request;
    const index = visible.findIndex(
      ({ operation }) => operation.operationId === id,
    );
    if (
      index < 0 &&
      trigger.isConnected &&
      trigger === document.activeElement &&
      !pinError
    )
      return;
    reveal.current = null;
    if (
      trigger !== document.activeElement &&
      (trigger.isConnected || document.activeElement !== document.body)
    )
      return;
    const input = document.getElementById(destinationId + "-row-" + index);
    if (input instanceof HTMLInputElement && !input.disabled) input.focus();
    else focusSearch();
  });

  // 预览不产生写入。中断批次的核对依据保留到下一笔实际接纳。
  function resetResult() {
    if (status === "stopped" && lastAccepted)
      setPreviousStop({ id: lastAccepted, count: confirmed });
    setStatus(undefined);
    setConfirmed(0);
    setLastAccepted(undefined);
  }

  function toggle(id: string) {
    setPreview(undefined);
    resetResult();
    setSelected((before) =>
      before.includes(id)
        ? before.filter((value) => value !== id)
        : before.length < maxHistoryBatch
          ? [...before, id]
          : before,
    );
  }

  async function run(phase: "reading" | "sending", batch?: HistoryPayload[]) {
    if (pending.current || !sourceAvailable) return;
    const controller = new AbortController();
    const { signal } = controller;
    pending.current = controller;
    if (phase === "sending") setBatchScope(confirmScope);
    setPhase(phase);
    resetResult();
    try {
      if (phase === "reading") {
        const payloads: HistoryPayload[] = [];
        for (const id of selected)
          payloads.push(await readHistoryPayload(read, id, signal));
        if (pending.current === controller) {
          setPreview(payloads);
        }
      } else if (destination && writable && batch) {
        await resendHistoryBatch({
          batch,
          target: destination.target,
          read,
          send: destination.send,
          wait: destination.wait,
          onAccepted: (id) => {
            if (pending.current !== controller) return;
            setPreviousStop(undefined);
            setLastAccepted(id);
          },
          onConfirmed: () => {
            if (pending.current === controller)
              setConfirmed((value) => value + 1);
          },
          signal,
        });
        if (pending.current === controller) setStatus("sent");
      }
    } catch {
      if (pending.current === controller) {
        setPreview(undefined);
        setStatus(phase === "reading" ? "unavailable" : "stopped");
      }
    } finally {
      if (pending.current === controller) {
        if (phase === "sending" && batchButton.current?.matches(":focus"))
          previewButton.current?.focus();
        pending.current = null;
        setPhase("idle");
      }
    }
  }

  const previousReceipt = previousStop && (
    <div id={previousStopId} className="text-sm wrap-anywhere">
      <strong>{labels.previousReceipt}</strong>
      {" · "}
      {t("sendHistory.lastAccepted", { id: previousStop.id })}
      <div>{t("sendHistory.stopped", { count: previousStop.count })}</div>
    </div>
  );
  const showPreview = preview && sourceAvailable;
  const result = (
    <div role="status" className="text-sm">
      {phase === "reading" && t("sendHistory.reading")}
      {phase === "sending" && t("sendHistory.progress", { count: confirmed })}
      {!revoked && status === "unavailable" && t("sendHistory.unavailable")}
      {status === "sent" && t("sendHistory.sent", { count: confirmed })}
      {status === "stopped" &&
        t(lastAccepted ? "sendHistory.stopped" : "sendHistory.notSubmitted", {
          count: confirmed,
        })}
      {lastAccepted && (
        <span className="block break-all">
          {t("sendHistory.lastAccepted", { id: lastAccepted })}
        </span>
      )}
      {!showPreview && previousReceipt}
    </div>
  );
  if (revoked) return result;
  return (
    <section
      ref={panel}
      className="grid gap-3"
      onKeyDown={(event) => {
        if (event.target instanceof HTMLButtonElement) guardActionEnter(event);
      }}
    >
      <label className="grid gap-1">
        {t("sendHistory.search")}
        <WorkbenchListFilter
          label={t("sendHistory.search")}
          placeholder=""
          result={firstChoice}
          query={search}
          onQueryChange={(value) => {
            setSearch(value);
            setCount(pageSize);
          }}
        />
      </label>
      <p className="flex flex-wrap items-baseline gap-x-3 text-sm text-muted-foreground">
        {shared && <span className="me-auto">{t("sendHistory.shared")}</span>}
        {t("sendHistory.selected", {
          count: selected.length,
          max: maxHistoryBatch,
        })}
        {outside > 0 && (
          <span className="ms-2 font-medium text-foreground">
            {t("sendHistory.outsideList", { count: outside })}
          </span>
        )}
      </p>
      {matching.length === 0 && <p>{t("sendHistory.empty")}</p>}
      {matching.length > 0 && (
        <div className="max-h-72 overflow-auto">
          <ul className="divide-y">
            {visible.map(({ operation, port }, index) => {
              const id = operation.operationId;
              const order = selected.indexOf(id);
              const checked = order !== -1;
              const rowId = destinationId + "-row-" + index;
              return (
                <li key={id} className="flex items-center gap-3 py-2">
                  <label className="flex min-w-0 flex-1 items-start gap-2">
                    <input
                      ref={
                        operation === firstSelectable?.operation
                          ? firstChoice
                          : undefined
                      }
                      id={rowId}
                      type="checkbox"
                      className="mt-1"
                      checked={checked}
                      disabled={
                        busy || (!checked && selected.length >= maxHistoryBatch)
                      }
                      onChange={() => toggle(id)}
                    />
                    <span
                      id={rowId + "-details"}
                      className="grid min-w-0 gap-1"
                    >
                      <span className="flex flex-wrap items-baseline gap-x-2">
                        {checked && (
                          <span className="font-medium text-primary tabular-nums">
                            {t("sendHistory.order", { number: order + 1 })}
                          </span>
                        )}
                        <span className="wrap-anywhere">
                          {port ?? t("sendHistory.portUnavailable")}
                        </span>
                        <time
                          className="text-muted-foreground tabular-nums wrap-anywhere"
                          dateTime={operation.acceptedAt}
                        >
                          {operation.acceptedAt}
                        </time>
                      </span>
                      <span className="break-all text-xs text-muted-foreground">
                        {operation.target.sessionId} [
                        {operation.target.sessionEpoch}] ·{" "}
                        {labels.operationText.states[operation.state]} · {id}
                      </span>
                    </span>
                  </label>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-pressed={pinned.has(id)}
                    aria-describedby={rowId + "-details"}
                    disabled={!onPin || busy}
                    aria-disabled={pinSaving || undefined}
                    onClick={() => {
                      if (!pinSaving) onPin?.(id);
                    }}
                  >
                    {t(
                      pinned.has(id) ? "sendHistory.unpin" : "sendHistory.pin",
                    )}
                  </Button>
                </li>
              );
            })}
          </ul>
          {matching.length > count && (
            <Button
              size="sm"
              variant="outline"
              onClick={(event) => {
                reveal.current = {
                  id: matching[count]!.operation.operationId,
                  trigger: event.currentTarget,
                };
                setCount(count + pageSize);
              }}
            >
              {t("sendHistory.more")}
            </Button>
          )}
        </div>
      )}
      {unavailablePins.length > 0 && (
        <details>
          <summary>
            {t("sendHistory.pinsOutsideHistory", {
              count: unavailablePins.length,
            })}
          </summary>
          <ul className="divide-y">
            {unavailablePins.map((id, index) => (
              <li
                key={id}
                className="flex items-center justify-between gap-2 py-1"
              >
                <span
                  id={destinationId + "-pin-" + index}
                  className="mr-auto min-w-0 break-all font-mono text-sm"
                >
                  {id}
                </span>
                {onRestorePin && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    aria-disabled={!!readingPin || undefined}
                    aria-describedby={destinationId + "-pin-" + index}
                    onClick={(event) => {
                      if (readingPin) return;
                      reveal.current = { id, trigger: event.currentTarget };
                      onRestorePin(id);
                    }}
                  >
                    {t(
                      readingPin === id
                        ? "sendHistory.readingPin"
                        : "sendHistory.restorePin",
                    )}
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={!onPin || busy}
                  aria-disabled={pinSaving || undefined}
                  aria-describedby={destinationId + "-pin-" + index}
                  onClick={(event) => {
                    if (pinSaving) return;
                    reveal.current = { id, trigger: event.currentTarget };
                    onPin?.(id);
                  }}
                >
                  {t("sendHistory.unpin")}
                </Button>
              </li>
            ))}
          </ul>
        </details>
      )}
      {pinError && (
        <div className="flex flex-wrap items-center gap-2" role="alert">
          <span>
            {t("sendHistory.pinError", {
              error: labels.operationText.failure(pinError),
            })}
          </span>
          {pinRetry && (
            <Button size="sm" variant="outline" onClick={pinRetry}>
              {t("sendHistory.retryPins")}
            </Button>
          )}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant="outline"
          ref={previewButton}
          disabled={!sourceAvailable}
          aria-disabled={busy || undefined}
          onClick={() => void run("reading")}
        >
          {t("sendHistory.preview")}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={busy || selected.length === 0}
          onClick={() => {
            if (firstChoice.current) firstChoice.current.focus();
            else focusSearch();
            setSelected([]);
            setPreview(undefined);
            resetResult();
          }}
        >
          {t("sendHistory.clearSelection")}
        </Button>
      </div>
      {selected.length > 0 && !sourceAvailable && status !== "unavailable" && (
        <p className="text-sm text-muted-foreground">
          {t("sendHistory.unavailable")}
        </p>
      )}
      {showPreview && (
        <div className="grid gap-2 rounded-md border p-3">
          <p id={destinationId} tabIndex={-1} className="wrap-anywhere">
            {destination
              ? t("sendHistory.destination", {
                  port: destination.port,
                  session: destination.target.id,
                  epoch: destination.target.sessionEpoch ?? "",
                })
              : (writeNotice ?? t("sendHistory.noDestination"))}
            {writable && status === "interrupted" && (
              <span role="status" className="block text-sm">
                {t("workbench.sendPressInterrupted")}
              </span>
            )}
          </p>
          <ol className="list-decimal space-y-2 pl-5">
            {preview.map(({ operationId, bytes }) => (
              <li key={operationId} className="break-all">
                <span className="text-xs text-muted-foreground">
                  {operationId}
                </span>
                <PayloadBytes bytes={bytes} />
              </li>
            ))}
          </ol>
          {issue && <p role="status">{issue}</p>}
          {previousReceipt}
          <GuardedActionButton
            size="sm"
            ref={batchButton}
            focusTargetId={destinationId}
            scope={phase === "sending" ? batchScope : confirmScope}
            aria-describedby={
              previousStop
                ? `${destinationId} ${previousStopId}`
                : destinationId
            }
            onInterrupt={() => {
              if (phase === "idle") setStatus("interrupted");
            }}
            variant={phase === "sending" ? "outline" : "default"}
            disabled={
              phase !== "sending" && (busy || !writable || status === "sent")
            }
            onClick={() => {
              if (phase === "sending") pending.current?.abort();
              else void run("sending", preview);
            }}
          >
            {t(phase === "sending" ? "sendHistory.stop" : "sendHistory.resend")}
          </GuardedActionButton>
        </div>
      )}
      {result}
    </section>
  );
}
