import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { HexInputError, parseHex } from "@serial-workbench/host-client";
import {
  guardActionEnter,
  guardControlActivation,
} from "@/commands/guard-action-enter";
import { pasteSeparatedLines } from "./single-line-paste";
import { useDraftBindings, useDraftInput } from "./use-draft-input";
import { OptionsSelect } from "@/components/options-select";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useI18n } from "@/providers/i18n";
import { useUnsavedWork } from "@/providers/unsaved-work";
import { ProtocolFieldError } from "../../../packages/plugin-sdk/examples/reference-framing/protocol-fields";
import { crcWidths } from "../../../packages/plugin-sdk/examples/reference-protocol-fields/crc-catalogue";
import {
  maxCrcSampleBytes,
  maxCrcSamples,
  recognizeCrc,
  type CrcOrder,
} from "../../../packages/plugin-sdk/examples/reference-protocol-fields/crc-recognition";

type Sample = { id: number; bytes: string; checksum: string };
type SampleField = "bytes" | "checksum";
const initialSample: Sample = { id: 0, bytes: "", checksum: "" };

const textLimit = maxCrcSampleBytes * 4;
type SampleIssue = {
  id: number;
  field: SampleField;
  reason: "hex" | "textLimit" | "bytes" | "checksum";
  range?: { start: number; end: number };
};

function SampleRow({
  sample,
  group,
  index,
  issue,
  drafts,
  change,
  remove,
}: {
  sample: Sample;
  group: string;
  index: number;
  issue?: SampleIssue;
  drafts: ReturnType<typeof useDraftBindings>;
  change: (key: number, field: SampleField, value: string) => void;
  remove?: () => void;
}) {
  const { t } = useI18n();
  const editor = useDraftInput();
  const sampleLabel = t("workbench.crc.sample", { index: index + 1 });
  const errorId = group + "-error";
  const bytes = drafts.bind(group + "-bytes", sample.bytes, (text) =>
    change(sample.id, "bytes", text),
  );
  const checksum = drafts.bind(group + "-checksum", sample.checksum, (text) =>
    change(sample.id, "checksum", text),
  );
  const message =
    issue &&
    (issue.reason === "hex"
      ? t("workbench.escape.hex")
      : issue.reason === "textLimit"
        ? t("workbench.escape.textLimit", { textLimit })
        : issue.reason === "bytes"
          ? t("workbench.crc.byteLimit", { limit: maxCrcSampleBytes })
          : t("workbench.crc.invalid"));
  const error = issue && (
    <p id={errorId} role="alert" className="text-xs text-destructive">
      {sampleLabel} · {t(`workbench.crc.${issue.field}`)} · {message}
    </p>
  );
  return (
    <fieldset className="grid min-w-0 gap-2 rounded-md border p-2 text-sm">
      <legend className="px-1 font-medium">{sampleLabel}</legend>
      <div className="grid min-w-0 gap-1">
        <label htmlFor={group + "-bytes"}>{t("workbench.crc.bytes")}</label>
        <Textarea
          ref={editor}
          id={group + "-bytes"}
          aria-invalid={issue?.field === "bytes"}
          aria-describedby={issue?.field === "bytes" ? errorId : undefined}
          className="min-h-14 font-mono text-xs"
          {...bytes}
          spellCheck={false}
          onChange={(event) => bytes.onChange(event.currentTarget.value)}
        />
        {issue?.field === "bytes" && error}
      </div>
      <div className="grid min-w-0 gap-1">
        <label htmlFor={group + "-checksum"}>
          {t("workbench.crc.checksum")}
        </label>
        <div className="flex items-center gap-2">
          <Input
            id={group + "-checksum"}
            aria-invalid={issue?.field === "checksum"}
            aria-describedby={issue?.field === "checksum" ? errorId : undefined}
            className="min-w-0 flex-1 font-mono"
            {...checksum}
            spellCheck={false}
            onPaste={(event) => pasteSeparatedLines(event, checksum.onChange)}
            onKeyDown={guardActionEnter}
            onChange={(event) => checksum.onChange(event.currentTarget.value)}
          />
          {remove && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-label={t("workbench.crc.removeSample", { index: index + 1 })}
              disabled={drafts.composing}
              {...drafts.protect}
              onClick={remove}
            >
              {t("workbench.crc.remove")}
            </Button>
          )}
        </div>
        {issue?.field === "checksum" && error}
      </div>
    </fieldset>
  );
}

