import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { Operation } from "@serial-workbench/contracts";
import { ContractValidationError } from "@serial-workbench/contracts";
import {
  guardActionEnter,
  guardControlActivation,
} from "@/commands/guard-action-enter";
import { Button } from "@/components/ui/button";
import { SequenceDefinitionLimitError } from "./sequence-definition";
import {
  useScheduleGuard,
  type ScheduleAccess,
} from "./use-schedule-admission";
import {
  keepComposition,
  useDraftInput,
  useDraftPreedit,
} from "./use-draft-input";
import { useFileActionFocus } from "./use-file-action-focus";
import {
  ScheduleDestination,
  ScheduleStartButton,
} from "./schedule-destination";
import {
  SuiteResponseFault,
  initialFaultSettings,
  type ResponseFaultSettings,
} from "./suite-response-fault";
import { JsonTextarea } from "./json-textarea";
import { nativeErrorCode, nativeErrorText } from "@/lib/native-error";
import { isRecord } from "@/lib/settings-model";
import { isTauri, saveTextExport } from "@/lib/tauri";
import type { HostContextValue } from "@/providers/host-context";
import { useI18n } from "@/providers/i18n";
import { useUnsavedWork } from "@/providers/unsaved-work";
import { CommandSequenceError } from "../../../packages/plugin-sdk/examples/reference-automation/command-sequence-model";
import type { Dispatch, SetStateAction } from "react";
import type { CommandSequenceDraft } from "./command-sequence-tool";
import { TestSuiteResults } from "./test-suite-report";
import type { TestSuiteSessions } from "./test-suite-sessions";
import {
  readSequenceResult,
  sameSequence,
  type SequenceActionId,
} from "./sequence-workbench-model";
import {
  compileTestSuite,
  replaceTestSuiteCsv,
  runTestSuite,
  suiteCounts,
  testSuiteCsvCases,
  testSuiteMaxBytes,
  type TestSuiteReport,
} from "./test-suite";

type Access = Pick<
  HostContextValue,
  "invoke" | "waitForOperation" | "readFile"
> &
  ScheduleAccess & {
    prepareCase: (definition: string, signal: AbortSignal) => Promise<string>;
    cancel: (accepted: Operation, signal: AbortSignal) => Promise<void>;
  };
type Series = { key: string; reports: TestSuiteReport[] };
type CsvSelection = { index: number; definition: string };
type SuiteDraft = CommandSequenceDraft & { simulation?: ResponseFaultSettings };

// 会话重建时继续离线模拟。只有套件内容变化才重置样本和参数。
function replaceDefinition(draft: SuiteDraft, definition: string): SuiteDraft {
  return {
    ...draft,
    definition,
    simulation:
      draft.simulation && draft.definition !== definition
        ? initialFaultSettings
        : draft.simulation,
  };
}

export type TestSuiteWorkspace = TestSuiteSessions & {
  draft: SuiteDraft;
  onDraftChange: Dispatch<SetStateAction<SuiteDraft>>;
  series: readonly Series[];
  onSeriesChange: Dispatch<SetStateAction<readonly Series[]>>;
};
const example = JSON.stringify(
  {
    version: 1,
    name: "Virtual Echo",
    cases: [
      {
        name: "Echo 53",
        sequence: {
          version: 1,
          steps: [{ kind: "send", hex: "53", expect: { hex: "53" } }],
        },
      },
      {
        name: "Echo 54",
        sequence: {
          version: 1,
          steps: [{ kind: "send", hex: "54", expect: { hex: "54" } }],
        },
      },
    ],
  },
  null,
  2,
);

const dataExample = JSON.stringify(
  {
    version: 1,
    name: "Virtual Echo CSV",
    cases: [
      {
        name: "Echo payload",
        sequence: {
          version: 1,
          steps: [
            {
              kind: "send",
              hex: "${payload}",
              expect: { hex: "${payload}" },
            },
          ],
        },
        data: {
          csv: "Byte\n83\n84\n",
          bindings: { payload: { column: "Byte", type: "u8" } },
        },
      },
    ],
  },
  null,
  2,
);

type TestSuiteToolProps = TestSuiteWorkspace & {
  access?: Access;
  actionId?: SequenceActionId;
  beforeReplace: () => Promise<boolean>;
  scopeKey: string;
  sessionKey: string;
};

export function TestSuiteTool(props: TestSuiteToolProps) {
  // 同一会话重配时保留按压中断提示，执行与结果仍按配置版本隔离。
  const [pressInterrupted, setPressInterrupted] = useState(false);
  return (
    <TestSuitePanel
      key={props.scopeKey}
      {...props}
      pressInterrupted={pressInterrupted}
      setPressInterrupted={setPressInterrupted}
    />
  );
}

