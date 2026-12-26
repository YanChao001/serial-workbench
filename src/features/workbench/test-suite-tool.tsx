import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import type { Operation } from "@serial-workbench/contracts";
import { ContractValidationError } from "@serial-workbench/contracts";
import { guardControlActivation } from "@/commands/guard-action-enter";
import { Button } from "@/components/ui/button";
import { SequenceDefinitionLimitError } from "./sequence-definition";
import {
  useScheduleGuard,
  type ScheduleAccess,
} from "./use-schedule-admission";
import { useDraftInput } from "./use-draft-input";
import { ScheduleDestination } from "./schedule-destination";
import {
  SuiteResponseFault,
  initialFaultSettings,
  type ResponseFaultSettings,
} from "./suite-response-fault";
import { Textarea } from "@/components/ui/textarea";
import { nativeErrorCode, nativeErrorText } from "@/lib/native-error";
import { isRecord } from "@/lib/settings-model";
import { isTauri, saveTextExport } from "@/lib/tauri";
import type { HostContextValue } from "@/providers/host-context";
import { useI18n } from "@/providers/i18n";
import { useUnsavedWork } from "@/providers/unsaved-work";
import { CommandSequenceError } from "../../../packages/plugin-sdk/examples/reference-automation/command-sequence-model";
import type { Dispatch, SetStateAction } from "react";
import type { CommandSequenceDraft } from "./command-sequence-tool";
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
  suiteHtml,
  suiteJUnit,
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

