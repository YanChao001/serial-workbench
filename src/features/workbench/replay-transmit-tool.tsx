import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type {
  OperationSummary,
  ReplayTransmitPreview,
  ReplayTransmitSelection,
  SessionSnapshot,
  SourceRange,
  Target,
} from "@serial-workbench/contracts";
import { formatHex } from "@serial-workbench/host-client";
import { base64ToBytes } from "@/lib/base64";
import { isOperationActive } from "@/lib/operation-state";
import { validateId } from "../../../packages/contracts/src/generated/validators.mjs";
import { parseU64 } from "@/lib/u64";
import { pasteSeparatedLines } from "./single-line-paste";
import { guardControlActivation } from "@/commands/guard-action-enter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { nativeErrorCode, nativeErrorText } from "@/lib/native-error";
import {
  ToolOperationStatus,
  ToolOperationHistory,
} from "./tool-operation-status";
import type { SelectedFileResource } from "@/lib/tauri";
import { rpcJsonObject } from "@/lib/rpc-json";
import type { HostContextValue } from "@/providers/host-context";
import { useI18n } from "@/providers/i18n";
import { deviceLabelsById } from "./device-names";
import { GuardedActionButton } from "./guarded-action-button";
import { formatSerialLine } from "./serial-configuration";
import { operationText } from "./operation-text";
import { WorkbenchWait } from "./workbench-wait";
import { useToolPreparation } from "./use-transfer-selection";
import { WorkbenchFileField } from "./workbench-file-field";
import { useToolAction } from "./transfer-capture-actions";
import { canWriteSession } from "./session-write";

const sourceFields = [
  "hostId",
  "sessionId",
  "sessionEpoch",
  "eventStart",
  "eventEnd",
] as const;
const emptySource = {
  hostId: "",
  sessionId: "",
  sessionEpoch: "",
  eventStart: "",
  eventEnd: "",
};
type SourceField = (typeof sourceFields)[number];

function validSourceField(field: SourceField, value: string) {
  return field === "hostId" || field === "sessionId"
    ? validateId(value)
    : (parseU64(value) ?? 0n) > 0n;
}

