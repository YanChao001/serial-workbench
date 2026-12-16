import { useId, useRef, useState } from "react";
import {
  formatHex,
  HexInputError,
  parseHex,
} from "@serial-workbench/host-client";
import { OptionsSelect } from "@/components/options-select";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useI18n } from "@/providers/i18n";
import { useUnsavedWork } from "@/providers/unsaved-work";
import {
  decodeEscaped,
  encodeEscaped,
  EscapeError,
  type EscapeProtocol,
  wireLimit,
  payloadLimit,
  frameLimit,
} from "../../../packages/plugin-sdk/examples/reference-protocol-fields/escaped-frame";
import { frameId, type FramingFrame } from "./framing-model";

type Result =
  { encoded: string } | { decoded: ReturnType<typeof decodeEscaped> };
type Issue = EscapeError | HexInputError | "textLimit";
const textLimit = wireLimit * 4;

// parseHex has already validated complete pairs. Preserve offsets in the original paste.
function byteSpan(text: string, start: number, end: number) {
  let index = 0,
    from = text.length;
  for (const match of text.matchAll(/[0-9a-f]{2}/gi)) {
    if (index === start) from = match.index;
    if (++index === end) return [from, match.index + 2] as const;
  }
  return [from, text.length] as const;
}

export default function EscapedFrameTool({
  frames,
}: {
  frames: readonly FramingFrame[];
}) {
  const { t } = useI18n();
  const id = useId();
  const input = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState("");
  const [protocol, setProtocol] = useState<EscapeProtocol>("slip");
  const [result, setResult] = useState<Result>();
  const [issue, setIssue] = useState<Issue>();
  const [selected, setSelected] = useState("0");
  const decoded = result && "decoded" in result ? result.decoded : undefined;
  const frame = decoded?.[Number(selected)];
  const output =
    result && "encoded" in result
      ? result.encoded
      : frame && formatHex(frame.payload);

  function clearResult() {
    setResult(undefined);
    setIssue(undefined);
    setSelected("0");
  }
  function change(value: string) {
    clearResult();
    setText(value);
  }
  useUnsavedWork({
    id,
    label: t("workbench.escape.title"),
    dirty: text !== "",
    discard: () => change(""),
    retainAfterUnmount: false,
  });
  function locate(start: number, end: number) {
    input.current?.focus();
    input.current?.setSelectionRange(start, end);
  }
  function run(encode: boolean) {
    clearResult();
    if (text.length > textLimit) {
      setIssue("textLimit");
      return;
    }
    try {
      const bytes = parseHex(text);
      setResult(
        encode
          ? { encoded: formatHex(encodeEscaped(protocol, bytes)) }
          : { decoded: decodeEscaped(protocol, bytes) },
      );
    } catch (error) {
      if (error instanceof HexInputError) locate(error.start, error.end);
      else if (error instanceof EscapeError)
        locate(...byteSpan(text, error.offset, error.offset + 1));
      else throw error;
      setIssue(error);
    }
  }
  const samples = frames.filter((entry) => entry.hex.length <= wireLimit * 3);
  return (
    <div className="mt-2 space-y-2 text-sm">
      <div className="flex flex-wrap gap-2">
        <div className="grid gap-1">
          <label htmlFor={id + "-protocol"}>
            {t("workbench.escape.protocol")}
          </label>
          <OptionsSelect<EscapeProtocol>
            id={id + "-protocol"}
            value={protocol}
            onValueChange={(value) => {
              clearResult();
              setProtocol(value);
            }}
            options={[
              { value: "slip", label: "SLIP" },
              { value: "dle", label: "DLE STX/ETX" },
            ]}
          />
        </div>
        {samples.length > 0 && (
          <div className="grid gap-1">
            <label htmlFor={id + "-sample"}>
              {t("workbench.escape.sample")}
            </label>
            <OptionsSelect
              id={id + "-sample"}
              value=""
              placeholder={t("workbench.escape.choose")}
              disabled={!!text}
              options={samples.map((entry) => ({
                value: frameId(entry),
                label: t("workbench.fields.byteRange", {
                  start: entry.byteStart,
                  end: entry.byteEnd,
                }),
              }))}
              onValueChange={(value) => {
                const sample = samples.find(
                  (entry) => frameId(entry) === value,
                );
                if (sample && !text) change(sample.hex);
              }}
            />
          </div>
        )}
      </div>
      <p className="text-xs text-muted-foreground" id={id + "-help"}>
        {t(`workbench.escape.${protocol}`)}{" "}
        {t("workbench.escape.help", { payloadLimit, wireLimit, frameLimit })}
      </p>
      <label className="grid gap-1">
        {t("workbench.escape.input")}
        <Textarea
          ref={input}
          className="min-h-20 font-mono text-xs"
          spellCheck={false}
          aria-invalid={!!issue}
          aria-describedby={id + (issue ? "-error" : "-help")}
          value={text}
          onChange={(event) => change(event.target.value)}
        />
      </label>
      {issue && (
        <p id={id + "-error"} role="alert" className="text-xs text-destructive">
          {issue === "textLimit"
            ? t("workbench.escape.textLimit", { textLimit })
            : issue instanceof HexInputError
              ? t("workbench.escape.hex")
              : t(`workbench.escape.${issue.code}`, { offset: issue.offset })}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" onClick={() => run(false)}>
          {t("workbench.escape.decode")}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => run(true)}
        >
          {t("workbench.escape.encode")}
        </Button>
      </div>
      {frame && decoded && (
        <div className="flex flex-wrap items-end gap-2">
          <div className="grid gap-1">
            <label htmlFor={id + "-frame"}>{t("workbench.escape.frame")}</label>
            <OptionsSelect
              id={id + "-frame"}
              value={selected}
              onValueChange={setSelected}
              options={decoded.map((entry, i) => ({
                value: String(i),
                label: t("workbench.escape.range", {
                  number: i + 1,
                  start: entry.start,
                  end: entry.end,
                }),
              }))}
            />
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => locate(...byteSpan(text, frame.start, frame.end))}
          >
            {t("workbench.escape.locate")}
          </Button>
        </div>
      )}
      {output && (
        <label className="grid gap-1">
          {t("workbench.escape.output")}
          <Textarea
            readOnly
            value={output}
            className="min-h-16 font-mono text-xs"
            onFocus={(event) => event.currentTarget.select()}
          />
        </label>
      )}
    </div>
  );
}
