import type { WorkspaceChartBinding } from "@serial-workbench/contracts";
import {
  lazy,
  Suspense,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { Link } from "react-router-dom";
import { waitForHost } from "@serial-workbench/host-client";
import {
  ContractValidationError,
  type Call,
  type StreamItem,
  type Target,
} from "@serial-workbench/contracts";
import {
  guardControlActivation,
  guardActionEnter,
} from "@/commands/guard-action-enter";
import { useDraftFields } from "./use-draft-input";
import { pasteSeparatedLines } from "./single-line-paste";
import { framingRequestText, type FramingSummary } from "./parser-summary";
import { OptionsSelect } from "@/components/options-select";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { MessageKey } from "@/i18n/zh-CN";
import {
  matchesOperationUpdate,
  matchesSessionOperation,
} from "@/lib/host-target";
import { readVerifiedFile } from "@/lib/host-reader";
import { notifyMessage } from "@/lib/notifications";
import { frameSources } from "./field-chart-model";
import { nativeErrorText } from "@/lib/native-error";
import type { HostContextValue } from "@/providers/host-context";
import { useI18n } from "@/providers/i18n";
import { useUnsavedWork } from "@/providers/unsaved-work";
import {
  framingAction,
  validateFramingDraft,
  type FramingInput,
  framingSourceItems,
  initialFramingDraft,
  parseFramingPage,
  receivedFramingRange,
  selectedFramingRange,
  type FramingDraft,
  type FramingFrame,
  type FramingMode,
  type FramingPage,
} from "./framing-model";
import { useToolAction } from "./transfer-capture-actions";
import type { OperationInputReader } from "./operation-input";
import type { ProtocolDefinitionFileAccess } from "./protocol-definition-file";
import type { ModbusTransactionAccess } from "./modbus-transaction";
import type { OpenModbus } from "./modbus-navigation";
import { ProtocolFieldsTool, ProtocolToolGroup } from "./protocol-fields-tool";
import { fixedFramingRules } from "./live-fixed-framing";
import type { FramingInspection } from "./framing-anomalies-model";
import { WorkbenchNotice } from "./workbench-notice";
import type {
  ChartSourceReveal,
  ChartSourceSelection,
} from "./stream-chart-selection";
import type { HostConnection } from "@/lib/host-client";
import type { ProtocolLearningAccess } from "./protocol-learning-model";
import type { FrameCodecSpec, useFramingScanner } from "./framing-action";
import { FramingHex } from "./framing-hex";
const FrameCodec = lazy(() => import("./frame-codec"));

const ProtocolLearningTool = lazy(() => import("./protocol-learning-tool"));

const modes: readonly [FramingMode, MessageKey][] = [
  ["fixed", "workbench.framing.fixed"],
  ["delimiter", "workbench.framing.delimiter"],
  ["length", "workbench.framing.length"],
  ["markers", "workbench.framing.markers"],
  ["silence", "workbench.framing.silence"],
];

export function FramingTool({
  items,
  rawSourceKey,
  onReport,
  scriptFrame,
  scanner,
  codecs = [],
  connection,
  target,
  sourceName,
  invoke,
  readFile,
  waitForOperation,
  workspaceChart,
  draftOperationId,
  readOperationInput,
  definitionFileAccess,
  modbusTimeline,
  slaveAvailable,
  onOpenModbus,
  learningAccess,
  sourceSelection,
  onRevealSource,
}: {
  items: readonly StreamItem[];
  rawSourceKey?: string;
  scriptFrame?: FramingFrame;
  scanner?: ReturnType<typeof useFramingScanner>;
  codecs?: readonly FrameCodecSpec[];
  onReport?: (report: FramingSummary) => void;
  connection?: HostConnection;
  target: Target;
  sourceName?: string;
  invoke: HostContextValue["invoke"];
  readFile: HostContextValue["readFile"];
  waitForOperation: HostContextValue["waitForOperation"];
  workspaceChart?: WorkspaceChartBinding;
  draftOperationId?: string;
  readOperationInput?: OperationInputReader;
  definitionFileAccess?: ProtocolDefinitionFileAccess;
  modbusTimeline?: ModbusTransactionAccess;
  slaveAvailable?: boolean;
  onOpenModbus?: OpenModbus;
  learningAccess?: ProtocolLearningAccess;
  sourceSelection?: ChartSourceSelection;
  onRevealSource?: ChartSourceReveal;
}) {
  const { t } = useI18n();
  const id = useId();
  const available = !!scanner?.ids.length;
  const actionId = scanner?.id ?? "";
  const [draft, setDraft] = useState(() =>
    initialFramingDraft(selectedFramingRange(items, target, sourceSelection)),
  );
  const [applied, setApplied] = useState(draft);
  const {
    field: edit,
    composing,
    protect,
    reset,
  } = useDraftFields<FramingInput>(draft, update);
  const [selection, setSelection] = useState<{
    frame: FramingFrame;
    codec: FrameCodecSpec;
  }>();
  const [missingRange, setMissingRange] = useState(false);
  const [learningOpened, setLearningOpened] = useState(false);
  const [resolved, setResult] = useState<{
    operationId: string;
    params: Call["params"];
    sourceKey?: string;
    report: FramingSummary;
    page: FramingPage;
    inspection: FramingInspection;
  }>();
  const result = resolved?.sourceKey === rawSourceKey ? resolved : undefined;
  const source = useRef<AbortController | null>(null);
  // 换订阅或解析器时结束当前页的等待，保留分帧参数和字段定义。
  useLayoutEffect(() => {
    const controller = new AbortController();
    source.current = controller;
    setSelection(undefined);
    setMissingRange(false);
    setResult(undefined);
    return () => controller.abort();
  }, [rawSourceKey, actionId]);
  const latest = useRef({ items, result });
  useLayoutEffect(() => {
    latest.current = { items, result };
  }, [items, result]);

  function revealFrame(frame: FramingFrame) {
    const owner = source.current;
    if (!onRevealSource || !owner || !result) return;
    const verify = () => frameSources(target, latest.current.items)(frame);
    const found = verify();
    if (!found) {
      notifyMessage("info", t("workbench.framing.sourceUnavailable"));
      return;
    }
    // 离开工具的确认框可能跨过新订阅、换页或接收窗口淘汰。
    onRevealSource(
      found.source,
      () =>
        !owner.signal.aborted &&
        latest.current.result === result &&
        (latest.current.items === items ||
          verify()?.source.range.start.source ===
            found.source.range.start.source),
    );
  }

  const action = useToolAction((reason) => nativeErrorText(reason, t));
  const { params, issue } = useMemo(() => validateFramingDraft(draft), [draft]);
  const dirty = useMemo(
    () => JSON.stringify(draft) !== JSON.stringify(applied),
    [draft, applied],
  );
  const form = useRef<HTMLFormElement>(null);
  const summary = useRef<HTMLDivElement>(null);
  const focusResult = useRef(false);
  const resultSection = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (!result || !focusResult.current) return;
    focusResult.current = false;
    if (
      document.activeElement !== document.body &&
      !form.current?.contains(document.activeElement) &&
      !resultSection.current?.contains(document.activeElement)
    )
      return;
    summary.current?.focus({ preventScroll: true });
    summary.current?.scrollIntoView?.({ block: "nearest" });
  }, [result]);
  const pageStart = result?.inspection.frameStart;
  const liveFraming =
    !dirty && rawSourceKey !== undefined && result
      ? fixedFramingRules(result.params)
      : undefined;
  const liveAnchor = liveFraming && result?.page.frames.at(-1);
  useUnsavedWork({
    id,
    label: t("workbench.tools.framing"),
    dirty,
    retainAfterUnmount: false,
    discard: () => {
      reset();
      setDraft(applied);
    },
  });

  function update<K extends keyof FramingDraft>(
    field: K,
    value: FramingDraft[K],
  ) {
    setMissingRange(false);
    setDraft((current) =>
      current[field] === value ? current : { ...current, [field]: value },
    );
  }

  async function readPage(
    query: Call["params"],
    snapshot: FramingDraft,
    clear: boolean,
  ) {
    const owner = source.current;
    if (!actionId || !owner || owner.signal.aborted || action.busy) return;
    focusResult.current = Boolean(
      form.current?.contains(document.activeElement) ||
      resultSection.current?.contains(document.activeElement),
    );
    await action.run(async (waiting) => {
      const signal = AbortSignal.any([waiting, owner.signal]);
      try {
        await waitForHost(scan(signal), signal);
      } catch (error) {
        if (!signal.aborted) throw error;
      }
    });

    async function scan(signal: AbortSignal) {
      if (clear) setResult(undefined);
      const accepted = await invoke(
        {
          actionId,
          target,
          params: query,
          executionMode: "independent",
        },
        signal,
      );
      signal.throwIfAborted();
      if (
        accepted.actionId !== actionId ||
        !matchesSessionOperation(accepted, target)
      )
        throw new ContractValidationError(
          "Framing request belongs to another operation",
        );
      const completed = await waitForOperation(accepted, signal);
      signal.throwIfAborted();
      if (
        !matchesOperationUpdate(completed, accepted) ||
        completed.result?.kind !== "reference" ||
        completed.result.value.resultRef.hostId !== target.hostId ||
        completed.result.value.resultRef.kind !== "plugin_result" ||
        completed.result.value.resultRef.id !== completed.operationId
      )
        throw new ContractValidationError(
          "Framing result belongs to another operation",
        );
      const bytes = await readVerifiedFile(
        completed.result.value.resultRef,
        readFile,
        signal,
      );
      const content: unknown = JSON.parse(
        new TextDecoder("utf-8", { fatal: true }).decode(bytes),
      );
      const page = parseFramingPage(content, target, query);
      signal.throwIfAborted();
      const frameStart = {
        eventSeq:
          typeof query.startEventSeq === "string"
            ? query.startEventSeq
            : snapshot.startEventSeq,
        byteStart:
          typeof query.startByte === "string" ? query.startByte : undefined,
      };
      const report = {
        frames: page.frames.length,
        bytes: page.incompleteBytes,
        start: frameStart.eventSeq,
        end: snapshot.endEventSeq,
        byte: frameStart.byteStart,
      };
      onReport?.(report);
      setApplied(snapshot);
      setResult((previous) => ({
        report,
        operationId: completed.operationId,
        params: query,
        sourceKey: rawSourceKey,
        page,
        inspection: {
          target,
          items: framingSourceItems(items, target, snapshot),
          frames: page.frames,
          frameStart,
          previous: clear
            ? undefined
            : (previous?.page.frames.at(-1) ?? previous?.inspection.previous),
          endEventSeq:
            !page.nextCursor && typeof query.endEventSeq === "string"
              ? query.endEventSeq
              : undefined,
        },
      }));
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (params && !composing) void readPage(params, draft, true);
  }

  function showNext() {
    const next = result?.page.nextCursor;
    if (!result || !next || dirty || composing) return;
    void readPage(
      {
        ...result.params,
        startEventSeq: next.eventSeq,
        startByte: next.byteStart,
      },
      applied,
      false,
    );
  }

  function field(
    key: FramingInput,
    label: MessageKey,
    options: { hex?: boolean; signed?: boolean; optional?: boolean } = {},
  ) {
    const input = edit(key);
    const invalid = issue?.field === key;
    const name = id + "-" + key;
    return (
      <div className="grid min-w-0 gap-1.5">
        <label htmlFor={name}>{t(label)}</label>
        <div className="grid min-w-0 gap-1">
          <Input
            id={name}
            data-workbench-initial-focus={
              key === "startEventSeq" &&
              actionId === framingAction &&
              scanner?.ids.length === 1
                ? true
                : undefined
            }
            className="min-w-0 font-mono"
            {...input}
            autoComplete="off"
            spellCheck={false}
            inputMode={options.hex || options.signed ? "text" : "numeric"}
            placeholder={
              options.optional ? t("workbench.framing.optional") : undefined
            }
            aria-invalid={invalid}
            aria-describedby={invalid ? name + "-error" : undefined}
            onPaste={(event) => pasteSeparatedLines(event, input.onChange)}
            onKeyDown={guardActionEnter}
            onChange={(event) => input.onChange(event.currentTarget.value)}
          />
          {invalid && (
            <p
              id={name + "-error"}
              role="status"
              className="text-destructive text-xs wrap-anywhere"
            >
              {t(`workbench.framing.${issue.reason}`, issue.values)}
            </p>
          )}
        </div>
      </div>
    );
  }
  return (
    <ProtocolToolGroup live>
      {/* 目录变动只撤下扫描入口，同一会话的分帧参数和字段草稿继续由原编辑器持有。 */}
      {!available && (
        <div className="space-y-2">
          <p role="status">{t("workbench.framing.unavailable")}</p>
          <Link className="underline underline-offset-4" to="/plugins">
            {t("workbench.framing.openPlugins")}
          </Link>
        </div>
      )}
      <form
        ref={form}
        onKeyDownCapture={guardControlActivation}
        hidden={!available && !dirty}
        className="space-y-3"
        onSubmit={submit}
      >
        <fieldset disabled={!available || action.busy}>
          <legend>{t("workbench.framing.source")}</legend>
          {available &&
            scanner &&
            (scanner.ids.length > 1 || actionId !== framingAction) && (
              <div className="grid min-w-0 gap-1.5" {...protect}>
                <label htmlFor={id + "-scanner"}>
                  {t("workbench.framing.scanner")}
                </label>
                <OptionsSelect
                  id={id + "-scanner"}
                  disabled={composing}
                  value={actionId}
                  onValueChange={scanner.select}
                  placeholder={t("workbench.framing.chooseScanner")}
                  options={scanner.ids.map((value) => ({
                    value,
                    label: value,
                  }))}
                />
              </div>
            )}
          <div className="flex flex-wrap items-center gap-2">
            {sourceName && (
              <span className="min-w-0 text-sm wrap-anywhere">
                {sourceName}
              </span>
            )}
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="ms-auto"
              disabled={composing}
              {...protect}
              onClick={() => {
                const recent = receivedFramingRange(items, target);
                setMissingRange(!recent.endEventSeq);
                if (recent.endEventSeq) setDraft({ ...draft, ...recent });
              }}
            >
              {t("workbench.framing.useReceived")}
            </Button>
          </div>
          {missingRange && (
            <p role="status" className="text-sm text-muted-foreground">
              {t("workbench.framing.noRange")}
            </p>
          )}
          <div className="workbench-form-grid workbench-framing-range items-start">
            {field("startEventSeq", "workbench.framing.start")}
            {field("endEventSeq", "workbench.framing.end")}
          </div>
        </fieldset>
        <fieldset disabled={!available || action.busy}>
          <legend>{t("workbench.framing.boundaries")}</legend>
          <div className="workbench-form-grid items-start">
            <div className="grid min-w-0 gap-1.5" {...protect}>
              <label htmlFor={id + "-mode"}>
                {t("workbench.framing.mode")}
              </label>
              <OptionsSelect
                id={id + "-mode"}
                disabled={composing}
                value={draft.mode}
                onValueChange={(mode) => update("mode", mode)}
                options={modes.map(([value, label]) => ({
                  value,
                  label: t(label),
                }))}
              />
            </div>
            {draft.mode === "fixed"
              ? field("fixedLength", "workbench.framing.fixedLength")
              : null}
            {draft.mode === "delimiter"
              ? field("delimiter", "workbench.framing.delimiterHex", {
                  hex: true,
                })
              : null}
            {field("limit", "workbench.framing.limit")}
            {field("idle", "workbench.framing.idle", {
              optional: draft.mode !== "silence",
            })}
          </div>
          {draft.mode === "silence" && (
            <p className="text-muted-foreground text-xs">
              {t("workbench.framing.gapInfo")}
            </p>
          )}
          {draft.mode === "length" ? (
            <div className="workbench-form-grid items-start">
              {field("offset", "workbench.framing.offset")}
              <div className="grid min-w-0 gap-1.5" {...protect}>
                <label htmlFor={id + "-width"}>
                  {t("workbench.framing.width")}
                </label>
                <OptionsSelect
                  id={id + "-width"}
                  disabled={composing}
                  value={draft.width}
                  onValueChange={(value) => update("width", value)}
                  options={(["1", "2", "4"] as const).map((label) => ({
                    value: label,
                    label,
                  }))}
                />
              </div>
              <div className="grid min-w-0 gap-1.5" {...protect}>
                <label htmlFor={id + "-endian"}>
                  {t("workbench.framing.order")}
                </label>
                <OptionsSelect<FramingDraft["order"]>
                  id={id + "-endian"}
                  disabled={composing}
                  value={draft.order}
                  onValueChange={(value) => update("order", value)}
                  options={[
                    { value: "be", label: t("workbench.framing.be") },
                    { value: "le", label: t("workbench.framing.le") },
                  ]}
                />
              </div>
              {field("adjustment", "workbench.framing.adjustment", {
                signed: true,
              })}
            </div>
          ) : null}
          <div className="workbench-form-grid items-start">
            {field("header", "workbench.framing.header", {
              hex: true,
              optional: true,
            })}
            {draft.mode !== "silence"
              ? field("footer", "workbench.framing.footer", {
                  hex: true,
                  optional: draft.mode !== "markers",
                })
              : null}
            {field("escape", "workbench.framing.escape", {
              hex: true,
              optional: true,
            })}
            <div className="workbench-framing-submit">
              <Button
                type="submit"
                disabled={!actionId || !params || action.busy || composing}
                {...protect}
              >
                {t(
                  action.busy
                    ? "workbench.framing.scanning"
                    : "workbench.framing.scan",
                )}
              </Button>
            </div>
          </div>
        </fieldset>
        {available && !actionId && (
          <p className="text-sm text-muted-foreground">
            {t("workbench.framing.chooseScanner")}
          </p>
        )}
      </form>
      {action.error ? (
        <WorkbenchNotice
          noticeKey={String(action.failureIndex)}
          eventKey={action.eventKey}
          level="error"
        >
          {action.error}
        </WorkbenchNotice>
      ) : null}
      {result ? (
        <section
          ref={resultSection}
          onKeyDownCapture={guardControlActivation}
          aria-label={t("workbench.framing.results")}
        >
          <div className="flex flex-wrap items-start gap-2 mb-2">
            <div
              ref={summary}
              tabIndex={-1}
              role="status"
              className="min-w-0 flex-1 space-y-1 text-sm rounded-sm focus-visible:outline-2 focus-visible:outline-ring"
            >
              <p>
                {t("workbench.framing.summary", {
                  frames: result.page.frames.length,
                  bytes: result.page.incompleteBytes,
                })}
              </p>
              {pageStart && (
                <p className="text-muted-foreground wrap-anywhere">
                  {framingRequestText(t, {
                    start: pageStart.eventSeq,
                    end: applied.endEventSeq,
                    byte: pageStart.byteStart,
                  })}
                </p>
              )}
              {dirty && <p>{t("workbench.framing.previous")}</p>}
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={action.busy || composing}
              {...protect}
              onClick={() => {
                const first = form.current?.querySelector<HTMLElement>(
                  "input:not(:disabled)",
                );
                const invalid = form.current?.querySelector<HTMLElement>(
                  '[aria-invalid="true"]',
                );
                (invalid ?? first)?.focus();
              }}
            >
              {t("workbench.framing.edit")}
            </Button>
          </div>
          <ol className="workbench-framing-results" key={result.operationId}>
            {result.page.frames.map((frame) => {
              const length = Number(
                BigInt(frame.byteEnd) - BigInt(frame.byteStart),
              );
              const range = t("workbench.framing.range", { ...frame });
              const selected =
                selection?.frame === frame &&
                codecs.includes(selection.codec) &&
                !action.busy &&
                !dirty
                  ? selection.codec
                  : undefined;
              return (
                <li key={frame.eventStart + ":" + frame.byteStart}>
                  <FramingHex
                    hex={frame.hex}
                    length={length}
                    byteStart={frame.byteStart}
                  />
                  <div className="flex flex-wrap items-center justify-between gap-1">
                    {onRevealSource && rawSourceKey ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="link"
                        className="workbench-frame-range"
                        aria-label={`${t("workbench.fieldChart.showReceiveBytes")} · ${range}`}
                        disabled={action.busy || composing}
                        {...protect}
                        onClick={() => revealFrame(frame)}
                      >
                        <span>{range}</span>
                      </Button>
                    ) : (
                      <span>{range}</span>
                    )}
                    {connection &&
                      rawSourceKey &&
                      codecs.map((codec) => (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={action.busy || composing || dirty}
                          {...protect}
                          key={codec.packageId}
                          aria-expanded={selected === codec}
                          onClick={() =>
                            setSelection(
                              selected === codec ? undefined : { frame, codec },
                            )
                          }
                        >
                          {t("frameCodec.title", { language: codec.language })}
                        </Button>
                      ))}
                    {onReport && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={
                          action.busy ||
                          composing ||
                          dirty ||
                          scriptFrame === frame
                        }
                        {...protect}
                        onClick={() =>
                          onReport({ ...result.report, scriptFrame: frame })
                        }
                      >
                        {t(
                          scriptFrame === frame
                            ? "scriptEditor.frameSelected"
                            : "scriptEditor.useFrame",
                        )}
                      </Button>
                    )}
                  </div>
                  {selected && connection && rawSourceKey && (
                    <Suspense fallback={null}>
                      <FrameCodec
                        key={selected.packageId}
                        access={{
                          codec: selected,
                          connection,
                          host: { invoke, waitForOperation, readFile },
                          readSource: () =>
                            latest.current.result === result
                              ? frameSources(
                                  target,
                                  latest.current.items,
                                )(frame)?.bytes
                              : undefined,
                        }}
                      />
                    </Suspense>
                  )}
                </li>
              );
            })}
          </ol>
          {result.page.nextCursor ? (
            <Button
              className="mt-2"
              variant="outline"
              disabled={dirty || action.busy || composing}
              {...protect}
              onClick={showNext}
            >
              {t("workbench.framing.next")}
            </Button>
          ) : null}
        </section>
      ) : null}
      <details
        hidden={!available && !learningOpened}
        className="rounded-md border p-3"
        onToggle={(event) => {
          if (event.currentTarget.open) setLearningOpened(true);
        }}
      >
        <summary className="cursor-pointer text-sm font-medium">
          {t("workbench.learning.title")}
        </summary>
        {learningOpened && (
          <Suspense fallback={<p role="status">{t("common.loading")}</p>}>
            <ProtocolLearningTool
              inspection={
                available && !dirty && !action.busy
                  ? result?.inspection
                  : undefined
              }
              items={items}
              access={learningAccess}
              onRevealSource={onRevealSource}
            />
          </Suspense>
        )}
      </details>
      <ProtocolFieldsTool
        draftOperationId={draftOperationId}
        readOperationInput={readOperationInput}
        frames={dirty ? [] : (result?.page.frames ?? [])}
        inspection={dirty ? undefined : result?.inspection}
        liveFields={{
          items,
          target,
          subscription: rawSourceKey,
          connection,
          anchor:
            liveAnchor && liveFraming
              ? { frame: liveAnchor, framing: liveFraming }
              : undefined,
        }}
        workspaceChart={workspaceChart}
        fileAccess={definitionFileAccess}
        modbusTimeline={modbusTimeline}
        slaveAvailable={slaveAvailable}
        onOpenModbus={onOpenModbus}
        sourceSelection={sourceSelection}
        onRevealSource={onRevealSource}
      />
    </ProtocolToolGroup>
  );
}
