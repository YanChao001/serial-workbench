import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, X } from "lucide-react";
import {
  ContractValidationError,
  type OperationSummary,
  type SerialConfiguration,
  type SessionSnapshot,
  type Target,
} from "@serial-workbench/contracts";
import { parseHex } from "@serial-workbench/host-client";
import { guardControlActivation } from "@/commands/guard-action-enter";
import { bytesToBase64 } from "@/lib/base64";
import { isOperationActive } from "@/lib/operation-state";
import { OptionsSelect } from "@/components/options-select";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { nativeErrorText } from "@/lib/native-error";
import { requestOperationCancel } from "@/lib/operation-cancel";
import { rpcJsonObject } from "@/lib/rpc-json";
import type { HostContextValue } from "@/providers/host-context";
import { useI18n } from "@/providers/i18n";
import { useUnsavedWork } from "@/providers/unsaved-work";
import {
  builtinConnectionSequenceAction,
  compileConnectionSequence,
  connectionSequenceMaximumSteps,
  type ConnectionSequenceStep,
} from "../../../packages/plugin-sdk/examples/reference-automation/connection-sequence-model";
import {
  readConnectionSequenceResult,
  type ConnectionSequenceResult,
} from "./connection-sequence-result";
import { formatSerialLine } from "./serial-configuration";
import { operationText } from "./operation-text";
import { useToolAction } from "./transfer-capture-actions";

const receiptKinds = new Map<string, "open" | "line" | "send">([
  ["device.open", "open"],
  ["session.control", "line"],
  ["session.tx", "send"],
] as const);
const kinds = ["line", "delay", "send", "ready"] as const;
type Kind = (typeof kinds)[number];
type StepDraft = { key: number } & (
  | { kind: "line"; line: "dtr" | "rts"; value: boolean }
  | { kind: "delay"; milliseconds: string }
  | { kind: "send"; hex: string }
  | { kind: "ready"; hex: string; timeoutMs: string }
);
type Draft = { beforeOpenMs: string; steps: StepDraft[] };
const emptyDraft: Draft = { beforeOpenMs: "0", steps: [] };

function newStep(key: number, kind: Kind): StepDraft {
  switch (kind) {
    case "line":
      return { key, kind, line: "dtr", value: false };
    case "delay":
      return { key, kind, milliseconds: "250" };
    case "send":
      return { key, kind, hex: "" };
    case "ready":
      return { key, kind, hex: "", timeoutMs: "1000" };
  }
}

function integer(value: string): number {
  return /^(0|[1-9]\d*)$/.test(value) ? Number(value) : Number.NaN;
}

function stepInput(step: StepDraft): ConnectionSequenceStep {
  switch (step.kind) {
    case "line":
      return { kind: "line", line: step.line, value: step.value };
    case "delay":
      return { kind: "delay", milliseconds: integer(step.milliseconds) };
    case "send":
    case "ready": {
      const bytes = parseHex(step.hex);
      if (bytes.length > 256) throw new Error("Connection frame is too long");
      const bytesBase64 = bytesToBase64(bytes);
      return step.kind === "send"
        ? { kind: "send", bytesBase64 }
        : { kind: "ready", bytesBase64, timeoutMs: integer(step.timeoutMs) };
    }
  }
}

// 步骤 key 仅用于编辑和移焦，不属于用户输入。
function draftContent(draft: Draft) {
  return JSON.stringify(draft, (name, value: unknown) =>
    name === "key" ? undefined : value,
  );
}

type InvalidField =
  "line" | "milliseconds" | "hex" | "timeoutMs" | "beforeOpenMs";

function draftPlan(draft: Draft, configuration: SerialConfiguration) {
  let row: number | undefined;
  try {
    const steps = draft.steps.map((step, index) => {
      row = index;
      return stepInput(step);
    });
    row = undefined;
    return {
      definition: compileConnectionSequence(
        { version: 1, beforeOpenMs: integer(draft.beforeOpenMs), steps },
        configuration.flowControl,
      ),
    };
  } catch (error) {
    // HEX 解析可能先于编译失败。其余错误按编译器路径定位，不另设一套放行规则。
    const path = error instanceof Error ? error.message : "";
    const match = /steps\[(\d+)\]/.exec(path);
    if (match) row = Number(match[1]);
    if (row !== undefined) {
      const step = draft.steps[row];
      if (!step) return { invalid: true };
      if (step.kind === "line")
        return { row, field: "line" as const, line: step.line };
      const field: InvalidField =
        step.kind === "delay"
          ? "milliseconds"
          : path.endsWith(".timeoutMs")
            ? "timeoutMs"
            : "hex";
      return { row, field };
    }
    if (path.endsWith("beforeOpenMs"))
      return { field: "beforeOpenMs" as const };
    if (!path.endsWith(" at steps")) return { invalid: true };
    if (!draft.steps.length) return { empty: true };
    const total = draft.steps.reduce(
      (sum, step) =>
        sum +
        (step.kind === "delay"
          ? integer(step.milliseconds)
          : step.kind === "ready"
            ? integer(step.timeoutMs)
            : 0),
      0,
    );
    return { total };
  }
}

