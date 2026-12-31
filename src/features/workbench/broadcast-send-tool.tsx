import {
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  ContractValidationError,
  TX_MAX_BYTES,
  type TxReceipt,
  type Target,
} from "@serial-workbench/contracts";
import { formatHex, parseHex } from "@serial-workbench/host-client";
import { guardControlActivation } from "@/commands/guard-action-enter";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { sessionWriteProbe } from "@/lib/host-target";
import { nativeErrorCode, nativeErrorText } from "@/lib/native-error";
import { requestOperationCancel } from "@/lib/operation-cancel";
import type { HostContextValue } from "@/providers/host-context";
import { useI18n } from "@/providers/i18n";
import { useUnsavedWork } from "@/providers/unsaved-work";
import {
  broadcastActive,
  broadcastTargetLimit,
  canStopBroadcast,
  startBroadcast,
  type BroadcastDestination,
  type BroadcastRow,
} from "./broadcast-send";
import {
  draftCompositionEvents,
  keepComposition,
  useDraftInput,
  useDraftPreedit,
} from "./use-draft-input";
import { deviceLabelsById } from "./device-names";
import { GuardedActionButton } from "./guarded-action-button";
import { operationStateText } from "./operation-text";
import { formatSerialLine } from "./serial-configuration";
import { useBeforeWorkbenchLeave } from "./workbench-dialog-exit";
import { sessionWriteRestriction } from "./session-write";

export type BroadcastMemory = Map<string, ReturnType<typeof startBroadcast>>;

const emptyRows: readonly BroadcastRow[] = [];
const readEmpty = () => emptyRows;
const subscribeEmpty = () => () => {};
const byteCount = (ranges: TxReceipt["acceptedRanges"]) =>
  ranges
    .reduce(
      (count, range) => count + BigInt(range.end) - BigInt(range.start),
      0n,
    )
    .toString();

// 逐路操作可随回执独立消失。仅接续当前按钮的焦点，保留用户切走后的落点。
function retainReceiptFocus(button: HTMLButtonElement | null) {
  if (!button) return;
  return () => {
    if (button.ownerDocument.activeElement === button)
      button.closest("li")?.focus();
  };
}

