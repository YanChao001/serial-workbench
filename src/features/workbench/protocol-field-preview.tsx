import type { WorkspaceChartBinding } from "@serial-workbench/contracts";
import { useLayoutEffect, useId, useRef, useState } from "react";
import { confirmationKeys } from "@/commands/confirmation-keys";
import { guardControlActivation } from "@/commands/guard-action-enter";
import {
  Dialog,
  DialogCancel,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { parseHex } from "@serial-workbench/host-client";
import { OptionsSelect } from "@/components/options-select";
import { Button } from "@/components/ui/button";
import {
  ProtocolFieldValues,
  type Construction,
  type FieldPreedit,
} from "./protocol-field-values";
import { JsonTextarea } from "./json-textarea";
import {
  keepComposition,
  useDraftInput,
  useDraftPreedit,
} from "./use-draft-input";
import { nativeErrorCode, nativeErrorText } from "@/lib/native-error";
import { isRecord } from "@/lib/settings-model";
import { useI18n } from "@/providers/i18n";
import { useUnsavedWork } from "@/providers/unsaved-work";
import {
  compileProtocolFieldDocument,
  maxDefinitionLength,
  ProtocolDefinitionError,
  type FieldDefinitionFormat,
} from "../../../packages/plugin-sdk/examples/reference-framing/protocol-field-document";
import {
  ProtocolFieldError,
  type FieldReading,
} from "../../../packages/plugin-sdk/examples/reference-framing/protocol-fields";
import { frameId, type FramingFrame } from "./framing-model";
import type { FramingInspection } from "./framing-anomalies-model";
import type { SessionSnapshot } from "@serial-workbench/contracts";
import { FieldChart } from "./field-chart";
import { ReplayRangeChart } from "./replay-range-chart";
import type { ReplayChartAccess } from "./replay-range-chart-reader";
import { BusLoad } from "./bus-load";
import { isChartField } from "./field-chart-model";
import type {
  ChartSourceReveal,
  ChartSourceSelection,
} from "./stream-chart-selection";
import { FramingAnomaliesTool } from "./framing-anomalies-tool";
import {
  DefinitionFileError,
  readProtocolDefinitionFile,
  type ProtocolDefinitionFileAccess,
} from "./protocol-definition-file";
import { useToolAction } from "./transfer-capture-actions";
import { ProtocolByteMap } from "./protocol-byte-map";
import { LiveFieldTable, type LiveFieldInput } from "./live-field-table";
import { workspaceChartFields } from "./workspace-chart-model";
import { LiveFieldChart } from "./live-field-chart";

import type { OperationInputReader } from "./operation-input";
import { ProtocolDraftPreview } from "./protocol-draft-preview";
import { ProtocolReadingValue } from "./protocol-reading-value";

type DefinitionSource = {
  name: string;
  chart?: WorkspaceChartBinding;
  text: string;
  format: FieldDefinitionFormat;
};

type Attempt = {
  frame?: FramingFrame;
  readings?: FieldReading[];
  construction?: Construction;
  error?: { path: string; position?: ProtocolDefinitionError["position"] };
};

function definitionIssue(error: unknown): NonNullable<Attempt["error"]> {
  return {
    path:
      error instanceof ProtocolFieldError
        ? error.path.slice(0, 120)
        : "definition",
    position:
      error instanceof ProtocolDefinitionError ? error.position : undefined,
  };
}

export default function ProtocolFieldPreview({
  frames,
  draftOperationId,
  readOperationInput,
  workspaceChart,
  fileAccess,
  inspection,
  liveFields,
  readOnly = false,
  replaySession,
  replayRange,
  sourceSelection,
  onRevealSource,
}: {
  draftOperationId?: string;
  readOperationInput?: OperationInputReader;
  frames: readonly FramingFrame[];
  workspaceChart?: WorkspaceChartBinding;
  fileAccess?: ProtocolDefinitionFileAccess;
  inspection?: FramingInspection;
  liveFields?: LiveFieldInput;
  readOnly?: boolean;
  replaySession?: Pick<SessionSnapshot, "sessionId" | "sessionEpoch">;
  replayRange?: {
    access: ReplayChartAccess;
    sourceKey: string;
    anchor: string;
    width: number;
  };
  sourceSelection?: ChartSourceSelection;
  onRevealSource?: ChartSourceReveal;
}) {
  const { t } = useI18n();
  const id = useId();
  const [text, setDefinition] = useState("");
  const tooLong = text.length > maxDefinitionLength;
  // 超限原文只留在编辑器，不能送入解析器、图表或派生键。
  const definition = tooLong ? "" : text;
  const [format, setFormat] = useState<FieldDefinitionFormat>("json");
  const [openedFile, setOpenedFile] = useState<DefinitionSource>();
  const [replacement, setReplacement] = useState<{
    source?: DefinitionSource;
    example?: boolean;
    picker?: ProtocolDefinitionFileAccess["pickFile"];
    frame?: FramingFrame;
  }>();
  const editor = useDraftInput();
  const returnFocus = useRef<HTMLElement | null>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const firstInput = useRef<HTMLInputElement>(null);

  const focusValues = useRef(false);
  const focusDefinition = useRef(false);
  useLayoutEffect(() => {
    if (!focusDefinition.current) return;
    focusDefinition.current = false;
    editor.current?.focus();
    editor.current?.setSelectionRange(0, 0);
    if (editor.current) editor.current.scrollTop = 0;
  });
  const [showFileError, setShowFileError] = useState(false);
  const [selected, setSelected] = useState("");
  const [result, setResult] = useState<Attempt>();
  const [chartSelection, setChartSelection] = useState<{
    inspection: FramingInspection;
    definition: string;
    format: FieldDefinitionFormat;
    field: string;
    unit?: string;
    frame: FramingFrame;
  }>();
  const [fileDefinitionIssue, setFileDefinitionIssue] =
    useState<Attempt["error"]>();
  const pendingFile = useRef<AbortController | null>(null);
  const picker = fileAccess?.pickFile;

  const opening = useToolAction((error) =>
    error instanceof DefinitionFileError
      ? t(error.key)
      : nativeErrorCode(error) === "LIMIT_EXCEEDED"
        ? t("workbench.fields.fileSize")
        : nativeErrorText(error, t),
  );
  const frame =
    selected === "empty"
      ? undefined
      : (frames.find((entry) => frameId(entry) === selected) ?? frames[0]);
  useLayoutEffect(() => () => pendingFile.current?.abort(), [picker, frame]);
  const current = result && result.frame === frame ? result : undefined;
  const edited = result?.construction;
  const valuesDirty =
    !!edited &&
    Object.entries(edited.initialValues).some(
      ([field, value]) => edited.values[field] !== value,
    );
  const detached = valuesDirty && !current;
  const construction = detached ? edited : current?.construction;
  const definitionDraft = useDraftPreedit(text, (value) => {
    if (!valuesDirty && value !== text) changeDefinition(value);
  });
  const [fieldDraft, setFieldDraft] = useState<FieldPreedit>();
  if (fieldDraft && (detached || fieldDraft.source !== construction))
    setFieldDraft(undefined);
  const composing = definitionDraft.composing || !!fieldDraft;
  const protect = composing ? keepComposition : undefined;
  const preview = current?.construction?.preview;
  const readings = preview?.readings ?? current?.readings;
  const previewBytes = preview?.hex ?? (detached ? undefined : frame?.hex);
  const previewOrigin = !preview && frame ? BigInt(frame.byteStart) : 0n;
  useLayoutEffect(() => {
    if (focusValues.current) {
      focusValues.current = false;
      firstInput.current?.focus();
    }
  }, [construction]);
  useLayoutEffect(() => {
    if (
      replacement &&
      (replacement.frame !== frame ||
        (replacement.picker && replacement.picker !== picker))
    )
      setReplacement(undefined);
  }, [frame, replacement, picker]);
  const chart =
    chartSelection?.inspection === inspection &&
    chartSelection?.definition === definition &&
    chartSelection?.format === format
      ? chartSelection
      : undefined;
  const issue = current?.error ?? fileDefinitionIssue;
  const [invalidChart, setInvalidChart] = useState<WorkspaceChartBinding>();
  const loadedChart =
    openedFile?.text === definition && openedFile.format === format
      ? openedFile.chart
      : undefined;
  const definitionDirty = openedFile
    ? text !== openedFile.text || format !== openedFile.format
    : tooLong || text.trim() !== "";
  function loadChart(chart: WorkspaceChartBinding) {
    const channels = workspaceChartFields(chart.definition, chart.format);
    if (
      !chart.fields.length ||
      !chart.fields.every((field) => channels.includes(field))
    ) {
      setInvalidChart(chart);
      return;
    }
    setInvalidChart(undefined);
    changeDefinition(chart.definition);
    setFormat(chart.format);
    setOpenedFile({
      name:
        t("workbench.chartEditor.summary") + " · " + chart.fields.join(", "),
      text: chart.definition,
      format: chart.format,
      chart,
    });
  }
  useUnsavedWork({
    id,
    label: t("workbench.fields.definition"),
    dirty: composing || valuesDirty || definitionDirty,
    retainAfterUnmount: false,
    discard: () => {
      changeDefinition(openedFile?.text ?? "");
      setFormat(openedFile?.format ?? "json");
    },
  });

  function changeDefinition(value: string) {
    definitionDraft.reset();
    pendingFile.current?.abort();
    setShowFileError(false);
    setReplacement(undefined);
    setChartSelection(undefined);
    setDefinition(value);
    setResult(undefined);
    setFileDefinitionIssue(undefined);
  }

  function applySource(source: DefinitionSource, example: boolean) {
    changeDefinition(source.text);
    setFormat(source.format);
    setOpenedFile(example ? undefined : source);
    try {
      compileProtocolFieldDocument(source.text, source.format);
    } catch (error) {
      setFileDefinitionIssue(definitionIssue(error));
    }
    returnFocus.current = editor.current;
    focusDefinition.current = true;
  }
  function offerSource(source: DefinitionSource, example: boolean) {
    if (definitionDirty || valuesDirty) {
      setReplacement({
        source,
        example,
        frame,
        picker: example ? undefined : picker,
      });
    } else applySource(source, example);
  }

  function openDefinition(trigger: HTMLButtonElement) {
    if (!fileAccess) return;
    returnFocus.current = trigger;
    setShowFileError(true);
    void opening.run(async (closed) => {
      const read = new AbortController();
      pendingFile.current = read;
      const signal = AbortSignal.any([closed, read.signal]);
      try {
        const file = await readProtocolDefinitionFile(fileAccess, signal);
        signal.throwIfAborted();
        if (!file) return;
        pendingFile.current = null;
        offerSource(file, false);
      } catch (error) {
        if (!signal.aborted) throw error;
      } finally {
        pendingFile.current = null;
      }
    });
  }

  function showExample(trigger: HTMLButtonElement) {
    pendingFile.current?.abort();
    returnFocus.current = trigger;
    const width = frame
      ? Number(BigInt(frame.byteEnd) - BigInt(frame.byteStart))
      : 6;
    const fields = frame
      ? [{ id: "payload", kind: "bytes", byteOffset: 0, width }]
      : [
          {
            id: "sample",
            kind: "integer",
            byteOffset: 0,
            width: 2,
            signed: true,
            order: "little",
          },
          {
            id: "reading",
            kind: "float",
            byteOffset: 2,
            width: 4,
            order: "big",
          },
        ];
    offerSource(
      {
        name: t(
          frame
            ? "workbench.fields.example"
            : "workbench.fields.numericExample",
        ),
        format: "json",
        text: JSON.stringify(
          {
            version: "1",
            byteLength: width,
            fields,
          },
          null,
          2,
        ),
      },
      true,
    );
  }

  function prepare(build: boolean) {
    if (tooLong) return;
    if (build && construction) {
      firstInput.current?.focus();
      return;
    }
    if (valuesDirty) return;
    pendingFile.current?.abort();
    setShowFileError(false);
    setChartSelection(undefined);
    if (!frame) setSelected("empty");
    try {
      const { codec, definition: input } = compileProtocolFieldDocument(
        definition,
        format,
      );
      const base = frame ? parseHex(frame.hex) : undefined;
      const decoded = codec.decode(base ?? new Uint8Array(codec.byteLength));
      if (!build) {
        setResult({ frame, readings: decoded });
        return;
      }
      const specifications: readonly unknown[] =
        isRecord(input) && Array.isArray(input.fields) ? input.fields : [];
      const fields = decoded.flatMap((reading, index) => {
        if (reading.kind === "checksum") return [];
        const spec = specifications[index];
        return [
          {
            reading,
            signed: isRecord(spec) && spec.signed === true,
            littleEndian: isRecord(spec) && spec.order === "little",
          },
        ];
      });
      const values = Object.fromEntries(
        fields.map(({ reading }) => [
          reading.id,
          reading.kind === "utf8"
            ? JSON.stringify(base ? reading.value : "")
            : reading.value,
        ]),
      );
      focusValues.current = fields.length > 0;
      setResult({
        frame,
        construction: { codec, base, fields, initialValues: values, values },
      });
    } catch (error) {
      setResult({
        frame,
        error: definitionIssue(error),
      });
    }
  }

  return (
    <section
      aria-labelledby={id + "-title"}
      onCompositionStartCapture={() => pendingFile.current?.abort()}
      onKeyDownCapture={guardControlActivation}
      className="min-w-0 space-y-3 border-t pt-3"
    >
      <h3 id={id + "-title"} className="text-sm font-medium">
        {t("workbench.fields.title")}
      </h3>
      <Dialog
        open={!!replacement}
        onOpenChange={(open) => {
          if (!open) setReplacement(undefined);
        }}
      >
        <DialogContent
          initialFocusRef={cancel}
          returnFocusRef={returnFocus}
          showCloseButton={false}
          {...confirmationKeys(false, () => setReplacement(undefined))}
        >
          <DialogHeader>
            <DialogTitle>
              {t(
                replacement?.source
                  ? "workbench.fields.replaceTitle"
                  : "workbench.fields.discardTitle",
              )}
            </DialogTitle>
            <DialogDescription className="wrap-anywhere">
              {replacement?.source ? (
                <>
                  <bdi>{replacement.source.name}</bdi> ·{" "}
                  {replacement.source.format.toUpperCase()}
                  <br />
                  {t(
                    valuesDirty
                      ? "workbench.fields.replaceValues"
                      : "workbench.fields.replaceDefinition",
                  )}
                </>
              ) : (
                t("workbench.fields.detached")
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogCancel ref={cancel}>{t("common.cancel")}</DialogCancel>
            <Button
              type="button"
              variant="destructive"
              onClick={() => {
                if (!replacement || replacement.frame !== frame) return;
                if (replacement.source)
                  applySource(replacement.source, !!replacement.example);
                else if (detached) {
                  returnFocus.current = editor.current;
                  setResult(undefined);
                  setReplacement(undefined);
                }
              }}
            >
              {t(
                replacement?.source
                  ? "workbench.fields.replace"
                  : "workbench.fields.discardValues",
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {draftOperationId &&
        readOperationInput &&
        !readOnly &&
        !replaySession && (
          <ProtocolDraftPreview
            key={draftOperationId}
            operationId={draftOperationId}
            read={readOperationInput}
            blocked={
              composing || definitionDirty || valuesDirty || opening.busy
            }
            onApply={(text, nextFormat) => {
              changeDefinition(text);
              setFormat(nextFormat);
              setOpenedFile(undefined);
              document.getElementById(id + "-definition")?.focus();
            }}
          />
        )}
      <div className="space-y-2">
        {frames.length > 0 ? (
          <div className="grid gap-1.5 text-sm">
            <label htmlFor={id + "-frame"}>{t("workbench.fields.frame")}</label>
            <OptionsSelect
              id={id + "-frame"}
              disabled={valuesDirty || composing}
              aria-describedby={valuesDirty ? id + "-frame-locked" : undefined}
              value={frame ? frameId(frame) : "empty"}
              options={[
                ...(readOnly
                  ? []
                  : [
                      { value: "empty", label: t("workbench.fields.zeroBase") },
                    ]),
                ...frames.map((entry) => ({
                  value: frameId(entry),
                  label: t("workbench.fields.byteRange", {
                    start: entry.byteStart,
                    end: entry.byteEnd,
                  }),
                })),
              ]}
              onValueChange={(value) => {
                if (valuesDirty) return;
                pendingFile.current?.abort();
                setChartSelection(undefined);
                setSelected(value);
                setResult(undefined);
              }}
            />
            {valuesDirty && (
              <p
                id={id + "-frame-locked"}
                className="text-xs text-muted-foreground"
              >
                {t("workbench.fieldChart.selectionLocked")}
              </p>
            )}
          </div>
        ) : null}
        <div className="flex flex-wrap items-center justify-between gap-1 text-sm">
          <label htmlFor={id + "-definition"}>
            {t("workbench.fields.definition")}
          </label>
          <div className="w-24 max-w-full">
            <OptionsSelect
              label={t("workbench.fields.format")}
              id={id + "-format"}
              disabled={valuesDirty || composing}
              aria-describedby={valuesDirty ? id + "-locked" : undefined}
              value={format}
              options={[
                { value: "json", label: "JSON" },
                { value: "yaml", label: "YAML" },
              ]}
              onValueChange={(value) => {
                if (
                  valuesDirty ||
                  value === format ||
                  (value !== "json" && value !== "yaml")
                )
                  return;
                changeDefinition(text);
                setFormat(value);
              }}
            />
          </div>
        </div>
        <JsonTextarea
          highlight={format === "json"}
          id={id + "-definition"}
          ref={editor}
          aria-invalid={tooLong || !!issue}
          readOnly={valuesDirty}
          aria-describedby={
            id +
            (valuesDirty ? "-locked" : tooLong || issue ? "-error" : "-help")
          }
          className="min-h-24 max-h-64 overflow-y-auto font-mono text-xs"
          {...definitionDraft.input}
        />
        <div className="flex flex-wrap items-start gap-2 text-xs text-muted-foreground">
          <p id={id + "-help"} className="min-w-0 flex-1">
            {t("workbench.fields.help")}
          </p>
          <span className="font-mono tabular-nums">
            {text.length}/{maxDefinitionLength}
          </span>
        </div>
        {tooLong && (
          <p
            role="alert"
            id={id + "-error"}
            className="text-sm text-destructive"
          >
            {t("workbench.fields.tooLong", { limit: maxDefinitionLength })}
          </p>
        )}
        {(valuesDirty || construction?.beforeReset) && construction && (
          <div className="flex flex-wrap items-center gap-2 rounded-md bg-muted px-2 py-1.5">
            <span
              className="min-w-0 flex-1 text-xs"
              id={id + "-locked"}
              role="status"
            >
              {t(
                detached
                  ? "workbench.fields.detached"
                  : valuesDirty
                    ? "workbench.fields.locked"
                    : "workbench.fields.restored",
              )}
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={composing}
              {...protect}
              onClick={(event) => {
                pendingFile.current?.abort();
                if (detached) {
                  returnFocus.current = event.currentTarget;
                  setReplacement({ frame });
                  return;
                }
                const { beforeReset, values, invalidField, preview } =
                  construction;
                if (beforeReset) {
                  focusValues.current = true;
                  setResult({
                    frame,
                    construction: {
                      ...construction,
                      ...beforeReset,
                      beforeReset: undefined,
                    },
                  });
                } else {
                  setResult({
                    frame,
                    construction: {
                      ...construction,
                      values: construction.initialValues,
                      preview: undefined,
                      invalidField: undefined,
                      beforeReset: { values, invalidField, preview },
                    },
                  });
                  event.currentTarget.focus();
                }
              }}
            >
              {t(
                detached
                  ? "workbench.fields.discardValues"
                  : valuesDirty
                    ? "workbench.fields.resetValues"
                    : "workbench.fields.undoReset",
              )}
            </Button>
          </div>
        )}
        {openedFile ? (
          <p
            role="status"
            className="wrap-anywhere text-xs text-muted-foreground"
          >
            {t("workbench.fields.openedFile", { name: openedFile.name })}
          </p>
        ) : null}
        {workspaceChart && invalidChart === workspaceChart && (
          <p role="alert" className="text-sm text-destructive">
            {t("workbench.chartEditor.unavailable")}
          </p>
        )}
        {showFileError && opening.error ? (
          <p role="alert" className="text-sm text-destructive">
            {opening.error}
          </p>
        ) : null}
        {issue ? (
          <p
            id={id + "-error"}
            role="alert"
            className="text-sm text-destructive"
          >
            {issue.position
              ? t("workbench.fields.invalidDefinitionAt", {
                  path: issue.path,
                  ...issue.position,
                })
              : t("workbench.fields.invalidDefinition", {
                  path: issue.path,
                })}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          {workspaceChart && (
            <Button
              type="button"
              variant="outline"
              disabled={
                composing || opening.busy || valuesDirty || definitionDirty
              }
              {...protect}
              onClick={() => loadChart(workspaceChart)}
            >
              {t("workbench.chartEditor.restore")}
            </Button>
          )}
          {fileAccess ? (
            <Button
              type="button"
              variant="outline"
              disabled={composing || opening.busy}
              {...protect}
              onClick={(e) => openDefinition(e.currentTarget)}
            >
              {t(
                opening.busy
                  ? "workbench.fields.openingFile"
                  : "workbench.fields.openFile",
              )}
            </Button>
          ) : null}
          {frame ? (
            <Button
              type="button"
              disabled={composing || !definition.trim() || valuesDirty}
              {...protect}
              onClick={() => prepare(false)}
            >
              {t("workbench.fields.decode")}
            </Button>
          ) : null}
          {!readOnly ? (
            <Button
              type="button"
              variant={frame || construction ? "outline" : "default"}
              {...protect}
              disabled={
                composing ||
                !definition.trim() ||
                detached ||
                construction?.fields.length === 0
              }
              onClick={() => prepare(true)}
            >
              {t(
                construction?.fields.length
                  ? "workbench.fields.focusValues"
                  : "workbench.fields.edit",
              )}
            </Button>
          ) : null}
          {frame || !readOnly ? (
            <Button
              type="button"
              variant="outline"
              disabled={composing}
              {...protect}
              onClick={(e) => showExample(e.currentTarget)}
            >
              {t(
                frame
                  ? "workbench.fields.example"
                  : "workbench.fields.numericExample",
              )}
            </Button>
          ) : null}
        </div>
      </div>
      {liveFields && (
        <LiveFieldTable
          key={JSON.stringify([
            definition,
            format,
            liveFields.subscription,
            liveFields.anchor,
          ])}
          source={liveFields}
          definition={definition}
          format={format}
          onRevealSource={onRevealSource}
        />
      )}
      {liveFields?.subscription &&
        liveFields.connection &&
        liveFields.anchor &&
        !liveFields.anchor.framing.header &&
        !liveFields.anchor.framing.footer &&
        liveFields.anchor.framing.idleMs === undefined && (
          <LiveFieldChart
            initialFields={loadedChart?.fields}
            pages={loadedChart?.pages}
            key={JSON.stringify([
              loadedChart?.fields,
              definition,
              format,
              liveFields.subscription,
              liveFields.anchor,
              liveFields.connection.generation,
            ])}
            source={liveFields}
            connection={liveFields.connection}
            definition={definition}
            format={format}
            onRevealSource={onRevealSource}
          />
        )}
      {construction ? (
        <ProtocolFieldValues
          construction={construction}
          detached={detached}
          firstInput={firstInput}
          composing={composing}
          preedit={fieldDraft}
          onPreedit={setFieldDraft}
          onChange={(next) => {
            if (detached) return;
            pendingFile.current?.abort();
            setShowFileError(false);
            setResult({ frame, construction: next });
          }}
        />
      ) : null}
      {previewBytes ? (
        <ProtocolByteMap
          key={format + ":" + definition}
          hex={previewBytes}
          origin={previewOrigin}
          generated={Boolean(preview)}
          readings={readings}
        />
      ) : null}
      {inspection?.frames.length ? (
        <FieldChart
          inspection={inspection}
          definition={definition}
          format={format}
          frame={frame}
          field={chart?.field}
          selectionLocked={valuesDirty}
          replaySession={replaySession}
          sourceSelection={sourceSelection}
          onRevealSource={onRevealSource}
          onSelect={(entry, field, unit) => {
            if (valuesDirty) return;
            pendingFile.current?.abort();
            setSelected(frameId(entry.frame));
            setResult({ frame: entry.frame, readings: entry.readings });
            setChartSelection({
              inspection,
              definition,
              format,
              field,
              unit,
              frame: entry.frame,
            });
          }}
        />
      ) : null}
      {replayRange && chart && (
        <ReplayRangeChart
          key={JSON.stringify([
            replayRange.access.archive.request,
            replayRange.sourceKey,
            replayRange.anchor,
            replayRange.width,
            definition,
            format,
            chart.field,
          ])}
          unit={chart.unit}
          access={replayRange.access}
          input={{
            sourceKey: replayRange.sourceKey,
            anchor: replayRange.anchor,
            width: replayRange.width,
            definition,
            format,
            field: chart.field,
          }}
        />
      )}
      {readings ? (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-start text-xs">
            <caption className="sr-only">{t("workbench.fields.title")}</caption>
            <thead className="text-muted-foreground">
              <tr>
                <th scope="col" className="p-1 text-start">
                  {t("workbench.fields.name")}
                </th>
                <th scope="col" className="p-1 text-start">
                  {t("workbench.fields.value")}
                </th>
                <th scope="col" className="p-1 text-start">
                  {t(
                    construction
                      ? "workbench.fields.generated"
                      : "workbench.fields.source",
                  )}
                </th>
              </tr>
            </thead>
            <tbody className="align-top">
              {readings.map((reading) => (
                <tr
                  key={reading.id}
                  className="border-t data-[chart-selected=true]:bg-primary/10"
                  data-chart-selected={
                    Boolean(
                      !construction &&
                      chart?.frame === frame &&
                      chart?.field === reading.id,
                    ) || undefined
                  }
                >
                  <th scope="row" className="p-1 text-start font-medium">
                    {!construction &&
                    chart &&
                    frame &&
                    isChartField(reading) ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        aria-pressed={
                          chart.frame === frame && chart.field === reading.id
                        }
                        aria-label={t("workbench.fieldChart.selectField", {
                          field: reading.id,
                        })}
                        onClick={() =>
                          setChartSelection({
                            ...chart,
                            frame,
                            field: reading.id,
                            unit: reading.unit,
                          })
                        }
                      >
                        {reading.id}
                      </Button>
                    ) : (
                      reading.id
                    )}
                  </th>
                  <td className="p-1 wrap-anywhere">
                    <ProtocolReadingValue reading={reading} />
                  </td>
                  <td className="p-1 wrap-anywhere">
                    {t("workbench.fields.byteRange", {
                      start: (
                        previewOrigin + BigInt(reading.bytes.start)
                      ).toString(),
                      end: (
                        previewOrigin + BigInt(reading.bytes.end)
                      ).toString(),
                    })}
                    {reading.bits ? (
                      <div>{t("workbench.fields.bitRange", reading.bits)}</div>
                    ) : null}
                    <code className="block">{reading.rawHex}</code>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {inspection ? (
        <BusLoad
          inspection={inspection}
          definition={definition}
          format={format}
        />
      ) : null}
      {inspection && (inspection.frames.length || inspection.previous) ? (
        <FramingAnomaliesTool
          onRevealSource={onRevealSource}
          inspection={inspection}
          definition={definition}
          format={format}
        />
      ) : null}
    </section>
  );
}
