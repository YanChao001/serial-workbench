import { useId, useState, type ReactNode } from "react";
import { HexInputError, parseHex } from "@serial-workbench/host-client";
import { guardControlActivation } from "@/commands/guard-action-enter";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useI18n } from "@/providers/i18n";
import { useUnsavedWork } from "@/providers/unsaved-work";
import { changedDraft, ProtocolDraftButton } from "./protocol-draft-button";
import { useDraftFields, useDraftInput } from "./use-draft-input";
import { FrameSamplePicker } from "./frame-sample-picker";
import { byteSpan, selectSampleText } from "./sample-selection";
import type { FramingFrame } from "./framing-model";

export function HexSampleTool<Result>({
  frames,
  title,
  inputLabel,
  help,
  actions,
  example,
  settings,
  limit,
  describe,
  children,
}: {
  frames: readonly FramingFrame[];
  title: string;
  inputLabel: string;
  help: string;
  actions: readonly { label: string; run: (bytes: Uint8Array) => Result }[];
  example?: { label: string; text: string };
  settings?: (clearResult: () => void) => ReactNode;
  limit: number;
  describe: (error: unknown) => { offset: number; message: string } | undefined;
  children: (
    result: Result,
    locate: (start: number, end: number) => void,
  ) => ReactNode;
}) {
  const { t } = useI18n();
  const textLimit = limit * 4;
  const id = useId();
  const input = useDraftInput();
  const [text, setText] = useState("");
  const [result, setResult] = useState<Result>();
  const [issue, setIssue] = useState<
    { limit: number } | { hex: true } | { cause: unknown }
  >();
  const message =
    issue &&
    ("limit" in issue
      ? t("workbench.escape.textLimit", { textLimit: issue.limit })
      : "hex" in issue
        ? t("workbench.escape.hex")
        : describe(issue.cause)?.message);
  function clearResult() {
    setResult(undefined);
    setIssue(undefined);
  }
  function change(value: string) {
    clearResult();
    setText(value);
  }
  const fields = useDraftFields({ text }, (_, value) => change(value));
  useUnsavedWork({
    id,
    label: title,
    dirty: text !== "",
    discard: () => {
      fields.reset();
      change("");
    },
    retainAfterUnmount: false,
  });
  function locate(start: number, end: number) {
    if (input.current) selectSampleText(input.current, start, end);
  }
  function parse(run: (bytes: Uint8Array) => Result) {
    clearResult();
    if (text.length > textLimit) {
      setIssue({ limit: textLimit });
      locate(textLimit, text.length);
      return;
    }
    try {
      setResult(run(parseHex(text)));
    } catch (error) {
      if (error instanceof HexInputError) {
        locate(error.start, error.end);
        setIssue({ hex: true });
      } else {
        const problem = describe(error);
        if (!problem) throw error;
        locate(...byteSpan(text, problem.offset, problem.offset + 1));
        setIssue({ cause: error });
      }
    }
  }
  return (
    <div
      className="@container mt-2 min-w-0 space-y-2 text-sm"
      onKeyDownCapture={guardControlActivation}
    >
      <fieldset
        className="workbench-protocol-controls flex flex-wrap items-end gap-2 empty:hidden"
        disabled={fields.composing}
        {...fields.protect}
      >
        {settings?.(clearResult)}
        <FrameSamplePicker
          frames={frames}
          limit={limit}
          text={text}
          change={change}
          input={input}
        />
      </fieldset>
      <label className="grid gap-1">
        {inputLabel}
        <Textarea
          className="min-h-20 font-mono text-xs"
          {...fields.textarea("text")}
          ref={input}
          spellCheck={false}
          aria-invalid={!!issue}
          aria-describedby={id + (issue ? "-error" : "-help")}
        />
      </label>
      <p className="text-xs text-muted-foreground" id={id + "-help"}>
        {help}
      </p>
      {issue && (
        <p role="alert" id={id + "-error"} className="text-xs text-destructive">
          {message}
        </p>
      )}
      <fieldset
        disabled={fields.composing}
        {...fields.protect}
        className="workbench-protocol-controls space-y-2"
      >
        <div className="flex flex-wrap gap-2">
          {actions.map(({ label, run }, index) => (
            <Button
              key={label}
              type="button"
              size="sm"
              variant={index === 0 ? "default" : "outline"}
              onClick={() => parse(run)}
            >
              {label}
            </Button>
          ))}
          {example && (
            <ProtocolDraftButton
              size="sm"
              label={example.label}
              affected={[changedDraft(inputLabel, text, example.text)]}
              destination={input}
              onApply={() => {
                if (text !== example.text) change(example.text);
              }}
            />
          )}
        </div>

        {result !== undefined &&
          children(result, (start, end) =>
            locate(...byteSpan(text, start, end)),
          )}
      </fieldset>
    </div>
  );
}
