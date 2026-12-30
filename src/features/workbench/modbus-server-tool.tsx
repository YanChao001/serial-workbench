import {
  FileCode2,
  FlaskConical,
  RotateCcw,
  Braces,
  SlidersHorizontal,
} from "lucide-react";
import { ModbusPanel, ModbusPopup } from "./modbus-panel";
import {
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import definition from "../../../resources/examples/workbench/modbus-server.json";
import {
  formatHex,
  parseHex,
  HexInputError,
} from "@serial-workbench/host-client";
import {
  ContractValidationError,
  type Operation,
} from "@serial-workbench/contracts";
import { matchesSessionOperation } from "@/lib/host-target";
import { OptionsSelect } from "@/components/options-select";
import { guardControlActivation } from "@/commands/guard-action-enter";
import { Button } from "@/components/ui/button";
import { CodeBlock } from "@/components/code-block";
import { ModbusServerTable } from "./modbus-server-table";
import { NumericDraftInput } from "./numeric-draft-input";
import { Textarea } from "@/components/ui/textarea";
import { JsonTextarea } from "./json-textarea";
import { useI18n } from "@/providers/i18n";
import { useUnsavedWork } from "@/providers/unsaved-work";
import { changedDraft, ProtocolDraftButton } from "./protocol-draft-button";
import { useBeforeWorkbenchLeave } from "./workbench-dialog-exit";
import {
  draftCompositionEvents,
  focusDraftIssue,
  keepComposition,
  useDraftInput,
  useDraftPreedit,
} from "./use-draft-input";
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

type SimulatorIssue = { field: "model" | "request" } & (
  { path: string } | { textLimit: number }
);

export default function ModbusServerTool({
  access,
  initiallyExpanded,
}: {
  access?: ModbusSlaveAccess;
  initiallyExpanded?: boolean;
}) {
  const { t } = useI18n();
  const id = useId();
  const rebuild = useRef<HTMLButtonElement>(null);
  const [draft, setDraft] = useState(initial);
  const [model, setModel] = useState<Model>();
  const [result, setResult] = useState<Result>();
  const [issue, setIssue] = useState<SimulatorIssue>();
  const [popup, setPopup] = useState<"settings" | "model" | "simulate">();
  const advanced = popup === "model";
  const simulate = popup === "simulate";
  const currentModelText = useMemo(
    () => (advanced && model ? JSON.stringify(model, null, 2) : undefined),
    [advanced, model],
  );
  const modelDraft = useDraftPreedit(draft.definition, (definition) =>
    change({ definition }),
  );
  const requestDraft = useDraftPreedit(draft.request, (request) =>
    change({ request }),
  );
  const composing = modelDraft.composing || requestDraft.composing;
  if (!advanced && modelDraft.composing) modelDraft.reset();
  if (!simulate && requestDraft.composing) requestDraft.reset();
  function toggle(kind: NonNullable<typeof popup>) {
    return (open: boolean) =>
      setPopup((previous) =>
        open ? kind : previous === kind ? undefined : previous,
      );
  }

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
    setPopup(undefined);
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
    dirty: composing || draft.definition !== "" || draft.request !== "",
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

  const modelEditor = useDraftInput(advanced);
  const requestEditor = useDraftInput(simulate);
  function focusModel() {
    const overflow = issue?.field === "model" && "textLimit" in issue;
    focusDraftIssue(
      modelEditor.current,
      overflow
        ? { start: issue.textLimit, end: draft.definition.length }
        : undefined,
    );
  }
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

  function rejectOverflow(field: SimulatorIssue["field"]) {
    const modelField = field === "model";
    const value = modelField ? draft.definition : draft.request;
    const textLimit = modelField
      ? modbusServerLimits.definition
      : modbusFrameLimits.ascii * 3;
    if (value.length <= textLimit) return false;
    setIssue({ field, textLimit });
    if (modelField) setPopup("model");
    focusDraftIssue(modelField ? modelEditor.current : requestEditor.current, {
      start: textLimit,
      end: value.length,
    });
    return true;
  }
  function reportError(error: unknown) {
    if (!(error instanceof HexInputError)) setPopup("model");
    if (error instanceof HexInputError) {
      setIssue({ field: "request", path: "request.hex" });
      focusDraftIssue(requestEditor.current, error);
      return;
    }
    if (error instanceof ProtocolFieldError)
      setIssue({ field: "model", path: error.path });
    else if (error instanceof SyntaxError)
      setIssue({ field: "model", path: "model.json" });
    else throw error;
    modelEditor.current?.focus();
  }
  function describe(problem: SimulatorIssue) {
    if ("textLimit" in problem)
      return t("workbench.escape.textLimit", { textLimit: problem.textLimit });
    if (problem.field === "request") return t("workbench.escape.hex");
    if (problem.path === "model.unitId" && draft.transport !== "tcp")
      return t("workbench.modbusServer.serialUnit");
    return t("workbench.modbusServer.invalid", { path: problem.path });
  }
  const feedback = issue ? (
    <p
      id={id + "-error"}
      role="alert"
      className="text-sm text-destructive wrap-anywhere"
    >
      {describe(issue)}
    </p>
  ) : null;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (composing || live.busy) return;
    live.clearError();
    stop.clearError();
    setResult(undefined);
    setLiveReport(undefined);
    setCancelled(false);
    setIssue(undefined);
    if (rejectOverflow("model") || rejectOverflow("request")) return;
    try {
      const definition: unknown = model ?? JSON.parse(draft.definition);
      const next = simulateModbusServer(
        draft.transport,
        parseHex(draft.request),
        definition,
        draft.routing,
      );
      setModel(next.model);
      setResult(next);
    } catch (error) {
      reportError(error);
    }
  }

  function reviewLive() {
    if (
      composing ||
      !access?.available ||
      live.busy ||
      stop.busy ||
      !validSettings
    )
      return;
    setIssue(undefined);
    live.clearError();
    stop.clearError();
    if (rejectOverflow("model")) return;
    try {
      const definition: unknown = model ?? JSON.parse(draft.definition);
      const parsed = parseModbusServerModel(definition);
      if (
        draft.transport !== "tcp" &&
        (parsed.unitId < 1 || parsed.unitId > 247)
      ) {
        setIssue({ field: "model", path: "model.unitId" });
        setPopup("model");
        modelEditor.current?.focus();
        return;
      }
      setReview(parsed);
    } catch (error) {
      reportError(error);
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
  const settingsError = !validSettings && (
    <p id={id + "-limits"} role="status" className="text-destructive">
      {t("workbench.modbusServer.live.limits")}
    </p>
  );
  const direct = draft.transport === "tcp" && draft.routing === "direct";
  return (
    <ModbusPanel
      tool="server"
      composing={composing}
      title={t("workbench.modbusServer.title")}
      initiallyExpanded={initiallyExpanded}
      collapse={() => {
        setReview(undefined);
        setPopup(undefined);
      }}
      controls={
        <>
          <ModbusPopup
            label={t("workbench.modbusServer.options")}
            icon={<SlidersHorizontal aria-hidden="true" />}
            open={popup === "settings"}
            onOpenChange={toggle("settings")}
            align="start"
          >
            <fieldset disabled={live.busy} className="modbus-options">
              <label
                className="grid gap-1.5 text-sm"
                htmlFor={id + "-transport"}
              >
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
                <label
                  className="grid gap-1.5 text-sm"
                  htmlFor={id + "-routing"}
                >
                  {t("workbench.modbus.routing")}
                  <OptionsSelect<ModbusUnitRouting>
                    id={id + "-routing"}
                    value={draft.routing}
                    options={[
                      {
                        value: "gateway",
                        label: t("workbench.modbus.gateway"),
                      },
                      {
                        value: "direct",
                        label: t("workbench.modbus.direct"),
                      },
                    ]}
                    onValueChange={(routing) => change({ routing })}
                  />
                </label>
              ) : null}
              {access?.available && (
                <>
                  <label className="grid gap-1 text-sm">
                    {t("workbench.modbusServer.live.duration")}
                    <NumericDraftInput
                      min={100}
                      aria-invalid={!validTime || undefined}
                      aria-describedby={!validTime ? id + "-limits" : undefined}
                      max={120000}
                      value={Number.isNaN(duration) ? "" : String(duration)}
                      onValueChange={(value) =>
                        setDuration(value === "" ? Number.NaN : Number(value))
                      }
                    />
                  </label>
                  <label className="grid gap-1 text-sm">
                    {t("workbench.modbusServer.live.limit")}
                    <NumericDraftInput
                      min={1}
                      aria-invalid={!validLimit || undefined}
                      aria-describedby={
                        !validLimit ? id + "-limits" : undefined
                      }
                      max={64}
                      value={
                        Number.isNaN(requestLimit) ? "" : String(requestLimit)
                      }
                      onValueChange={(value) =>
                        setRequestLimit(
                          value === "" ? Number.NaN : Number(value),
                        )
                      }
                    />
                  </label>
                  <label className="grid gap-1 text-sm">
                    {t("workbench.modbusServer.live.delay")}
                    <NumericDraftInput
                      min={0}
                      aria-invalid={!validDelay || undefined}
                      aria-describedby={
                        !validDelay ? id + "-limits" : undefined
                      }
                      max={2000}
                      value={Number.isNaN(replyDelay) ? "" : String(replyDelay)}
                      onValueChange={(value) =>
                        setReplyDelay(value === "" ? Number.NaN : Number(value))
                      }
                    />
                  </label>
                </>
              )}
            </fieldset>
            {settingsError}
          </ModbusPopup>
          <span className="modbus-target">
            {draft.transport.toUpperCase()}
            {draft.transport === "tcp" && (
              <>
                {" "}
                ·{" "}
                {t(
                  draft.routing === "gateway"
                    ? "workbench.modbus.gateway"
                    : "workbench.modbus.direct",
                )}
              </>
            )}
          </span>
        </>
      }
      actions={
        <fieldset disabled={live.busy} className="flex items-center gap-1">
          <ModbusPopup
            label={t("workbench.modbusServer.local")}
            icon={<FlaskConical aria-hidden="true" />}
            open={simulate}
            composing={requestDraft.composing}
            onOpenChange={toggle("simulate")}
          >
            <form onSubmit={submit} className="min-w-0 space-y-2">
              <label className="grid gap-1.5 text-sm" htmlFor={id + "-request"}>
                {t("workbench.modbus.requestFrame")}
                <Textarea
                  ref={requestEditor}
                  id={id + "-request"}
                  disabled={live.busy}
                  value={requestDraft.input.value}
                  {...draftCompositionEvents(
                    requestDraft.composing,
                    requestDraft.input.onCompositionChange,
                  )}
                  className="h-14 min-h-12 resize-y font-mono text-xs"
                  spellCheck={false}
                  aria-invalid={issue?.field === "request"}
                  aria-describedby={
                    id + (issue?.field === "request" ? "-error" : "-help")
                  }
                  onChange={requestDraft.input.onChange}
                />
              </label>
              {issue?.field === "request" && feedback}
              <p id={id + "-help"} className="text-xs text-muted-foreground">
                {t("workbench.modbusServer.help")}
              </p>
              <Button
                type="submit"
                size="sm"
                onKeyDown={guardControlActivation}
                {...(composing && keepComposition)}
                disabled={
                  live.busy ||
                  composing ||
                  !draft.request.trim() ||
                  !draft.definition.trim()
                }
              >
                {t("workbench.modbusServer.run")}
              </Button>
            </form>
            {result ? (
              <div className="space-y-2">
                <p role="status" className="text-sm">
                  {result.status === "exception"
                    ? t("workbench.modbusServer.exception", {
                        code: result.exceptionCode,
                      })
                    : result.status === "discarded"
                      ? t("workbench.modbusServer.discarded", {
                          path: result.path,
                        })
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
          </ModbusPopup>
          <ModbusPopup
            label={t("workbench.modbusServer.advanced")}
            icon={<Braces aria-hidden="true" />}
            open={advanced}
            composing={modelDraft.composing}
            onOpenChange={toggle("model")}
            onOpen={focusModel}
          >
            <div className="grid min-w-0 gap-1.5 text-sm">
              <label htmlFor={id + "-model"}>
                {t("workbench.modbusServer.model")}
              </label>
              <JsonTextarea
                ref={modelEditor}
                id={id + "-model"}
                disabled={live.busy}
                {...modelDraft.input}
                className="h-56 min-h-16 resize-y"
                aria-invalid={issue?.field === "model"}
                aria-describedby={
                  issue?.field === "model" ? id + "-error" : undefined
                }
              />
            </div>
            {issue?.field === "model" && feedback}
            {currentModelText ? (
              <details className="modbus-current-model">
                <summary className="text-sm font-medium">
                  {t("workbench.modbusServer.current")}
                </summary>
                <CodeBlock
                  language="json"
                  code={currentModelText}
                  aria-label={t("workbench.modbusServer.current")}
                  className="mt-1 overflow-auto rounded-md border px-3 py-2 text-xs"
                />
              </details>
            ) : null}
          </ModbusPopup>
          <ProtocolDraftButton
            icon={<FileCode2 aria-hidden="true" />}
            label={t("workbench.modbusServer.example")}
            affected={[
              changedDraft(
                t("workbench.modbusServer.map"),
                draft.definition,
                exampleDefinition,
              ),
              changedDraft(
                t("workbench.modbus.requestFrame"),
                draft.request,
                sample,
              ),
              !!model && changesExample && t("workbench.modbusServer.current"),
            ]}
            onApply={() => {
              if (changesExample)
                change({
                  definition: exampleDefinition,
                  request: sample,
                });
            }}
          />
          {model && (
            <ProtocolDraftButton
              icon={<RotateCcw aria-hidden="true" />}
              label={t("workbench.modbusServer.reset")}
              destination={rebuild}
              affected={[t("workbench.modbusServer.current")]}
              onApply={() => {
                setModel(undefined);
                change({});
              }}
            />
          )}
        </fieldset>
      }
    >
      <div className="modbus-server-body">
        <ModbusServerTable
          rebuild={rebuild}
          definition={draft.definition}
          current={model}
          disabled={live.busy}
          onDefinition={(definition) => change({ definition })}
        />
        {access ? (
          <section
            className="modbus-live space-y-2 text-sm wrap-anywhere"
            aria-label={t("workbench.modbusServer.live.title")}
          >
            <h3 className="font-medium">
              {t("workbench.modbusServer.live.title")} ·{" "}
              {access.sourceName ?? access.target.sessionId ?? access.target.id}
            </h3>
            {access.available ? (
              <>
                {popup !== "settings" && settingsError}
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    aria-haspopup="dialog"
                    ref={trigger}
                    onKeyDown={guardControlActivation}
                    onClick={reviewLive}
                    aria-disabled={live.busy || stop.busy || undefined}
                    {...(composing && keepComposition)}
                    disabled={
                      composing || !draft.definition.trim() || !validSettings
                    }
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
                    : t("workbench.modbusServer.initialValues")}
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
                  {t(`workbench.modbusServer.live.reason.${liveReport.reason}`)}{" "}
                  · {liveReport.processed.length}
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
                        #{String(frame.eventStart)}..{String(frame.eventEnd)} ·
                        [{String(frame.byteStart)}, {String(frame.byteEnd)})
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
      </div>
    </ModbusPanel>
  );
}
