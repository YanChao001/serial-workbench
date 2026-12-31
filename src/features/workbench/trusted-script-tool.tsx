import {
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useMemo,
  type RefObject,
  useRef,
  useState,
} from "react";
import {
  ContractValidationError,
  type Operation,
  type Target,
} from "@serial-workbench/contracts";
import { operationControlKey } from "@/lib/operation-cancel";
import { CodeXml, Logs } from "lucide-react";
import { CodeBlock } from "@/components/code-block";
import { WorkbenchIconButton } from "./workbench-icon-button";
import { isInitialShortcutPress } from "@/commands/shortcuts";
import { GuardedActionButton } from "./guarded-action-button";
import { guardControlActivation } from "@/commands/guard-action-enter";
import { matchesSessionOperation } from "@/lib/host-target";
import { isOperationActive } from "@/lib/operation-state";
import { Button } from "@/components/ui/button";
import { OptionsSelect } from "@/components/options-select";
import {
  Dialog,
  DialogCancel,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { readVerifiedFile } from "@/lib/host-reader";
import { nativeErrorText } from "@/lib/native-error";
import { isRecord } from "@/lib/settings-model";
import type { LocalScriptIntent } from "@/lib/tauri";
import type { HostContextValue } from "@/providers/host-context";
import { trackOverflowTabStop } from "@/lib/overflow-tab-stop";
import { SessionIdentity } from "./session-identity";
import { useI18n } from "@/providers/i18n";
import { useUnsavedWork } from "@/providers/unsaved-work";
import { version as runtimeVersion } from "../../../resources/runtime/node-release.json";
import { operationText } from "./operation-text";
import { HostOperationDetails } from "./operation-details";
import { formatSampleTime } from "./metric-format";

import { ScriptEditor, type ScriptEditorHandle } from "./script-editor";
import { keepComposition } from "./use-draft-input";
import type { ScriptLanguage } from "./script-editor-model";
import {
  ScriptDebugActions,
  ScriptDebugDetails,
  useScriptDebug,
} from "./script-debug-panel";

const trustedScriptAction = "swb.builtin.automation.script";

type Access = {
  port: string;
  target: Target;
  sessionRevision: string;
  configurationRevision: string;
  run: NonNullable<HostContextValue["runConfirmedScript"]>;
};
type Draft = {
  source: string;
  language: ScriptLanguage;
  breakpoints: number[];
};
type Confirmation = { scope: { key: string }; intent: LocalScriptIntent };
type Result = { logs: string[]; failed: boolean; text: string };
const initial: Draft = { source: "", language: "js", breakpoints: [] };
const encoder = new TextEncoder();

async function readResult(
  operation: Operation,
  read: HostContextValue["readFile"],
  signal: AbortSignal,
): Promise<Result> {
  const reference =
    operation.result?.kind === "reference"
      ? operation.result.value.resultRef
      : undefined;
  if (
    reference?.kind !== "plugin_result" ||
    reference.hostId !== operation.executionHostId ||
    reference.id !== operation.operationId
  )
    throw new ContractValidationError(
      "Script result belongs to another operation",
    );
  const bytes = await readVerifiedFile(reference, read, signal);
  const result: unknown = JSON.parse(
    new TextDecoder("utf-8", { fatal: true }).decode(bytes),
  );
  if (!isRecord(result))
    throw new ContractValidationError("Invalid script result");
  const logs: unknown = result.logs ?? [];
  if (
    !Array.isArray(logs) ||
    logs.length > 128 ||
    !logs.every((line: unknown) => typeof line === "string")
  )
    throw new ContractValidationError("Invalid script logs");
  if (result.kind === "failed" && typeof result.message === "string")
    return {
      logs,
      failed: true,
      text:
        typeof result.code === "string" && result.code
          ? result.code + "\n" + result.message
          : result.message,
    };
  if (result.kind !== "completed" || !Object.hasOwn(result, "value"))
    throw new ContractValidationError("Invalid script result");
  return { logs, failed: false, text: JSON.stringify(result.value, null, 2) };
}

function SourceReview({
  intent,
  byteCount,
}: {
  intent: LocalScriptIntent;
  byteCount: number;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return (
    <details
      className="min-w-0"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary
        className="cursor-pointer text-sm"
        onKeyDown={(event) => {
          if (
            (event.key === "Enter" || event.key === " ") &&
            !isInitialShortcutPress(event.nativeEvent)
          )
            event.preventDefault();
        }}
      >
        {t("trustedScript.source")} ·{" "}
        {t("trustedScript.bytes", { count: byteCount })}
      </summary>
      {open && (
        <CodeBlock
          language="typescript"
          code={intent.source}
          aria-label={t("trustedScript.source")}
          className="my-1 max-h-[22dvh] select-text p-2 whitespace-pre-wrap wrap-anywhere"
        />
      )}
      <p className="text-xs text-muted-foreground">
        {t("trustedScript.digest")}
      </p>
      <code className="wrap-anywhere text-xs select-text">
        {intent.sourceSha256}
      </code>
    </details>
  );
}

function ReviewLabel({ debug = false }: { debug?: boolean }) {
  const { t } = useI18n();
  return (
    <>
      <span className="@max-[29rem]/actions:sr-only">
        {t(debug ? "scriptDebug.review" : "trustedScript.review")}
      </span>
      <span aria-hidden="true" className="@min-[29rem]/actions:hidden">
        {t(debug ? "scriptDebug.reviewShort" : "trustedScript.reviewShort")}
      </span>
    </>
  );
}

function ScriptOutput({
  operation,
  read,
  heading,
}: {
  operation: Operation;
  read: HostContextValue["readFile"];
  heading: RefObject<HTMLHeadingElement | null>;
}) {
  const { t } = useI18n();
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<Result | null>();
  const content = useRef<HTMLDivElement>(null);
  // 详情撤回或重新读取时，只接回原本在输出内容里的焦点。
  useLayoutEffect(() => {
    const region = content.current;
    const anchor = heading.current;
    return () => {
      if (region?.contains(region.ownerDocument.activeElement))
        anchor?.focus({ preventScroll: true });
    };
  }, [heading, result]);
  const load = useEffectEvent(async (signal: AbortSignal) => {
    try {
      const value = await readResult(operation, read, signal);
      if (!signal.aborted) setResult(value);
    } catch {
      if (!signal.aborted) setResult(null);
    }
  });
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [attempt]);
  if (result === undefined)
    return (
      <p className="text-sm text-muted-foreground">
        {t("trustedScript.reading")}
      </p>
    );
  if (!result)
    return (
      <div ref={content} className="flex flex-wrap items-center gap-2">
        <p role="alert">{t("trustedScript.readError")}</p>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => {
            heading.current?.focus();
            setResult(undefined);
            setAttempt((n) => n + 1);
          }}
        >
          {t("trustedScript.readAgain")}
        </Button>
      </div>
    );
  const label = t(
    result.failed ? "trustedScript.failure" : "trustedScript.returnValue",
  );
  return (
    <div ref={content} className="grid min-w-0 gap-1 text-xs">
      {result.logs.length > 0 && (
        <>
          <h4 className="font-medium">{t("scriptEditor.log")}</h4>
          <ol
            aria-label={t("scriptEditor.log")}
            tabIndex={0}
            className="max-h-[20dvh] list-decimal select-text overflow-auto rounded-md border py-1 ps-8 pe-2 font-mono wrap-anywhere whitespace-pre-wrap"
          >
            {result.logs.map((line, index) => (
              <li key={index}>{line}</li>
            ))}
          </ol>
        </>
      )}
      <h4 className="font-medium">{label}</h4>
      <CodeBlock
        language={result.failed ? "text" : "json"}
        code={result.text}
        aria-label={label}
        className="max-h-[30dvh] min-w-0 select-text rounded-md border p-2 wrap-anywhere whitespace-pre-wrap"
      />
    </div>
  );
}