function TestSuitePanel({
  access,
  actionId,
  beforeReplace,
  draft,
  onDraftChange,
  series,
  onSeriesChange,
  scopeKey,
  sessionKey,
  unresolvedSessions,
  onUnresolvedSessionsChange,
  pressInterrupted,
  setPressInterrupted,
}: TestSuiteToolProps & {
  pressInterrupted: boolean;
  setPressInterrupted: (value: boolean) => void;
}) {
  const { t } = useI18n();
  const id = useId();
  const { definition, saved } = draft;
  const [progress, setProgress] = useState<TestSuiteReport>();
  const { simulation } = draft;
  const simulate = !!simulation;
  const setSimulation = (settings?: ResponseFaultSettings) =>
    onDraftChange((previous) =>
      previous === draft ? { ...previous, simulation: settings } : previous,
    );
  const [busy, setBusy] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [fileBusy, setFileBusy] = useState(false);
  const [notice, setNotice] = useState<string>();
  const scope = useRef<AbortController | null>(null);
  const controller = useRef<AbortController | null>(null);
  const running = useRef<
    ReturnType<typeof runTestSuite<Operation>> | undefined
  >(undefined);
  const [interrupted, setInterrupted] = useState(false);
  const interrupt = useCallback(() => {
    if (!running.current) return;
    running.current.interrupt();
    setInterrupted(true);
  }, []);
  const restriction = useScheduleGuard(access, actionId, interrupt);
  const editor = useDraftInput();
  const executionStatus = useRef<HTMLParagraphElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const filePending = useRef(false);
  const csvInput = useRef<HTMLInputElement>(null);
  const csvSelection = useRef<CsvSelection | null>(null);
  const [importIssue, setImportIssue] = useState<{
    index?: number;
    path?: string;
  }>();
  const { triggerRef: importTrigger, alertRef: importAlert } =
    useFileActionFocus(fileBusy);
  useEffect(() => {
    const controller = new AbortController();
    scope.current = controller;
    return () => controller.abort();
  }, []);

  const parsed = useMemo(() => {
    if (definition.length <= testSuiteMaxBytes && !definition.trim()) return {};
    try {
      return { suite: compileTestSuite(definition) };
    } catch (error) {
      if (!(error instanceof CommandSequenceError)) throw error;
      return { error };
    }
  }, [definition]);
  const csvCases = useMemo(
    () =>
      parsed.error instanceof SequenceDefinitionLimitError
        ? []
        : testSuiteCsvCases(definition),
    [definition, parsed.error],
  );
  const rounds = parsed.suite?.cases.filter((item) => item.source).length ?? 0;
  const key = parsed.suite
    ? JSON.stringify([scopeKey, rounds > 0 ? definition : parsed.suite])
    : undefined;
  const history = access
    ? (series.find((item) => item.key === key)?.reports ?? [])
    : [];
  const report = simulate ? undefined : busy ? progress : history.at(-1);
  const results = useRef<HTMLDivElement>(null);
  const wasRunning = useRef(false);
  useLayoutEffect(() => {
    // 跟随当前轮次，用户转去查看其他内容后不抢滚动位置。
    if (document.activeElement === executionStatus.current) {
      if (busy)
        results.current
          ?.querySelector('[aria-current="step"]')
          ?.scrollIntoView({ block: "nearest" });
      else if (wasRunning.current)
        results.current?.scrollIntoView({ block: "start" });
    }
    wasRunning.current = busy;
  }, [busy, progress]);
  const needsNewSession = unresolvedSessions.has(sessionKey);
  const setDefinition = (value: string) => {
    setImportIssue(undefined);
    onDraftChange((previous) => replaceDefinition(previous, value));
  };
  const {
    composing,
    input: definitionInput,
    reset: resetPreedit,
  } = useDraftPreedit(definition, setDefinition);
  const replaceDisabled = busy || fileBusy || composing;

  useUnsavedWork({
    id,
    label: t("testSuite.definition"),
    dirty: composing || definition !== saved || busy,
    retainAfterUnmount: false,
    discard: () => {
      controller.current?.abort();
      resetPreedit();
      setDefinition(saved);
    },
  });

  async function start() {
    const lifetime = scope.current?.signal;
    if (
      composing ||
      !lifetime ||
      simulate ||
      restriction ||
      !access ||
      !actionId ||
      !parsed.suite ||
      !key ||
      needsNewSession ||
      controller.current ||
      filePending.current
    )
      return;
    executionStatus.current?.focus({ preventScroll: true });
    const current = new AbortController();
    const signal = AbortSignal.any([current.signal, lifetime]);
    controller.current = current;
    setImportIssue(undefined);
    setProgress(undefined);
    setPressInterrupted(false);
    setInterrupted(false);
    setBusy(true);
    setNotice(undefined);
    try {
      const execution = runTestSuite<Operation>(
        parsed.suite,
        {
          prepare: access.prepareCase,
          async invoke(definition, startEventSeq, signal) {
            onUnresolvedSessionsChange(
              (sessions) => new Set([...sessions, sessionKey]),
            );
            const accepted = await access.invoke(
              {
                actionId,
                target: access.target,
                params: { definition, startEventSeq },
                executionMode: "independent",
              },
              signal,
            );
            if (
              accepted.actionId !== actionId ||
              accepted.executionMode !== "independent" ||
              !sameSequence(accepted, access.target)
            )
              throw new ContractValidationError(
                "Test case belongs to another session",
              );
            return accepted;
          },
          async observe(accepted, signal) {
            let terminal: Operation;
            try {
              terminal = await access.waitForOperation(accepted, signal);
            } catch (error) {
              if (
                isRecord(error) &&
                error.operationId === accepted.operationId &&
                error.executionHostId === access.target.hostId
              ) {
                if (error.operationState === "cancelled")
                  return { status: "cancelled" };
                if (error.operationState === "failed")
                  return {
                    status: "failed",
                    reason: nativeErrorCode(error) ?? "operation_failed",
                  };
              }
              throw error;
            }
            const result = await readSequenceResult(
              accepted,
              terminal,
              access.target,
              access.readFile,
              signal,
            );
            if (result.outcome !== "completed")
              return { status: "failed", reason: result.outcome };
            const unresolvedReplies =
              !result.attempts.length ||
              result.attempts.some(
                (entry) =>
                  entry.outcome === "response_timeout" ||
                  entry.outcome === "written",
              );
            signal.throwIfAborted();
            if (!unresolvedReplies)
              onUnresolvedSessionsChange((sessions) => {
                const next = new Set(sessions);
                next.delete(sessionKey);
                return next;
              });
            return { status: "passed", unresolvedReplies };
          },
          cancel: access.cancel,
        },
        signal,
        setProgress,
        (error) => {
          if (controller.current !== current || signal.aborted) return;
          setStopping(false);
          setInterrupted(true);
          setNotice(nativeErrorText(error, t));
        },
      );
      running.current = execution;
      const result = await execution.finished;
      signal.throwIfAborted();
      setNotice(undefined);
      onSeriesChange((previous) => {
        const reports =
          previous.find((item) => item.key === key)?.reports ?? [];
        return [
          ...previous.filter((item) => item.key !== key),
          { key, reports: [...reports, result].slice(-8) },
        ].slice(-4);
      });
    } catch (error) {
      if (!signal.aborted) setNotice(nativeErrorText(error, t));
    } finally {
      if (controller.current === current) {
        controller.current = null;
        running.current = undefined;
        if (!lifetime.aborted) {
          setBusy(false);
          setStopping(false);
        }
      }
    }
  }

  function stop() {
    executionStatus.current?.focus({ preventScroll: true });
    const execution = running.current;
    if (!execution) {
      controller.current?.abort();
      return;
    }
    setNotice(undefined);
    setStopping(true);
    void execution.stop();
  }

  async function open(file: File, selection?: CsvSelection) {
    const signal = scope.current?.signal;
    if (
      !signal ||
      controller.current ||
      filePending.current ||
      (selection && selection.definition !== definition)
    )
      return;

    const extension = selection ? /\.csv$/i : /\.json$/i;
    importTrigger.current = document.getElementById(
      selection ? id + "-csv-" + selection.index : id + "-open",
    );
    setNotice(undefined);
    setImportIssue(undefined);
    if (!extension.test(file.name) || file.size > testSuiteMaxBytes) {
      setImportIssue({ index: selection?.index });
      return;
    }
    filePending.current = true;
    setFileBusy(true);
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(
        await file.arrayBuffer(),
      );
      signal.throwIfAborted();
      if (selection) {
        const next = replaceTestSuiteCsv(
          selection.definition,
          selection.index,
          text,
        );
        onDraftChange((previous) =>
          previous.definition === selection.definition
            ? replaceDefinition(previous, next)
            : previous,
        );
      } else {
        compileTestSuite(text);
        if ((await beforeReplace()) && !signal.aborted) {
          onDraftChange((previous) => ({
            ...replaceDefinition(previous, text),
            saved: text,
          }));
        }
      }
    } catch (error) {
      if (!signal.aborted)
        setImportIssue({
          index: selection?.index,
          path: error instanceof CommandSequenceError ? error.path : undefined,
        });
    } finally {
      filePending.current = false;
      if (!signal.aborted) setFileBusy(false);
    }
  }

  async function loadExample(value: string) {
    const signal = scope.current?.signal;
    if (
      signal &&
      (await beforeReplace()) &&
      !signal.aborted &&
      !controller.current &&
      !filePending.current
    ) {
      setDefinition(value);
      setNotice(undefined);
    }
  }

  async function save(name: string, content: string) {
    const signal = scope.current?.signal;
    if (composing || !signal || controller.current || filePending.current)
      return;
    filePending.current = true;
    setFileBusy(true);
    try {
      const saved = await saveTextExport(name, content);
      if (name === "test-suite.json" && saved && isTauri() && !signal.aborted)
        onDraftChange((previous) => ({ ...previous, saved: content }));
    } catch (error) {
      if (!signal.aborted) setNotice(nativeErrorText(error, t));
    } finally {
      filePending.current = false;
      if (!signal.aborted) setFileBusy(false);
    }
  }

  const importMessage = importIssue && (
    <p
      id={id + "-import-error"}
      ref={importAlert}
      tabIndex={-1}
      role="alert"
      className="text-sm text-destructive wrap-anywhere"
    >
      {t(
        importIssue.index === undefined
          ? "testSuite.openRejected"
          : "testSuite.csvRejected",
      )}{" "}
      {importIssue.path
        ? t("commandSequence.invalid", { path: importIssue.path })
        : t(
            importIssue.index === undefined
              ? "commandSequence.fileInvalid"
              : "testSuite.invalidCsv",
          )}
    </p>
  );
  const reportInterrupted = report?.cases.some(
    (item) => item.reason === "scope_changed",
  );
  const changed =
    !busy && !simulate && (pressInterrupted || !!reportInterrupted);
  const status = busy
    ? t(
        stopping
          ? "testSuite.stopping"
          : interrupted
            ? "testSuite.settling"
            : "testSuite.running",
        {
          completed: report?.cases.length ?? 0,
          total: parsed.suite?.cases.length ?? 0,
        },
      )
    : access && needsNewSession && !simulate
      ? t("testSuite.needsNewSession")
      : report && !reportInterrupted
        ? t("testSuite.sample", {
            passed: suiteCounts(report).passed,
            total: report.cases.length,
          })
        : undefined;

  return (
    <section
      className="workbench-tool-form workbench-tool-form-fixed min-w-0"
      onKeyDownCapture={guardControlActivation}
    >
      {access ? (
        <ScheduleDestination
          id={id + "-destination"}
          access={access}
          restriction={restriction}
          changed={changed}
          changedMessage={
            pressInterrupted ? "repeatSend.changed" : "testSuite.interrupted"
          }
        />
      ) : (
        <p id={id + "-destination"}>{t("testSuite.unavailable")}</p>
      )}
      <div className="workbench-tool-page grid flex-1 min-w-0 content-start">
        <div hidden={busy} className="grid min-w-0 gap-1">
          <label htmlFor={id}>{t("testSuite.definition")}</label>
          <JsonTextarea
            ref={editor}
            id={id}
            {...definitionInput}
            className="min-h-40"
            disabled={busy || fileBusy}
            aria-invalid={Boolean(parsed.error)}
            aria-describedby={parsed.error ? id + "-error" : undefined}
          />
          {parsed.error && (
            <p
              id={id + "-error"}
              role="alert"
              className="text-sm text-destructive"
            >
              {parsed.error instanceof SequenceDefinitionLimitError
                ? t("commandSequence.tooLarge", {
                    limit: testSuiteMaxBytes / 1024,
                  })
                : t("commandSequence.invalid", { path: parsed.error.path })}
            </p>
          )}
        </div>
        {notice && (
          <p
            role="alert"
            className="wrap-anywhere text-sm text-destructive"
            title={busy ? notice : undefined}
            aria-description={busy ? notice : undefined}
          >
            {busy ? t("testSuite.stopFailed") : notice}
          </p>
        )}
        <input
          hidden
          type="file"
          accept=".json,application/json"
          ref={fileInput}
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (file) void open(file);
          }}
        />
        <input
          hidden
          type="file"
          accept=".csv,text/csv"
          ref={csvInput}
          onChange={(event) => {
            const selection = csvSelection.current;
            csvSelection.current = null;
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (file && selection) void open(file, selection);
          }}
        />
        <div hidden={busy} className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            {...(composing && keepComposition)}
            disabled={replaceDisabled}
            id={id + "-open"}
            aria-describedby={
              importIssue && importIssue.index === undefined
                ? id + "-import-error"
                : undefined
            }
            onClick={() => fileInput.current?.click()}
          >
            {t("commandSequence.open")}
          </Button>
          <Button
            variant="outline"
            {...(composing && keepComposition)}
            disabled={replaceDisabled || !parsed.suite}
            onClick={() => void save("test-suite.json", definition)}
          >
            {t(isTauri() ? "commandSequence.save" : "commandSequence.download")}
          </Button>
          <Button
            variant="outline"
            {...(composing && keepComposition)}
            disabled={replaceDisabled}
            onClick={() => void loadExample(example)}
          >
            {t("commandSequence.example")}
          </Button>
          <Button
            variant="outline"
            {...(composing && keepComposition)}
            disabled={replaceDisabled}
            onClick={() => void loadExample(dataExample)}
          >
            {t("testSuite.dataExample")}
          </Button>
          <Button
            variant={simulate ? "default" : "outline"}
            aria-pressed={simulate}
            {...(composing && keepComposition)}
            disabled={replaceDisabled || (!simulate && !parsed.suite)}
            onClick={() =>
              setSimulation(simulate ? undefined : initialFaultSettings)
            }
          >
            {t("responseFault.title")}
          </Button>
        </div>
        {importIssue?.index === undefined && importMessage}
        {simulate && (
          <p role="status" className="text-sm wrap-anywhere">
            {t("responseFault.hint")}
          </p>
        )}
        {simulation && parsed.suite && (
          <SuiteResponseFault
            key={key}
            settings={simulation}
            onChange={setSimulation}
            suite={parsed.suite}
            disabled={fileBusy}
            onSave={(json) => void save("response-fault.json", json)}
          />
        )}
        {csvCases.length > 0 && (
          <details hidden={busy} className="min-w-0">
            <summary onKeyDown={guardActionEnter}>
              {t("testSuite.csvInputs")}
            </summary>
            <ul className="grid min-w-0 divide-y px-4">
              {csvCases.map(({ index, name }) => (
                <li key={index} className="grid min-w-0 gap-1 py-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="min-w-0 flex-1 text-sm wrap-anywhere">
                      {name}
                    </span>
                    <Button
                      id={id + "-csv-" + index}
                      aria-describedby={
                        importIssue?.index === index
                          ? id + "-import-error"
                          : undefined
                      }
                      variant="outline"
                      aria-label={t("testSuite.importCsv", { name })}
                      {...(composing && keepComposition)}
                      disabled={replaceDisabled}
                      onClick={() => {
                        csvSelection.current = { index, definition };
                        csvInput.current?.click();
                      }}
                    >
                      {t("testSuite.replaceCsv")}
                    </Button>
                  </div>
                  {importIssue?.index === index && importMessage}
                </li>
              ))}
            </ul>
          </details>
        )}
        {!busy && rounds > 0 && (
          <p className="text-sm">
            {t("testSuite.dataRounds", {
              total: parsed.suite?.cases.length ?? 0,
            })}
          </p>
        )}
        {(report || (busy && parsed.suite)) && (
          <div ref={results} className="min-w-0">
            <TestSuiteResults
              report={report}
              history={history}
              live={
                busy && parsed.suite
                  ? { suite: parsed.suite, settling: stopping || interrupted }
                  : undefined
              }
              fileBusy={fileBusy}
              onSave={save}
            />
          </div>
        )}
      </div>
      <div className="workbench-tool-footer">
        <p
          role={
            simulate || (changed && !needsNewSession) ? undefined : "status"
          }
          tabIndex={-1}
          ref={executionStatus}
          className="me-auto min-w-0 flex-1 basis-44 text-sm wrap-anywhere"
        >
          {pressInterrupted && report && !needsNewSession && status && (
            <span className="font-medium">{t("commandSequence.lastRun")} </span>
          )}
          {status}
        </p>
        <div className="flex min-w-0 flex-wrap justify-end gap-2">
          <ScheduleStartButton
            composing={composing}
            inputs={[definition, simulate]}
            size="default"
            access={access}
            actionId={actionId}
            restriction={restriction}
            destinationId={id + "-destination"}
            onInterrupt={() => setPressInterrupted(true)}
            disabled={
              simulate || !parsed.suite || needsNewSession || busy || fileBusy
            }
            onClick={() => void start()}
          >
            {t("testSuite.run")}
          </ScheduleStartButton>
          {busy && (
            <Button variant="outline" disabled={stopping} onClick={stop}>
              {t("testSuite.stop")}
            </Button>
          )}
        </div>
      </div>
    </section>
  );
}
