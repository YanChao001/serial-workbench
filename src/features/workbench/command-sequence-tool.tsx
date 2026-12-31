import {
  useEffect,
  useLayoutEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import {
  ContractValidationError,
  type Operation,
  type Target,
} from "@serial-workbench/contracts";
import { formatHex, HostRequestError } from "@serial-workbench/host-client";
import { sameTarget } from "@/lib/host-target";
import { isOperationActive } from "@/lib/operation-state";
import {
  keepComposition,
  useDraftInput,
  useDraftFields,
  useDraftPreedit,
} from "./use-draft-input";
import { useFileActionFocus } from "./use-file-action-focus";
import {
  guardActionEnter,
  guardControlActivation,
} from "@/commands/guard-action-enter";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogCancel,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { parseAutomationHex, type AutomationHexError } from "./automation-hex";
import { AutomationHexInput } from "./automation-hex-input";
import { Progress } from "@/components/ui/progress";
import { JsonTextarea } from "./json-textarea";
import { BROWSER_FILE_LIMIT } from "@/lib/browser-file-transfer";
import { nativeErrorCode, nativeErrorText } from "@/lib/native-error";
import {
  isTauri,
  saveTextExport,
  type LocalCredentialSequenceIntent,
  type SelectedFileResource,
} from "@/lib/tauri";
import { trackOverflowTabStop } from "@/lib/overflow-tab-stop";
import { parseU64 } from "@/lib/u64";
import type {
  HostContextValue,
  HostInvocation,
} from "@/providers/host-context";
import { SequenceDefinitionLimitError } from "./sequence-definition";
import { GuardedActionButton } from "./guarded-action-button";
import {
  ScheduleActionRow,
  ScheduleDestination,
  ScheduleStartButton,
} from "./schedule-destination";
import { ScheduleStatus } from "./schedule-status";
import {
  useScheduleAdmission,
  type ScheduleAccess,
} from "./use-schedule-admission";
import { useI18n } from "@/providers/i18n";
import { useUnsavedWork } from "@/providers/unsaved-work";
import {
  commandSequenceFrameBytes,
  commandSequenceMaxBytes,
  CommandSequenceError,
} from "../../../packages/plugin-sdk/examples/reference-automation/command-sequence-model";
import {
  inspectSequenceDraft,
  sequenceAssertions,
  type SequencePreviewStep,
} from "./command-sequence-inputs";
import { credentialName } from "./credential-name";
import { CredentialNameField } from "./credential-name-field";
import {
  readSequenceResult,
  sameSequence,
  type SequenceActionId,
  type SequenceResult,
} from "./sequence-workbench-model";

const example = JSON.stringify(
  {
    version: 1,
    variables: { payload: "41" },
    steps: [
      {
        kind: "send",
        hex: "${payload}",
        expect: {
          hex: "${payload}",
          timeoutMs: 750,
          onMatch: [{ kind: "send", hex: "42" }],
          onTimeout: [{ kind: "send", hex: "58" }],
        },
      },
      { kind: "delay", milliseconds: 100 },
      { kind: "send", hex: "43" },
    ],
  },
  null,
  2,
);

export type CommandSequenceDraft = { definition: string; saved: string };

type Access = Pick<
  HostContextValue,
  "invoke" | "waitForOperation" | "readFile"
> &
  ScheduleAccess & {
    verify: (input: HostInvocation, signal: AbortSignal) => Promise<void>;
    readCursor: (signal: AbortSignal, mode?: "upload") => Promise<string>;
    pickSequenceFile?: (
      signal: AbortSignal,
    ) => Promise<SelectedFileResource | null>;
    browserSequence?: HostContextValue["browserSequence"];
    credentials?: NonNullable<HostContextValue["credentialSequence"]> & {
      sessionRevision: string;
      configurationRevision: string;
    };
    cancel?: (operation: Operation, signal: AbortSignal) => Promise<void>;
  };

type SequenceInputValue = {
  hex: string;
  fileBytes?: number;
  fileError?: "size" | "read";
  error?: AutomationHexError;
};
type SequenceInputSelection = { name: string; definition: string };
type CredentialReview = {
  assertions: ReturnType<typeof sequenceAssertions>;
  intent: Omit<LocalCredentialSequenceIntent, "startEventSeq">;
  port: string;
  packet?: LocalCredentialSequenceIntent;
  receipt?: "missing" | "failed";
};

type Run =
  | { phase: "idle" }
  | { phase: "changed" }
  | { phase: "starting"; submitted?: boolean }
  | { phase: "accepted"; operation: Operation }
  | { phase: "finished"; operationId: string; result: SequenceResult }
  | {
      phase: "failed";
      operationId?: string;
      code?: string;
      cancelled: boolean;
      unobserved?: Operation;
    };

function preview(definition: string): Partial<
  ReturnType<typeof inspectSequenceDraft>
> & {
  error?: CommandSequenceError;
} {
  if (definition.length <= commandSequenceMaxBytes && !definition.trim())
    return {};
  try {
    return inspectSequenceDraft(definition);
  } catch (error) {
    if (error instanceof CommandSequenceError) return { error };
    throw error;
  }
}

function Plan({
  steps,
  inputPaths,
}: {
  steps: readonly SequencePreviewStep[];
  inputPaths?: ReadonlyMap<string, string>;
}) {
  const { t } = useI18n();
  return (
    <ol className="grid list-decimal gap-2 ps-6 text-sm marker:text-muted-foreground">
      {steps.map((step, index) => (
        <li key={index} className="min-w-0">
          {step.kind === "delay" ? (
            <span>
              {t("commandSequence.previewDelay", { ms: step.milliseconds })}
            </span>
          ) : step.kind === "credential" ? (
            <div className="wrap-anywhere">
              <span>
                {t("commandSequence.previewCredential", { name: step.input })}
              </span>
              <p className="text-muted-foreground">
                {t("commandSequence.previewWriteWait", {
                  ms: step.writeWaitMs,
                })}
              </p>
            </div>
          ) : step.kind === "file" ? (
            <div className="wrap-anywhere">
              <span>
                {t("commandSequence.previewFile", {
                  name: step.input,
                  offset: step.offset,
                  length: step.length,
                })}
              </span>
              <p className="text-muted-foreground">
                {t("commandSequence.previewWriteWait", {
                  ms: step.writeWaitMs,
                })}
              </p>
            </div>
          ) : (
            <>
              <div>
                {inputPaths?.has(step.path) ? (
                  <span className="wrap-anywhere">
                    {t("commandSequence.previewInput", {
                      name: inputPaths.get(step.path) ?? "",
                    })}
                  </span>
                ) : (
                  <>
                    {t("commandSequence.previewSend")}{" "}
                    <code className="break-all">{formatHex(step.bytes)}</code>
                  </>
                )}
              </div>
              {step.writeWaitMs !== undefined && (
                <p className="text-muted-foreground">
                  {t("commandSequence.previewWriteWait", {
                    ms: step.writeWaitMs,
                  })}
                </p>
              )}
              {step.expect && (
                <div className="mt-1 space-y-1 border-s ps-3 text-muted-foreground">
                  <p>
                    {t("commandSequence.previewExpect", {
                      ms: step.expect.timeoutMs,
                    })}{" "}
                    <code className="break-all text-foreground">
                      {formatHex(step.expect.bytes)}
                    </code>
                  </p>
                  {step.expect.retry.length > 0 && (
                    <div>
                      <p>{t("commandSequence.previewRetry")}</p>
                      <ol className="list-decimal space-y-1 ps-6">
                        {step.expect.retry.map((retry) => (
                          <li key={retry.path}>
                            {t("commandSequence.previewSend")}{" "}
                            <code className="break-all text-foreground">
                              {formatHex(retry.bytes)}
                            </code>
                            {" · "}
                            {t("commandSequence.previewRetryReply")}{" "}
                            <code className="break-all text-foreground">
                              {formatHex(retry.response)}
                            </code>
                          </li>
                        ))}
                      </ol>
                    </div>
                  )}
                  {step.expect.onMatch && (
                    <details>
                      <summary
                        className="cursor-pointer"
                        onKeyDown={guardActionEnter}
                      >
                        {t("commandSequence.previewMatch")}
                      </summary>
                      <Plan steps={step.expect.onMatch} />
                    </details>
                  )}
                  {step.expect.onTimeout && (
                    <details>
                      <summary
                        className="cursor-pointer"
                        onKeyDown={guardActionEnter}
                      >
                        {t("commandSequence.previewTimeout")}
                      </summary>
                      <Plan steps={step.expect.onTimeout} />
                    </details>
                  )}
                </div>
              )}
            </>
          )}
        </li>
      ))}
    </ol>
  );
}

export function CommandSequenceTool({
  access,
  actionId,
  operations,
  beforeReplace,
  draft,
  onDraftChange,
  onDraftRegistered,
}: {
  access?: Access;
  actionId?: SequenceActionId;
  operations: readonly Operation[];
  beforeReplace: () => Promise<boolean>;
  draft: CommandSequenceDraft;
  onDraftRegistered?: () => void;
  onDraftChange: Dispatch<SetStateAction<CommandSequenceDraft>>;
}) {
  const { t } = useI18n();
  const id = useId();
  const { definition, saved } = draft;
  const { restriction, prepare } = useScheduleAdmission(access, actionId);
  const native = isTauri();
  const [provided, setProvided] = useState<{
    definition: string;
    values: ReadonlyMap<string, SequenceInputValue>;
  }>();
  const [sequenceFiles, setSequenceFiles] = useState<{
    definition: string;
    sources: ReadonlyMap<string, SelectedFileResource | File>;
  }>();
  const [sequenceFileError, setSequenceFileError] = useState<
    (SequenceInputSelection & { message: string }) | undefined
  >();
  const [credentialNames, setCredentialNames] = useState(
    new Map<string, string>(),
  );
  const [pressInterrupted, setPressInterrupted] = useState(false);
  const [credentialReview, setCredentialReview] = useState<CredentialReview>();
  const credentialBack = useRef<HTMLButtonElement>(null);
  const startButton = useRef<HTMLButtonElement>(null);
  const statusField = useRef<HTMLDivElement>(null);
  const editor = useDraftInput();
  const sequenceSelection = useRef<SequenceInputSelection | undefined>(
    undefined,
  );
  const inputFile = useRef<HTMLInputElement>(null);
  const browserSequenceFile = useRef<HTMLInputElement>(null);
  const inputSelection = useRef<SequenceInputSelection | undefined>(undefined);
  const activeDefinition = useRef(definition);
  activeDefinition.current = definition;

  function resetInputBindings() {
    inputDraft.reset();
    referenceDraft.reset();
    inputSelection.current = undefined;
    sequenceSelection.current = undefined;
    setSequenceFileError(undefined);
    setProvided(undefined);
    setSequenceFiles(undefined);
    setCredentialNames(new Map());
  }
  const setDefinition = (value: string) => {
    resetInputBindings();
    setFileIssue(undefined);
    onDraftChange((previous) => ({ ...previous, definition: value }));
  };
  const {
    composing: editingDefinition,
    input: definitionInput,
    reset: resetPreedit,
  } = useDraftPreedit(definition, setDefinition);
  const [run, setRun] = useState<Run>({ phase: "idle" });
  const [submittedAssertions, setSubmittedAssertions] = useState<{
    operationId: string;
    target: Target;
    assertions: ReturnType<typeof sequenceAssertions>;
  }>();
  const assertions =
    run.phase === "finished" &&
    submittedAssertions?.operationId === run.operationId &&
    access &&
    sameTarget(submittedAssertions.target, access.target)
      ? submittedAssertions.assertions
      : undefined;
  const [stopRequest, setStopRequest] = useState<{
    id: string;
    failure?: string;
  }>();
  const [notice, setNotice] = useState<string>();
  const [fileBusy, setFileBusy] = useState(false);
  const { triggerRef, alertRef } = useFileActionFocus(fileBusy);
  const [fileIssue, setFileIssue] = useState<
    { action: "open"; path?: string } | { action: "save"; message: string }
  >();
  const [uploadPercent, setUploadPercent] = useState<number>();
  const fileRequest = useRef(false);
  const command = useRef<AbortController | null>(null);
  const uploadCancellation = useRef<AbortController | null>(null);
  const stopping = useRef<AbortController | null>(null);
  const localFile = useRef<HTMLInputElement | null>(null);
  const lifetime = useRef<AbortController | null>(null);
  useLayoutEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    return () => {
      controller.abort();
      command.current?.abort();
    };
  }, []);

  const { plan, error, inputs } = useMemo(
    () => preview(definition),
    [definition],
  );
  const credentialSlots = Array.from(
    new Set(
      plan?.flatMap((step) =>
        step.kind === "credential" ? [step.input] : [],
      ) ?? [],
    ),
  );
  const requiresCredentialExecution = credentialSlots.length > 0;
  const credentialAccess = access?.credentials;
  const packet = access && credentialAccess?.pending(access.target);
  const original = useMemo(
    () => (packet ? preview(packet.definition).plan : undefined),
    [packet],
  );
  const credentialsReady =
    !requiresCredentialExecution ||
    (!!credentialAccess &&
      credentialSlots.every((slot) =>
        credentialName.test(credentialNames.get(slot) ?? ""),
      ));
  const reviewCurrent = !!(
    credentialReview &&
    !restriction &&
    credentialAccess &&
    access &&
    sameTarget(credentialReview.intent.target, access.target) &&
    (credentialReview.packet ||
      (credentialReview.intent.sessionRevision ===
        credentialAccess.sessionRevision &&
        credentialReview.intent.configurationRevision ===
          credentialAccess.configurationRevision))
  );
  const values =
    provided?.definition === definition ? provided.values : undefined;
  const inputDraft = useDraftFields<string>(
    (name) => values?.get(name)?.hex ?? "",
    (name, hex) => setInputValue(name, { hex }),
  );
  const referenceDraft = useDraftFields<string>(
    (slot) => credentialNames.get(slot) ?? "",
    (slot, name) =>
      setCredentialNames((previous) => new Map(previous).set(slot, name)),
  );
  const composing =
    editingDefinition || inputDraft.composing || referenceDraft.composing;
  const protect = composing && keepComposition;
  const requiredFiles = useMemo(() => {
    const files = new Map<string, bigint>();
    for (const step of plan ?? []) {
      if (step.kind !== "file") continue;
      const end = BigInt(step.offset) + BigInt(step.length);
      if (end > (files.get(step.input) ?? 0n)) files.set(step.input, end);
    }
    return files;
  }, [plan]);
  const currentFiles =
    sequenceFiles?.definition === definition
      ? sequenceFiles.sources
      : undefined;
  const fileBindings = Array.from(requiredFiles.keys()).flatMap((input) => {
    const source = currentFiles?.get(input);
    return source && "reference" in source
      ? [{ input, sourceRef: source.reference }]
      : [];
  });
  const browserSequence = access?.browserSequence;
  const browserFiles = Array.from(requiredFiles.keys()).flatMap((input) => {
    const file = currentFiles?.get(input);
    return file && !("reference" in file) ? [{ input, file }] : [];
  });
  const browserBytes = browserFiles.reduce(
    (size, { file }) => size + file.size,
    0,
  );
  const tooManyBrowserBytes = browserBytes > BROWSER_FILE_LIMIT;
  const canChooseSequenceFile = !!(access?.pickSequenceFile || browserSequence);
  const filesReady =
    !requiredFiles.size ||
    (browserSequence
      ? !tooManyBrowserBytes && browserFiles.length === requiredFiles.size
      : !!access?.pickSequenceFile &&
        fileBindings.length === requiredFiles.size);
  const recoveryPending = !!(
    access && browserSequence?.hasPending(access.target)
  );
  const { runtimeDefinition, bindingError } = useMemo(() => {
    if (!plan) return {};
    if (!inputs) return { runtimeDefinition: definition };
    if (!values) return {};
    const bindings = new Map<string, string>();
    for (const [name, value] of values) {
      if (value.fileError || value.error) return {};
      bindings.set(name, value.hex);
    }
    try {
      return { runtimeDefinition: inputs.bind(bindings) };
    } catch (error) {
      if (error instanceof CommandSequenceError) return { bindingError: error };
      throw error;
    }
  }, [plan, inputs, values, definition]);
  const active = access
    ? operations.reduce<Operation | undefined>(
        (last, operation) =>
          sameSequence(operation, access.target) &&
          isOperationActive(operation.state)
            ? operation
            : last,
        undefined,
      )
    : undefined;
  const unobserved = run.phase === "failed" ? run.unobserved : undefined;
  const previousId =
    run.phase === "finished" || run.phase === "failed"
      ? run.operationId
      : undefined;
  const waiting = active?.operationId === previousId ? undefined : active;
  const adopt =
    !unobserved && run.phase !== "starting" && run.phase !== "accepted"
      ? waiting
      : undefined;
  useEffect(() => {
    if (adopt)
      setRun((previous) =>
        previous.phase === "starting" || previous.phase === "accepted"
          ? previous
          : { phase: "accepted", operation: adopt },
      );
  }, [adopt]);
  const watched = run.phase === "accepted" ? run.operation : adopt;
  const tracked = watched ?? unobserved;
  const projected =
    tracked &&
    operations.find(
      (operation) =>
        operation.operationId === tracked.operationId &&
        sameSequence(operation, tracked.target),
    );
  const current = projected ?? tracked;
  const activeId =
    current && isOperationActive(current.state)
      ? current.operationId
      : undefined;
  const stopState = stopRequest?.id === activeId ? stopRequest : undefined;
  const cancelling =
    (stopState && !stopState.failure) || current?.state === "cancel_requested";
  // 重新查询可能先于停止请求返回终态，旧请求不得重启观察或覆盖后续任务。
  useLayoutEffect(
    () => () => {
      stopping.current?.abort();
      stopping.current = null;
    },
    [activeId],
  );
  const busy =
    fileBusy ||
    run.phase === "starting" ||
    watched !== undefined ||
    (current !== undefined && isOperationActive(current.state));
  // 活动投影可能先于接纳回执到达。收起失效确认，让停止入口可用。
  useLayoutEffect(() => {
    if (current && credentialReview) setCredentialReview(undefined);
  }, [current, credentialReview]);
  const watch = useRef({ watched, access });
  watch.current = { watched, access };
  const watchId = watched?.operationId;
  useEffect(() => {
    if (!watchId) return;
    const { watched, access } = watch.current;
    if (!watched || !access || watched.operationId !== watchId) return;
    const controller = new AbortController();
    const { signal } = controller;
    void (async () => {
      let terminal: Operation | undefined;
      try {
        terminal = await access.waitForOperation(watched, signal);
        const result = await readSequenceResult(
          watched,
          terminal,
          access.target,
          access.readFile,
          signal,
        );
        signal.throwIfAborted();
        setRun({ phase: "finished", operationId: watchId, result });
      } catch (error) {
        if (signal.aborted) return;
        const operationState =
          typeof error === "object" &&
          error !== null &&
          "operationState" in error
            ? error.operationState
            : undefined;
        setRun({
          phase: "failed",
          operationId: watchId,
          code: nativeErrorCode(error),
          cancelled: operationState === "cancelled",
          unobserved:
            terminal || typeof operationState === "string"
              ? undefined
              : watched,
        });
      }
    })();
    return () => controller.abort();
  }, [watchId]);

  useUnsavedWork({
    id,
    label: t("commandSequence.definition"),
    dirty: editingDefinition || definition !== saved,
    retainAfterUnmount: false,
    discard: () => {
      resetPreedit();
      setDefinition(saved);
    },
  });

  // 先登记编辑器的离开保护，再释放录制器里的原稿。
  useEffect(() => {
    onDraftRegistered?.();
  }, [onDraftRegistered]);

  function reviewCredentials() {
    if (packet || composing) return;
    if (
      !access ||
      restriction ||
      !credentialAccess ||
      !runtimeDefinition ||
      !filesReady ||
      !credentialsReady ||
      busy
    )
      return;
    setPressInterrupted(false);
    setCredentialReview({
      assertions: sequenceAssertions(plan ?? []),
      port: access.port,
      intent: {
        requestId: crypto.randomUUID(),
        target: access.target,
        sessionRevision: credentialAccess.sessionRevision,
        configurationRevision: credentialAccess.configurationRevision,
        definition: runtimeDefinition,
        fileBindings,
        credentials: credentialSlots.map((slot) => ({
          slot,
          hostId: access.target.hostId,
          referenceId: credentialNames.get(slot) ?? "",
        })),
      },
    });
  }

  async function start(review?: CredentialReview) {
    if (
      !access ||
      !actionId ||
      composing ||
      busy ||
      command.current ||
      fileRequest.current
    )
      return;
    const lookup = !!review?.packet && review.receipt !== "missing";
    if (review) {
      if (
        !credentialAccess ||
        review.packet !== packet ||
        (!lookup && !reviewCurrent)
      )
        return;
    } else if (
      packet ||
      (!recoveryPending &&
        (restriction ||
          requiresCredentialExecution ||
          !runtimeDefinition ||
          !filesReady))
    )
      return;
    const controller = new AbortController();
    setPressInterrupted(false);
    if (!credentialReview) statusField.current?.focus({ preventScroll: true });
    command.current = controller;
    const { signal } = controller;
    const upload = new AbortController();
    setRun({ phase: "starting" });
    setNotice(undefined);
    setFileIssue(undefined);
    setStopRequest(undefined);
    let submitted = review?.packet;
    try {
      // 复查已交接的上传只取原回执。新任务在各自的提交边界前响应目标变化和关闭。
      const accepted =
        lookup && credentialAccess && packet
          ? await credentialAccess.lookup(packet, signal)
          : browserSequence && recoveryPending
            ? await browserSequence.recover(access.target, signal)
            : await prepare(signal, async (waiting, handoff) => {
                function submitting() {
                  waiting.throwIfAborted();
                  handoff();
                  setRun({ phase: "starting", submitted: true });
                }
                if (review && credentialAccess) {
                  if (!submitted) {
                    const startEventSeq = await access.readCursor(waiting);
                    waiting.throwIfAborted();
                    submitted = { ...review.intent, startEventSeq };
                  }
                  submitting();
                  return credentialAccess.run(submitted, signal);
                }
                if (!runtimeDefinition) throw new ContractValidationError();
                if (browserSequence && browserFiles.length) {
                  uploadCancellation.current = upload;
                  return browserSequence.send(
                    access.target,
                    {
                      definition: runtimeDefinition,
                      files: browserFiles,
                      readCursor: (signal) =>
                        access.readCursor(signal, "upload"),
                    },
                    (progress) => {
                      if (waiting.aborted) return;
                      if (progress.kind === "submitting") submitting();
                      setUploadPercent(
                        progress.kind === "upload"
                          ? Math.floor(
                              (100 * progress.received) / progress.total,
                            )
                          : undefined,
                      );
                    },
                    AbortSignal.any([waiting, upload.signal]),
                  );
                }
                const startEventSeq = await access.readCursor(waiting);
                waiting.throwIfAborted();
                const input: HostInvocation = {
                  actionId,
                  target: access.target,
                  params: {
                    definition: runtimeDefinition,
                    startEventSeq,
                    ...(fileBindings.length > 0 ? { fileBindings } : {}),
                  },
                  executionMode: "independent",
                };
                await access.verify(input, waiting);
                submitting();
                return access.invoke(input, signal);
              });
      signal.throwIfAborted();
      if (accepted === undefined) {
        setCredentialReview(undefined);
        setRun({ phase: "changed" });
        return;
      }
      if (!accepted) {
        setRun({ phase: "idle" });
        setNotice(
          t(
            upload.signal.aborted
              ? "workbench.tools.browserFile.uploadCancelled"
              : "workbench.tools.browserFile.noReceipt",
          ),
        );
        return;
      }
      if (
        accepted.actionId !== actionId ||
        accepted.executionMode !== "independent" ||
        !sameSequence(accepted, access.target)
      )
        throw new ContractValidationError(
          "Command sequence belongs to another session",
        );
      setSubmittedAssertions({
        operationId: accepted.operationId,
        target: access.target,
        assertions: review?.assertions ?? sequenceAssertions(plan ?? []),
      });
      // 重查期间编辑器可能已换成别的草稿，原回执不能清空新绑定。
      if (!review?.packet) resetInputBindings();
      setCredentialReview(undefined);
      setRun({ phase: "accepted", operation: accepted });
    } catch (error) {
      if (!signal.aborted) {
        if (review) {
          const retained = credentialAccess?.pending(access.target);
          const missing =
            lookup &&
            error instanceof HostRequestError &&
            error.code === "NOT_FOUND";
          setCredentialReview(
            retained && retained === submitted
              ? {
                  ...review,
                  packet: retained,
                  receipt: lookup
                    ? missing
                      ? "missing"
                      : "failed"
                    : undefined,
                }
              : undefined,
          );
        }
        setRun({
          phase: "failed",
          code: nativeErrorCode(error),
          cancelled: false,
        });
      }
    } finally {
      if (command.current === controller) {
        command.current = null;
        uploadCancellation.current = null;
        if (!signal.aborted) setUploadPercent(undefined);
      }
    }
  }

  async function cancel() {
    if (
      !access?.cancel ||
      !current ||
      !isOperationActive(current.state) ||
      stopping.current ||
      cancelling
    )
      return;
    const controller = new AbortController();
    stopping.current = controller;
    statusField.current?.focus({ preventScroll: true });
    setStopRequest({ id: current.operationId });
    setNotice(undefined);
    try {
      await access.cancel(current, controller.signal);
      if (!controller.signal.aborted && !watchId)
        setRun((previous) =>
          previous.phase === "failed" &&
          previous.unobserved?.operationId === current.operationId
            ? { phase: "accepted", operation: current }
            : previous,
        );
    } catch (error) {
      if (!controller.signal.aborted) {
        setStopRequest({
          id: current.operationId,
          failure: nativeErrorText(error, t),
        });
      }
    } finally {
      if (stopping.current === controller) stopping.current = null;
    }
  }

  function setInputValue(name: string, value: SequenceInputValue) {
    setProvided((previous) => ({
      definition,
      values: new Map(
        previous?.definition === definition ? previous.values : undefined,
      ).set(name, { ...value, error: parseAutomationHex(value.hex).error }),
    }));
  }

  function chooseInputFile(name: string) {
    if (composing || busy || fileRequest.current || command.current) return;
    inputSelection.current = { name, definition };
    inputFile.current?.click();
  }

  async function bindInputFile(file: File) {
    const selection = inputSelection.current;
    const signal = lifetime.current?.signal;
    if (
      !selection ||
      selection.definition !== definition ||
      composing ||
      !signal ||
      signal.aborted ||
      busy ||
      fileRequest.current ||
      command.current
    )
      return;
    // 换文件失败时保留掩码草稿，但不再授权旧值参与本次运行。
    const fail = (fileError: "size" | "read") =>
      setInputValue(selection.name, {
        hex: values?.get(selection.name)?.hex ?? "",
        fileError,
      });
    if (file.size === 0 || file.size > commandSequenceFrameBytes) {
      inputSelection.current = undefined;
      fail("size");
      return;
    }
    const isCurrent = () =>
      !signal.aborted &&
      inputSelection.current === selection &&
      activeDefinition.current === selection.definition;
    fileRequest.current = true;
    setFileBusy(true);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (!isCurrent()) return;
      if (bytes.byteLength !== file.size) {
        fail("read");
        return;
      }
      setInputValue(selection.name, {
        hex: formatHex(bytes),
        fileBytes: bytes.byteLength,
      });
    } catch {
      if (isCurrent()) fail("read");
    } finally {
      if (inputSelection.current === selection)
        inputSelection.current = undefined;
      fileRequest.current = false;
      if (!signal.aborted) setFileBusy(false);
    }
  }

  function clearSequenceFile({ name, definition }: SequenceInputSelection) {
    setSequenceFiles((previous) => {
      if (previous?.definition !== definition || !previous.sources.has(name))
        return previous;
      const sources = new Map(previous.sources);
      sources.delete(name);
      return { definition, sources };
    });
  }

  function keepSequenceFile(
    selection: SequenceInputSelection,
    file: SelectedFileResource | File,
    minimum: bigint,
  ) {
    const length =
      "reference" in file ? (parseU64(file.length) ?? 0n) : BigInt(file.size);
    if (length < minimum) {
      clearSequenceFile(selection);
      setSequenceFileError({
        ...selection,
        message: t("commandSequence.sequenceFileSmall", {
          bytes: minimum.toString(),
        }),
      });
      return;
    }
    setSequenceFiles((previous) => ({
      definition: selection.definition,
      sources: new Map(
        previous?.definition === selection.definition
          ? previous.sources
          : undefined,
      ).set(selection.name, file),
    }));
  }

  async function bindSequenceFile(name: string, minimum: bigint) {
    const signal = lifetime.current?.signal;
    if (
      !access ||
      !canChooseSequenceFile ||
      composing ||
      !signal ||
      signal.aborted ||
      busy ||
      fileRequest.current ||
      command.current
    )
      return;
    const selection = { name, definition };
    sequenceSelection.current = selection;
    setSequenceFileError(undefined);
    if (browserSequence) {
      browserSequenceFile.current?.click();
      return;
    }
    if (!access.pickSequenceFile) return;
    const isCurrent = () =>
      !signal.aborted &&
      sequenceSelection.current === selection &&
      activeDefinition.current === definition;
    fileRequest.current = true;
    setFileBusy(true);
    try {
      const selected = await access.pickSequenceFile(signal);
      if (!selected || !isCurrent()) return;
      const { reference } = selected;
      if (
        reference.hostId !== access.target.hostId ||
        reference.kind !== "file" ||
        !parseU64(reference.revision)
      )
        throw new ContractValidationError();
      keepSequenceFile(selection, selected, minimum);
    } catch (error) {
      if (isCurrent()) {
        clearSequenceFile(selection);
        setSequenceFileError({
          ...selection,
          message: nativeErrorText(error, t),
        });
      }
    } finally {
      if (sequenceSelection.current === selection)
        sequenceSelection.current = undefined;
      fileRequest.current = false;
      if (!signal.aborted) setFileBusy(false);
    }
  }

  async function open(file: File) {
    const signal = lifetime.current?.signal;
    if (!signal || composing || busy || fileRequest.current || command.current)
      return;
    triggerRef.current = document.getElementById(id + "-open");
    setFileIssue(undefined);
    if (!/\.json$/i.test(file.name) || file.size > commandSequenceMaxBytes) {
      setFileIssue({ action: "open" });
      return;
    }
    fileRequest.current = true;
    setFileBusy(true);
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(
        await file.arrayBuffer(),
      );
      if (signal.aborted) return;
      inspectSequenceDraft(text);
      if (!(await beforeReplace()) || signal.aborted) return;
      resetInputBindings();
      onDraftChange({ definition: text, saved: text });
      setNotice(undefined);
    } catch (error) {
      if (!signal.aborted)
        setFileIssue({
          action: "open",
          path: error instanceof CommandSequenceError ? error.path : undefined,
        });
    } finally {
      fileRequest.current = false;
      if (!signal.aborted) setFileBusy(false);
    }
  }

  async function save() {
    const signal = lifetime.current?.signal;
    if (composing || !plan || !signal || fileRequest.current || command.current)
      return;
    triggerRef.current = document.getElementById(id + "-save");
    setFileIssue(undefined);
    fileRequest.current = true;
    setFileBusy(true);
    try {
      if (
        (await saveTextExport("command-sequence.json", definition)) &&
        native &&
        !signal.aborted
      )
        onDraftChange((previous) => ({ ...previous, saved: definition }));
    } catch (error) {
      if (!signal.aborted)
        setFileIssue({ action: "save", message: nativeErrorText(error, t) });
    } finally {
      fileRequest.current = false;
      if (!signal.aborted) setFileBusy(false);
    }
  }

  async function replaceDefinition(choose: () => void) {
    const signal = lifetime.current?.signal;
    if (
      !busy &&
      signal &&
      (await beforeReplace()) &&
      !signal.aborted &&
      !command.current &&
      !fileRequest.current
    )
      choose();
  }

  const checking =
    !!credentialReview?.packet && credentialReview.receipt !== "missing";
  // 查询完成时主按钮可能变成可写重试。保留用户正在展开的预览，否则回到返回按钮。
  useLayoutEffect(() => {
    const back = credentialBack.current;
    if (!credentialReview?.packet || busy || !back) return;
    const focus = back.ownerDocument.activeElement;
    if (!focus?.closest("details")) back.focus();
  }, [credentialReview, busy]);
  const readOnlyReceipt =
    credentialReview?.receipt === "missing" &&
    restriction === "workbench.readOnly";
  const destinationId = id + "-destination";
  const changed = (pressInterrupted || run.phase === "changed") && !current;
  const progressText = t(
    run.phase === "starting" && run.submitted
      ? "commandSequence.submitting"
      : recoveryPending || packet
        ? "commandSequence.checkSubmission"
        : "calendar.preparing",
  );
  return (
    <section
      className="workbench-tool-form workbench-tool-form-fixed min-w-0"
      onKeyDownCapture={guardControlActivation}
    >
      <ScheduleDestination
        id={destinationId}
        access={access}
        restriction={restriction}
        changed={changed}
      />
      <div className="workbench-tool-page grid min-w-0 flex-1 content-start">
        {!actionId && (
          <p className="text-sm text-muted-foreground">
            {t("commandSequence.unavailable")}
          </p>
        )}
        <div className="workbench-form-grid workbench-sequence-form">
          <div className="grid min-w-0 content-start gap-2">
            <label className="text-sm font-medium" htmlFor={id + "-definition"}>
              {t("commandSequence.definition")}
            </label>
            <JsonTextarea
              ref={editor}
              id={id + "-definition"}
              className="workbench-sequence-source"
              disabled={busy}
              aria-invalid={!!error}
              aria-describedby={error ? id + "-error" : undefined}
              {...definitionInput}
            />
            {error && (
              <div id={id + "-error"} className="text-sm text-destructive">
                <p>
                  {error instanceof SequenceDefinitionLimitError
                    ? t("commandSequence.tooLarge", {
                        limit: commandSequenceMaxBytes / 1024,
                      })
                    : t("commandSequence.invalid", { path: error.path })}
                </p>
                <details className="text-xs">
                  <summary
                    className="cursor-pointer"
                    onKeyDown={guardActionEnter}
                  >
                    {t("commandSequence.details")}
                  </summary>
                  {error.message}
                </details>
              </div>
            )}
            <input
              type="file"
              accept=".json,application/json"
              hidden
              ref={localFile}
              onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = "";
                if (file) void open(file);
              }}
            />
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                {...protect}
                disabled={busy || composing}
                id={id + "-open"}
                aria-describedby={
                  fileIssue?.action === "open" ? id + "-file-error" : undefined
                }
                onClick={() => localFile.current?.click()}
              >
                {t("commandSequence.open")}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                {...protect}
                disabled={busy || composing || !plan}
                id={id + "-save"}
                aria-describedby={
                  fileIssue?.action === "save" ? id + "-file-error" : undefined
                }
                onClick={() => void save()}
              >
                {t(
                  native ? "commandSequence.save" : "commandSequence.download",
                )}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                {...protect}
                disabled={busy || composing}
                onClick={() =>
                  void replaceDefinition(() => setDefinition(example))
                }
              >
                {t("commandSequence.example")}
              </Button>
            </div>
            {fileIssue && (
              <p
                ref={alertRef}
                role="alert"
                tabIndex={-1}
                id={id + "-file-error"}
                className="text-sm text-destructive wrap-anywhere"
              >
                {fileIssue.action === "open" ? (
                  <>
                    {t("commandSequence.openRejected")}{" "}
                    {fileIssue.path
                      ? t("commandSequence.invalid", { path: fileIssue.path })
                      : t("commandSequence.fileInvalid")}
                  </>
                ) : (
                  fileIssue.message
                )}
              </p>
            )}
          </div>
          <div
            className="min-w-0 rounded-md border p-2"
            aria-labelledby={id + "-preview"}
          >
            <h3 id={id + "-preview"} className="mb-3 text-sm font-medium">
              {t("commandSequence.preview")}
            </h3>
            {inputs && (
              <fieldset className="mb-3 grid min-w-0 gap-2 text-sm">
                <legend className="mb-1 font-medium">
                  {t("commandSequence.inputs")}
                </legend>
                <p className="text-muted-foreground">
                  {t("commandSequence.inputsHelp")}
                </p>
                <input
                  type="file"
                  hidden
                  ref={inputFile}
                  disabled={busy}
                  onChange={(event) => {
                    const file = event.currentTarget.files?.[0];
                    event.currentTarget.value = "";
                    if (file) void bindInputFile(file);
                    else inputSelection.current = undefined;
                  }}
                />
                <div className="grid max-h-60 gap-2 overflow-auto p-0.5">
                  {inputs.names.map((name) => {
                    const value = values?.get(name);
                    const fileError = value?.fileError;
                    return (
                      <div key={name} className="grid min-w-0 gap-1">
                        <AutomationHexInput
                          masked
                          label={name}
                          {...inputDraft.field(name)}
                          error={value?.error}
                          sourceError={
                            fileError === "size"
                              ? t("commandSequence.inputFileSize", {
                                  max: commandSequenceFrameBytes,
                                })
                              : fileError === "read"
                                ? t("commandSequence.inputFileRead")
                                : undefined
                          }
                          disabled={busy}
                        >
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            {...protect}
                            aria-disabled={busy || composing}
                            aria-label={t(
                              "commandSequence.chooseInputFileFor",
                              {
                                name,
                              },
                            )}
                            onClick={() => chooseInputFile(name)}
                          >
                            {t("workbench.tools.chooseConfigurationFile")}
                          </Button>
                        </AutomationHexInput>
                        {value?.fileBytes !== undefined && (
                          <p role="status" className="text-muted-foreground">
                            {t("commandSequence.inputFileBound", {
                              bytes: value.fileBytes,
                            })}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
                {bindingError && (
                  <p role="status" className="text-destructive wrap-anywhere">
                    {t("commandSequence.inputsInvalid", {
                      path: bindingError.path,
                    })}
                  </p>
                )}
              </fieldset>
            )}
            {requiredFiles.size > 0 && (
              <fieldset className="mb-3 grid min-w-0 gap-2 text-sm">
                <legend className="mb-1 font-medium">
                  {t("commandSequence.sequenceFiles")}
                </legend>
                {!canChooseSequenceFile && (
                  <p className="text-muted-foreground">
                    {t("commandSequence.sequenceFileUnavailable")}
                  </p>
                )}
                {browserSequence && (
                  <input
                    type="file"
                    hidden
                    ref={browserSequenceFile}
                    onChange={(event) => {
                      const file = event.currentTarget.files?.[0];
                      event.currentTarget.value = "";
                      const selection = sequenceSelection.current;
                      sequenceSelection.current = undefined;
                      if (
                        !file ||
                        !selection ||
                        composing ||
                        selection.definition !== activeDefinition.current ||
                        command.current
                      )
                        return;
                      const minimum = requiredFiles.get(selection.name);
                      if (minimum !== undefined)
                        keepSequenceFile(selection, file, minimum);
                    }}
                  />
                )}
                {Array.from(requiredFiles, ([name, minimum]) => (
                  <div key={name} className="grid min-w-0 gap-1">
                    <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                      <span className="font-mono wrap-anywhere">{name}</span>
                      <div className="flex flex-wrap gap-1">
                        {currentFiles?.has(name) && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            aria-label={t(
                              "commandSequence.unbindSequenceFile",
                              {
                                name,
                              },
                            )}
                            {...protect}
                            aria-disabled={busy || composing}
                            onClick={(event) => {
                              if (
                                busy ||
                                composing ||
                                fileRequest.current ||
                                command.current
                              )
                                return;
                              sequenceSelection.current = undefined;
                              const choose =
                                event.currentTarget.nextElementSibling;
                              clearSequenceFile({ name, definition });
                              if (choose instanceof HTMLButtonElement)
                                choose.focus();
                            }}
                          >
                            {t("commandSequence.unbindFile")}
                          </Button>
                        )}
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          {...protect}
                          aria-disabled={
                            !canChooseSequenceFile || busy || composing
                          }
                          aria-label={t("commandSequence.bindSequenceFile", {
                            name,
                          })}
                          onClick={() => void bindSequenceFile(name, minimum)}
                        >
                          {t("workbench.tools.chooseConfigurationFile")}
                        </Button>
                      </div>
                    </div>
                    <p className="text-muted-foreground wrap-anywhere">
                      {currentFiles?.has(name)
                        ? t("commandSequence.sequenceFileBound", {
                            name: currentFiles.get(name)?.name ?? "",
                          })
                        : t("commandSequence.sequenceFileRequired")}
                    </p>
                    {sequenceFileError?.name === name &&
                      sequenceFileError.definition === definition && (
                        <p
                          role="status"
                          className="text-destructive wrap-anywhere"
                        >
                          {sequenceFileError.message}
                        </p>
                      )}
                  </div>
                ))}
                {tooManyBrowserBytes && (
                  <p role="status" className="text-destructive">
                    {t("commandSequence.browserFilesTooLarge")}
                  </p>
                )}
              </fieldset>
            )}
            {plan ? (
              <div
                className="workbench-sequence-preview overflow-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                tabIndex={0}
                aria-labelledby={id + "-preview"}
              >
                <Plan steps={plan} inputPaths={inputs?.paths} />
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">
                {t(
                  error
                    ? "commandSequence.previewInvalid"
                    : "commandSequence.previewEmpty",
                )}
              </p>
            )}
          </div>
        </div>
        {requiresCredentialExecution && !credentialAccess && (
          <p role="status" className="text-sm text-muted-foreground">
            {t("commandSequence.credentialUnavailable")}
          </p>
        )}
        {requiresCredentialExecution && credentialAccess && (
          <div className="grid gap-2 sm:grid-cols-2">
            {credentialSlots.map((slot) => (
              <CredentialNameField
                key={slot}
                label={t("commandSequence.bindCredential", { slot })}
                {...referenceDraft.field(slot)}
                confirmed={credentialNames.get(slot) ?? ""}
                disabled={busy}
              />
            ))}
          </div>
        )}
        {notice && (
          <p className="text-sm text-destructive" role="alert">
            {notice}
          </p>
        )}
        {run.phase === "finished" && run.result.attempts.length > 0 && (
          <details className="rounded-md border px-3 py-2 text-sm">
            <summary className="cursor-pointer" onKeyDown={guardActionEnter}>
              <span>{t("commandSequence.receipts")}</span>
              {" · "}
              {t("commandSequence.lastRun")}
            </summary>
            <ul className="grid gap-2 py-2">
              {run.result.attempts.map((attempt) => {
                const assertion = assertions?.get(attempt.path);
                return (
                  <li key={attempt.operationId} className="break-all">
                    <p>
                      <code>{attempt.path}</code> ·{" "}
                      {t(`repeatSend.outcome.${attempt.outcome}`)}
                    </p>
                    <code className="text-xs text-muted-foreground">
                      {attempt.operationId}
                    </code>
                    {assertion && (
                      <p>
                        {t("commandSequence.previewExpect", {
                          ms: assertion.timeoutMs,
                        })}{" "}
                        <code>{formatHex(assertion.response)}</code>
                      </p>
                    )}
                    {attempt.source && (
                      <p>
                        {t("commandSequence.rxRange", {
                          start: attempt.source.byteStart,
                          end: attempt.source.byteEnd,
                        })}
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
          </details>
        )}
      </div>
      <div className="workbench-tool-footer">
        <ScheduleStatus
          id={id + "-status"}
          composing={composing}
          statusRef={statusField}
          changed={changed}
        >
          {stopState?.failure && (
            <p role="alert" className="text-destructive">
              {stopState.failure}
            </p>
          )}
          {uploadPercent !== undefined ? (
            <Progress
              value={uploadPercent}
              aria-label={t("workbench.tools.browserFile.upload")}
            />
          ) : (
            run.phase === "starting" && <p>{progressText}</p>
          )}
          {current && (
            <>
              <p>
                {t(
                  cancelling
                    ? "repeatSend.cancelling"
                    : unobserved
                      ? "commandSequence.unobserved"
                      : !activeId
                        ? "commandSequence.readingResult"
                        : current.state === "queued"
                          ? "workbench.operation.queued"
                          : "commandSequence.running",
                )}
              </p>
              {!unobserved && current.progress && (
                <p>
                  {t("commandSequence.progress", {
                    count: current.progress.completed,
                  })}
                </p>
              )}
            </>
          )}
          {!current && previousId && (
            <span className="font-medium">{t("commandSequence.lastRun")}</span>
          )}
          {packet && !current && run.phase !== "starting" && (
            <p>{t("commandSequence.pendingReceipt")}</p>
          )}
          {run.phase === "failed" && !packet && (
            <p>
              {run.cancelled
                ? t("repeatSend.cancelled")
                : nativeErrorText({ code: run.code }, t)}
            </p>
          )}
          {run.phase === "finished" && (
            <>
              <p>
                {run.result.outcome === "completed"
                  ? t("commandSequence.completed")
                  : t(`repeatSend.outcome.${run.result.outcome}`)}
              </p>
              <p>
                {t("commandSequence.progress", {
                  count: run.result.completedSteps,
                })}
              </p>
              {run.result.outcome === "transmit_unconfirmed" && (
                <p>{t("commandSequence.writeStopped")}</p>
              )}
              {run.result.stoppedAt && (
                <p>
                  {t("commandSequence.stoppedAt", {
                    path: run.result.stoppedAt,
                  })}
                </p>
              )}
            </>
          )}
          {(current ||
            (run.phase === "finished" && run.operationId) ||
            (run.phase === "failed" && run.operationId)) && (
            <p className="select-text text-xs wrap-anywhere text-muted-foreground">
              {t("repeatSend.task", {
                id:
                  current?.operationId ??
                  (run.phase === "finished" || run.phase === "failed"
                    ? (run.operationId ?? "")
                    : ""),
              })}
            </p>
          )}
        </ScheduleStatus>
        <ScheduleActionRow
          operation={current}
          statusId={id + "-status"}
          destinationId={destinationId}
          busy={busy}
          recheck={
            access && unobserved && current
              ? {
                  label: t("commandSequence.retryObservation"),
                  onClick: () => {
                    statusField.current?.focus({ preventScroll: true });
                    setRun({ phase: "accepted", operation: current });
                  },
                }
              : undefined
          }
          stop={
            access?.cancel && current && isOperationActive(current.state)
              ? {
                  label: t("commandSequence.cancel"),
                  onClick: () => void cancel(),
                  disabled: !!cancelling,
                }
              : undefined
          }
        >
          {recoveryPending || packet ? (
            <Button
              type="button"
              ref={startButton}
              size="sm"
              {...protect}
              aria-describedby={destinationId}
              disabled={!actionId || busy || composing}
              onClick={() => {
                if (access && packet) {
                  void start({
                    intent: packet,
                    packet,
                    port: access.port,
                    assertions: sequenceAssertions(original ?? []),
                  });
                } else void start();
              }}
            >
              {t("commandSequence.checkSubmission")}
            </Button>
          ) : (
            <ScheduleStartButton
              composing={composing}
              inputs={[definition, values, currentFiles, credentialNames]}
              ref={startButton}
              access={access}
              actionId={actionId}
              restriction={restriction}
              destinationId={destinationId}
              onInterrupt={() => setPressInterrupted(true)}
              disabled={
                busy || !credentialsReady || !runtimeDefinition || !filesReady
              }
              onClick={() =>
                requiresCredentialExecution ? reviewCredentials() : void start()
              }
            >
              {t(
                requiresCredentialExecution && credentialAccess
                  ? "commandSequence.reviewCredentialRun"
                  : "commandSequence.start",
              )}
            </ScheduleStartButton>
          )}
          {uploadPercent !== undefined && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => uploadCancellation.current?.abort()}
            >
              {t("workbench.tools.browserFile.cancelUpload")}
            </Button>
          )}
        </ScheduleActionRow>
      </div>
      <Dialog
        open={!!credentialReview}
        onOpenChange={(open) => {
          if (!open && !busy) setCredentialReview(undefined);
        }}
      >
        {credentialReview && (
          <DialogContent
            className="grid-rows-[auto_minmax(0,1fr)_auto] gap-2 overflow-hidden sm:max-w-lg"
            initialFocusRef={credentialBack}
            returnFocusRef={busy ? statusField : startButton}
          >
            <DialogHeader>
              <DialogTitle>
                {t(
                  checking || readOnlyReceipt
                    ? "commandSequence.checkSubmission"
                    : credentialReview.packet
                      ? "commandSequence.retryTitle"
                      : "commandSequence.confirmCredentialRun",
                )}
              </DialogTitle>
              <DialogDescription
                ref={trackOverflowTabStop}
                className="max-h-[22dvh] overflow-y-auto font-medium wrap-anywhere select-text"
              >
                {t("credential.confirmTarget", {
                  port: credentialReview.port,
                  epoch: credentialReview.intent.target.sessionEpoch ?? "",
                })}
              </DialogDescription>
            </DialogHeader>
            <div
              className="app-scroll-dialog-body px-0.5 py-0.5"
              ref={trackOverflowTabStop}
            >
              <div className="grid gap-2">
                <dl className="grid gap-2">
                  {credentialReview.intent.credentials.map(
                    ({ slot, referenceId }) => (
                      <div
                        key={slot}
                        className="grid grid-cols-[minmax(0,1fr)_minmax(0,3fr)] gap-2 wrap-anywhere"
                      >
                        <dt>{slot}</dt>
                        <dd className="font-mono break-all select-text">
                          {referenceId}
                        </dd>
                      </div>
                    ),
                  )}
                </dl>
                {credentialReview.packet && original && (
                  <details className="min-w-0 text-sm">
                    <summary className="cursor-pointer">
                      {t("commandSequence.originalPreview")}
                    </summary>
                    <Plan steps={original} />
                  </details>
                )}
              </div>
            </div>
            <DialogFooter className="flex-row flex-wrap justify-end [&>p]:basis-full">
              {!reviewCurrent && !checking && !readOnlyReceipt && (
                <p className="text-sm text-destructive" role="alert">
                  {t(restriction ?? "credential.scopeChanged")}
                </p>
              )}
              {credentialReview.packet && !busy && (
                <p className="text-sm text-destructive" role="alert">
                  {t(
                    readOnlyReceipt
                      ? "commandSequence.readOnlyReceipt"
                      : credentialReview.receipt === "missing"
                        ? "commandSequence.retryWarning"
                        : credentialReview.receipt === "failed"
                          ? "commandSequence.receiptFailed"
                          : "commandSequence.pendingReceipt",
                  )}
                </p>
              )}
              {busy && (
                <p role="status" className="text-sm">
                  {progressText}
                </p>
              )}
              <DialogCancel
                id={id + "-credential-back"}
                ref={credentialBack}
                disabled={busy}
              >
                {t("credential.back")}
              </DialogCancel>
              <GuardedActionButton
                focusTargetId={id + "-credential-back"}
                scope={JSON.stringify([
                  reviewCurrent,
                  !!credentialReview.packet,
                  checking,
                  credentialAccess?.sessionRevision,
                  credentialAccess?.configurationRevision,
                ])}
                disabled={
                  busy || (checking ? !credentialAccess : !reviewCurrent)
                }
                onClick={() => void start(credentialReview)}
              >
                {t(
                  checking
                    ? "commandSequence.checkSubmission"
                    : credentialReview.packet
                      ? "commandSequence.retryOriginal"
                      : "commandSequence.confirmCredentialRun",
                )}
              </GuardedActionButton>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>
    </section>
  );
}
