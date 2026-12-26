import {
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import definition from "../../../resources/examples/workbench/modbus-server.json";
import { formatHex, parseHex } from "@serial-workbench/host-client";
import {
  ContractValidationError,
  type Operation,
} from "@serial-workbench/contracts";
import { matchesSessionOperation } from "@/lib/host-target";
import { OptionsSelect } from "@/components/options-select";
import { guardControlActivation } from "@/commands/guard-action-enter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useI18n } from "@/providers/i18n";
import { useUnsavedWork } from "@/providers/unsaved-work";
import { changedDraft, ProtocolDraftButton } from "./protocol-draft-button";
import { useBeforeWorkbenchLeave } from "./workbench-dialog-exit";
import { useDraftInput } from "./use-draft-input";
import {
  useModbusAction,
  type ModbusTransactionAccess,
} from "./modbus-transaction";
import { ModbusWriteReview } from "./modbus-write-review";
import { readVerifiedFile } from "@/lib/host-reader";

import { isRecord } from "@/lib/settings-model";
import { ProtocolFieldError } from "../../../packages/plugin-sdk/examples/reference-framing/protocol-fields";
import type { ModbusUnitRouting } from "../../../packages/plugin-sdk/examples/reference-protocol-fields/modbus-exchange";
import {
  encodeModbusFrame,
  modbusFrameLimits,
  type ModbusTransport,
} from "../../../packages/plugin-sdk/examples/reference-protocol-fields/modbus-frame";
import {
  modbusServerLimits,
  parseModbusServerModel,
  simulateModbusServer,
} from "../../../packages/plugin-sdk/examples/reference-protocol-fields/modbus-server";
import { parseModbusSlaveReport } from "./modbus-slave-model";
import { modbusSlaveAction } from "./framing-action";
import { slaveDiscardText, type SlaveSummary } from "./parser-summary";

type Draft = {
  transport: ModbusTransport;
  routing: ModbusUnitRouting;
  definition: string;
  request: string;
};
type Model = ReturnType<typeof simulateModbusServer>["model"];
type Result = ReturnType<typeof simulateModbusServer>;
export type ModbusSlaveAccess = ModbusTransactionAccess & {
  onReport?: (report: SlaveSummary) => void;
  cancel?: (operation: Operation, signal?: AbortSignal) => Promise<void>;
};
const exampleDefinition = JSON.stringify(definition, null, 2);
const initial: Draft = {
  transport: "rtu",
  routing: "gateway",
  definition: "",
  request: "",
};

function requestSample(input: string) {
  try {
    return parseHex(input);
  } catch {
    throw new ProtocolFieldError("request.hex", "Expected hexadecimal request");
  }
}

export default function ModbusServerTool({
  access,
  initiallyExpanded,
}: {
  access?: ModbusSlaveAccess;
  initiallyExpanded?: boolean;
}) {
  const { t } = useI18n();
  const id = useId();
  const [draft, setDraft] = useState(initial);
  const [model, setModel] = useState<Model>();
  const [result, setResult] = useState<Result>();
  const [issue, setIssue] = useState<string>();
  const [duration, setDuration] = useState(15_000);
  const [requestLimit, setRequestLimit] = useState(16);
  const [replyDelay, setReplyDelay] = useState(0);
  const [running, setRunning] = useState<Operation>();
  const [stopRequested, setStopRequested] = useState(false);
  const [cancelled, setCancelled] = useState(false);
  const [liveReport, setLiveReport] =
    useState<ReturnType<typeof parseModbusSlaveReport>>();
  const live = useModbusAction(access);
  const stop = useModbusAction(access);
  const trigger = useRef<HTMLButtonElement>(null);
  const checking = useRef(false);
  useBeforeWorkbenchLeave(() => {
    setReview(undefined);
    if (checking.current) live.invalidate();
  });
  const [review, setReview] = useState<Model>();
  const [phase, setPhase] = useState<
    "submitting" | "running" | "reading" | "previous"
  >("submitting");
  useLayoutEffect(() => {
    setReview(undefined);
  }, [
    live.scope,
    access?.sourceName,
    draft,
    model,
    duration,
    requestLimit,
    replyDelay,
  ]);
  useLayoutEffect(() => {
    setRunning(undefined);
    setStopRequested(false);
    setCancelled(false);
    setLiveReport(undefined);
    setPhase("previous");
  }, [live.scope]);
  useUnsavedWork({
    id,
    label: t("workbench.modbusServer.title"),
    dirty: draft.definition !== "" || draft.request !== "",
    retainAfterUnmount: false,
    discard: () => {
      live.invalidate();
      stop.invalidate();
      change(initial);
      setModel(undefined);
    },
  });

  function change(patch: Partial<Draft>) {
    live.clearError();
    stop.clearError();
    setDraft((previous) => ({ ...previous, ...patch }));
    setIssue(undefined);
    setResult(undefined);
    setLiveReport(undefined);
    setCancelled(false);
    if (patch.definition !== undefined) setModel(undefined);
  }

  const modelEditor = useDraftInput();
  const requestEditor = useDraftInput();
  const sample = useMemo(() => {
    const { unitId } = definition;
    const packet = {
      unitId,
      ...(draft.transport === "tcp" ? { transactionId: 1 } : {}),
      pdu: { functionCode: 6, address: 1, value: 258 },
    };
    return formatHex(encodeModbusFrame(draft.transport, "request", packet));
  }, [draft.transport]);
  const changesExample =
    draft.definition !== exampleDefinition || draft.request !== sample;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (live.busy) return;
    live.clearError();
    stop.clearError();
    setResult(undefined);
    setLiveReport(undefined);
    setCancelled(false);
    setIssue(undefined);
    try {
      const definition: unknown = model ?? JSON.parse(draft.definition);
      const next = simulateModbusServer(
        draft.transport,
        requestSample(draft.request),
        definition,
        draft.routing,
      );
      setModel(next.model);
      setResult(next);
    } catch (error) {
      if (error instanceof ProtocolFieldError) setIssue(error.path);
      else if (error instanceof SyntaxError) setIssue("model.json");
      else throw error;
    }
  }

  function reviewLive() {
    if (!access?.available || live.busy || stop.busy || !validSettings) return;
    setIssue(undefined);
    live.clearError();
    stop.clearError();
    try {
      const definition: unknown = model ?? JSON.parse(draft.definition);
      const parsed = parseModbusServerModel(definition);
      if (
        draft.transport !== "tcp" &&
        (parsed.unitId < 1 || parsed.unitId > 247)
      ) {
        setIssue("model.unitId");
        modelEditor.current?.focus();
        return;
      }
      setReview(parsed);
    } catch (error) {
      if (error instanceof ProtocolFieldError) setIssue(error.path);
      else if (error instanceof SyntaxError) setIssue("model.json");
      else throw error;
      modelEditor.current?.focus();
    }
  }

  function startLive() {
    if (
      !access?.available ||
      !review ||
      live.busy ||
      stop.busy ||
      !validSettings
    )
      return;
    setReview(undefined);
    setPhase("submitting");
    setLiveReport(undefined);
    setResult(undefined);
    setStopRequested(false);
    setCancelled(false);
    const { target } = access;
    void live.run(async (signal, current) => {
      try {
        const input = {
          actionId: modbusSlaveAction,
          target,
          params: {
            transport: draft.transport,
            ...(draft.transport === "tcp" && { unitRouting: draft.routing }),
            model: review,
            startEventSeq: access.startEventSeq,
            durationMs: duration,
            requestLimit,
            replyDelayMs: replyDelay,
          },
          executionMode: "independent" as const,
        };
        checking.current = true;
        try {
          await access.requireAllowed(input, current);
        } finally {
          checking.current = false;
        }
        if (current.aborted) return;
        const accepted = await access.invoke(input, signal);
        signal.throwIfAborted();
        if (
          accepted.actionId !== modbusSlaveAction ||
          !matchesSessionOperation(accepted, target)
        )
          throw new ContractValidationError(
            "Modbus slave admission belongs to another session",
          );
        if (!current.aborted) {
          setPhase("running");
          setRunning(accepted);
        }
        let completed: Operation;
        try {
          completed = await access.waitForOperation(accepted, signal);
        } catch (reason) {
          if (
            !isRecord(reason) ||
            reason.operationState !== "cancelled" ||
            reason.operationId !== accepted.operationId ||
            reason.executionHostId !== target.hostId
          )
            throw reason;
          current.throwIfAborted();
          setCancelled(true);
          return;
        }
        current.throwIfAborted();
        setRunning(undefined);
        setPhase("reading");
        stop.invalidate();
        stop.clearError();
        const ref =
          completed.result?.kind === "reference"
            ? completed.result.value.resultRef
            : undefined;
        if (
          completed.state !== "succeeded" ||
          completed.actionId !== modbusSlaveAction ||
          completed.operationId !== accepted.operationId ||
          !matchesSessionOperation(completed, target) ||
          ref?.hostId !== target.hostId ||
          ref.kind !== "plugin_result" ||
          ref.id !== completed.operationId
        )
          throw new ContractValidationError(
            "Modbus slave result belongs to another operation",
          );
        const bytes = await readVerifiedFile(ref, access.readFile, current);
        const content: unknown = JSON.parse(
          new TextDecoder("utf-8", { fatal: true }).decode(bytes),
        );
        const report = parseModbusSlaveReport(content, target);
        current.throwIfAborted();
        setModel(report.model);
        setLiveReport(report);
        access.onReport?.({
          discarded: report.discarded,
          checksumFailures: report.checksumFailures,
          pendingFrame: report.pendingFrame,
        });
      } finally {
        if (!signal.aborted) {
          stop.invalidate();
          stop.clearError();
          setRunning(undefined);
          setStopRequested(false);
        }
      }
    });
  }

  function stopLive() {
    const cancel = access?.cancel;
    if (!running || !cancel || stopRequested || stop.busy) return;
    trigger.current?.focus({ preventScroll: true });
    void stop.run(async (_, current) => {
      await cancel(running, current);
      current.throwIfAborted();
      setStopRequested(true);
    });
  }

  const validTime =
    Number.isInteger(duration) && duration >= 100 && duration <= 120_000;
  const validLimit =
    Number.isInteger(requestLimit) && requestLimit >= 1 && requestLimit <= 64;
  const validDelay =
    Number.isInteger(replyDelay) && replyDelay >= 0 && replyDelay <= 2000;

  const validSettings = validTime && validLimit && validDelay;
  const direct = draft.transport === "tcp" && draft.routing === "direct";
  return (
    <details
      onToggle={(event) => {
        if (!event.currentTarget.open) setReview(undefined);
      }}
      data-protocol-tool="server"
      open={initiallyExpanded}
      className="space-y-3 rounded-md border border-border bg-card px-3 py-2"
    >
      <summary className="cursor-pointer text-sm font-medium">
        {t("workbench.modbusServer.title")}
      </summary>
      <form className="space-y-3" onSubmit={submit}>
        <fieldset className="space-y-3" disabled={live.busy}>
          <div className="flex flex-wrap gap-3">
            <label className="grid gap-1.5 text-sm" htmlFor={id + "-transport"}>
              {t("workbench.modbus.transport")}
              <OptionsSelect<ModbusTransport>
                id={id + "-transport"}
                value={draft.transport}
                options={[
                  { value: "rtu", label: "RTU" },
                  { value: "ascii", label: "ASCII" },
                  { value: "tcp", label: "TCP" },
                ]}
                onValueChange={(transport) => change({ transport })}
              />
            </label>
            {draft.transport === "tcp" ? (
              <label className="grid gap-1.5 text-sm" htmlFor={id + "-routing"}>
                {t("workbench.modbus.routing")}
                <OptionsSelect<ModbusUnitRouting>
                  id={id + "-routing"}
                  value={draft.routing}
                  options={[
                    { value: "gateway", label: t("workbench.modbus.gateway") },
                    { value: "direct", label: t("workbench.modbus.direct") },
                  ]}
                  onValueChange={(routing) => change({ routing })}
                />
              </label>
            ) : null}
          </div>
          <label className="grid gap-1.5 text-sm" htmlFor={id + "-model"}>
            {t("workbench.modbusServer.model")}
            <Textarea
              ref={modelEditor}
              id={id + "-model"}
              value={draft.definition}
              maxLength={modbusServerLimits.definition}
              className="min-h-24 font-mono text-xs"
              spellCheck={false}
              aria-invalid={issue?.startsWith("model") ?? false}
              aria-describedby={
                id + (issue?.startsWith("model") ? "-error" : "-help")
              }
              onChange={(event) =>
                change({ definition: event.currentTarget.value })
              }
            />
          </label>
          <label className="grid gap-1.5 text-sm" htmlFor={id + "-request"}>
            {t("workbench.modbus.requestFrame")}
            <Textarea
              ref={requestEditor}
              id={id + "-request"}
              value={draft.request}
              maxLength={modbusFrameLimits.ascii * 3}
              className="min-h-16 font-mono text-xs"
              spellCheck={false}
              aria-invalid={issue?.startsWith("request") ?? false}
              aria-describedby={
                id + (issue?.startsWith("request") ? "-error" : "-help")
              }
              onChange={(event) =>
                change({ request: event.currentTarget.value })
              }
            />
          </label>
          <p id={id + "-help"} className="text-xs text-muted-foreground">
            {t("workbench.modbusServer.help")}
          </p>
          {issue ? (
            <p
              id={id + "-error"}
              className="text-sm text-destructive"
              role="alert"
            >
              {issue === "model.unitId" && draft.transport !== "tcp"
                ? t("workbench.modbusServer.serialUnit")
                : t("workbench.modbusServer.invalid", { path: issue })}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button
              type="submit"
              variant="outline"
              onKeyDown={guardControlActivation}
              disabled={!draft.request.trim() || !draft.definition.trim()}
            >
              {t("workbench.modbusServer.run")}
            </Button>
            <ProtocolDraftButton
              label={t("workbench.modbusServer.example")}
              affected={[
                changedDraft(
                  t("workbench.modbusServer.model"),
                  draft.definition,
                  exampleDefinition,
                ),
                changedDraft(
                  t("workbench.modbus.requestFrame"),
                  draft.request,
                  sample,
                ),
                !!model &&
                  changesExample &&
                  t("workbench.modbusServer.current"),
              ]}
              onApply={() => {
                if (changesExample)
                  change({ definition: exampleDefinition, request: sample });
              }}
            />
            {model && (
              <ProtocolDraftButton
                label={t("workbench.modbusServer.reset")}
                destination={modelEditor}
                affected={[t("workbench.modbusServer.current")]}
                onApply={() => {
                  setModel(undefined);
                  change({});
                }}
              />
            )}
          </div>
        </fieldset>
      </form>
      {access ? (
        <section
          className="space-y-2 border-t pt-3 text-sm wrap-anywhere"
          aria-label={t("workbench.modbusServer.live.title")}
        >
          <h3 className="font-medium">
            {t("workbench.modbusServer.live.title")} ·{" "}
            {access.sourceName ?? access.target.sessionId ?? access.target.id}
          </h3>
          {access.available ? (
            <>
              <fieldset
                className="workbench-form-grid [&>label]:content-end"
                disabled={live.busy}
              >
                <label className="grid gap-1 text-sm">
                  {t("workbench.modbusServer.live.duration")}
                  <Input
                    type="number"
                    min={100}
                    aria-invalid={!validTime || undefined}
                    aria-describedby={!validTime ? id + "-limits" : undefined}
                    max={120000}
                    value={Number.isNaN(duration) ? "" : duration}
                    onChange={(event) =>
                      setDuration(event.currentTarget.valueAsNumber)
                    }
                  />
                </label>
                <label className="grid gap-1 text-sm">
                  {t("workbench.modbusServer.live.limit")}
                  <Input
                    type="number"
                    min={1}
                    aria-invalid={!validLimit || undefined}
                    aria-describedby={!validLimit ? id + "-limits" : undefined}
                    max={64}
                    value={Number.isNaN(requestLimit) ? "" : requestLimit}
                    onChange={(event) =>
                      setRequestLimit(event.currentTarget.valueAsNumber)
                    }
                  />
                </label>
                <label className="grid gap-1 text-sm">
                  {t("workbench.modbusServer.live.delay")}
                  <Input
                    type="number"
                    min={0}
                    aria-invalid={!validDelay || undefined}
                    aria-describedby={!validDelay ? id + "-limits" : undefined}
                    max={2000}
                    value={Number.isNaN(replyDelay) ? "" : replyDelay}
                    onChange={(event) =>
                      setReplyDelay(event.currentTarget.valueAsNumber)
                    }
                  />
                </label>
              </fieldset>
              {!validSettings && (
                <p
                  id={id + "-limits"}
                  role="status"
                  className="text-destructive"
                >
                  {t("workbench.modbusServer.live.limits")}
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  aria-haspopup="dialog"
                  ref={trigger}
                  onKeyDown={guardControlActivation}
                  onClick={reviewLive}
                  aria-disabled={live.busy || stop.busy || undefined}
                  disabled={!draft.definition.trim() || !validSettings}
                >
                  {t("workbench.modbusServer.live.start")}
                </Button>
                {access.cancel && running ? (
                  <Button
                    type="button"
                    variant="outline"
                    onKeyDown={guardControlActivation}
                    onClick={stopLive}
                    aria-disabled={stop.busy || stopRequested || undefined}
                  >
                    {t("workbench.modbusServer.live.stop")}
                  </Button>
                ) : null}
              </div>
            </>
          ) : (
            <p className="text-sm">
              {t("workbench.modbusServer.live.unavailable")}
            </p>
          )}
          {review && access.available && (
            <ModbusWriteReview
              title={t("workbench.modbusServer.live.review")}
              confirmLabel={t("workbench.modbusServer.live.confirm")}
              trigger={trigger}
              transport={draft.transport}
              routing={draft.routing}
              access={access}
              unit={review.unitId}
              onCancel={() => setReview(undefined)}
              onConfirm={startLive}
            >
              <dt>{t("workbench.modbusServer.live.scope")}</dt>
              <dd className="font-medium">
                {direct
                  ? t("workbench.modbusServer.live.allUnits")
                  : draft.transport === "tcp"
                    ? t("workbench.modbusServer.live.onlyUnit", {
                        unit: review.unitId,
                      })
                    : t("workbench.modbusServer.live.serial", {
                        unit: review.unitId,
                      })}
              </dd>
              <dt>{t("workbench.modbusServer.live.model")}</dt>
              <dd>
                {model
                  ? t("workbench.modbusServer.current")
                  : t("workbench.modbusServer.model")}
              </dd>
              <dt>{t("workbench.modbusServer.live.duration")}</dt>
              <dd>{duration}</dd>
              <dt>{t("workbench.modbusServer.live.limit")}</dt>
              <dd>{requestLimit}</dd>
              <dt>{t("workbench.modbusServer.live.delay")}</dt>
              <dd>{replyDelay}</dd>
              <dt>{t("workbench.modbusServer.live.behavior")}</dt>
              <dd>{t("workbench.modbusServer.live.independent")}</dd>
            </ModbusWriteReview>
          )}
          {live.busy ? (
            <p role="status">
              {t(
                running && stopRequested
                  ? "workbench.modbusServer.live.stopping"
                  : running && stop.busy
                    ? "workbench.modbusServer.live.requestingStop"
                    : `workbench.modbusServer.live.${phase}`,
              )}
            </p>
          ) : null}
          {cancelled ? (
            <p role="status">{t("workbench.modbusServer.live.cancelled")}</p>
          ) : null}
          {live.error || (running && stop.error) ? (
            <p role="alert" className="text-destructive">
              {live.error ?? stop.error}
            </p>
          ) : null}
          {liveReport ? (
            <>
              <p role="status">
                {t(`workbench.modbusServer.live.reason.${liveReport.reason}`)} ·{" "}
                {liveReport.processed.length}
              </p>
              <p className="text-xs tabular-nums">
                {slaveDiscardText(t, liveReport)}
              </p>
              <ol className="space-y-1 text-xs">
                {liveReport.processed.map((frame) => (
                  <li key={String(frame.byteStart)}>
                    {t(`workbench.modbusServer.live.frame.${frame.status}`)}
                    {frame.checksum && ` (${frame.checksum})`}{" "}
                    <code>
                      #{String(frame.eventStart)}..{String(frame.eventEnd)} · [
                      {String(frame.byteStart)}, {String(frame.byteEnd)})
                    </code>
                    {frame.confirmed !== undefined
                      ? ` · ${t(frame.confirmed ? "workbench.modbusServer.live.txConfirmed" : "workbench.modbusServer.live.txUnknown")}`
                      : null}
                  </li>
                ))}
              </ol>
            </>
          ) : null}
        </section>
      ) : live.busy ? (
        <p role="status">{t("workbench.modbusServer.live.previous")}</p>
      ) : null}
      {result ? (
        <div className="space-y-2">
          <p role="status" className="text-sm">
            {result.status === "exception"
              ? t("workbench.modbusServer.exception", {
                  code: result.exceptionCode,
                })
              : result.status === "discarded"
                ? t("workbench.modbusServer.discarded", { path: result.path })
                : t(`workbench.modbusServer.result.${result.status}`)}
          </p>
          {"responseBytes" in result ? (
            <output
              aria-label={t("workbench.modbus.responseFrame")}
              className="block wrap-anywhere rounded-md border p-2 font-mono text-xs"
            >
              {formatHex(result.responseBytes)}
            </output>
          ) : null}
        </div>
      ) : null}
      {model ? (
        <details>
          <summary className="cursor-pointer text-sm font-medium">
            {t("workbench.modbusServer.current")}
          </summary>
          <pre
            tabIndex={0}
            aria-label={t("workbench.modbusServer.current")}
            className="mt-2 max-h-52 overflow-auto rounded-md border p-2 text-xs"
          >
            {JSON.stringify(model, null, 2)}
          </pre>
        </details>
      ) : null}
    </details>
  );
}