export function TestSuiteTool({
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
}: TestSuiteWorkspace & {
  access?: Access;
  actionId?: SequenceActionId;
  beforeReplace: () => Promise<boolean>;
  scopeKey: string;
  sessionKey: string;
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
  const csvSelection = useRef<{ index: number; definition: string } | null>(
    null,
  );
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
  const report = busy ? progress : history.at(-1);
  const needsNewSession = unresolvedSessions.has(sessionKey);
  const setDefinition = (value: string) =>
    onDraftChange((previous) => replaceDefinition(previous, value));

  useUnsavedWork({
    id,
    label: t("testSuite.definition"),
    dirty: definition !== saved || busy,
    retainAfterUnmount: false,
    discard: () => {
      controller.current?.abort();
      setDefinition(saved);
    },
  });

  async function start() {
    const lifetime = scope.current?.signal;
    if (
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
    setProgress(undefined);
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
          setNotice(nativeErrorText(error, t));
        },
      );
      running.current = execution;
      const result = await execution.finished;
      signal.throwIfAborted();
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
    setStopping(true);
    void execution.stop();
  }

  async function open(file: File) {
    const signal = scope.current?.signal;
    if (!signal || controller.current || filePending.current) return;
    if (!/\.json$/i.test(file.name) || file.size > testSuiteMaxBytes) {
      setNotice(t("commandSequence.fileInvalid"));
      return;
    }
    filePending.current = true;
    setFileBusy(true);
    try {
      const definition = new TextDecoder("utf-8", { fatal: true }).decode(
        await file.arrayBuffer(),
      );
      signal.throwIfAborted();
      compileTestSuite(definition);
      if ((await beforeReplace()) && !signal.aborted) {
        onDraftChange((previous) => ({
          ...replaceDefinition(previous, definition),
          saved: definition,
        }));
        setNotice(undefined);
      }
    } catch (error) {
      if (!signal.aborted)
        setNotice(
          error instanceof CommandSequenceError
            ? t("commandSequence.invalid", { path: error.path })
            : t("commandSequence.fileInvalid"),
        );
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

  async function importCsv(
    file: File,
    selection: { index: number; definition: string },
  ) {
    const signal = scope.current?.signal;
    if (
      !signal ||
      controller.current ||
      filePending.current ||
      selection.definition !== definition
    )
      return;
    if (!/\.csv$/i.test(file.name) || file.size > testSuiteMaxBytes) {
      setNotice(t("testSuite.invalidCsv"));
      return;
    }
    filePending.current = true;
    setFileBusy(true);
    try {
      const csv = new TextDecoder("utf-8", { fatal: true }).decode(
        await file.arrayBuffer(),
      );
      signal.throwIfAborted();
      const next = replaceTestSuiteCsv(
        selection.definition,
        selection.index,
        csv,
      );
      onDraftChange((previous) =>
        previous.definition === selection.definition
          ? replaceDefinition(previous, next)
          : previous,
      );
      setNotice(undefined);
    } catch (error) {
      if (!signal.aborted)
        setNotice(
          error instanceof CommandSequenceError
            ? t("commandSequence.invalid", { path: error.path })
            : t("testSuite.invalidCsv"),
        );
    } finally {
      filePending.current = false;
      if (!signal.aborted) setFileBusy(false);
    }
  }

  async function save(name: string, content: string) {
    const signal = scope.current?.signal;
    if (!signal || controller.current || filePending.current) return;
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

  const changed = report?.cases.some((item) => item.reason === "scope_changed");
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
    : access && needsNewSession
      ? t("testSuite.needsNewSession")
      : report && !simulate && !changed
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
          access={access}
          restriction={restriction}
          changed={!!changed && !busy}
          changedMessage="testSuite.interrupted"
        />
      ) : (
        <p>{t("testSuite.unavailable")}</p>
      )}
      <div className="workbench-tool-page grid flex-1 min-w-0 content-start">
        <div className="grid min-w-0 gap-1">
          <label htmlFor={id}>{t("testSuite.definition")}</label>
          <Textarea
            ref={editor}
            id={id}
            value={definition}
            onChange={(event) => setDefinition(event.currentTarget.value)}
            className="min-h-40 font-mono text-xs"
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
          <p role="alert" className="wrap-anywhere text-sm text-destructive">
            {notice}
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
            if (file && selection) void importCsv(file, selection);
          }}
        />
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            disabled={busy || fileBusy}
            onClick={() => fileInput.current?.click()}
          >
            {t("commandSequence.open")}
          </Button>
          <Button
            variant="outline"
            disabled={busy || fileBusy || !parsed.suite}
            onClick={() => void save("test-suite.json", definition)}
          >
            {t(isTauri() ? "commandSequence.save" : "commandSequence.download")}
          </Button>
          <Button
            variant="outline"
            disabled={busy || fileBusy}
            onClick={() => void loadExample(example)}
          >
            {t("commandSequence.example")}
          </Button>
          <Button
            variant="outline"
            disabled={busy || fileBusy}
            onClick={() => void loadExample(dataExample)}
          >
            {t("testSuite.dataExample")}
          </Button>
          <Button
            variant={simulate ? "default" : "outline"}
            aria-pressed={simulate}
            disabled={busy || fileBusy || (!simulate && !parsed.suite)}
            onClick={() =>
              setSimulation(simulate ? undefined : initialFaultSettings)
            }
          >
            {t("responseFault.title")}
          </Button>
        </div>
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
          <details>
            <summary>{t("testSuite.csvInputs")}</summary>
            <div className="mt-2 flex flex-wrap gap-2">
              {csvCases.map(({ index, name }) => (
                <Button
                  key={index}
                  variant="outline"
                  disabled={busy || fileBusy}
                  onClick={() => {
                    csvSelection.current = { index, definition };
                    csvInput.current?.click();
                  }}
                >
                  {t("testSuite.importCsv", { name })}
                </Button>
              ))}
            </div>
          </details>
        )}
        {!busy && rounds > 0 && (
          <p className="text-sm">
            {t("testSuite.dataRounds", {
              total: parsed.suite?.cases.length ?? 0,
            })}
          </p>
        )}
        {report && (
          <div className="grid gap-3">
            <table className="w-full table-fixed text-sm">
              <caption className="text-start">{t("testSuite.results")}</caption>
              <thead>
                <tr>
                  <th scope="col" className="text-start">
                    {t("testSuite.case")}
                  </th>
                  <th scope="col" className="text-start">
                    {t("testSuite.status")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {report.cases.map((item) => (
                  <tr key={JSON.stringify([item.name, item.source])}>
                    <td className="break-all py-1">
                      {item.name}
                      {item.source && (
                        <span className="block text-xs">
                          {t(
                            item.source.kind === "csv"
                              ? "testSuite.csvLine"
                              : "testSuite.tableRow",
                            { row: item.source.row },
                          )}
                        </span>
                      )}
                    </td>
                    <td className="wrap-anywhere py-1">
                      {t(`testSuite.status.${item.status}`)}
                      {item.reason && (
                        <>
                          {" "}
                          {item.reason === "scope_changed" ? (
                            <span className="block text-xs text-muted-foreground">
                              {t("testSuite.caseInterrupted")}
                            </span>
                          ) : item.reason === "FILE_PROTOCOL_CONFLICT" ? (
                            t("nativeError.fileProtocolConflict")
                          ) : (
                            <code className="text-xs">{item.reason}</code>
                          )}
                        </>
                      )}
                      {item.operationId && (
                        <code className="block text-xs">
                          {item.operationId}
                        </code>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!busy && (
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  disabled={fileBusy}
                  onClick={() =>
                    void save("test-suite-report.xml", suiteJUnit(report))
                  }
                >
                  {t("testSuite.junit")}
                </Button>
                <Button
                  variant="outline"
                  disabled={fileBusy}
                  onClick={() =>
                    void save(
                      "test-suite-report.html",
                      suiteHtml(report, history),
                    )
                  }
                >
                  {t("testSuite.html")}
                </Button>
              </div>
            )}
          </div>
        )}
        {history.length > 1 && (
          <ol
            aria-label={t("testSuite.history")}
            className="grid gap-1 text-sm"
          >
            {history.map((sample, index) => {
              const counts = suiteCounts(sample);
              return (
                <li key={sample.startedAt + index}>
                  <time dateTime={sample.startedAt}>{sample.startedAt}</time>{" "}
                  {t("testSuite.sample", {
                    passed: counts.passed,
                    total: sample.cases.length,
                  })}
                </li>
              );
            })}
          </ol>
        )}
      </div>
      <div className="workbench-tool-footer">
        <p
          role={
            simulate || (!busy && changed && !needsNewSession)
              ? undefined
              : "status"
          }
          tabIndex={-1}
          ref={executionStatus}
          className="me-auto min-w-0 flex-1 basis-44 text-sm wrap-anywhere"
        >
          {status}
        </p>
        <div className="flex min-w-0 flex-wrap justify-end gap-2">
          <Button
            disabled={
              simulate ||
              !!restriction ||
              !access ||
              !actionId ||
              !parsed.suite ||
              needsNewSession ||
              busy ||
              fileBusy
            }
            onClick={() => void start()}
          >
            {t("testSuite.run")}
          </Button>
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