export type ConnectionSequenceDevice = {
  hostId: string;
  deviceId: string;
  systemName: string;
};

// 跳转等待和提示只属于当前打开结果。切换结果时停止等待，序列仍由 Host 结算。
function InspectSessionButton({
  onInspect,
}: {
  onInspect: (signal: AbortSignal) => Promise<void>;
}) {
  const { t } = useI18n();
  const inspect = useToolAction((error) => nativeErrorText(error, t));
  return (
    <>
      {inspect.error && (
        <p role="alert" className="workbench-sequence-message text-destructive">
          {inspect.error}
        </p>
      )}

      <Button
        variant="outline"
        size="sm"
        disabled={inspect.busy}
        onClick={() => void inspect.run(onInspect)}
      >
        {t("connectionSequence.inspect")}
      </Button>
    </>
  );
}

export default function ConnectionSequenceTool({
  host,
  device,
  configuration,
  canOpen,
  revealedOperationId,
  beforeInspect,
  inspectSession,
}: {
  host: HostContextValue;
  device?: ConnectionSequenceDevice;
  configuration: SerialConfiguration;
  canOpen: boolean;
  revealedOperationId?: string;
  beforeInspect: () => Promise<boolean>;
  inspectSession?: (target: Target, snapshot?: SessionSnapshot) => void;
}) {
  const { t } = useI18n();
  const id = useId();
  const key = useRef(0);
  const focusTarget = useRef<string | undefined>(undefined);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [confirmedDraft, setConfirmedDraft] = useState<Draft>(emptyDraft);
  const [acceptedId, setAcceptedId] = useState<string>();
  const [permission, setPermission] = useState<{
    input: object;
    allowed: boolean;
  }>();
  const [report, setReport] = useState<{
    operationId: string;
    result?: ConnectionSequenceResult;
    error?: string;
  }>();
  const start = useToolAction((error) => nativeErrorText(error, t));
  const cancel = useToolAction((error) => nativeErrorText(error, t));
  const input = useMemo(
    () => draftPlan(draft, configuration),
    [draft, configuration],
  );
  useEffect(() => {
    if (!focusTarget.current) return;
    document.getElementById(focusTarget.current)?.focus();
    focusTarget.current = undefined;
  }, [draft.steps]);
  const definition = input.definition;
  const problemId = `${id}-problem`;
  function validation(field: InvalidField, row?: number) {
    if (input.field === field && input.row === row) {
      return { "aria-invalid": true, "aria-describedby": problemId };
    }
  }
  function problemText() {
    switch (input.field) {
      case "beforeOpenMs":
        return t("workbench.integerRange", { min: 0, max: 30000 });
      case "milliseconds":
      case "timeoutMs":
        return t("workbench.integerRange", { min: 1, max: 15000 });
      case "line":
        return t("connectionSequence.flowConflict", {
          line: input.line.toUpperCase(),
          flow: t(
            input.line === "dtr"
              ? "workbench.tools.dsrDtr"
              : "workbench.tools.rtsCts",
          ),
        });
      case "hex":
        return t("connectionSequence.invalidHex");
      default:
        if (input.invalid) return t("connectionSequence.invalid");
        return input.total !== undefined
          ? t("connectionSequence.totalWait", { total: input.total })
          : undefined;
    }
  }
  const problem = problemText();
  const hostId = device?.hostId;
  const deviceId = device?.deviceId;
  const check = useMemo(() => {
    if (!hostId || !deviceId || !definition || !canOpen) return;
    return {
      actionId: builtinConnectionSequenceAction,
      target: { hostId, kind: "device", id: deviceId },
      params: rpcJsonObject({ configuration, definition }),
    };
  }, [hostId, deviceId, definition, configuration, canOpen]);
  const { watchActions, readFile, connectionSequenceIntent } = host;
  useEffect(() => {
    if (!check || connectionSequenceIntent || revealedOperationId) return;
    return watchActions([check], ([result]) =>
      setPermission({
        input: check,
        allowed: result?.result?.allowed === true && !result.error,
      }),
    );
  }, [check, connectionSequenceIntent, revealedOperationId, watchActions]);

  const { operations, operationSummaries } = host.state;
  const actorId = host.connection?.attachment.actorId;
  const latest = [...operations, ...operationSummaries].reduce<
    OperationSummary | undefined
  >((current, item) => {
    if (
      item.actionId !== builtinConnectionSequenceAction ||
      item.actorId !== actorId ||
      item.target.hostId !== hostId ||
      item.target.id !== deviceId
    )
      return current;
    return !current || item.acceptedAt > current.acceptedAt ? item : current;
  }, undefined);
  const operationId = revealedOperationId ?? acceptedId ?? latest?.operationId;
  const detail = operations.find(
    (item) =>
      item.operationId === operationId &&
      item.actionId === builtinConnectionSequenceAction,
  );
  const summary = operationSummaries.find(
    (item) =>
      item.operationId === operationId &&
      item.actionId === builtinConnectionSequenceAction,
  );
  const current =
    detail && (!summary || BigInt(detail.revision) >= BigInt(summary.revision))
      ? detail
      : summary;
  const busy = start.busy || isOperationActive(current?.state);
  const completed =
    detail && current === detail && detail.state === "succeeded"
      ? detail
      : undefined;
  useEffect(() => {
    if (!completed) return;
    const controller = new AbortController();
    const { signal } = controller;
    void readConnectionSequenceResult(completed, readFile, signal).then(
      (result) => {
        if (!signal.aborted)
          setReport({ operationId: completed.operationId, result });
      },
      (error: unknown) => {
        if (!signal.aborted)
          setReport({
            operationId: completed.operationId,
            error: nativeErrorText(error, t),
          });
      },
    );
    return () => controller.abort();
  }, [completed, readFile, t]);
  const shown =
    completed && report?.operationId === completed.operationId
      ? report
      : undefined;

  const historical = revealedOperationId !== undefined;
  const resultDevice =
    current &&
    host.state.devices.find(
      (item) =>
        item.hostId === current.target.hostId &&
        item.deviceId === current.target.id,
    )?.systemName;
  const terminal = current !== undefined && !isOperationActive(current.state);
  const ownTask = current?.actorId === actorId;
  const receipts = terminal
    ? operations
        .flatMap((item) => {
          const kind = receiptKinds.get(item.actionId);
          if (
            !kind ||
            item.admission.kind !== "child" ||
            item.admission.parentOperationId !== operationId ||
            item.executionHostId !== current.executionHostId ||
            item.actorId !== current.actorId ||
            item.rootOperationId !== operationId
          )
            return [];
          return [{ item, kind, key: BigInt(item.admission.childKey) }];
        })
        .sort((a, b) => (a.key < b.key ? -1 : a.key === b.key ? 0 : 1))
    : [];
  const opened = receipts.find(
    ({ kind, item }) =>
      kind === "open" &&
      item.state === "succeeded" &&
      item.result?.kind === "opened" &&
      !item.result.value.reused,
  )?.item;
  const openedOperationId =
    shown?.result?.steps.find(
      (step) => step.kind === "open" && step.state === "succeeded",
    )?.operationId ?? opened?.operationId;
  const openedResult =
    opened?.result?.kind === "opened" ? opened.result.value : undefined;
  const session =
    shown?.result?.session ??
    (opened && openedResult
      ? {
          hostId: opened.executionHostId,
          kind: "session",
          id: openedResult.sessionId,
          sessionId: openedResult.sessionId,
          sessionEpoch: openedResult.sessionEpoch,
        }
      : undefined);

  const inspectedEpoch = session?.sessionEpoch;
  const superseded =
    inspectedEpoch !== undefined &&
    host.state.sessions.some(
      (item) =>
        item.sessionId === session?.sessionId &&
        BigInt(item.sessionEpoch) > BigInt(inspectedEpoch),
    );

  const dirty = useMemo(
    () =>
      draft !== confirmedDraft &&
      draftContent(draft) !== draftContent(confirmedDraft),
    [draft, confirmedDraft],
  );
  useUnsavedWork({
    id,
    label: t("connectionSequence.title"),
    dirty: !historical && dirty,
    retainAfterUnmount: false,
    discard: () => setDraft(confirmedDraft),
  });
  function replaceStep(next: StepDraft) {
    setDraft((current) => ({
      ...current,
      steps: current.steps.map((step) => (step.key === next.key ? next : step)),
    }));
  }
  function moveStep(from: number, to: number) {
    const steps = [...draft.steps];
    const [moving] = steps.splice(from, 1);
    if (!moving) return;
    steps.splice(to, 0, moving);
    // 可继续移动时保留方向按钮，到达边界后回到该步骤的类型选择。
    const control =
      to === 0 || to === steps.length - 1 ? "kind" : to < from ? "up" : "down";
    focusTarget.current = `${id}-${moving.key}-${control}`;
    setDraft({ ...draft, steps });
  }
  function removeStep(index: number) {
    const steps = draft.steps.filter((_, i) => i !== index);
    const next = steps[index] ?? steps[index - 1];
    focusTarget.current = next ? `${id}-${next.key}-kind` : `${id}-add`;
    setDraft({ ...draft, steps });
  }

  return (
    <section
      onKeyDownCapture={guardControlActivation}
      className="workbench-tool-form workbench-tool-form-fixed workbench-connection-sequence text-sm"
    >
      {!historical && (
        <div
          className="workbench-sequence-setup"
          role="group"
          aria-label={t("connectionSequence.device")}
        >
          <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
            <strong className="wrap-anywhere">
              {device?.systemName ?? t("connectionSequence.chooseDevice")}
            </strong>
            {device && (
              <span className="text-muted-foreground tabular-nums">
                {formatSerialLine(configuration)}
              </span>
            )}
          </div>
          <label className="flex items-center gap-2">
            {t("connectionSequence.beforeOpen")}
            <Input
              className="w-20 tabular-nums"
              {...validation("beforeOpenMs")}
              value={draft.beforeOpenMs}
              inputMode="numeric"
              disabled={busy}
              onChange={(event) =>
                setDraft({ ...draft, beforeOpenMs: event.target.value })
              }
            />
          </label>
        </div>
      )}
      <div className="workbench-tool-page grid flex-1 content-start">
        {!historical && (
          <section
            className="grid min-w-0 gap-2"
            aria-label={t("connectionSequence.afterOpen")}
          >
            <h3 className="text-sm font-medium">
              {t("connectionSequence.afterOpen")}
            </h3>
            {input.empty && (
              <p className="text-muted-foreground">
                {t("connectionSequence.empty")}
              </p>
            )}
            <ol className="grid min-w-0 gap-2">
              {draft.steps.map((step, index) => (
                <li
                  key={step.key}
                  className="grid min-w-0 gap-2 rounded-md border p-2"
                >
                  <div className="flex min-w-0 flex-wrap items-end gap-1">
                    <div className="mr-auto min-w-32 flex-1">
                      <label
                        htmlFor={`${id}-${step.key}-kind`}
                        className="mb-1 block text-sm"
                      >
                        {t("connectionSequence.step", { number: index + 1 })}
                      </label>
                      <OptionsSelect
                        id={`${id}-${step.key}-kind`}
                        value={step.kind}
                        options={kinds.map((value) => ({
                          value,
                          label: t(`connectionSequence.kind.${value}`),
                        }))}
                        disabled={busy}
                        onValueChange={(kind) =>
                          replaceStep(newStep(step.key, kind))
                        }
                      />
                    </div>
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      type="button"
                      id={`${id}-${step.key}-up`}
                      aria-label={t("connectionSequence.moveUp")}
                      disabled={busy || index === 0}
                      onClick={() => moveStep(index, index - 1)}
                    >
                      <ArrowUp aria-hidden="true" />
                    </Button>
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      type="button"
                      id={`${id}-${step.key}-down`}
                      aria-label={t("connectionSequence.moveDown")}
                      disabled={busy || index === draft.steps.length - 1}
                      onClick={() => moveStep(index, index + 1)}
                    >
                      <ArrowDown aria-hidden="true" />
                    </Button>
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      type="button"
                      aria-label={t("connectionSequence.remove")}
                      disabled={busy}
                      onClick={() => removeStep(index)}
                    >
                      <X aria-hidden="true" />
                    </Button>
                  </div>
                  <div
                    className="workbench-sequence-step-fields"
                    data-step-kind={step.kind}
                  >
                    {step.kind === "line" && (
                      <>
                        <div>
                          <label
                            htmlFor={`${id}-${step.key}-line`}
                            className="mb-1 block text-sm"
                          >
                            {t("connectionSequence.line")}
                          </label>
                          <OptionsSelect
                            id={`${id}-${step.key}-line`}
                            {...validation("line", index)}
                            value={step.line}
                            options={[
                              { value: "dtr", label: "DTR" },
                              { value: "rts", label: "RTS" },
                            ]}
                            disabled={busy}
                            onValueChange={(line) =>
                              replaceStep({ ...step, line })
                            }
                          />
                        </div>
                        <div>
                          <label
                            htmlFor={`${id}-${step.key}-level`}
                            className="mb-1 block text-sm"
                          >
                            {t("connectionSequence.level")}
                          </label>
                          <OptionsSelect
                            id={`${id}-${step.key}-level`}
                            value={step.value ? "high" : "low"}
                            options={[
                              {
                                value: "low",
                                label: t("connectionSequence.low"),
                              },
                              {
                                value: "high",
                                label: t("connectionSequence.high"),
                              },
                            ]}
                            disabled={busy}
                            onValueChange={(level) =>
                              replaceStep({ ...step, value: level === "high" })
                            }
                          />
                        </div>
                      </>
                    )}
                    {step.kind === "delay" && (
                      <label className="grid gap-1.5 text-sm">
                        {t("connectionSequence.delay")}
                        <Input
                          {...validation("milliseconds", index)}
                          value={step.milliseconds}
                          inputMode="numeric"
                          disabled={busy}
                          onChange={(event) =>
                            replaceStep({
                              ...step,
                              milliseconds: event.target.value,
                            })
                          }
                        />
                      </label>
                    )}
                    {(step.kind === "send" || step.kind === "ready") && (
                      <label className="grid min-w-0 gap-1.5 text-sm">
                        {t("connectionSequence.hex")}
                        <Input
                          className="font-mono"
                          {...validation("hex", index)}
                          value={step.hex}
                          disabled={busy}
                          onChange={(event) =>
                            replaceStep({ ...step, hex: event.target.value })
                          }
                        />
                      </label>
                    )}
                    {step.kind === "ready" && (
                      <label className="grid gap-1.5 text-sm">
                        {t("connectionSequence.timeout")}
                        <Input
                          {...validation("timeoutMs", index)}
                          value={step.timeoutMs}
                          inputMode="numeric"
                          disabled={busy}
                          onChange={(event) =>
                            replaceStep({
                              ...step,
                              timeoutMs: event.target.value,
                            })
                          }
                        />
                      </label>
                    )}
                  </div>
                </li>
              ))}
            </ol>
          </section>
        )}
        {!historical &&
          device &&
          !canOpen &&
          !busy &&
          current?.state !== "succeeded" && (
            <p className="text-sm text-muted-foreground">
              {t("connectionSequence.closedDevice")}
            </p>
          )}
        {(shown?.result || receipts.length > 0) && (
          <section
            className="grid gap-2 text-sm"
            aria-label={t("connectionSequence.result")}
          >
            <h3 className="font-medium">{t("connectionSequence.result")}</h3>
            <ol className="grid gap-1">
              {shown?.result
                ? shown.result.steps.map((step, index) => (
                    <li key={index}>
                      {t(`connectionSequence.kind.${step.kind}`)} ·{" "}
                      {t(`connectionSequence.state.${step.state}`)}
                      {step.source?.byteStart !== undefined &&
                        step.source.byteEnd !== undefined &&
                        ` · ${t("connectionSequence.matchedBytes", {
                          count: (
                            BigInt(step.source.byteEnd) -
                            BigInt(step.source.byteStart)
                          ).toString(),
                        })}`}
                    </li>
                  ))
                : receipts.map(({ item, kind }) => (
                    <li key={item.operationId}>
                      {t(`connectionSequence.kind.${kind}`)} ·{" "}
                      {t("connectionSequence.childOperationState", {
                        state: operationText(t, () => "").states[item.state],
                      })}
                      {kind === "send" && (
                        <span className="block text-muted-foreground">
                          {item.result?.kind === "tx"
                            ? t(`broadcastSend.tx.${item.result.value.outcome}`)
                            : t(
                                "connectionSequence.writeOutcomeRequiresSession",
                              )}
                        </span>
                      )}
                    </li>
                  ))}
            </ol>
          </section>
        )}
      </div>
      <div className="workbench-tool-footer workbench-sequence-actions">
        {!historical && problem && (
          <p
            id={problemId}
            aria-live="polite"
            className="workbench-sequence-message text-destructive"
          >
            {input.row !== undefined &&
              `${t("connectionSequence.step", { number: input.row + 1 })} · `}
            {input.field === "beforeOpenMs" &&
              `${t("connectionSequence.beforeOpen")} · `}
            {input.field === "timeoutMs" &&
              `${t("connectionSequence.timeout")} · `}
            {problem}
          </p>
        )}
        {current && (
          <p role="status" className="workbench-sequence-message">
            {historical && resultDevice && `${resultDevice} · `}
            {shown?.result
              ? t(`connectionSequence.outcome.${shown.result.outcome}`)
              : current.state === "succeeded"
                ? t(
                    completed && !shown
                      ? "common.loading"
                      : "connectionSequence.finished",
                  )
                : operationText(t, () => "").states[current.state]}
            {!terminal &&
              current.progress &&
              ` · ${current.progress.completed} / ${current.progress.total ?? "?"}`}
          </p>
        )}
        {(cancel.error ?? start.error ?? shown?.error) && (
          <p
            role="alert"
            className="workbench-sequence-message text-destructive"
          >
            {cancel.error ?? start.error ?? shown?.error}
          </p>
        )}
        {!historical && (
          <Button
            variant="outline"
            size="sm"
            className="me-auto"
            id={`${id}-add`}
            disabled={
              busy || draft.steps.length >= connectionSequenceMaximumSteps
            }
            onClick={() => {
              const next = newStep(++key.current, "line");
              focusTarget.current = `${id}-${next.key}-kind`;
              setDraft((current) => ({
                ...current,
                steps: [...current.steps, next],
              }));
            }}
          >
            {t("connectionSequence.add")}
          </Button>
        )}
        {session &&
          !superseded &&
          inspectSession &&
          (!connectionSequenceIntent ||
            (ownTask && openedOperationId && operationId)) && (
            <InspectSessionButton
              key={JSON.stringify([
                operationId,
                openedOperationId,
                session.hostId,
                session.sessionId,
                session.sessionEpoch,
              ])}
              onInspect={async (signal) => {
                if (!(await beforeInspect())) return;
                signal.throwIfAborted();
                if (!connectionSequenceIntent) {
                  inspectSession(session);
                  return;
                }
                if (!operationId || !openedOperationId) return;
                const response = await connectionSequenceIntent(
                  { kind: "adopt", operationId, openedOperationId },
                  signal,
                );
                signal.throwIfAborted();
                if (
                  response.kind !== "session" ||
                  response.value.sessionId !== session.sessionId ||
                  response.value.sessionEpoch !== session.sessionEpoch
                )
                  throw new ContractValidationError();
                inspectSession(session, response.value);
              }}
            />
          )}
        {current && isOperationActive(current.state) && ownTask && (
          <Button
            size="sm"
            variant="outline"
            disabled={cancel.busy || current.state === "cancel_requested"}
            onClick={() =>
              void cancel.run((signal) =>
                requestOperationCancel(host, current, signal),
              )
            }
          >
            {t("workbench.cancel")}
          </Button>
        )}
        {!historical && (
          <Button
            size="sm"
            disabled={
              !check ||
              busy ||
              (!connectionSequenceIntent &&
                (permission?.input !== check || !permission.allowed))
            }
            onClick={() => {
              if (!check || !definition || !deviceId) return;
              void start.run(async (signal) => {
                const operation = connectionSequenceIntent
                  ? await connectionSequenceIntent(
                      {
                        kind: "start",
                        deviceId,
                        configuration,
                        definition: rpcJsonObject(definition),
                      },
                      signal,
                    ).then((result) => {
                      if (result.kind !== "accepted")
                        throw new ContractValidationError();
                      return result.value;
                    })
                  : await host.invoke(
                      { ...check, executionMode: "independent" },
                      signal,
                    );
                signal.throwIfAborted();
                if (
                  operation.actionId !== check.actionId ||
                  operation.executionMode !== "independent" ||
                  operation.target.kind !== "device" ||
                  operation.target.hostId !== check.target.hostId ||
                  operation.target.id !== check.target.id
                )
                  throw new ContractValidationError();
                setAcceptedId(operation.operationId);
                setConfirmedDraft(draft);
                await host.waitForOperation(operation, signal);
              });
            }}
          >
            {t("connectionSequence.run")}
          </Button>
        )}
      </div>
    </section>
  );
}