export default function BroadcastSendTool({
  host,
  memory,
  scope,
  draftBytes,
  revoked,
}: {
  host: HostContextValue;
  memory: BroadcastMemory;
  scope: string;
  draftBytes?: Uint8Array;
  revoked?: Target;
}) {
  const { t } = useI18n();
  const stateText = operationStateText(t);
  const id = useId();
  const editor = useDraftInput();
  const targets = useRef<HTMLDivElement>(null);
  const [replaced, setReplaced] = useState<string>();
  const [{ hex, draftRevision }, setDraft] = useState({
    hex: "",
    draftRevision: 0,
  });
  // 输入、载入和撤销都使旧确认失效，按钮标识不携带整段 HEX。
  function setHex(value: string) {
    setDraft((previous) =>
      previous.hex === value
        ? previous
        : {
            hex: value,
            draftRevision: previous.draftRevision + 1,
          },
    );
  }
  const [selected, setSelected] = useState<
    readonly { key: string; name: string; epoch: string }[]
  >([]);
  const results = useRef<HTMLElement>(null);
  const focusResults = useRef(false);
  const [dirty, setDirty] = useState(false);
  const { composing, input } = useDraftPreedit(hex, (text) => {
    setReplaced(undefined);
    setHex(text);
    setDirty(true);
  });
  const protect = composing && keepComposition;
  const [pressInterrupted, setPressInterrupted] = useState(false);
  const [run, setRun] = useState(() => memory.get(scope));
  const rows = useSyncExternalStore(
    run?.subscribe ?? subscribeEmpty,
    run?.snapshot ?? readEmpty,
  );
  useBeforeWorkbenchLeave(() => run?.closePanel());
  const active = rows.some(broadcastActive);
  const attempted = rows.some(
    (row) => row.phase !== "notSent" && row.phase !== "checking",
  );
  const needsReview =
    attempted &&
    rows.some(
      (row) =>
        row.phase === "notSent" ||
        row.phase === "unknown" ||
        (row.phase === "done" &&
          (row.operation?.result?.kind !== "tx" ||
            row.operation.result.value.outcome !== "accepted")),
    );
  const { connection, watchActions } = host;
  const labels = useMemo(
    () => deviceLabelsById(host.state.devices),
    [host.state.devices],
  );
  const ports = host.state.sessions.map((session) => ({
    key: JSON.stringify([session.sessionId, session.sessionEpoch]),
    name: labels.get(session.deviceId) ?? session.deviceId,
    epoch: session.sessionEpoch,
    session,
    restriction:
      revoked?.sessionId === session.sessionId &&
      revoked.sessionEpoch === session.sessionEpoch
        ? ("workbench.accessLost" as const)
        : sessionWriteRestriction(session),
  }));
  const candidates = ports.filter((port) => !port.restriction);
  const picked = candidates.filter((port) =>
    selected.some((item) => item.key === port.key),
  );
  const unavailable = selected.filter(
    (item) => !picked.some((port) => port.key === item.key),
  );
  const { bytes, issue } = useMemo<{
    bytes?: Uint8Array;
    issue?: string;
  }>(() => {
    if (!hex.trim()) return {};
    if (
      hex.length > TX_MAX_BYTES * 2 &&
      hex.replace(/[\t\n\v\f\r ]/g, "").length > TX_MAX_BYTES * 2
    )
      return { issue: t("broadcastSend.limit", { bytes: TX_MAX_BYTES }) };
    try {
      const bytes = parseHex(hex);
      return bytes.length ? { bytes } : {};
    } catch {
      return { issue: t("workbench.invalidHex") };
    }
  }, [hex, t]);
  const ready = Boolean(
    connection &&
    host.state.status === "ready" &&
    host.state.catalog.some(
      (action) =>
        action.actionId === "session.tx" &&
        action.targetKinds.includes("session"),
    ),
  );
  const checking = rows.some((row) => row.phase === "checking");
  useLayoutEffect(() => {
    if (focusResults.current && results.current) {
      focusResults.current = false;
      results.current.focus();
    }
    return () => run?.closePanel();
  }, [run]);

  useLayoutEffect(() => {
    const region = results.current;
    if (region && region.ownerDocument.activeElement === region)
      region.scrollIntoView?.({ block: "nearest" });
  }, [run, checking, active]);

  // 只在逐端口授权尚未返回时观察撤权，已提交的请求继续按原操作结算。
  useLayoutEffect(() => {
    if (!run || !checking) return;
    const pending = run
      .snapshot()
      .flatMap((row, index) =>
        row.phase === "checking"
          ? [{ index, probe: sessionWriteProbe(row.destination.target) }]
          : [],
      );
    if (!pending.length) return;
    return watchActions(
      pending.map(({ probe }) => probe),
      (values) => {
        values.forEach((value, i) => {
          if (
            value.result?.allowed === false ||
            nativeErrorCode(value.error) === "PERMISSION_DENIED"
          )
            run.interrupt(pending[i]!.index, "denied");
        });
      },
    );
  }, [run, checking, watchActions]);
  useLayoutEffect(() => {
    if (!run || !checking) return;
    rows.forEach(({ phase, destination }, index) => {
      if (phase !== "checking") return;
      const { target, revision, configurationRevision } = destination;
      const port = ports.find(
        ({ session }) =>
          session.sessionId === target.sessionId &&
          session.sessionEpoch === target.sessionEpoch,
      );
      if (
        !ready ||
        connection?.attachment.hostId !== target.hostId ||
        !port ||
        port.restriction ||
        port.session.revision !== revision ||
        port.session.configurationRevision !== configurationRevision
      )
        run.interrupt(
          index,
          port?.restriction === "workbench.accessLost" ? "denied" : "changed",
        );
    });
  });
  const canStart = Boolean(
    ready &&
    !active &&
    !composing &&
    !unavailable.length &&
    picked.length >= 2 &&
    bytes,
  );

  const reviewSelected =
    needsReview &&
    picked.some(({ session }) =>
      rows.some(
        ({ destination: { target }, phase }) =>
          phase !== "notSent" &&
          target.sessionId === session.sessionId &&
          target.sessionEpoch === session.sessionEpoch,
      ),
    );
  function confirmationHint() {
    if (active) return;
    if (!ready) return t("broadcastSend.unavailable");
    if (unavailable.length)
      return t("broadcastSend.blocked", {
        selected: selected.length,
        ready: picked.length,
      });
    if (candidates.length < 2) return t("broadcastSend.openTwo");
    if (picked.length < 2) return t("broadcastSend.selectTwo");
    if (composing) return t("workbench.finishComposition");
    if (!bytes) return issue ?? t("broadcastSend.enterBytes");
    if (reviewSelected) return t("broadcastSend.review");
  }
  const hint = confirmationHint();

  useUnsavedWork({
    id,
    label: t("broadcastSend.title"),
    dirty:
      replaced !== undefined ||
      dirty ||
      (hex.length > 0 && rows.length > 0 && !attempted),
    discard: () => {
      setReplaced(undefined);
      setHex("");
      setSelected([]);
      setDirty(false);
    },
  });

  function start() {
    if (
      !canStart ||
      !connection ||
      !bytes ||
      memory.get(scope)?.snapshot().some(broadcastActive)
    )
      return;
    setPressInterrupted(false);
    const destinations: BroadcastDestination[] = picked.map(
      ({ session, name }) => ({
        label: name,
        revision: session.revision,
        configurationRevision: session.configurationRevision,
        writeWaitMs: session.configuration.writeWaitMs,
        target: {
          hostId: connection.attachment.hostId,
          kind: "session",
          id: session.sessionId,
          sessionId: session.sessionId,
          sessionEpoch: session.sessionEpoch,
        },
      }),
    );
    const started = startBroadcast(destinations, bytes, {
      allowed: async ({ actionId, target, params }, signal) =>
        (await host.checkAction({ actionId, target, params }, signal)).allowed,
      admit: (call) => host.invoke(call),
      observe: async (operation) => {
        if (operation.state !== "unknown")
          return host.waitForOperation(operation, undefined, "terminal", 250);

        // 未知也是终态，用户手动复查时才向 Host 读一次原操作。
        const result = await connection.client.query(
          connection.buildQuery("operation.get", connection.hostTarget, {
            operationId: operation.operationId,
          }),
        );
        if (result.kind !== "operation")
          throw new ContractValidationError("Invalid broadcast receipt");
        return result.value.operation;
      },
      cancel: (operation) => requestOperationCancel(host, operation),
    });
    memory.delete(scope);
    memory.set(scope, started);
    const oldest = memory.keys().next().value;
    if (oldest !== undefined && memory.size > 8) memory.delete(oldest);
    focusResults.current = true;
    setReplaced(undefined);
    setRun(started);
    setDirty(false);
  }

  function rowStatus(row: BroadcastRow) {
    const operation = row.operation;
    const state = operation?.state;
    if (row.phase === "done" && operation?.result?.kind === "tx") {
      const outcome = operation.result.value.outcome;
      return state === "cancelled" && outcome === "rejected"
        ? stateText.cancelled
        : t(`broadcastSend.tx.${outcome}`);
    }
    if (state && (row.phase === "waiting" || row.phase === "done"))
      return stateText[state];
    return t(`broadcastSend.${row.phase}`);
  }

  return (
    <section
      className="grid min-w-0 gap-3"
      onKeyDownCapture={guardControlActivation}
    >
      <p className="text-sm text-muted-foreground">
        {t("broadcastSend.help", { count: broadcastTargetLimit })}
      </p>
      <fieldset
        disabled={active}
        data-insufficient={(candidates.length < 2 && !rows.length) || undefined}
        className="workbench-broadcast grid min-w-0 gap-3 [container-type:inline-size]"
      >
        <div className="grid min-w-0 gap-3 @min-[32rem]:grid-cols-2">
          <div
            ref={targets}
            tabIndex={-1}
            className="grid min-w-0 content-start gap-2"
          >
            <h3 id={id + "-targets"} className="text-sm font-medium">
              {t("broadcastSend.targets")}
            </h3>
            <ul
              aria-labelledby={id + "-targets"}
              className="grid max-h-60 gap-1 overflow-auto rounded-md border p-1 empty:hidden"
            >
              {candidates.map(({ key, session, name }) => {
                const checked = selected.some((item) => item.key === key);
                return (
                  <li key={key}>
                    <label
                      className="flex items-start gap-2 rounded-sm p-1.5 text-sm"
                      {...protect}
                    >
                      <input
                        type="checkbox"
                        className="mt-0.5 size-4 shrink-0 accent-primary"
                        checked={checked}
                        disabled={
                          composing ||
                          (!checked && selected.length >= broadcastTargetLimit)
                        }
                        onChange={() => {
                          setDirty(true);
                          // 切换其他端口时保留暂不可写的选择，避免静默缩小广播范围。
                          setSelected((items) =>
                            checked
                              ? items.filter((item) => item.key !== key)
                              : [
                                  ...items,
                                  { key, name, epoch: session.sessionEpoch },
                                ],
                          );
                        }}
                      />
                      <span className="grid min-w-0 gap-0.5 wrap-anywhere">
                        <span>{name}</span>
                        <span className="font-mono text-xs text-muted-foreground">
                          {formatSerialLine(session.configuration)} ·{" "}
                          {t("broadcastSend.generation", {
                            epoch: session.sessionEpoch,
                          })}
                        </span>
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
            {selected.length === broadcastTargetLimit && (
              <p className="text-sm">
                {t("broadcastSend.maxTargets", { count: broadcastTargetLimit })}
              </p>
            )}
            {unavailable.length > 0 && (
              <div className="grid gap-1 text-sm wrap-anywhere" role="status">
                {unavailable.map((item) => {
                  const reason =
                    ports.find((port) => port.key === item.key)?.restriction ??
                    "workbench.disconnected";
                  return (
                    <div key={item.key}>
                      <p>
                        {t("broadcastSend.identity", {
                          port: item.name,
                          epoch: item.epoch,
                        })}
                      </p>
                      <p className="text-muted-foreground">{t(reason)}</p>
                    </div>
                  );
                })}
                <Button
                  size="sm"
                  variant="outline"
                  className="justify-self-start"
                  disabled={composing}
                  {...protect}
                  onClick={() => {
                    (
                      targets.current?.querySelector<HTMLInputElement>(
                        "input:checked",
                      ) ??
                      targets.current?.querySelector<HTMLInputElement>(
                        "input",
                      ) ??
                      targets.current
                    )?.focus();
                    setSelected(
                      picked.map(({ key, name, epoch }) => ({
                        key,
                        name,
                        epoch,
                      })),
                    );
                    setDirty(true);
                  }}
                >
                  {t("broadcastSend.resetTargets")}
                </Button>
              </div>
            )}
          </div>
          <div className="grid min-w-0 content-start gap-2">
            <label htmlFor={id + "-hex"} className="text-sm font-medium">
              {t("broadcastSend.bytes")}
            </label>
            <Textarea
              ref={editor}
              id={id + "-hex"}
              className="min-h-24 min-w-0 font-mono text-xs"
              spellCheck={false}
              value={input.value}
              {...draftCompositionEvents(composing, input.onCompositionChange)}
              onChange={input.onChange}
              aria-invalid={issue ? true : undefined}
              aria-describedby={issue ? id + "-error" : undefined}
            />
            {(replaced !== undefined ||
              (draftBytes &&
                draftBytes.length > 0 &&
                draftBytes.length <= TX_MAX_BYTES)) && (
              <Button
                size="sm"
                variant="outline"
                className="justify-self-start"
                disabled={composing}
                {...protect}
                onClick={() => {
                  if (replaced !== undefined) {
                    setHex(replaced);
                    setReplaced(undefined);
                    editor.current?.focus();
                  } else if (draftBytes) {
                    const next = formatHex(draftBytes);
                    if (hex === next) return;
                    setReplaced(hex);
                    setHex(next);
                  }
                }}
              >
                {t(
                  replaced !== undefined
                    ? "broadcastSend.undo"
                    : "repeatSend.useDraft",
                )}
              </Button>
            )}
            {bytes ? (
              <p className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-xs wrap-anywhere">
                <span className="text-muted-foreground">
                  {bytes.length > 64
                    ? t("broadcastSend.truncated", { count: 64 })
                    : t("workbench.selectionPreview")}
                </span>
                <span className="font-mono select-text">
                  {formatHex(bytes.subarray(0, 64))}
                  {bytes.length > 64 ? " …" : ""}
                </span>
              </p>
            ) : (
              issue && (
                <p id={id + "-error"} className="text-sm text-destructive">
                  {issue}
                </p>
              )
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <GuardedActionButton
            size="sm"
            scope={JSON.stringify([
              scope,
              draftRevision,
              canStart,
              picked.map(({ key, session }) => [
                key,
                session.revision,
                session.configurationRevision,
              ]),
            ])}
            focusTargetId={id + "-summary"}
            onInterrupt={() => setPressInterrupted(true)}
            disabled={!canStart}
            {...protect}
            aria-describedby={
              issue && hint === issue ? id + "-error" : id + "-summary"
            }
            onClick={start}
          >
            {t(
              reviewSelected && !dirty && replaced === undefined && bytes
                ? "broadcastSend.resend"
                : "broadcastSend.confirm",
            )}
          </GuardedActionButton>
          <div
            id={id + "-summary"}
            tabIndex={-1}
            role="status"
            className="grid min-w-0 flex-1 basis-48 gap-1 text-sm tabular-nums wrap-anywhere"
          >
            {bytes && !unavailable.length && (
              <p>
                {t("broadcastSend.preview", {
                  bytes: bytes.length,
                  ports: selected.length,
                })}
              </p>
            )}
            {pressInterrupted && <p>{t("workbench.sendPressInterrupted")}</p>}
            {hint && hint !== issue && (
              <p className="text-muted-foreground">{hint}</p>
            )}
          </div>
        </div>
      </fieldset>
      {rows.length > 0 && (
        <section
          ref={results}
          tabIndex={-1}
          aria-label={t("broadcastSend.results")}
          className="grid min-w-0 gap-2 border-t pt-3"
        >
          <h3 className="font-medium">{t("broadcastSend.results")}</h3>
          <ul className="grid min-w-0 gap-2">
            {rows.map((row, index) => {
              const identityId = id + "-receipt-" + index;
              const receipt =
                row.operation?.result?.kind === "tx"
                  ? row.operation.result.value
                  : undefined;
              return (
                <li
                  key={row.destination.target.id}
                  tabIndex={-1}
                  data-surface="reading"
                  className="flex min-w-0 flex-wrap items-start justify-between gap-2 rounded-md border p-2 text-sm wrap-anywhere"
                >
                  <div className="grid min-w-0 flex-1 basis-44 gap-1">
                    <p id={identityId} className="font-medium">
                      {t("broadcastSend.identity", {
                        port: row.destination.label,
                        epoch: row.destination.target.sessionEpoch ?? "",
                      })}
                    </p>
                    <div role="status" className="grid gap-1">
                      <p>{rowStatus(row)}</p>
                      {row.interrupted && (
                        <p className="text-muted-foreground">
                          {t(`broadcastSend.${row.interrupted}`)}
                        </p>
                      )}
                      {row.stop === "queued" ||
                      (row.stop === "requested" && broadcastActive(row)) ? (
                        <p>{t("broadcastSend.stopPending")}</p>
                      ) : null}
                      {receipt && (
                        <p className="tabular-nums">
                          {t("broadcastSend.receipt", {
                            accepted: byteCount(receipt.acceptedRanges),
                            unknown: byteCount(receipt.unknownRanges),
                          })}
                        </p>
                      )}
                    </div>
                    {row.operation && (
                      <code className="text-xs text-muted-foreground">
                        {row.operation.operationId}
                      </code>
                    )}
                    {(row.error ?? row.operation?.error) ? (
                      <p className="text-destructive">
                        {nativeErrorText(row.error ?? row.operation?.error, t)}
                      </p>
                    ) : null}
                    {row.stopError ? (
                      <p className="text-destructive">
                        {nativeErrorText(row.stopError, t)}
                      </p>
                    ) : null}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {canStopBroadcast(row) && (
                      <Button
                        size="sm"
                        variant="outline"
                        ref={retainReceiptFocus}
                        aria-describedby={identityId}
                        onClick={() => run?.stop(index)}
                      >
                        {t("broadcastSend.stop")}
                      </Button>
                    )}
                    {row.phase === "unknown" && row.operation && (
                      <Button
                        size="sm"
                        variant="outline"
                        ref={retainReceiptFocus}
                        aria-describedby={identityId}
                        onClick={() => run?.recheck(index)}
                      >
                        {t("broadcastSend.recheck")}
                      </Button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </section>
  );
}
