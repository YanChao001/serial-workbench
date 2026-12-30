import {
  useContext,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import {
  formatHex,
  HexInputError,
  parseHex,
} from "@serial-workbench/host-client";
import {
  guardActionEnter,
  guardControlActivation,
} from "@/commands/guard-action-enter";
import { FrameDraftContext } from "./frame-draft";
import { locateFrameMismatch } from "./frame-template-location";
import { byteSpan, selectSampleText } from "./sample-selection";
import { pasteSeparatedLines } from "./single-line-paste";
import { OptionsSelect } from "@/components/options-select";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useI18n } from "@/providers/i18n";
import { useUnsavedWork } from "@/providers/unsaved-work";
import {
  compileFrameTemplate,
  defaultFrameTemplate,
  frameChecksumCoverage,
  frameLengthCoverage,
  frameTemplateWidths,
  type FrameTemplate,
  type FrameTemplateResult,
} from "../../../packages/plugin-sdk/examples/reference-protocol-fields/frame-template";
import { ProtocolFieldError } from "../../../packages/plugin-sdk/examples/reference-framing/protocol-fields";
import { CHECKSUM_WIDTHS } from "../../../packages/plugin-sdk/src/wire-checksum";

type Mode = "assemble" | "decode";
type Stage =
  | "template"
  | "json"
  | "assemble"
  | {
      codec: ReturnType<typeof compileFrameTemplate>;
      bytes: Uint8Array;
    };

const partLabels = {
  header: "workbench.frameTemplate.header",
  length: "workbench.frameTemplate.length",
  sequence: "workbench.frameTemplate.sequence",
  payload: "workbench.frameTemplate.payload",
  checksum: "workbench.frameTemplate.checksum",
  tail: "workbench.frameTemplate.tail",
} as const;

const coverageLabels = {
  payload: "workbench.frameTemplate.payload",
  "sequence-payload": "workbench.frameTemplate.fromSequence",
  "length-payload": "workbench.frameTemplate.fromLength",
  "header-payload": "workbench.frameTemplate.fromHeader",
  frame: "workbench.frameTemplate.wholeFrame",
} as const;

const algorithmLabels = {
  sum: "SUM",
  xor: "XOR",
  modbus: "CRC-16/MODBUS",
  ccitt: "CRC-16/CCITT-FALSE",
  crc32: "CRC-32",
} satisfies Record<keyof typeof CHECKSUM_WIDTHS, string>;

const jsonLimit = 16_384;
type FramePart = FrameTemplateResult["parts"][number];
type Issue = {
  field: string;
  path: string;
  selection?: readonly [number, number];
  range?: FramePart["range"];
  calculatedHex?: string;
};