type ScriptToolProps = {
  scriptFrame?: import("./framing-model").FramingFrame;
  access?: Access;
  target?: Target;
  hostId?: string;
  actorId?: string;
  operations: Operation[];
  revealedOperationId?: string;
  returnToActivity?: () => void;
  wait: HostContextValue["waitForOperation"];
  read: HostContextValue["readFile"];
  scriptDebug?: HostContextValue["scriptDebug"];
  cancel?: HostContextValue["stopScript"];
  stops?: HostContextValue["state"]["scriptStops"];
};

export default function TrustedScriptTool(props: ScriptToolProps) {
  const { t } = useI18n();
  const id = useId();
  const [draft, setDraft] = useState(initial);
  const [acceptedDraft, setAcceptedDraft] = useState(initial);
  useUnsavedWork({
    id,
    label: t("trustedScript.title"),
    dirty:
      props.revealedOperationId === undefined &&
      (draft.source !== acceptedDraft.source ||
        draft.language !== acceptedDraft.language ||
        draft.breakpoints.join(",") !== acceptedDraft.breakpoints.join(",")),
    retainAfterUnmount: false,
    discard: () => setDraft(acceptedDraft),
  });

  // 同一设备的会话重开时只保留编辑内容，旧确认、重试与调试请求都止于原代次。
  return (
    <ScriptSession
      key={props.target?.sessionEpoch}
      {...props}
      draft={draft}
      setDraft={setDraft}
      setAcceptedDraft={setAcceptedDraft}
    />
  );
}

