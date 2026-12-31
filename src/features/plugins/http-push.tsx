import {
  type ComponentProps,
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { TriangleAlertIcon } from "lucide-react";
import { GuardedActionButton } from "../workbench/guarded-action-button";
import { useObservedActions } from "../workbench/use-tool-action-availability";
import { HostRequestError } from "@serial-workbench/host-client";
import { isOperationTerminal } from "@/lib/operation-state";
import type { Operation, Target } from "@serial-workbench/contracts";
import { guardActionEnter } from "@/commands/guard-action-enter";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { SingleTokenInput } from "../workbench/single-token-input";
import {
  keepComposition,
  useSingleLinePreedit,
} from "../workbench/use-draft-input";
import { PluginSessionSelect } from "./plugin-session-select";
import {
  usePluginSessions,
  usePluginSessionChoice,
} from "./use-plugin-sessions";
import { isTauri, saveTextExport } from "@/lib/tauri";
import { useToolAction } from "../workbench/transfer-capture-actions";
import { readNextEventSeq } from "@/lib/host-stream-cursor";
import { parseU64 } from "@/lib/u64";
import { isRecord } from "@/lib/settings-model";
import { useI18n } from "@/providers/i18n";
import { useHost } from "@/providers/host-context";

import {
  httpPushAction,
  httpPreviewAction,
  httpPushPackage,
  validEndpoint,
} from "../../../packages/plugin-sdk/examples/reference-http-push/endpoint.ts";
import {
  checkPushStart,
  retrySeconds,
  findRxBatch,
  inspectRxBacklog,
  previewPages,
  type RxPreview,
} from "./http-push-preview";
import {
  checkedPushResult,
  excludeDelivered,
  receiptFileLimit,
  receiptLimit,
  receiptReport,
  savedBatches,
  type PushReceipt,
  type SavedBatch,
} from "./http-push-receipts";
import {
  receiverDigest,
  usePushRecovery,
  type RecentReceipt,
} from "./use-push-recovery";
import { readAnalysisReport, readAnalysisResult } from "./analysis-report";

type Props = { hostId: string; archiveSha256: string; generation: string };
export default function HttpPush({ hostId, archiveSha256, generation }: Props) {
  const { t } = useI18n();
  const { state, connection } = useHost();
  const sessions = usePluginSessions(hostId);
  const { current, select, missing } = usePluginSessionChoice(sessions);
  if (
    ![httpPushAction, httpPreviewAction].every((id) =>
      state.catalog.some(
        (a) => a.actionId === id && a.targetKinds.includes("session"),
      ),
    )
  )
    return null;
  const schema = state.catalog.find(
    (a) => a.actionId === httpPreviewAction,
  )?.inputSchema;
  const supportsRange =
    isRecord(schema) &&
    isRecord(schema.properties) &&
    isRecord(schema.properties.stopBefore);
  const scope = JSON.stringify([
    hostId,
    connection?.attachment.instanceEpoch,
    current?.key,
    archiveSha256,
    generation,
    supportsRange,
  ]);
  if (!sessions.length) return <p>{t("plugins.noViewSession")}</p>;
  return (
    <section
      aria-label={t("httpPush.title")}
      className="grid min-w-0 gap-2 text-sm"
    >
      <h3 className="font-medium">{t("httpPush.title")}</h3>
      <PluginSessionSelect
        sessions={sessions}
        current={current}
        missing={missing}
        onChange={select}
      />
      {current && (
        <PushForm
          key={scope}
          scope={scope}
          supportsRange={supportsRange}
          target={current.target}
          archiveSha256={archiveSha256}
        />
      )}
    </section>
  );
}

type SessionTarget = Target & { sessionId: string; sessionEpoch: string };

async function receiptOrigin(
  target: SessionTarget,
  instanceEpoch: string,
  archiveSha256: string,
  url: string,
) {
  return {
    hostId: target.hostId,
    instanceEpoch,
    sessionId: target.sessionId,
    sessionEpoch: target.sessionEpoch,
    archiveSha256,
    receiverSha256: await receiverDigest(url),
  };
}

function pushControl(composing: boolean, disabled = false) {
  return composing ? { ...keepComposition, disabled: true } : { disabled };
}

function ReceiverAddress({ url }: { url: string }) {
  return (
    <bdi
      dir="ltr"
      className="block font-mono text-sm font-medium text-foreground wrap-anywhere"
    >
      {url}
    </bdi>
  );
}

function ReceiverAccess({
  target,
  url,
  composing,
}: {
  target: SessionTarget;
  url: string;
  composing: boolean;
}) {
  const { t } = useI18n();
  const { connection } = useHost();
  const action = useToolAction(() => t("httpPush.accessFailed"));
  const label = useId();
  function save(mode: "authorize" | "revoke") {
    if (composing || !connection || action.busy) return;
    const { clientId, actorId } = connection.attachment;
    void action.run(async (signal) => {
      const id = await receiverDigest(url);
      signal.throwIfAborted();
      const params = {
        ...(mode === "authorize" ? { clientId } : { actorId }),
        permissions: ["http.push"],
        targets: [{ ...target, kind: "swb.market.http-push:receiver", id }],
      };
      await saveTextExport(
        `http-push-${mode}.json`,
        JSON.stringify(params, null, 2),
      );
    });
  }
  return (
    <div className="mt-1.5 grid min-w-0 gap-1.5 wrap-anywhere">
      <p
        id={label}
        className="rounded-md bg-muted/50 px-2 py-1.5 text-muted-foreground"
      >
        {t("httpPush.accessScope", {
          id: target.sessionId,
          epoch: target.sessionEpoch,
        })}
        <ReceiverAddress url={url} />
      </p>
      <p>{t("httpPush.accessHelp")}</p>
      <div className="flex flex-wrap gap-2">
        {(["authorize", "revoke"] as const).map((mode) => (
          <GuardedActionButton
            key={mode}
            scope={
              composing || !connection
                ? "disabled"
                : action.busy
                  ? "busy"
                  : "ready"
            }
            size="sm"
            variant="outline"
            {...pushControl(composing, !connection)}
            aria-describedby={label}
            aria-disabled={action.busy || undefined}
            onKeyDown={guardActionEnter}
            onClick={() => save(mode)}
          >
            {t(
              mode === "authorize"
                ? "httpPush.grantFile"
                : "httpPush.revokeFile",
            )}
          </GuardedActionButton>
        ))}
      </div>
      {action.error && <p role="alert">{action.error}</p>}
      {url.startsWith("https://") && (
        <details className="min-w-0 border-0">
          <summary
            data-surface="transparent"
            className="w-fit rounded-sm py-1 text-muted-foreground"
            onKeyDown={guardActionEnter}
          >
            {t("httpPush.bearerSetup")}
          </summary>
          <p className="text-muted-foreground">{t("httpPush.bearerHelp")}</p>
        </details>
      )}
    </div>
  );
}

function ReceiptExport({
  composing,
  target,
  archiveSha256,
  receipts,
  total,
  url,
}: {
  composing: boolean;
  url: string;
  target: SessionTarget;
  archiveSha256: string;
  receipts: readonly PushReceipt[];
  total: number;
}) {
  const { t } = useI18n();
  const { connection } = useHost();
  const action = useToolAction(() => t("httpPush.exportFailed"));
  const [exported, setExported] = useState<{ start: number; end: number }>();
  const removed = total - receipts.length;
  function save() {
    if (!connection) return;
    void action.run(async (signal) => {
      // 只保留核对送达所需的字段，地址、载荷和插件原始回执均不写入文件。
      const origin = await receiptOrigin(
        target,
        connection.attachment.instanceEpoch,
        archiveSha256,
        url,
      );
      signal.throwIfAborted();
      const report = receiptReport(origin, receipts);
      const saved = await saveTextExport(
        "http-push-receipts.json",
        JSON.stringify(report, null, 2),
      );
      if (saved && !signal.aborted)
        setExported({ start: removed + 1, end: total });
    });
  }
  return (
    <>
      {removed > 0 && (
        <p className="my-1 font-medium">
          {t("httpPush.removed", { start: removed + 1, end: total, removed })}
        </p>
      )}
      <Button
        type="button"
        size="sm"
        variant="outline"
        {...pushControl(composing, !connection)}
        aria-disabled={action.busy || undefined}
        onClick={save}
      >
        {t("httpPush.export")}
      </Button>
      <p aria-live="polite">
        {exported &&
          t(
            isTauri() ? "httpPush.savedRange" : "httpPush.downloadRange",
            exported,
          )}
        {exported &&
          total > exported.end &&
          " " + t("httpPush.sinceExport", { count: total - exported.end })}
      </p>
      {action.error && <p role="alert">{action.error}</p>}
    </>
  );
}

function BatchIdentifier({
  digest,
  receipt = false,
}: {
  digest: string;
  receipt?: boolean;
}) {
  const { t } = useI18n();
  return (
    <details className="min-w-0 border-0 text-xs">
      <summary
        data-surface="transparent"
        className="w-fit rounded-sm px-1 py-1 font-medium"
        onKeyDown={guardActionEnter}
      >
        {t(receipt ? "httpPush.receiptKey" : "httpPush.batchDigest")}
      </summary>
      <code className="block break-all whitespace-normal">
        {receipt ? "Idempotency-Key" : "SHA-256"} {digest}
      </code>
    </details>
  );
}

function PushField({
  label,
  issue,
  children,
  ...input
}: ComponentProps<typeof SingleTokenInput> & {
  label: string;
  issue?: string;
  children?: ReactNode;
}) {
  const id = useId();
  const errorId = id + "-error";
  return (
    <div className="grid min-w-0 gap-1 row-span-3 grid-rows-subgrid">
      <label htmlFor={id}>{label}</label>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <SingleTokenInput
          {...input}
          id={id}
          className="min-w-0 flex-1 basis-44"
          aria-invalid={!!issue}
          aria-describedby={issue ? errorId : undefined}
        />
        {children}
      </div>
      {issue && (
        <p
          role="alert"
          id={errorId}
          className="text-xs text-destructive wrap-anywhere"
        >
          {issue}
        </p>
      )}
    </div>
  );
}

function PushForm({
  scope,
  supportsRange,
  target: initialTarget,
  archiveSha256,
}: {
  scope: string;
  supportsRange: boolean;
  target: SessionTarget;
  archiveSha256: string;
}) {
  const host = useHost();
  // PushForm 的 key 已绑定 Host、会话代次和归档，避免因目录刷新反复订阅。
  const [target] = useState(initialTarget);
  const { t } = useI18n();
  const [url, setUrl] = useState("");
  const [cursor, setCursor] = useState("1");
  const [expiredBefore, setExpiredBefore] = useState<string>();
  const expiryId = useId();
  const startInput = useRef<HTMLInputElement>(null);
  const feedback = useRef<HTMLParagraphElement>(null);
  const [stopBefore, setStopBefore] = useState("");
  const [retries, setRetries] = useState("0");
  const [pendingAction, setPendingAction] = useState<
    "cursor" | "preview" | "post" | "accepted" | "import" | "check"
  >();
  const busy = !!pendingAction;
  const [preview, setPreview] = useState<RxPreview>();
  const previewButton = useRef<HTMLButtonElement>(null);
  const summary = useRef<HTMLDivElement>(null);
  const summaryId = useId();
  const nextFocus = useRef<"summary" | "preview" | null>(null);
  useLayoutEffect(() => {
    const next = nextFocus.current;
    nextFocus.current = null;
    if (next === "preview") previewButton.current?.focus();
    if (next === "summary" && document.activeElement === feedback.current)
      summary.current?.focus();
  }, [preview]);
  const [page, setPage] = useState(1);
  const accepted = useRef<Operation | undefined>(undefined);
  const [{ receipts, total, corrections }, setHistory] = useState<{
    receipts: RecentReceipt[];
    total: number;
    corrections: number;
  }>({ receipts: [], total: 0, corrections: 0 });
  const recovery = usePushRecovery(host.connection, scope, target, url);
  // 确认只适用于用户看过的回执。迟到的接纳可能改变当前批次的重复发送风险。
  const [reviewed, confirm] = useState<false | readonly RecentReceipt[]>(false);
  const confirmed = reviewed === recovery.rows;
  const recoverable = recovery.rows
    .filter(
      (row) =>
        !receipts.some((item) => item.task?.operation === row.task?.operation),
    )
    .slice(0, receiptLimit - receipts.length);
  const historyPanel = useRef<HTMLDetailsElement>(null);
  const focusRecovered = useRef<number | null>(null);
  useLayoutEffect(() => {
    const panel = historyPanel.current;
    const index = focusRecovered.current;
    if (index === null || !panel) return;
    focusRecovered.current = null;
    panel.open = true;
    panel.querySelectorAll("li")[index]?.querySelector("button")?.focus();
  }, [receipts]);
  function showRecovered() {
    if (busy || !recoverable.length) return;
    confirm(false);
    focusRecovered.current = receipts.length;
    setHistory((prior) => ({
      receipts: [...prior.receipts, ...recoverable],
      total: prior.total + recoverable.length,
      corrections: prior.corrections + 1,
    }));
  }
  const receiptInput = useRef<HTMLInputElement>(null);
  const [imported, setImported] = useState<ReturnType<typeof savedBatches>>();
  // 选词期间保留原地址的预览、回执和确认。只有实际编辑才使对应内容失效。
  const endpointDraft = useSingleLinePreedit(url, (value) => {
    reset();
    setHistory({ receipts: [], total: 0, corrections: 0 });
    setImported(undefined);
    setUrl(value);
  });
  const startDraft = useSingleLinePreedit(cursor, (value) => {
    reset();
    setCursor(value);
  });
  const endDraft = useSingleLinePreedit(stopBefore, (value) => {
    reset();
    setStopBefore(value);
  });
  const retryDraft = useSingleLinePreedit(retries, (value) => {
    confirm(false);
    setRetries(value);
  });
  const composing =
    endpointDraft.composing ||
    startDraft.composing ||
    endDraft.composing ||
    retryDraft.composing;
  const saved = imported?.pending ?? [];
  const reported = imported?.delivered ?? [];
  const [importError, setImportError] = useState(false);
  function batchWarning({ batch }: RxPreview) {
    const matches = (entry: SavedBatch) => entry.batch.sha256 === batch.sha256;
    if (
      receipts.some((entry) => entry.outcome === "delivered" && matches(entry))
    )
      return t("httpPush.duplicate");
    if (reported.some(matches)) return t("httpPush.importedDelivery");
    const history = [...receipts, ...recovery.rows, ...saved, ...reported];
    const overlap = history.find(
      (entry) =>
        !matches(entry) &&
        BigInt(entry.start) < BigInt(batch.endEventSeq) &&
        BigInt(cursor) < BigInt(entry.batch.endEventSeq),
    );
    if (overlap)
      return t("httpPush.overlap", {
        start: overlap.start,
        end: overlap.batch.endEventSeq,
      });
    if (history.some(matches)) return t("httpPush.unconfirmed");
  }
  const warning = preview && batchWarning(preview);
  function receiptLabel({ outcome, attempts, status }: PushReceipt) {
    if (outcome === "unknown") return t("httpPush.unknown");
    const label = t(
      outcome === "delivered"
        ? "httpPush.acceptedBatch"
        : outcome === "gap"
          ? "httpPush.interruptedBatch"
          : "httpPush.failedBatch",
      { attempts },
    );
    return status ? `${label} · HTTP ${status}` : label;
  }
  function remember(outcome: PushReceipt["outcome"], attempts = 0, status = 0) {
    if (!preview) return;
    const entry = {
      start: cursor,
      batch: preview.batch,
      count: preview.rxCount,
      task:
        outcome === "unknown" && accepted.current
          ? { operation: accepted.current, retries: Number(retries) }
          : undefined,
      outcome,
      attempts,
      status,
    };
    if (outcome === "delivered")
      setImported(
        (prior) =>
          prior && {
            ...prior,
            pending: excludeDelivered(prior.pending, [entry]),
          },
      );
    setHistory((prior) => ({
      receipts: [entry, ...prior.receipts].slice(0, receiptLimit),
      total: prior.total + 1,
      corrections: prior.corrections,
    }));
  }
  const [retry, setRetry] = useState<{ url: string; until: number }>();
  const [remaining, setRemaining] = useState(0);
  // 同一接收端的等待期跨预览保留，后台计时器恢复时按实际经过时间更新。
  useEffect(() => {
    if (!retry) return;
    const timer = window.setInterval(() => {
      const seconds = Math.ceil((retry.until - performance.now()) / 1000);
      if (seconds <= 0) setRetry(undefined);
      else setRemaining(seconds);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [retry]);
  const waiting = retry?.url === url;
  const [message, setMessage] = useState("");
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const start = parseU64(cursor);
  const end = parseU64(stopBefore);
  const atEnd = !!start && start === end;
  const rangeExpired = !!expiredBefore && !!end && BigInt(expiredBefore) >= end;
  const validRange = !!start && (!stopBefore || (!!end && start < end));
  const validUrl = validEndpoint(url);
  const validRetries = /^[0-3]$/.test(retries);
  const endError =
    stopBefore && !end
      ? t("workbench.eventInvalid")
      : start && end && end < start
        ? t("httpPush.invalidEnd")
        : undefined;
  const ready = validUrl && validRange && validRetries;
  const checks = useMemo(
    () =>
      preview && ready
        ? [
            {
              actionId: httpPushAction,
              target,
              params: {
                url,
                startEventSeq: cursor,
                retries: Number(retries),
                batch: preview.batch,
                ...(preview.authMode && { authMode: preview.authMode }),
              },
            },
          ]
        : [],
    [preview, ready, target, url, cursor, retries],
  );
  const [access] = useObservedActions(checks, host.watchActions);
  const denied = access?.result?.allowed === false;
  if (reviewed && (denied || !confirmed)) confirm(false);
  function reset() {
    setPreview(undefined);
    setImportError(false);
    setExpiredBefore(undefined);
    confirm(false);
    setMessage("");
  }
  async function inspectRange(boundary: "start" | "end") {
    if (
      composing ||
      !host.connection ||
      pending.current ||
      (boundary === "start" && !validRange)
    )
      return;
    const owner = new AbortController();
    pending.current = owner;
    confirm(false);
    setMessage("");
    setExpiredBefore(undefined);
    setPendingAction("cursor");
    try {
      if (boundary === "start" && start) {
        setPreview(undefined);
        const result = await checkPushStart(
          host.connection,
          target,
          start,
          owner.signal,
        );
        if (owner.signal.aborted) return;
        if (result.kind === "expired") setExpiredBefore(result.next);
        else if (result.kind === "gap") setMessage(t("httpPush.gap"));
        else
          setMessage(
            t(
              result.kind === "empty"
                ? "httpPush.noEvent"
                : "httpPush.available",
              { start: cursor },
            ),
          );
        return;
      }
      const next = await readNextEventSeq(
        host.connection,
        target,
        owner.signal,
      );
      if (owner.signal.aborted) return;
      reset();
      setStopBefore(next);
      setMessage(t("httpPush.frozen", { next }));
    } catch {
      if (!owner.signal.aborted) setMessage(t("httpPush.cursorError"));
    } finally {
      if (pending.current === owner) {
        pending.current = null;
        if (!owner.signal.aborted) setPendingAction(undefined);
      }
    }
  }
  function waitForReceiver(seconds: number) {
    setRetry({ url, until: performance.now() + seconds * 1000 });
    setRemaining(seconds);
  }
  async function openReceipts(file: File) {
    if (!host.connection || !supportsRange || pending.current || !validUrl)
      return;
    const owner = new AbortController();
    pending.current = owner;
    setPendingAction("import");
    reset();
    setImported(undefined);
    try {
      if (file.size > receiptFileLimit)
        throw new Error("Receipt file too large");
      const origin = await receiptOrigin(
        target,
        host.connection.attachment.instanceEpoch,
        archiveSha256,
        url,
      );
      const batches = savedBatches(JSON.parse(await file.text()), origin);
      if (owner.signal.aborted) return;
      if (!batches) setImportError(true);
      else {
        const pending = excludeDelivered(batches.pending, receipts);
        setImported({ ...batches, pending });
        if (!pending.length) setMessage(t("httpPush.noSavedBatches"));
      }
    } catch {
      if (!owner.signal.aborted) setImportError(true);
    } finally {
      if (pending.current === owner) {
        pending.current = null;
        if (!owner.signal.aborted) setPendingAction(undefined);
      }
    }
  }
  async function previewBatch(request?: SavedBatch | "backlog") {
    const original = request === "backlog" ? undefined : request;
    if (composing || pending.current || (original ? !supportsRange : !ready))
      return;
    const first = original?.start ?? cursor;
    const limit = original?.batch.endEventSeq ?? stopBefore;
    reset();
    if (request || document.activeElement === previewButton.current)
      feedback.current?.focus();
    const owner = new AbortController();
    pending.current = owner;
    setPage(1);
    setPendingAction("preview");
    try {
      const read = (startEventSeq: string, index: number) => {
        setPage(index);
        return readAnalysisReport(
          host,
          target,
          archiveSha256,
          httpPreviewAction,
          { url, startEventSeq, ...(limit ? { stopBefore: limit } : {}) },
          owner.signal,
          httpPushPackage,
        );
      };
      const bound = parseU64(limit);
      if (request === "backlog" && (!supportsRange || !bound)) return;
      const found =
        request === "backlog" && bound
          ? await inspectRxBacklog(first, read, owner.signal, bound)
          : await findRxBatch(first, read, owner.signal, bound);
      if (owner.signal.aborted) return;
      if (found.outcome === "backlog") {
        const remaining = BigInt(limit) - BigInt(found.cursor);
        setMessage(
          t(remaining ? "httpPush.partialBacklog" : "httpPush.checkedBacklog", {
            start: first,
            end: found.cursor,
            count: found.count,
            bytes: found.bytes,
            batches: found.batches,
            remaining: String(remaining),
          }),
        );
        return;
      }
      if (found.outcome === "busy" || found.outcome === "gap") {
        setMessage(
          t(found.outcome === "busy" ? "httpPush.busy" : "httpPush.gap"),
        );
        return;
      }
      if (found.outcome === "preview") {
        if (found.preview.authMode && !url.startsWith("https://")) {
          setMessage(t("httpPush.authRequiresHttps"));
          return;
        }
        if (found.retryAfterSeconds) waitForReceiver(found.retryAfterSeconds);
      }
      if (original) {
        if (
          found.outcome !== "preview" ||
          found.cursor !== first ||
          found.preview.batch.endEventSeq !== limit ||
          found.preview.batch.sha256 !== original.batch.sha256 ||
          found.preview.batch.byteCount !== original.batch.byteCount ||
          found.preview.rxCount !== original.count
        ) {
          setMessage(t("httpPush.changedBatch"));
          return;
        }
        setStopBefore(limit);
        setMessage(t("httpPush.restoredBatch"));
      }
      if (found.outcome === "preview") {
        setCursor(found.cursor);
        if (!original) nextFocus.current = "summary";
        setPreview(found.preview);
        if (found.cursor !== first)
          setMessage(
            t("httpPush.skipped", { start: first, end: found.cursor }),
          );
      } else if (found.outcome === "empty") {
        setCursor(found.cursor);
        setMessage(
          t(found.hasMore ? "httpPush.limit" : "httpPush.empty", {
            next: found.cursor,
          }),
        );
      }
    } catch {
      if (!owner.signal.aborted) setMessage(t("httpPush.previewError"));
    } finally {
      if (pending.current === owner) {
        pending.current = null;
        if (!owner.signal.aborted) setPendingAction(undefined);
      }
    }
  }
  function stopWaiting() {
    const owner = pending.current;
    if (!owner || (pendingAction !== "accepted" && pendingAction !== "preview"))
      return;
    pending.current = null;
    owner.abort();
    setPendingAction(undefined);
    if (pendingAction === "accepted") {
      // The Host owns the independent POST. Drop only this panel's waiter.
      remember("unknown");
      accepted.current = undefined;
      setPreview(undefined);
      setMessage(t("httpPush.waitStopped"));
    } else {
      setMessage(t("httpPush.stopped"));
    }
    feedback.current?.focus();
  }
  async function checkOriginal(entry: RecentReceipt) {
    const { task } = entry;
    if (!task || pending.current) return;
    const owner = new AbortController();
    pending.current = owner;
    setPendingAction("check");
    setMessage(t("httpPush.checkingResult"));
    feedback.current?.focus();
    try {
      const current = await host.refreshOperation(task.operation, owner.signal);
      owner.signal.throwIfAborted();
      if (!isOperationTerminal(current.state)) {
        setMessage(t("httpPush.running"));
        return;
      }
      const report = await readAnalysisResult(
        host,
        target,
        archiveSha256,
        httpPushAction,
        owner.signal,
        httpPushPackage,
        task.operation,
        current,
      );
      owner.signal.throwIfAborted();
      const { outcome, attempts, status } = checkedPushResult(
        report,
        entry,
        task.retries,
      );
      if (
        outcome !== "delivered" &&
        outcome !== "failed" &&
        !(outcome === "gap" && attempts)
      )
        throw new Error();
      recovery.forget(task.operation);
      const updated: PushReceipt = {
        start: entry.start,
        batch: entry.batch,
        count: entry.count,
        outcome,
        attempts,
        status,
      };
      // 同一批次可能提交了多次。只修正选中的那条，不沿用旧预览的游标或确认。
      setHistory((prior) => ({
        ...prior,
        receipts: prior.receipts.map((row) => (row === entry ? updated : row)),
        corrections: prior.corrections + 1,
      }));
      if (preview?.batch.sha256 === entry.batch.sha256) confirm(false);
      if (outcome === "delivered")
        setImported(
          (prior) =>
            prior && {
              ...prior,
              pending: excludeDelivered(prior.pending, [updated]),
            },
        );
      setMessage(receiptLabel(updated) + " " + t("httpPush.checked"));
    } catch {
      if (!owner.signal.aborted) setMessage(t("httpPush.resultUnavailable"));
    } finally {
      if (pending.current === owner) {
        pending.current = null;
        if (!owner.signal.aborted) setPendingAction(undefined);
      }
    }
  }
  // 会话变化会重建表单，批次、地址、重试或回执变化会撤销确认。
  const canReview =
    ready && !!preview && !busy && !waiting && !denied && !composing;
  const canSend = canReview && confirmed;
  const description = preview
    ? warning
      ? summaryId + " " + summaryId + "-warning"
      : summaryId
    : undefined;
  async function submit() {
    const [post] = checks;
    if (!canSend || !post || !preview || pending.current) return;
    const owner = new AbortController();
    pending.current = owner;
    confirm(false);
    setMessage("");
    setExpiredBefore(undefined);
    setPendingAction("post");
    feedback.current?.focus();
    accepted.current = undefined;
    let admitted: Operation | undefined;
    // 只把脱离等待或结果不明的任务交给恢复列表，避免当前提交提示自身重复。
    function retain() {
      if (admitted && preview)
        recovery.track(
          admitted,
          { start: cursor, batch: preview.batch, count: preview.rxCount },
          Number(retries),
        );
    }
    try {
      const report = await readAnalysisReport(
        host,
        target,
        archiveSha256,
        post.actionId,
        post.params,
        owner.signal,
        httpPushPackage,
        (operation) => {
          admitted = operation;
          if (owner.signal.aborted) return retain();
          owner.signal.addEventListener("abort", retain, { once: true });
          accepted.current = operation;
          setPendingAction("accepted");
        },
      );
      if (owner.signal.aborted) return;
      const {
        outcome,
        attempts,
        status,
        rxCount,
        nextEventSeq,
        hasMore,
        retryAfterSeconds,
      } = checkedPushResult(
        report,
        { start: cursor, batch: preview.batch, count: preview.rxCount },
        Number(retries),
      );
      if (outcome === "delivered") {
        remember(outcome, attempts, status);
        setPreview(undefined);
        setCursor(nextEventSeq);
        setMessage(
          t("httpPush.delivered", {
            rxCount,
            status,
            attempts,
            next: nextEventSeq,
          }) +
            (hasMore && nextEventSeq !== stopBefore
              ? " " + t("httpPush.more")
              : ""),
        );
      } else if (outcome === "failed") {
        if (status !== 0 && retryAfterSeconds !== undefined)
          waitForReceiver(retrySeconds(retryAfterSeconds));
        remember(outcome, attempts, status);
        setMessage(
          status === 0
            ? t("httpPush.noResponse", { attempts })
            : t("httpPush.failed", { status, attempts }),
        );
      } else if (outcome === "cooldown") {
        waitForReceiver(retrySeconds(retryAfterSeconds));
      } else if (outcome === "busy") setMessage(t("httpPush.busy"));
      else if (outcome === "gap") {
        if (attempts) remember(outcome, attempts, status);
        setPreview(undefined);
        setMessage(
          attempts
            ? t("httpPush.retryGap", { attempts, key: preview.batch.sha256 })
            : t("httpPush.gap"),
        );
      } else throw new Error();
    } catch (error) {
      if (!owner.signal.aborted) {
        // Access to a result can also be revoked after the receiver got the batch.
        if (
          !accepted.current &&
          error instanceof HostRequestError &&
          error.code === "PERMISSION_DENIED"
        ) {
          setMessage(t("httpPush.denied"));
          return;
        }
        retain();
        remember("unknown");
        setMessage(t("httpPush.unknown"));
      }
    } finally {
      owner.signal.removeEventListener("abort", retain);
      if (pending.current === owner) {
        accepted.current = undefined;
        pending.current = null;
        if (!owner.signal.aborted) setPendingAction(undefined);
      }
    }
  }
  return (
    <>
      <p className="text-xs text-muted-foreground wrap-anywhere">
        {t("httpPush.help")}
      </p>
      <div className="grid min-w-0 gap-1">
        <PushField
          label={t("httpPush.url")}
          disabled={busy}
          {...endpointDraft.input}
          issue={url && !validUrl ? t("httpPush.invalid") : undefined}
        >
          {!busy && recoverable.length > 0 && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-auto justify-self-start whitespace-normal"
              onKeyDown={guardActionEnter}
              onClick={showRecovered}
              {...pushControl(composing)}
            >
              {t("httpPush.recover", { count: recoverable.length })}
            </Button>
          )}
        </PushField>
        {recovery.hasPending && !url ? (
          <p className="text-xs text-muted-foreground">
            {t("httpPush.recoverHint")}
          </p>
        ) : null}
      </div>
      <div className="grid grid-cols-[minmax(0,2fr)_minmax(5rem,1fr)] gap-x-2 gap-y-1">
        <PushField
          label={t("httpPush.first")}
          issue={!start ? t("workbench.eventInvalid") : undefined}
          disabled={busy}
          ref={startInput}
          inputMode="numeric"
          {...startDraft.input}
        />
        <PushField
          label={t("httpPush.retries")}
          issue={
            !validRetries
              ? t("workbench.integerRange", { min: 0, max: 3 })
              : undefined
          }
          inputMode="numeric"
          disabled={busy}
          {...retryDraft.input}
        />
      </div>
      {supportsRange && (
        <div className="grid min-w-0">
          <PushField
            label={t("httpPush.stopBefore")}
            issue={endError}
            inputMode="numeric"
            disabled={busy}
            {...endDraft.input}
          >
            <Button
              type="button"
              variant="outline"
              {...pushControl(composing, busy || !host.connection)}
              onClick={() => void inspectRange("end")}
            >
              {t("httpPush.freeze")}
            </Button>
          </PushField>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          {...pushControl(composing, busy || !host.connection || !validRange)}
          onClick={() => void inspectRange("start")}
        >
          {t("httpPush.checkStart")}
        </Button>
        {supportsRange && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            {...pushControl(composing, busy || !ready || !end)}
            onKeyDown={guardActionEnter}
            onClick={() => void previewBatch("backlog")}
          >
            {t("httpPush.inspectBacklog")}
          </Button>
        )}
        {expiredBefore && !rangeExpired && (
          <Button
            aria-describedby={expiryId}
            {...pushControl(composing)}
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              reset();
              setCursor(expiredBefore);
              startInput.current?.focus();
              setMessage(t("httpPush.resumed", { next: expiredBefore }));
            }}
          >
            {t("httpPush.useStart", { next: expiredBefore })}
          </Button>
        )}
      </div>
      <div
        role="status"
        id={expiryId}
        className="text-sm wrap-anywhere empty:hidden"
      >
        {expiredBefore &&
          (rangeExpired
            ? t("httpPush.expiredRange", {
                start: cursor,
                end: stopBefore,
                next: expiredBefore,
              })
            : t("httpPush.expiredStart", {
                start: cursor,
                next: expiredBefore,
              }))}
      </div>
      {start && end && start < end ? (
        <p className="text-xs text-muted-foreground wrap-anywhere">
          {t("httpPush.span", { count: String(end - start) })}
        </p>
      ) : null}
      {atEnd && <p>{t("httpPush.atEnd")}</p>}
      {validUrl && (
        <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs">
          <details className="min-w-0 border-0 open:basis-full">
            <summary
              data-surface="transparent"
              className="w-fit rounded-sm px-1 py-1 font-medium"
              onKeyDown={guardActionEnter}
            >
              {t("httpPush.access")}
            </summary>
            {/* 保留展开状态，换地址时终止原目标尚未送到保存窗口的请求。 */}
            <ReceiverAccess
              key={url}
              target={target}
              url={url}
              composing={composing}
            />
          </details>
          {supportsRange && (
            <>
              <input
                type="file"
                hidden
                accept=".json,application/json"
                ref={receiptInput}
                onChange={(event) => {
                  const file = event.currentTarget.files?.[0];
                  event.currentTarget.value = "";
                  if (file) void openReceipts(file);
                }}
              />
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-auto justify-self-start whitespace-normal"
                {...pushControl(composing, !host.connection)}
                aria-disabled={busy}
                onKeyDown={guardActionEnter}
                onClick={() => {
                  if (!busy) receiptInput.current?.click();
                }}
              >
                {t("httpPush.openHistory")}
              </Button>
            </>
          )}
        </div>
      )}
      {supportsRange && validUrl && (importError || saved.length > 0) && (
        <div className="grid min-w-0 gap-1 text-xs wrap-anywhere">
          {importError && <p role="alert">{t("httpPush.invalidHistory")}</p>}
          {saved.length > 0 && <p>{t("httpPush.savedHelp")}</p>}
          {saved.map((entry) => (
            <div className="grid min-w-0 gap-1 py-1" key={entry.batch.sha256}>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-auto justify-self-start whitespace-normal"
                {...pushControl(composing, busy)}
                onKeyDown={guardActionEnter}
                onClick={() => void previewBatch(entry)}
              >
                {t("httpPush.previewSaved", {
                  start: entry.start,
                  end: entry.batch.endEventSeq,
                })}
              </Button>
              <BatchIdentifier receipt digest={entry.batch.sha256} />
            </div>
          ))}
        </div>
      )}
      {pendingAction === "preview" ? (
        <Button
          size="sm"
          variant="outline"
          className="justify-self-start"
          onKeyDown={guardActionEnter}
          onClick={stopWaiting}
        >
          {t("httpPush.stop")}
        </Button>
      ) : preview ? (
        <div
          className="grid gap-1 wrap-anywhere"
          ref={summary}
          id={summaryId + "-preview"}
          tabIndex={-1}
          role="group"
          aria-label={t("httpPush.summary")}
          aria-describedby={summaryId}
        >
          <div
            id={summaryId}
            className="grid min-w-0 gap-1 rounded-md bg-muted/50 px-2 py-1.5"
          >
            <p className="text-xs text-muted-foreground">
              {t("httpPush.destination", {
                id: target.sessionId,
                epoch: target.sessionEpoch,
              })}{" "}
              <ReceiverAddress url={url} />
            </p>
            {preview.authMode && (
              <p className="font-medium">{t("httpPush.hostBearer")}</p>
            )}
            <p className="tabular-nums">
              <span>
                {t("httpPush.range", {
                  start: cursor,
                  end: preview.batch.endEventSeq,
                  count: preview.rxCount,
                  bytes: preview.batch.byteCount,
                })}
              </span>
              {validRetries && (
                <>
                  {" "}
                  · {t("httpPush.retries")} {retries}
                </>
              )}
            </p>
          </div>
          <p className="text-xs" aria-live="polite">
            {t(
              denied
                ? "httpPush.checkDenied"
                : access?.result?.allowed
                  ? "httpPush.allowed"
                  : access?.error
                    ? "httpPush.checkFailed"
                    : "httpPush.checking",
            )}
          </p>
          {preview.hasMore && (
            <p className="text-xs text-muted-foreground">
              {t("httpPush.backlog")}
            </p>
          )}
          <div className="flex flex-wrap items-center justify-between gap-1">
            <BatchIdentifier digest={preview.batch.sha256} />
            <Button
              size="sm"
              variant="outline"
              className="justify-self-start"
              {...pushControl(composing, busy)}
              onKeyDown={guardActionEnter}
              onClick={() => {
                nextFocus.current = "preview";
                reset();
              }}
            >
              {t("httpPush.discard")}
            </Button>
          </div>
          {warning && (
            <p
              id={summaryId + "-warning"}
              role="alert"
              className="flex items-start gap-1.5 font-medium"
            >
              <TriangleAlertIcon
                aria-hidden="true"
                className="mt-0.5 size-4 shrink-0"
              />
              {warning}
            </p>
          )}
        </div>
      ) : (
        <Button
          size="sm"
          variant="outline"
          className="justify-self-start"
          ref={previewButton}
          {...pushControl(composing, !ready || busy)}
          onKeyDown={guardActionEnter}
          onClick={() => void previewBatch()}
        >
          {t("httpPush.preview")}
        </Button>
      )}
      <label
        className="flex items-start gap-2"
        {...(composing && keepComposition)}
      >
        <Checkbox
          disabled={!canReview}
          aria-describedby={description}
          checked={confirmed}
          onCheckedChange={(v) => confirm(v === true ? recovery.rows : false)}
        />
        {t("httpPush.confirm")}
      </label>
      <GuardedActionButton
        scope={canSend ? "confirmed" : "disabled"}
        focusTargetId={summaryId + "-preview"}
        size="sm"
        className="justify-self-start"
        aria-describedby={description}
        {...pushControl(composing, !canSend)}
        onKeyDown={guardActionEnter}
        onClick={() => void submit()}
      >
        {t("httpPush.send")}
      </GuardedActionButton>
      {waiting && (
        <p role="timer" className="tabular-nums">
          {t("httpPush.deferred", { seconds: remaining })}
        </p>
      )}
      <p role="status" ref={feedback} tabIndex={-1} className="wrap-anywhere">
        {pendingAction === "cursor"
          ? t("httpPush.readingCursor")
          : pendingAction === "preview"
            ? t("httpPush.scanning", { page, limit: previewPages })
            : pendingAction === "post"
              ? t("httpPush.submitting")
              : pendingAction === "accepted"
                ? t("httpPush.sending")
                : message}
      </p>
      {pendingAction === "accepted" && (
        <Button
          size="sm"
          variant="outline"
          className="justify-self-start"
          onKeyDown={guardActionEnter}
          onClick={stopWaiting}
        >
          {t("httpPush.stopWaiting")}
        </Button>
      )}
      {receipts.length > 0 && (
        <details ref={historyPanel} className="min-w-0 text-xs wrap-anywhere">
          <summary
            className="cursor-pointer font-medium"
            onKeyDown={guardActionEnter}
          >
            {t("httpPush.receipts", { count: receipts.length })}
          </summary>
          <div className="grid min-w-0 justify-items-start gap-2 px-3 pb-2">
            <p className="text-muted-foreground">
              {t("httpPush.retention", { limit: receiptLimit })}
            </p>
            <ReceiptExport
              composing={composing}
              key={corrections}
              url={url}
              target={target}
              archiveSha256={archiveSha256}
              receipts={receipts}
              total={total}
            />
            <ol className="grid w-full min-w-0 divide-y">
              {receipts.map((row, index) => {
                const { start, batch, count, outcome } = row;
                return (
                  <li key={index} className="grid gap-1 py-2">
                    <strong>{receiptLabel(row)}</strong>
                    <span>
                      {t("httpPush.range", {
                        start,
                        end: batch.endEventSeq,
                        count,
                        bytes: batch.byteCount,
                      })}
                    </span>
                    <BatchIdentifier
                      key={batch.sha256}
                      receipt
                      digest={batch.sha256}
                    />
                    <div className="flex flex-wrap gap-2">
                      {row.task && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="justify-self-start"
                          {...pushControl(composing, busy)}
                          aria-label={t("httpPush.checkRange", {
                            start,
                            end: batch.endEventSeq,
                          })}
                          onKeyDown={guardActionEnter}
                          onClick={() => void checkOriginal(row)}
                        >
                          {t("httpPush.check")}
                        </Button>
                      )}
                      {supportsRange && outcome !== "delivered" && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="justify-self-start"
                          {...pushControl(composing, busy)}
                          aria-label={t("httpPush.recheckRange", {
                            start,
                            end: batch.endEventSeq,
                          })}
                          onKeyDown={guardActionEnter}
                          onClick={() => void previewBatch(row)}
                        >
                          {t("httpPush.recheck")}
                        </Button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ol>
          </div>
        </details>
      )}
    </>
  );
}