export default function FrameTemplateTool() {
  const { t } = useI18n();
  const id = useId();
  const [template, setTemplate] = useState(defaultFrameTemplate);
  const [mode, setMode] = useState<Mode>("assemble");
  const [sequence, setSequence] = useState("258");
  const [payload, setPayload] = useState("10 20 30");
  const [source, setSource] = useState("");
  const [json, setJson] = useState<string>();
  const draft = useContext(FrameDraftContext);
  const [result, setResult] = useState<
    FrameTemplateResult & { owner?: object }
  >();
  const hex = result && formatHex(result.bytes);
  const status =
    result?.owner !== draft?.owner
      ? "changed"
      : draft?.status === "loaded" && draft.loadedHex !== hex
        ? "occupied"
        : draft?.status;
  const [issue, setIssue] = useState<Issue>();
  const [reverted, setReverted] = useState<string>();
  const form = useRef<HTMLFormElement>(null);
  const sourceInput = useRef<HTMLTextAreaElement>(null);
  const resultInput = useRef<HTMLTextAreaElement>(null);
  const pending = json !== undefined;
  const definition = JSON.stringify(template, null, 2);

  function locatePart({ start, end }: FramePart["range"]) {
    const input = mode === "decode" ? sourceInput.current : resultInput.current;
    if (input) selectSampleText(input, ...byteSpan(input.value, start, end));
  }

  useLayoutEffect(() => {
    const target = form.current?.querySelector<HTMLElement>(
      issue ? '[aria-invalid="true"]' : "[data-frame-result]",
    );
    if (
      issue?.path === "json.version" &&
      target instanceof HTMLTextAreaElement
    ) {
      const index = target.value.search(/"version"\s*:/);
      if (index >= 0) {
        target.setSelectionRange(index, index);
        // 移动插入点不会自动滚动多行编辑框，默认定义的版本在首个属性。
        if (target.value.slice(0, index).trim() === "{") target.scrollTop = 0;
      }
    }
    if (target instanceof HTMLTextAreaElement && issue?.selection) {
      selectSampleText(target, ...issue.selection);
      return;
    }
    if (issue) target?.focus();
    target?.scrollIntoView({ block: "center" });
  }, [issue, result]);
  const dirty =
    JSON.stringify(template) !== JSON.stringify(defaultFrameTemplate) ||
    sequence !== "258" ||
    payload !== "10 20 30" ||
    source !== "" ||
    json !== undefined;

  function resetResult() {
    setResult(undefined);
    setIssue(undefined);
  }

  useUnsavedWork({
    id,
    label: t("workbench.frameTemplate.title"),
    dirty,
    discard: () => {
      setTemplate(defaultFrameTemplate);
      setMode("assemble");
      setSequence("258");
      setPayload("10 20 30");
      setSource("");
      setReverted(undefined);
      setJson(undefined);
      resetResult();
    },
    retainAfterUnmount: false,
  });

  function changeTemplate<K extends keyof FrameTemplate>(
    key: K,
    value: FrameTemplate[K],
  ) {
    setReverted(undefined);
    setTemplate((current) => ({ ...current, [key]: value }));
    resetResult();
  }

  function recordIssue(error: unknown, stage: Stage) {
    if (error instanceof ProtocolFieldError) {
      const path = error.path;
      if (stage === "json") setIssue({ field: "json", path: "json." + path });
      else if (typeof stage === "object" && path !== "length.width") {
        const location = locateFrameMismatch(stage.codec, stage.bytes, path);
        setIssue({
          field: "frame",
          path,
          ...location,
          selection:
            location &&
            byteSpan(source, location.range.start, location.range.end),
        });
      } else if (path === "frame")
        setIssue({
          field: stage === "template" ? "headerHex" : "values.payload",
          path,
        });
      else setIssue({ field: path, path });
    } else if (error instanceof HexInputError)
      setIssue({
        field: "frame",
        path: "hex",
        selection: [error.start, error.end],
      });
    else if (error instanceof SyntaxError)
      setIssue({ field: "json", path: "json" });
    else throw error;
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    if (mode === "decode" && source.length > 4096 * 3) {
      setIssue({ field: "frame", path: "inputLimit" });
      return;
    }
    resetResult();
    let stage: Stage = "template";
    try {
      const codec = compileFrameTemplate(template);
      stage =
        mode === "decode" ? { codec, bytes: parseHex(source) } : "assemble";
      const preview =
        stage === "assemble"
          ? codec.assemble({
              [template.sequence.variable]: sequence,
              [template.payload.variable]: payload,
            })
          : codec.decode(stage.bytes);
      setResult({ ...preview, owner: draft?.owner });
    } catch (error) {
      recordIssue(error, stage);
    }
  }

  function applyJson() {
    if (json === undefined) return;
    if (json.length > jsonLimit) {
      setIssue({ field: "json", path: "jsonLimit" });
      return;
    }
    resetResult();
    try {
      const value: unknown = JSON.parse(json);
      setTemplate(compileFrameTemplate(value).definition);
      setJson(undefined);
    } catch (error) {
      recordIssue(error, "json");
    }
  }

  const label = (part: keyof typeof partLabels, control: string) =>
    t("workbench.frameTemplate.controlFor", {
      part: t(partLabels[part]),
      control,
    });
  const feedback = (field: string) => ({
    "aria-invalid": issue?.field === field,
    "aria-describedby": issue?.field === field ? id + "-issue" : undefined,
  });
  function warning(...fields: string[]) {
    if (!issue || !fields.includes(issue.field)) return null;
    const { path, field } = issue;
    function message() {
      if (path === "inputLimit") return t("workbench.frameTemplate.inputLimit");
      if (path === "json.version")
        return t("workbench.frameTemplate.versionRule");
      if (path === "jsonLimit") return t("workbench.frameTemplate.jsonLimit");
      if (path === "json") return t("workbench.frameTemplate.invalidJson");
      if (path === "length") return t("workbench.frameTemplate.invalidLength");
      if (path === "checksum")
        return t("workbench.frameTemplate.invalidChecksum");
      if (path === "hex") return t("workbench.escape.hex");
      if (path === "frame") return t("workbench.frameTemplate.invalidFrame");
      if (path === "headerHex" || path === "tailHex")
        return t(
          field === "frame"
            ? "workbench.frameTemplate.mismatch"
            : "workbench.frameTemplate.invalidHex",
          { part: t(partLabels[path === "headerHex" ? "header" : "tail"]) },
        );
      if (path === "length.width")
        return t("workbench.frameTemplate.lengthOverflow");
      if (path === "sequence.variable" || path === "payload.variable")
        return t("workbench.frameTemplate.variableRule");
      if (path === "values.sequence")
        return t("workbench.frameTemplate.sequenceRule", {
          bytes: template.sequence.width,
        });
      if (path === "values.payload")
        return t("workbench.frameTemplate.payloadRule", {
          format: template.payload.format === "hex" ? "HEX" : "UTF-8",
        });
      return t("workbench.frameTemplate.invalidField", { path });
    }
    return (
      <p
        id={id + "-issue"}
        role="alert"
        className="text-sm text-destructive wrap-anywhere"
      >
        {message()}
        {issue.range && (
          <span className="flex flex-wrap gap-x-3 font-medium">
            <span>{t("workbench.fields.byteRange", issue.range)}</span>
            {issue.calculatedHex && (
              <span>
                {t("workbench.frameTemplate.calculated", {
                  hex: issue.calculatedHex,
                })}
              </span>
            )}
          </span>
        )}
      </p>
    );
  }
  const wordWidths = frameTemplateWidths.map((value) => ({
    value: String(value),
    label: t("workbench.frameTemplate.widthBytes", { count: value }),
  }));
  const orders = [
    { value: "big", label: t("workbench.frameTemplate.big") },
    { value: "little", label: t("workbench.frameTemplate.little") },
  ] as const;

  return (
    <details
      className="space-y-3 border-t pt-3"
      onToggle={(event) => {
        const section = event.currentTarget;
        if (event.target !== section || !section.open) return;
        form.current
          ?.querySelector<HTMLElement>(pending ? "details > summary" : "input")
          ?.focus({ preventScroll: true });
        section.scrollIntoView({ block: "start" });
      }}
    >
      <summary className="cursor-pointer text-sm font-medium">
        {t("workbench.frameTemplate.title")}
      </summary>
      <form
        ref={form}
        className="workbench-frame-template"
        onSubmit={submit}
        onKeyDownCapture={(event) => {
          if (event.target instanceof HTMLInputElement) guardActionEnter(event);
          else guardControlActivation(event);
        }}
      >
        <fieldset
          className="workbench-frame-schema"
          disabled={pending}
          aria-label={t("workbench.frameTemplate.title")}
        >
          <div className="workbench-frame-template-controls">
            <label>
              {t(partLabels.header)}
              <Input
                className="font-mono"
                onPaste={(event) =>
                  pasteSeparatedLines(event, (value) =>
                    changeTemplate("headerHex", value),
                  )
                }
                value={template.headerHex}
                onChange={(event) =>
                  changeTemplate("headerHex", event.currentTarget.value)
                }
                {...feedback("headerHex")}
              />
            </label>
          </div>
          {warning("headerHex")}
          {(["length", "sequence"] as const).map((part) => (
            <fieldset key={part}>
              <legend>{t(partLabels[part])}</legend>
              <div className="workbench-frame-template-controls">
                <label>
                  {t("workbench.frameTemplate.width")}
                  <OptionsSelect
                    label={label(part, t("workbench.frameTemplate.width"))}
                    options={wordWidths}
                    value={String(template[part].width)}
                    onValueChange={(value) => {
                      const width = frameTemplateWidths.find(
                        (item) => String(item) === value,
                      );
                      if (width)
                        changeTemplate(part, { ...template[part], width });
                    }}
                    {...feedback(part + ".width")}
                  />
                </label>
                <label>
                  {t("workbench.frameTemplate.order")}
                  <OptionsSelect
                    label={label(part, t("workbench.frameTemplate.order"))}
                    options={orders}
                    value={template[part].order}
                    onValueChange={(order) =>
                      changeTemplate(part, { ...template[part], order })
                    }
                  />
                </label>
                {part === "length" ? (
                  <label>
                    {t("workbench.frameTemplate.coverage")}
                    <OptionsSelect
                      label={label(part, t("workbench.frameTemplate.coverage"))}
                      options={frameLengthCoverage.map((value) => ({
                        value,
                        label: t(coverageLabels[value]),
                      }))}
                      value={template.length.coverage}
                      onValueChange={(coverage) =>
                        changeTemplate("length", {
                          ...template.length,
                          coverage,
                        })
                      }
                      {...feedback("length.coverage")}
                    />
                  </label>
                ) : (
                  <label>
                    {t("workbench.frameTemplate.variable")}
                    <Input
                      aria-label={label(
                        part,
                        t("workbench.frameTemplate.variable"),
                      )}
                      onPaste={(event) =>
                        pasteSeparatedLines(event, (variable) =>
                          changeTemplate("sequence", {
                            ...template.sequence,
                            variable,
                          }),
                        )
                      }
                      value={template.sequence.variable}
                      onChange={(event) =>
                        changeTemplate("sequence", {
                          ...template.sequence,
                          variable: event.currentTarget.value,
                        })
                      }
                      {...feedback("sequence.variable")}
                    />
                  </label>
                )}
              </div>
              {part === "length"
                ? warning("length.width", "length.coverage")
                : warning("sequence.variable")}
            </fieldset>
          ))}
          <fieldset>
            <legend>{t(partLabels.payload)}</legend>
            <div className="workbench-frame-template-controls">
              <label>
                {t("workbench.frameTemplate.variable")}
                <Input
                  aria-label={label(
                    "payload",
                    t("workbench.frameTemplate.variable"),
                  )}
                  onPaste={(event) =>
                    pasteSeparatedLines(event, (variable) =>
                      changeTemplate("payload", {
                        ...template.payload,
                        variable,
                      }),
                    )
                  }
                  value={template.payload.variable}
                  onChange={(event) =>
                    changeTemplate("payload", {
                      ...template.payload,
                      variable: event.currentTarget.value,
                    })
                  }
                  {...feedback("payload.variable")}
                />
              </label>
              <label>
                {t("workbench.frameTemplate.format")}
                <OptionsSelect
                  label={t("workbench.frameTemplate.format")}
                  options={[
                    { value: "hex", label: "HEX" },
                    { value: "utf8", label: "UTF-8" },
                  ]}
                  value={template.payload.format}
                  onValueChange={(format) =>
                    changeTemplate("payload", { ...template.payload, format })
                  }
                />
              </label>
            </div>
            {warning("payload.variable")}
          </fieldset>
          <fieldset>
            <legend>{t(partLabels.checksum)}</legend>
            <div className="workbench-frame-template-controls">
              <label>
                {t("workbench.frameTemplate.algorithm")}
                <OptionsSelect
                  label={label(
                    "checksum",
                    t("workbench.frameTemplate.algorithm"),
                  )}
                  options={(
                    Object.keys(
                      algorithmLabels,
                    ) as (keyof typeof algorithmLabels)[]
                  ).map((value) => ({ value, label: algorithmLabels[value] }))}
                  value={template.checksum.algorithm}
                  onValueChange={(algorithm) =>
                    changeTemplate("checksum", {
                      ...template.checksum,
                      algorithm,
                    })
                  }
                />
              </label>
              <label>
                {t("workbench.frameTemplate.order")}
                <OptionsSelect
                  label={label("checksum", t("workbench.frameTemplate.order"))}
                  options={orders}
                  value={template.checksum.order}
                  onValueChange={(order) =>
                    changeTemplate("checksum", { ...template.checksum, order })
                  }
                />
              </label>
              <label>
                {t("workbench.frameTemplate.coverage")}
                <OptionsSelect
                  label={label(
                    "checksum",
                    t("workbench.frameTemplate.coverage"),
                  )}
                  options={frameChecksumCoverage.map((value) => ({
                    value,
                    label: t(coverageLabels[value]),
                  }))}
                  value={template.checksum.coverage}
                  onValueChange={(coverage) =>
                    changeTemplate("checksum", {
                      ...template.checksum,
                      coverage,
                    })
                  }
                />
              </label>
            </div>
          </fieldset>
          <div className="workbench-frame-template-controls">
            <label>
              {t(partLabels.tail)}
              <Input
                className="font-mono"
                onPaste={(event) =>
                  pasteSeparatedLines(event, (value) =>
                    changeTemplate("tailHex", value),
                  )
                }
                value={template.tailHex}
                onChange={(event) =>
                  changeTemplate("tailHex", event.currentTarget.value)
                }
                {...feedback("tailHex")}
              />
            </label>
          </div>
          {warning("tailHex")}
        </fieldset>
        <details className="space-y-2">
          <summary className="cursor-pointer">
            {t("workbench.frameTemplate.templateJson")}
          </summary>
          <Textarea
            aria-label={t("workbench.frameTemplate.templateJson")}
            className="font-mono"
            rows={8}
            spellCheck={false}
            value={json ?? definition}
            onChange={(event) => {
              const next = event.currentTarget.value;
              setJson(next === definition ? undefined : next);
              setReverted(undefined);
              resetResult();
            }}
            {...feedback("json")}
          />
          {warning("json")}
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              type="button"
              disabled={!pending}
              onClick={applyJson}
            >
              {t("workbench.frameTemplate.apply")}
            </Button>
            {pending || reverted !== undefined ? (
              <Button
                size="sm"
                variant="outline"
                type="button"
                onClick={() => {
                  setJson(reverted);
                  setReverted(json);
                  resetResult();
                }}
              >
                {t(
                  pending
                    ? "workbench.frameTemplate.revert"
                    : "workbench.frameTemplate.undoRevert",
                )}
              </Button>
            ) : null}
          </div>
        </details>
        {pending && (
          <p role="status" className="text-sm text-muted-foreground">
            {t("workbench.frameTemplate.pending")}
          </p>
        )}
        <label className="grid gap-1.5 text-sm">
          {t("workbench.frameTemplate.mode")}
          <OptionsSelect
            label={t("workbench.frameTemplate.mode")}
            data-frame-mode=""
            disabled={pending}
            value={mode}
            options={[
              {
                value: "assemble",
                label: t("workbench.frameTemplate.assemble"),
              },
              { value: "decode", label: t("workbench.frameTemplate.decode") },
            ]}
            onValueChange={(value) => {
              setMode(value);
              resetResult();
            }}
          />
        </label>
        {mode === "assemble" ? (
          <fieldset disabled={pending}>
            <legend>{t("workbench.frameTemplate.variables")}</legend>
            <div className="workbench-frame-template-controls">
              <label>
                {t("workbench.frameTemplate.variableValue", {
                  name:
                    template.sequence.variable.length > 64
                      ? t(partLabels.sequence)
                      : template.sequence.variable,
                })}
                <Input
                  className="font-mono"
                  inputMode="numeric"
                  onPaste={(event) =>
                    pasteSeparatedLines(event, (value) => {
                      setSequence(value);
                      resetResult();
                    })
                  }
                  value={sequence}
                  onChange={(event) => {
                    setSequence(event.currentTarget.value);
                    resetResult();
                  }}
                  {...feedback("values.sequence")}
                />
              </label>
              <label>
                {t("workbench.frameTemplate.variableValue", {
                  name:
                    template.payload.variable.length > 64
                      ? t(partLabels.payload)
                      : template.payload.variable,
                })}
                <Textarea
                  className="font-mono"
                  spellCheck={false}
                  value={payload}
                  onChange={(event) => {
                    setPayload(event.currentTarget.value);
                    resetResult();
                  }}
                  {...feedback("values.payload")}
                />
              </label>
            </div>
            {warning("values.sequence", "values.payload")}
          </fieldset>
        ) : (
          <label className="grid gap-1.5 text-sm">
            {t("workbench.frameTemplate.source")}
            <Textarea
              ref={sourceInput}
              className="font-mono"
              disabled={pending}
              spellCheck={false}
              value={source}
              onChange={(event) => {
                setSource(event.currentTarget.value);
                resetResult();
              }}
              {...feedback("frame")}
            />
          </label>
        )}
        {warning("frame")}
        <div className="flex flex-wrap gap-2">
          <Button size="sm" type="submit" disabled={pending}>
            {t(
              mode === "assemble"
                ? "workbench.frameTemplate.preview"
                : "workbench.frameTemplate.decode",
            )}
          </Button>
          {result && mode === "assemble" && !source && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                setSource(hex ?? "");
                setMode("decode");
                resetResult();
                form.current
                  ?.querySelector<HTMLElement>("[data-frame-mode]")
                  ?.focus();
              }}
            >
              {t("workbench.frameTemplate.useFrame")}
            </Button>
          )}
          {result && draft && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              aria-describedby={id + "-draft"}
              aria-disabled={status !== "ready"}
              onClick={() => {
                if (status === "ready" && hex) draft.load(hex);
              }}
            >
              {t("workbench.frameTemplate.loadDraft")}
            </Button>
          )}
        </div>
        {result && draft && status && (
          <p
            className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm wrap-anywhere"
            role="status"
            id={id + "-draft"}
          >
            <span className="font-medium">
              {t("workbench.frameTemplate.destination", {
                name: draft.name,
                count: result.bytes.length,
              })}
            </span>
            <span className="text-muted-foreground">
              {t(`workbench.frameTemplate.draft.${status}`)}
            </span>
          </p>
        )}
        {result && (
          <>
            <label data-frame-result="" className="grid gap-1.5 text-sm">
              {t("workbench.frameTemplate.result")}
              <Textarea
                ref={resultInput}
                className="font-mono"
                readOnly
                value={hex}
              />
            </label>
            <div
              className="min-w-0 overflow-x-auto"
              role="region"
              tabIndex={0}
              aria-label={t("workbench.frameTemplate.trace")}
            >
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b">
                    <th scope="col">{t("workbench.frameTemplate.range")}</th>
                    <th scope="col">{t("workbench.frameTemplate.field")}</th>
                    <th scope="col">{t("workbench.frameTemplate.bytes")}</th>
                    <th scope="col">{t("workbench.frameTemplate.origin")}</th>
                  </tr>
                </thead>
                <tbody>
                  {result.parts.map((part) => (
                    <FrameTraceRow
                      key={part.id}
                      part={part}
                      hexPayload={template.payload.format === "hex"}
                      locate={locatePart}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </form>
    </details>
  );
}

function FrameTraceRow({
  part,
  hexPayload,
  locate,
}: {
  part: FramePart;
  hexPayload: boolean;
  locate: (range: FramePart["range"]) => void;
}) {
  const { t } = useI18n();
  const { start, end } = part.range;
  const count = end - start;
  const field = t(partLabels[part.id]);
  const range = `[${start}, ${end})`;
  function origin() {
    if (part.coverage)
      return t("workbench.frameTemplate.fromRange", {
        value: part.value,
        ...part.coverage,
      });
    if (!part.variable) return t("workbench.frameTemplate.fixed");
    const size = `${part.variable} · ${count} B`;
    if (part.id === "payload" && hexPayload) return size;
    if (part.value.length > 64)
      return (
        <details>
          <summary>{size}</summary>
          {part.value}
        </details>
      );
    return t("workbench.frameTemplate.fromVariable", {
      name: part.variable,
      value: part.value,
    });
  }
  return (
    <tr className="border-b align-top">
      <td className="whitespace-nowrap font-mono">
        {count ? (
          <Button
            type="button"
            size="xs"
            variant="link"
            aria-label={t("workbench.frameTemplate.locate", { field, range })}
            onClick={() => locate(part.range)}
          >
            {range}
          </Button>
        ) : (
          range
        )}
      </td>
      <th scope="row" className="font-normal">
        {field}
      </th>
      <td className="font-mono">
        {count > 16 ? (
          <details>
            <summary>
              {part.hex.slice(0, 2)} … {part.hex.slice(-2)}
            </summary>
            {part.hex}
          </details>
        ) : (
          part.hex
        )}
      </td>
      <td className="wrap-anywhere">{origin()}</td>
    </tr>
  );
}