function ScriptSession({
  scriptFrame,
  access,
  target,
  hostId,
  actorId,
  operations,
  revealedOperationId,
  returnToActivity,
  wait,
  read,
  cancel,
  stops,
  scriptDebug,
  draft,
  setDraft,
  setAcceptedDraft,
}: ScriptToolProps & {
  draft: Draft;
  setDraft: (draft: Draft) => void;
  setAcceptedDraft: (draft: Draft) => void;
}) {
  const { t } = useI18n();
  const id = useId();
  const [preview, setPreview] = useState<Confirmation>();
  const [composing, setComposing] = useState(false);
  const [retry, setRetry] = useState<Confirmation>();
  const [operationId, setOperationId] = useState<string>();
  const [debugIntent, setDebugIntent] = useState<LocalScriptIntent>();
  const [busy, setBusy] = useState<"preparing" | "submitting">();
  const [error, setError] = useState<unknown>();
  const sourceField = useRef<ScriptEditorHandle>(null);
  const stopButton = useRef<HTMLButtonElement>(null);
  const statusField = useRef<HTMLParagraphElement>(null);
  const outputHeading = useRef<HTMLHeadingElement>(null);
  const backButton = useRef<HTMLButtonElement>(null);
  const request = useRef<AbortController | null>(null);
  const scopeKey = access
    ? JSON.stringify([
        access.target.hostId,
        access.target.id,
        access.target.sessionId,
        access.target.sessionEpoch,
        access.sessionRevision,
        access.configurationRevision,
      ])
    : undefined;
  const scope = useMemo(
    () => (scopeKey ? { key: scopeKey } : undefined),
    [scopeKey],
  );
  const current = useRef({ scope, draft, composing });
  current.current = { scope, draft, composing };
  const byteCount = encoder.encode(draft.source).length;
  const oversize = byteCount > 65_536;
  const confirmation = preview?.scope === scope ? preview : undefined;
  const historical = revealedOperationId !== undefined;
  const matching = operations.filter(
    (candidate) =>
      candidate.actionId === trustedScriptAction &&
      candidate.executionHostId === hostId &&
      candidate.target.hostId === hostId &&
      candidate.actorId === actorId &&
      (revealedOperationId
        ? candidate.operationId === revealedOperationId
        : target && matchesSessionOperation(candidate, target)),
  );
  const operation =
    matching.find(
      (candidate) =>
        candidate.operationId === operationId &&
        isOperationActive(candidate.state),
    ) ??
    matching.reduce<Operation | undefined>((latest, candidate) => {
      if (!latest) return candidate;
      const active = isOperationActive(candidate.state);
      if (active !== isOperationActive(latest.state))
        return active ? candidate : latest;
      return candidate.acceptedAt >= latest.acceptedAt ? candidate : latest;
    }, undefined);
  const active = operation && isOperationActive(operation.state);
  const taskText = useMemo(() => operationText(t, (code) => code ?? ""), [t]);
  const waitingId = active ? operation.operationId : undefined;
  const inspecting =
    active &&
    operation.state !== "cancel_requested" &&
    (operation.requestId === debugIntent?.requestId ||
      operation.operationId !== operationId)
      ? operation
      : undefined;
  const debuggerState = useScriptDebug(inspecting, scriptDebug);
  const pause =
    debuggerState.snapshot?.phase === "paused"
      ? debuggerState.snapshot
      : undefined;
  const debugSource = active && operation.requestId === debugIntent?.requestId;
  const pausedFrame = pause?.frames[0];
  const inspectedCaller = pause?.selectedFrame
    ? pause.frames[pause.selectedFrame]
    : undefined;
  const locateSource =
    debugSource &&
    draft.source === debugIntent?.source &&
    draft.language === debugIntent.language;
  const editorLocked =
    debugSource || (busy === "submitting" && debugIntent !== undefined);
  const stop = operation && stops?.get(operation.operationId);
  const debugDisabled = debuggerState.waiting || Boolean(stop?.pending);
  const debugStatus = debuggerState.waiting
    ? t("scriptDebug.waiting")
    : pausedFrame
      ? inspectedCaller
        ? t("scriptDebug.inspectingCaller", {
            line: pausedFrame.line,
            caller: inspectedCaller.line,
          })
        : t("scriptDebug.paused", { line: pausedFrame.line })
      : inspecting &&
          (debuggerState.unavailable ||
            (debugSource && debuggerState.observed && !debuggerState.snapshot))
        ? t("scriptDebug.unavailable")
        : inspecting &&
            (debuggerState.snapshot?.phase === "starting" ||
              (debugSource && !debuggerState.observed))
          ? t("scriptDebug.starting")
          : undefined;
  // 子区卸载时仍拿到旧快照。等本轮提交后，再按最新运行状态交接焦点。
  const focusFromPause = useRef<"details" | "actions" | null>(null);
  useLayoutEffect(() => {
    const from = focusFromPause.current;
    focusFromPause.current = null;
    if (!from || pause) return;
    const status = statusField.current;
    if (
      !status ||
      status.ownerDocument.activeElement !== status.ownerDocument.body
    )
      return;
    const stop = stopButton.current;
    if (
      from === "actions" &&
      debuggerState.snapshot?.phase === "running" &&
      stop &&
      !stop.disabled
    )
      stop.focus({ preventScroll: true });
    else status.focus({ preventScroll: true });
  }, [pause, debuggerState.snapshot?.phase]);
  const reference =
    !active && operation?.result?.kind === "reference"
      ? operation.result.value.resultRef
      : undefined;
  const resultKey =
    reference && operation
      ? JSON.stringify([operation.operationId, reference])
      : undefined;

  useEffect(
    () => () => {
      request.current?.abort();
    },
    [],
  );

  const observe = useEffectEvent(async (signal: AbortSignal) => {
    if (!operation) return;
    try {
      await wait(operation, signal);
    } catch (failure) {
      if (
        !signal.aborted &&
        (!isRecord(failure) || !("operationState" in failure))
      )
        setError(failure);
    }
  });
  useEffect(() => {
    if (!waitingId) return;
    const controller = new AbortController();
    void observe(controller.signal);
    return () => controller.abort();
  }, [waitingId]);

  function update(next: Draft) {
    setDraft(next);
    setPreview(undefined);
    setRetry(undefined);
    setError(undefined);
  }
  function toggleBreakpoint(line: number) {
    const points = draft.breakpoints;
    if (points.includes(line))
      update({
        ...draft,
        breakpoints: points.filter((point) => point !== line),
      });
    else if (points.length < 32)
      update({
        ...draft,
        breakpoints: [...points, line].sort((a, b) => a - b),
      });
  }

  const reviewDisabled =
    !access || oversize || composing || Boolean(busy || active);
  async function review(debugging: boolean) {
    if (
      !access ||
      !scope ||
      request.current ||
      reviewDisabled ||
      (debugging && !scriptDebug)
    )
      return;
    if (!draft.source.trim()) {
      sourceField.current?.focus();
      return;
    }
    if (
      retry?.scope === scope &&
      Boolean(retry.intent.debugBreakpoints) === debugging
    ) {
      setError(undefined);
      setPreview(retry);
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    setBusy("preparing");
    setError(undefined);
    try {
      const bytes = encoder.encode(
        "serial-workbench-script-v1\0" + draft.language + "\0" + draft.source,
      );
      const digest = new Uint8Array(
        await crypto.subtle.digest("SHA-256", bytes),
      );
      if (
        controller.signal.aborted ||
        current.current.composing ||
        current.current.scope !== scope ||
        current.current.draft !== draft
      )
        return;
      const sourceSha256 = Array.from(digest, (byte) =>
        byte.toString(16).padStart(2, "0"),
      ).join("");
      setPreview({
        scope,
        intent: {
          requestId: crypto.randomUUID(),
          target: access.target,
          language: draft.language,
          source: draft.source,
          sourceSha256,
          sessionRevision: access.sessionRevision,
          configurationRevision: access.configurationRevision,
          ...(debugging
            ? {
                debugBreakpoints: draft.breakpoints.length
                  ? [...draft.breakpoints]
                  : [1],
              }
            : {}),
        },
      });
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure);
    } finally {
      if (request.current === controller) request.current = null;
      if (!controller.signal.aborted) setBusy(undefined);
    }
  }

  async function run() {
    if (!access || !confirmation || request.current || active) return;
    const controller = new AbortController();
    request.current = controller;
    setPreview(undefined);
    setBusy("submitting");
    setDebugIntent(
      confirmation.intent.debugBreakpoints ? confirmation.intent : undefined,
    );
    try {
      const admitted = await access.run(confirmation.intent, controller.signal);
      if (controller.signal.aborted) return;
      if (
        admitted.actionId !== trustedScriptAction ||
        admitted.actorId !== actorId ||
        admitted.requestId !== confirmation.intent.requestId ||
        !matchesSessionOperation(admitted, confirmation.intent.target)
      )
        throw new ContractValidationError(
          "Script admission belongs to another request",
        );
      setOperationId(admitted.operationId);
      setAcceptedDraft(draft);
      setRetry(undefined);
    } catch (failure) {
      if (
        !controller.signal.aborted &&
        current.current.scope === scope &&
        current.current.draft === draft
      ) {
        setError(failure);
        setRetry(confirmation);
      }
    } finally {
      if (request.current === controller) request.current = null;
      if (!controller.signal.aborted) setBusy(undefined);
    }
  }

  return (
    <div
      className="workbench-tool-form workbench-tool-form-fixed min-w-0"
      onKeyDownCapture={guardControlActivation}
    >
      <div
        className="workbench-tool-page grid flex-1 min-w-0 content-start gap-3 @container/script data-[editing=true]:grid-rows-[auto_1fr]"
        data-editing={!historical && !pause && !resultKey}
      >
        {!historical && (
          <>
            <div className="grid min-w-0 items-start gap-2 @min-[26rem]/script:grid-cols-[minmax(0,1fr)_auto]">
              <div className="min-w-0">
                <p className="wrap-anywhere text-sm">
                  {t("trustedScript.target")} · {access?.port ?? "—"}
                </p>
                <p className="text-xs text-muted-foreground">
                  {t("trustedScript.runtime", { version: runtimeVersion })}
                </p>
              </div>
              <label
                className="flex min-w-0 items-center gap-2 text-sm"
                {...(composing && keepComposition)}
              >
                <span className="shrink-0 whitespace-nowrap">
                  {t("trustedScript.language")}
                </span>
                <OptionsSelect
                  value={draft.language}
                  disabled={editorLocked || composing}
                  options={[
                    { value: "js", label: "JavaScript" },
                    { value: "ts", label: "TypeScript" },
                  ]}
                  onValueChange={(language) => update({ ...draft, language })}
                />
              </label>
            </div>
            <div className="grid min-w-0 grid-rows-[1fr] gap-1.5">
              <ScriptEditor
                composing={composing}
                onComposing={setComposing}
                scriptFrame={access ? scriptFrame : undefined}
                id={id}
                ref={sourceField}
                language={draft.language}
                source={draft.source}
                oversize={oversize}
                readOnly={editorLocked}
                breakpoints={draft.breakpoints}
                activeLine={locateSource ? pausedFrame?.line : undefined}
                onToggleBreakpoint={scriptDebug ? toggleBreakpoint : undefined}
                onChange={(source, breakpoints) =>
                  update({ ...draft, source, breakpoints })
                }
              />
              {scriptDebug && draft.breakpoints.length > 0 && (
                <div
                  role="group"
                  aria-label={t("scriptDebug.breakpoints")}
                  className="flex min-w-0 flex-wrap items-center gap-1.5"
                >
                  {draft.breakpoints.map((line) => (
                    <div key={line} className="inline-flex items-center">
                      <Button
                        size="sm"
                        variant="outline"
                        className="rounded-r-none focus-visible:z-10"
                        disabled={composing}
                        {...(composing && keepComposition)}
                        aria-label={t("scriptDebug.gotoBreakpoint", { line })}
                        onClick={() => sourceField.current?.locate(line, 1)}
                      >
                        {t("scriptDebug.line", { line })}
                      </Button>
                      <Button
                        size="icon-sm"
                        variant="outline"
                        className="-ml-px rounded-l-none focus-visible:z-10"
                        disabled={editorLocked || composing}
                        {...(composing && keepComposition)}
                        aria-label={t("scriptDebug.remove", { line })}
                        title={t("scriptDebug.remove", { line })}
                        onClick={() => {
                          toggleBreakpoint(line);
                          sourceField.current?.focus();
                        }}
                      >
                        <span aria-hidden="true">×</span>
                      </Button>
                    </div>
                  ))}
                  {draft.breakpoints.length > 1 && (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={editorLocked || composing}
                      {...(composing && keepComposition)}
                      onClick={() => {
                        update({ ...draft, breakpoints: [] });
                        sourceField.current?.focus();
                      }}
                    >
                      {t("scriptDebug.clearBreakpoints")}
                    </Button>
                  )}
                  {draft.breakpoints.length === 32 && (
                    <p className="text-xs text-muted-foreground">
                      {t("scriptDebug.limit")}
                    </p>
                  )}
                </div>
              )}
              <p
                id={id + "-bytes"}
                className="text-end text-xs text-muted-foreground"
              >
                {oversize
                  ? t("trustedScript.limit")
                  : t("trustedScript.bytes", { count: byteCount })}
              </p>
            </div>
            {!access && (
              <p className="text-sm text-muted-foreground">
                {t("trustedScript.unavailable")}
              </p>
            )}
          </>
        )}
        {error !== undefined && (
          <p role="alert" className="wrap-anywhere text-sm text-destructive">
            {nativeErrorText(error, t)}
          </p>
        )}
        {pause && (
          <ScriptDebugDetails
            variablesWatch={debuggerState}
            pause={pause}
            restoreFocus={() => {
              focusFromPause.current = "details";
            }}
            disabled={debugDisabled}
            failure={debuggerState.failure}
            send={debuggerState.send}
            locate={
              locateSource
                ? (frame) =>
                    sourceField.current?.locate(frame.line, frame.column)
                : undefined
            }
          />
        )}
        {(historical || operation) && (
          <section
            aria-labelledby={id + "-output"}
            className={
              historical
                ? "grid min-w-0 gap-2"
                : "grid min-w-0 gap-2 border-t pt-2"
            }
          >
            <div className="flex min-w-0 items-center gap-2">
              <h3
                ref={outputHeading}
                tabIndex={-1}
                id={id + "-output"}
                className="text-sm font-medium"
              >
                {t("trustedScript.output")}
              </h3>
              {!historical && resultKey && (
                <WorkbenchIconButton
                  label={t("trustedScript.back")}
                  onClick={() => sourceField.current?.reveal()}
                >
                  <CodeXml aria-hidden="true" />
                </WorkbenchIconButton>
              )}
              {active || !operation ? (
                <p
                  id={id + "-task"}
                  className="min-w-0 flex-1 text-xs text-muted-foreground select-text wrap-anywhere"
                >
                  {t("workbench.operation.task")} ·{" "}
                  <span>{operation?.operationId ?? revealedOperationId}</span>
                </p>
              ) : (
                <time
                  dateTime={operation.acceptedAt}
                  className="ms-auto text-xs text-muted-foreground tabular-nums"
                >
                  {taskText.detailFields.accepted} ·{" "}
                  {formatSampleTime(operation.acceptedAt)}
                </time>
              )}
              {operation && (
                <HostOperationDetails
                  key={operation.operationId}
                  operation={operation}
                  text={taskText}
                  describedBy={id + (active ? "-task" : "-output")}
                  fallbackFocus={outputHeading}
                >
                  <SessionIdentity target={operation.target} />
                </HostOperationDetails>
              )}
            </div>
            {historical && active && (
              <SessionIdentity target={operation.target} />
            )}
            {!operation && (
              <p role="status" className="text-sm wrap-anywhere">
                {t("trustedScript.historyMissing")}
              </p>
            )}
            {stop && !stop.pending && active && (
              <p
                role="alert"
                className="wrap-anywhere text-sm text-destructive"
              >
                {nativeErrorText(stop.failure, t)}
              </p>
            )}
            {operation?.error && operation.state !== "cancelled" && (
              <p className="wrap-anywhere text-sm text-destructive">
                {nativeErrorText(operation.error, t)}
              </p>
            )}
            {operation && resultKey && (
              <ScriptOutput
                key={resultKey}
                operation={operation}
                read={read}
                heading={outputHeading}
              />
            )}
          </section>
        )}
      </div>
      <div className="workbench-tool-footer @container/actions">
        {operation && (
          <p
            ref={statusField}
            id={id + "-status"}
            role="status"
            tabIndex={-1}
            className="me-auto min-w-0 flex-1 basis-36 text-sm wrap-anywhere @max-[29rem]/actions:basis-24"
          >
            {stop?.pending && t("workbench.operation.requestingStop") + " · "}
            {debugStatus ?? taskText.states[operation.state]}
          </p>
        )}
        {!historical && resultKey && (
          <WorkbenchIconButton
            label={t("trustedScript.output")}
            aria-controls={id + "-output"}
            onClick={() => {
              outputHeading.current?.focus({ preventScroll: true });
              outputHeading.current?.scrollIntoView({ block: "start" });
            }}
          >
            <Logs aria-hidden="true" />
          </WorkbenchIconButton>
        )}
        {pause && (
          <ScriptDebugActions
            pause={pause}
            disabled={debugDisabled}
            send={debuggerState.send}
            restoreFocus={() => {
              focusFromPause.current = "actions";
            }}
          />
        )}
        {historical && returnToActivity && (
          <Button variant="outline" onClick={returnToActivity}>
            {t("workbench.operation.backToActivity")}
          </Button>
        )}
        {active && cancel && (
          <GuardedActionButton
            ref={stopButton}
            scope={operationControlKey(operation)}
            focusTargetId={id + (historical ? "-output" : "-status")}
            aria-describedby={id + "-task"}
            variant="outline"
            disabled={stop?.pending || operation.state === "cancel_requested"}
            onClick={() => {
              statusField.current?.focus({ preventScroll: true });
              cancel(operation.operationId);
            }}
          >
            {t("trustedScript.stop")}
          </GuardedActionButton>
        )}
        {!historical && !pause && (
          <Button
            disabled={reviewDisabled}
            {...(composing && keepComposition)}
            onClick={() => void review(false)}
          >
            {busy === "preparing" ? (
              t("trustedScript.staging")
            ) : busy === "submitting" ? (
              t("trustedScript.submitting")
            ) : retry &&
              retry.scope === scope &&
              !retry.intent.debugBreakpoints ? (
              t("trustedScript.retry")
            ) : (
              <ReviewLabel />
            )}
          </Button>
        )}
        {!historical && !pause && scriptDebug && (
          <Button
            variant="outline"
            disabled={reviewDisabled}
            {...(composing && keepComposition)}
            onClick={() => void review(true)}
          >
            {retry && retry.scope === scope && retry.intent.debugBreakpoints ? (
              t("trustedScript.retry")
            ) : (
              <ReviewLabel debug />
            )}
          </Button>
        )}
      </div>
      <Dialog
        open={confirmation !== undefined}
        onOpenChange={(open) => {
          if (!open) setPreview(undefined);
        }}
      >
        <DialogContent
          className="grid-rows-[auto_minmax(0,1fr)_auto] gap-2 overflow-hidden sm:max-w-lg"
          showCloseButton={false}
          initialFocusRef={backButton}
          onCloseAutoFocus={(event) => {
            if (sourceField.current) {
              event.preventDefault();
              sourceField.current.focus();
            }
          }}
        >
          <DialogHeader>
            <div className="flex flex-wrap items-baseline justify-between gap-x-2">
              <DialogTitle>
                {t(
                  confirmation?.intent.debugBreakpoints
                    ? "scriptDebug.confirm"
                    : "trustedScript.confirm",
                )}
              </DialogTitle>
              <span className="text-xs text-muted-foreground">
                {t("trustedScript.language")} ·{" "}
                {confirmation?.intent.language === "ts"
                  ? "TypeScript"
                  : "JavaScript"}
              </span>
            </div>
            <DialogDescription>{t("trustedScript.trust")}</DialogDescription>
            <div
              ref={trackOverflowTabStop}
              className="max-h-[26dvh] overflow-y-auto"
            >
              <div className="grid gap-1">
                <p className="font-medium wrap-anywhere select-text">
                  {t("trustedScript.target")} · {access?.port}
                </p>
                {confirmation && (
                  <SessionIdentity target={confirmation.intent.target} />
                )}
              </div>
            </div>
          </DialogHeader>
          <div
            className="app-scroll-dialog-body px-0.5 py-0.5 text-sm"
            ref={trackOverflowTabStop}
          >
            <div className="grid min-w-0 gap-1">
              {confirmation?.intent.debugBreakpoints && (
                <p>
                  {t("scriptDebug.breakpoints")} ·{" "}
                  {confirmation.intent.debugBreakpoints.join(", ")}
                </p>
              )}
              {confirmation && (
                <SourceReview
                  intent={confirmation.intent}
                  byteCount={byteCount}
                />
              )}
            </div>
          </div>
          <DialogFooter className="flex-row flex-wrap justify-end">
            <DialogCancel ref={backButton}>
              {t("trustedScript.back")}
            </DialogCancel>
            <Button onClick={() => void run()}>
              {t(
                confirmation?.intent.debugBreakpoints
                  ? "scriptDebug.start"
                  : "trustedScript.run",
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