export default function ReplayTransmitTool({
  host,
  revealedOperationId,
  returnToActivity,
}: {
  host: HostContextValue;
  revealedOperationId?: string;
  returnToActivity?: () => void;
}) {
  const { t } = useI18n();
  const id = useId();
  const [resource, setResource] = useState<SelectedFileResource | null>(null);
  const [targetOpen, setTargetOpen] = useState(false);
  const [selectedKey, setSelectedKey] = useState<string | null>("");
  const [rate, setRate] = useState("1024");
  const [sourceFieldsDraft, setSourceFieldsDraft] = useState(emptySource);
  const [preview, setPreview] = useState<{
    key: string;
    value: ReplayTransmitPreview;
    selection: ReplayTransmitSelection;
  }>();
  const [pressInterrupted, setPressInterrupted] = useState(false);
  const [acceptedId, setAcceptedId] = useState<string>();
  const [availability, setAvailability] = useState<{
    scope: object;
    canRead: boolean;
    allowed: boolean;
  }>();
  const formatError = (error: unknown) =>
    nativeErrorCode(error) === "REPLAY_PEER_LIMIT"
      ? t("workbench.replayTransmit.limit")
      : nativeErrorText(error, t);
  const action = useToolAction(formatError);
  const { devices, sessions, replaySessionEpochs } = host.state;
  const attachment = host.connection?.attachment;
  const labels = useMemo(() => deviceLabelsById(devices), [devices]);
  function sessionKey(item: SessionSnapshot) {
    return JSON.stringify([
      attachment?.hostId,
      attachment?.instanceEpoch,
      item.sessionId,
      item.sessionEpoch,
      item.deviceId,
    ]);
  }
  const candidates = sessions.filter(
    (item) =>
      canWriteSession(item) &&
      item.capabilities.semantics === "stream" &&
      replaySessionEpochs?.get(item.sessionId) !== item.sessionEpoch,
  );
  const selected = candidates.find((item) => sessionKey(item) === selectedKey);
  // 失效后保留文件与参数。同一代会话恢复可写也须重新选择并预览。
  if (selectedKey && !selected) {
    setSelectedKey(null);
    setPreview(undefined);
  }
  const noTargets = !candidates.length;
  if (noTargets && targetOpen) setTargetOpen(false);
  const targetHint = noTargets
    ? t("workbench.replayTransmit.openStream")
    : selectedKey === null
      ? t("workbench.replayTransmit.reselect")
      : undefined;
  const hostId = attachment?.hostId;
  const target: Target | undefined =
    hostId && selected
      ? {
          hostId,
          kind: "session",
          id: selected.sessionId,
          sessionId: selected.sessionId,
          sessionEpoch: selected.sessionEpoch,
        }
      : undefined;
  const scoped = sourceFields.some((field) => sourceFieldsDraft[field] !== "");
  const invalidFields = scoped
    ? sourceFields.filter(
        (field) => !validSourceField(field, sourceFieldsDraft[field]),
      )
    : [];
  const rangeIssue = invalidFields.length
    ? t("workbench.replayTransmit.rangeInvalid")
    : scoped &&
        BigInt(sourceFieldsDraft.eventStart) >=
          BigInt(sourceFieldsDraft.eventEnd)
      ? t("workbench.replayTransmit.rangeOrder")
      : undefined;
  const scopedSource: SourceRange | undefined =
    scoped && !rangeIssue
      ? { ...sourceFieldsDraft, direction: "tx" }
      : undefined;
  const speed = parseU64(rate);
  const rateValid = speed !== undefined && speed > 0n && speed <= 16_777_216n;
  function changeRate(value: string) {
    setRate(value);
    setPreview(undefined);
  }
  function changeSource(field: SourceField, value: string) {
    setSourceFieldsDraft((current) => ({ ...current, [field]: value }));
    setPreview(undefined);
  }
  const selection: ReplayTransmitSelection | undefined =
    resource && rateValid && (!scoped || scopedSource)
      ? {
          captureRef: resource.reference,
          direction: "tx",
          bytesPerSecond: rate,
          ...(scopedSource ? { sourceRange: scopedSource } : {}),
        }
      : undefined;
  const key =
    target && selection
      ? JSON.stringify([selectedKey, selected?.revision, selection])
      : undefined;
  const prepared = preview?.key === key ? preview : undefined;
  const planned = prepared?.value;
  const plannedParams = useMemo(
    () =>
      prepared
        ? rpcJsonObject({
            selection: prepared.selection,
            previewDigest: prepared.value.previewDigest,
          })
        : undefined,
    [prepared],
  );
  const { watchActions } = host;
  useEffect(() => {
    if (!prepared || !plannedParams) return;
    // A fresh preview can subscribe while the observer still holds an earlier denial.
    let wasReadable = false;
    return watchActions(
      [
        {
          actionId: "replay.transmit.preview",
          target: prepared.value.target,
          params: rpcJsonObject(prepared.selection),
        },
        {
          actionId: "replay.transmit",
          target: prepared.value.target,
          params: plannedParams,
        },
      ],
      ([read, write]) => {
        const canRead = read?.result?.allowed === true && !read.error;
        setAvailability({
          scope: plannedParams,
          canRead,
          allowed: canRead && write?.result?.allowed === true && !write.error,
        });
        if (wasReadable && (read?.result?.allowed === false || read?.error))
          setPreview((current) => (current === prepared ? undefined : current));
        wasReadable ||= canRead;
      },
    );
  }, [prepared, plannedParams, watchActions]);

  const { operations, operationSummaries } = host.state;
  const actorId = host.connection?.attachment.actorId;
  const latest = [...operations, ...operationSummaries].reduce<
    OperationSummary | undefined
  >((current, item) => {
    if (item.actorId !== actorId || item.actionId !== "replay.transmit")
      return current;
    return !current || item.acceptedAt > current.acceptedAt ? item : current;
  }, undefined);
  const operationId = acceptedId ?? revealedOperationId ?? latest?.operationId;
  const matches = (item: OperationSummary) =>
    item.operationId === operationId && item.actionId === "replay.transmit";
  const detail = operations.find(matches);
  const summary = operationSummaries.find(matches);
  const operation =
    detail && (!summary || BigInt(detail.revision) >= BigInt(summary.revision))
      ? detail
      : undefined;
  const current = operation ?? summary;
  const transmitting = isOperationActive(current?.state);
  const busy = action.busy || transmitting;
  const preparation = useToolPreparation<"choose" | "preview">(
    action,
    transmitting || !!revealedOperationId,
    key,
  );
  const choosing = preparation.kind === "choose";
  const targetButton = useRef<HTMLButtonElement>(null);
  // 浏览器可能直到下次绘制才从禁用的预览按钮移焦。保留用户已移往其他控件的焦点。
  const trigger = preparation.trigger;
  useLayoutEffect(() => {
    const button = targetButton.current;
    if (!button || busy || selected || preparation.kind !== "preview") return;
    const doc = button.ownerDocument;
    if (doc.activeElement === trigger.current || doc.activeElement === doc.body)
      button.focus();
  }, [busy, selected, preparation.kind, trigger]);

  const visible =
    availability?.scope === plannedParams && availability?.canRead === true;
  const canSend = !!(
    planned &&
    plannedParams &&
    visible &&
    availability.allowed &&
    !busy
  );
  const bytes = useMemo(
    () => (planned ? base64ToBytes(planned.bytesBase64) : undefined),
    [planned],
  );
  const body = useMemo(() => (bytes ? formatHex(bytes) : ""), [bytes]);

  const receipt = current && (
    <ToolOperationStatus
      host={host}
      operation={current}
      stopLabel={t("workbench.replayTransmit.stop")}
    >
      {operationText(t, () => "").states[current.state]}
      {operation?.result?.kind === "file_transfer"
        ? " · " +
          t("workbench.replayTransmit.settled", {
            accepted: operation.result.value.accepted,
            requested: operation.result.value.requested,
            unknown: operation.result.value.unknown,
          })
        : null}
    </ToolOperationStatus>
  );
  if (revealedOperationId)
    return (
      <ToolOperationHistory
        operationId={revealedOperationId}
        returnToActivity={returnToActivity}
      >
        {receipt}
      </ToolOperationHistory>
    );
  return (
    <div
      className="workbench-replay-transmit grid min-w-0 gap-3 py-2"
      onKeyDownCapture={guardControlActivation}
    >
      <div className="workbench-form-fields">
        <WorkbenchFileField
          label={t("workbench.replayTransmit.source")}
          actionLabel={t("workbench.replayTransmit.pick")}
          filename={resource?.name}
          disabled={busy && !(choosing && preparation.waiting)}
          ariaDisabled={busy}
          onChoose={(event) => {
            preparation.trigger.current = event.currentTarget;
            preparation.select("choose", async (signal) => {
              setPressInterrupted(false);
              setPreview(undefined);
              const next = await host.pickFile("capturePeerSource", signal);
              signal.throwIfAborted();
              if (next) {
                setResource(next);
                setSourceFieldsDraft(emptySource);
              }
            });
          }}
        />
        <div className="workbench-form-row">
          <label htmlFor={id + "-target"}>
            {t("workbench.replayTransmit.target")}
          </label>
          <Select
            open={targetOpen}
            onOpenChange={(open) => setTargetOpen(open && !noTargets)}
            value={selectedKey ?? ""}
            onValueChange={(value) => {
              if (!candidates.some((item) => sessionKey(item) === value))
                return;
              preparation.clear();
              setSelectedKey(value);
              setPreview(undefined);
            }}
            disabled={busy}
          >
            <SelectTrigger
              ref={targetButton}
              id={id + "-target"}
              aria-disabled={noTargets || undefined}
              aria-describedby={targetHint ? id + "-target-hint" : undefined}
              className={
                noTargets
                  ? "w-full aria-disabled:opacity-100 [&>svg]:hidden"
                  : "w-full"
              }
            >
              <SelectValue
                placeholder={t(
                  noTargets
                    ? "workbench.replayTransmit.noTargets"
                    : "workbench.replayTransmit.chooseTarget",
                )}
              />
            </SelectTrigger>
            <SelectContent>
              {candidates.map((candidate) => (
                <SelectItem
                  key={sessionKey(candidate)}
                  value={sessionKey(candidate)}
                >
                  {labels.get(candidate.deviceId) ?? candidate.deviceId}
                  {" · "}
                  {formatSerialLine(candidate.configuration)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {targetHint && (
            <p
              id={id + "-target-hint"}
              role="status"
              className="workbench-form-hint text-sm text-muted-foreground"
            >
              {targetHint}
            </p>
          )}
        </div>
        <div className="workbench-form-row">
          <label htmlFor={id + "-rate"}>
            {t("workbench.replayTransmit.rate")}
          </label>
          <Input
            id={id + "-rate"}
            inputMode="numeric"
            value={rate}
            disabled={busy}
            aria-invalid={!rateValid}
            aria-describedby={!rateValid ? id + "-speed-error" : undefined}
            onPaste={(event) => pasteSeparatedLines(event, changeRate)}
            onChange={(event) => changeRate(event.target.value)}
          />
          {!rateValid && (
            <p
              id={id + "-speed-error"}
              role="status"
              className="workbench-form-hint text-sm text-destructive"
            >
              {t("workbench.replayTransmit.rateInvalid")}
            </p>
          )}
        </div>
      </div>
      <div className="min-w-0">
        <details>
          <summary
            className="cursor-pointer text-sm font-medium"
            aria-describedby={rangeIssue ? id + "-range-error" : undefined}
          >
            <span>{t("workbench.replayTransmit.range")}</span>
            {scopedSource && (
              <span className="ml-2 text-muted-foreground wrap-anywhere">
                [{scopedSource.eventStart}, {scopedSource.eventEnd})
              </span>
            )}
          </summary>
          <div className="workbench-form-fields mt-2">
            {sourceFields.map((field) => {
              const invalid =
                invalidFields.includes(field) ||
                (!!rangeIssue && !invalidFields.length && field === "eventEnd");
              return (
                <div className="workbench-form-row" key={field}>
                  <label htmlFor={id + "-" + field}>
                    {t(`workbench.replayTransmit.${field}`)}
                  </label>
                  <Input
                    id={id + "-" + field}
                    inputMode={
                      field === "hostId" || field === "sessionId"
                        ? "text"
                        : "numeric"
                    }
                    value={sourceFieldsDraft[field]}
                    disabled={busy}
                    aria-invalid={invalid}
                    aria-describedby={invalid ? id + "-range-error" : undefined}
                    onPaste={(event) =>
                      pasteSeparatedLines(event, (value) =>
                        changeSource(field, value),
                      )
                    }
                    onChange={(event) =>
                      changeSource(field, event.target.value)
                    }
                  />
                </div>
              );
            })}
          </div>
        </details>
        {rangeIssue && (
          <p
            id={id + "-range-error"}
            role="status"
            className="mt-1 text-sm text-destructive"
          >
            {rangeIssue}
          </p>
        )}
      </div>
      {visible && !availability?.allowed && !busy && (
        <p role="status" className="text-sm text-muted-foreground">
          {t("workbench.replayTransmit.writeUnavailable")}
        </p>
      )}
      {visible && planned && bytes && selected && (
        <section
          id={id + "-bytes"}
          tabIndex={-1}
          aria-label={t("workbench.replayTransmit.finalBytes")}
          className="grid min-w-0 gap-2 rounded-md border p-3"
        >
          <p id={id + "-destination"} className="wrap-anywhere text-sm">
            {t("workbench.replayTransmit.destination", {
              device: labels.get(selected.deviceId) ?? selected.deviceId,
              session: selected.sessionId,
              epoch: selected.sessionEpoch,
            })}
          </p>
          <p id={id + "-summary"} className="text-sm font-medium">
            {t("workbench.replayTransmit.bytesSummary", {
              bytes: bytes.length,
              rate: planned.bytesPerSecond,
            })}
          </p>
          {pressInterrupted && canSend && (
            <p role="status" className="text-sm">
              {t("workbench.sendPressInterrupted")}
            </p>
          )}
          <code
            tabIndex={0}
            className="max-h-36 overflow-auto wrap-anywhere rounded bg-muted p-2 font-mono text-sm"
          >
            {body}
          </code>
          <ul className="grid max-h-36 gap-1 overflow-auto text-sm text-muted-foreground">
            {planned.spans.map((span) => (
              <li key={span.outputOffset}>
                {t("workbench.replayTransmit.span", {
                  record: span.recordOrdinal,
                  from: span.source.byteStart ?? "",
                  to: span.source.byteEnd ?? "",
                })}
              </li>
            ))}
          </ul>
        </section>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="outline"
          size="sm"
          disabled={
            !key || !target || !selection || !host.previewReplayTransmit
          }
          aria-disabled={busy || undefined}
          onClick={(event) => {
            if (
              busy ||
              !key ||
              !target ||
              !selection ||
              !host.previewReplayTransmit
            )
              return;
            const run = host.previewReplayTransmit;
            setPressInterrupted(false);
            setPreview(undefined);
            preparation.trigger.current = event.currentTarget;
            preparation.select("preview", async (signal) => {
              const value = await run(target, selection, signal);
              signal.throwIfAborted();
              if (value.targetRevision !== selected?.revision)
                throw Object.assign(new Error(), {
                  code: "REPLAY_PREVIEW_CHANGED",
                });
              setPreview({ key, value, selection });
            });
          }}
        >
          {t("workbench.replayTransmit.preview")}
        </Button>
        <GuardedActionButton
          size="sm"
          scope={JSON.stringify([
            prepared?.key,
            planned?.previewDigest,
            canSend,
          ])}
          focusTargetId={id + "-bytes"}
          onInterrupt={() => setPressInterrupted(true)}
          disabled={!canSend}
          aria-describedby={
            visible ? id + "-destination " + id + "-summary" : undefined
          }
          onClick={() => {
            if (!canSend || !planned || !plannedParams) return;
            setPressInterrupted(false);
            void action.run(async (signal) => {
              // 发起请求即消耗本次确认，拒绝或回执丢失时也不能沿用旧预览。
              setPreview(undefined);
              const pending = await host.invoke(
                {
                  actionId: "replay.transmit",
                  target: planned.target,
                  params: plannedParams,
                  expectedRevision: planned.targetRevision,
                  executionMode: "independent",
                },
                signal,
              );
              signal.throwIfAborted();
              setAcceptedId(pending.operationId);
              await host.waitForOperation(pending, signal);
            });
          }}
        >
          {t("workbench.replayTransmit.send")}
        </GuardedActionButton>
      </div>
      {preparation.waiting ? (
        <WorkbenchWait
          id={id + "-wait"}
          trigger={preparation.trigger}
          stopLabel={t("workbench.stopWaiting")}
          message={
            choosing
              ? t("workbench.replayTransmit.picking")
              : t("workbench.replayTransmit.preparing")
          }
          onStop={preparation.stop}
        />
      ) : (
        preparation.kind &&
        (choosing || selected) && (
          <p className="text-sm text-muted-foreground" role="status">
            {choosing
              ? t("workbench.fileWaitStopped")
              : t("workbench.replayTransmit.previewStopped")}
          </p>
        )
      )}
      {receipt}
      {action.error && (
        <p role="alert" className="text-sm text-destructive">
          {action.error}
        </p>
      )}
    </div>
  );
}