function hex(value: number, width: number) {
  return (
    "0x" +
    value
      .toString(16)
      .toUpperCase()
      .padStart(Math.ceil(width / 4), "0")
  );
}

export default function CrcRecognitionTool() {
  const { t } = useI18n();
  const id = useId();
  const nextSample = useRef(1);
  const drafts = useDraftBindings();
  const [samples, setSamples] = useState<Sample[]>([initialSample]);
  const [width, setWidth] = useState("auto");
  const [order, setOrder] = useState<CrcOrder>("auto");
  const [result, setResult] = useState<ReturnType<typeof recognizeCrc>>();
  const [failure, setFailure] = useState<SampleIssue>();
  const focusSample = useRef<number | undefined>(undefined);
  useLayoutEffect(() => {
    const target = failure?.id ?? focusSample.current;
    if (target === undefined) return;
    focusSample.current = undefined;
    const input = document.getElementById(
      id + "-" + target + "-" + (failure?.field ?? "bytes"),
    );
    if (!(
      input instanceof HTMLTextAreaElement || input instanceof HTMLInputElement
    ))
      return;
    input.focus();
    if (failure?.range)
      input.setSelectionRange(failure.range.start, failure.range.end);
  }, [samples, failure, id]);
  const dirty =
    width !== "auto" ||
    order !== "auto" ||
    samples.length !== 1 ||
    samples.some((sample) => sample.bytes !== "" || sample.checksum !== "");
  useUnsavedWork({
    id,
    label: t("workbench.crc.title"),
    dirty,
    retainAfterUnmount: false,
    discard: () => {
      drafts.reset();
      setSamples([initialSample]);
      setWidth("auto");
      setOrder("auto");
      clearResult();
    },
  });

  function clearResult() {
    setResult(undefined);
    setFailure(undefined);
  }

  function updateSample(key: number, field: SampleField, value: string) {
    setSamples((current) =>
      current.map((sample) =>
        sample.id === key ? { ...sample, [field]: value } : sample,
      ),
    );
    clearResult();
  }

  function read(sample: Sample, field: SampleField) {
    const text = sample[field];
    if (text.length > textLimit) {
      setFailure({
        id: sample.id,
        field,
        reason: "textLimit",
        range: { start: textLimit, end: text.length },
      });
      return;
    }
    try {
      return parseHex(text);
    } catch (error) {
      if (!(error instanceof HexInputError)) throw error;
      setFailure({ id: sample.id, field, reason: "hex", range: error });
    }
  }

  function analyze(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (drafts.composing) return;
    clearResult();
    const parsed = [];
    for (const sample of samples) {
      const bytes = read(sample, "bytes");
      if (!bytes) return;
      const checksum = read(sample, "checksum");
      if (!checksum) return;
      parsed.push({ bytes, checksum });
    }
    try {
      setResult(
        recognizeCrc(parsed, {
          order,
          width: width === "auto" ? undefined : Number(width),
        }),
      );
    } catch (error) {
      if (!(error instanceof ProtocolFieldError)) throw error;
      const path = /^samples\[(\d+)\]\.(bytes|checksum)$/.exec(error.path);
      const sample = path && samples[Number(path[1])];
      if (!sample || !path) throw error;
      const field = path[2] === "bytes" ? "bytes" : "checksum";
      setFailure({ id: sample.id, field, reason: field });
    }
  }

  const resultMessages = {
    matched: "workbench.crc.matched",
    "more-samples": "workbench.crc.moreSamples",
    "no-match": "workbench.crc.noMatch",
    contradictory: "workbench.crc.contradictory",
  } as const;

  return (
    <details className="space-y-3 border-t pt-3">
      <summary className="cursor-pointer text-sm font-medium">
        {t("workbench.crc.title")}
      </summary>
      <form
        className="space-y-2"
        onSubmit={analyze}
        onKeyDownCapture={guardControlActivation}
      >
        <p className="text-xs text-muted-foreground">
          {t("workbench.crc.help")}
        </p>
        <div className="flex flex-wrap gap-3" {...drafts.protect}>
          <label className="grid gap-1.5 text-sm" htmlFor={id + "-width"}>
            {t("workbench.crc.width")}
            <OptionsSelect
              id={id + "-width"}
              disabled={drafts.composing}
              value={width}
              options={[
                { value: "auto", label: t("workbench.crc.auto") },
                ...crcWidths.map((bits) => ({
                  value: String(bits),
                  label: t("workbench.crc.bits", { bits }),
                })),
              ]}
              onValueChange={(value) => {
                setWidth(value);
                clearResult();
              }}
            />
          </label>
          <label className="grid gap-1.5 text-sm" htmlFor={id + "-order"}>
            {t("workbench.crc.order")}
            <OptionsSelect<CrcOrder>
              id={id + "-order"}
              disabled={drafts.composing}
              value={order}
              options={[
                { value: "auto", label: t("workbench.crc.auto") },
                { value: "big", label: t("workbench.fields.bigEndian") },
                { value: "little", label: t("workbench.fields.littleEndian") },
              ]}
              onValueChange={(value) => {
                setOrder(value);
                clearResult();
              }}
            />
          </label>
        </div>
        {samples.map((sample, index) => (
          <SampleRow
            key={sample.id}
            sample={sample}
            group={id + "-" + sample.id}
            index={index}
            issue={failure?.id === sample.id ? failure : undefined}
            drafts={drafts}
            change={updateSample}
            remove={
              samples.length > 1
                ? () => {
                    focusSample.current = (
                      samples[index + 1] ?? samples[index - 1]
                    )?.id;
                    setSamples((current) =>
                      current.filter(({ id }) => id !== sample.id),
                    );
                    clearResult();
                  }
                : undefined
            }
          />
        ))}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={drafts.composing} {...drafts.protect}>
            {t("workbench.crc.analyze")}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={drafts.composing || samples.length >= maxCrcSamples}
            {...drafts.protect}
            onClick={() => {
              const next = { ...initialSample, id: nextSample.current++ };
              focusSample.current = next.id;
              setSamples((current) => [...current, next]);
              clearResult();
            }}
          >
            {t("workbench.crc.add")}
          </Button>
        </div>
      </form>
      {result ? (
        <div className="space-y-2">
          <p role="status" className="text-sm">
            {t(resultMessages[result.status])}
          </p>
          <p className="text-xs text-muted-foreground">
            {t("workbench.crc.counts", {
              distinct: result.distinctSamples,
              duplicates: result.duplicateSamples,
              candidates: result.candidates.length,
            })}
          </p>
          {result.candidates.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full table-fixed border-collapse text-start text-xs wrap-anywhere">
                <caption className="sr-only">
                  {t("workbench.crc.candidates")}
                </caption>
                <thead>
                  <tr>
                    <th scope="col" className="w-[29%] p-1 text-start">
                      {t("workbench.crc.model")}
                    </th>
                    <th scope="col" className="w-[23%] p-1 text-start">
                      {t("workbench.crc.order")}
                    </th>
                    <th scope="col" className="p-1 text-start">
                      {t("workbench.crc.parameters")}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {result.candidates.map((candidate) => (
                    <tr
                      key={candidate.name + "-" + candidate.order}
                      className="border-t align-top"
                    >
                      <th scope="row" className="p-1 text-start font-medium">
                        {candidate.name}
                      </th>
                      <td className="p-1">
                        {t(
                          candidate.width <= 8
                            ? "workbench.crc.singleByte"
                            : candidate.order === "big"
                              ? "workbench.fields.bigEndian"
                              : "workbench.fields.littleEndian",
                        )}
                      </td>
                      <td className="p-1">
                        <code className="block whitespace-normal">
                          {t("workbench.crc.register", {
                            poly: hex(candidate.polynomial, candidate.width),
                            initial: hex(candidate.initial, candidate.width),
                            final: hex(candidate.finalXor, candidate.width),
                          })}
                        </code>
                        {t("workbench.crc.reflection", {
                          input: candidate.reflectInput ? 1 : 0,
                          output: candidate.reflectOutput ? 1 : 0,
                        })}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </div>
      ) : null}
    </details>
  );
}
