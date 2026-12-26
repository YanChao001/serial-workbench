import { useId, useState, type ReactNode } from "react";
import { HexInputError, parseHex } from "@serial-workbench/host-client";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useI18n } from "@/providers/i18n";
import { useUnsavedWork } from "@/providers/unsaved-work";
import { changedDraft, ProtocolDraftButton } from "./protocol-draft-button";
import { useDraftInput } from "./use-draft-input";
import { byteSpan, FrameSamplePicker } from "./frame-sample-picker";
import type { FramingFrame } from "./framing-model";

export function HexSampleTool<Result>({
  frames,
  title,
  inputLabel,
  help,
  parseLabel,
  exampleLabel,
  sample,
  limit,
  decode,
  describe,
  children,
}: {
  frames: readonly FramingFrame[];
  title: string;
  inputLabel: string;
  help: string;
  parseLabel: string;
  exampleLabel: string;
  sample: string;
  limit: number;
  decode: (bytes: Uint8Array) => Result;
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
  const [issue, setIssue] = useState<string>();
  function change(value: string) {
    setResult(undefined);
    setIssue(undefined);
    setText(value);
  }
  useUnsavedWork({
    id,
    label: title,
    dirty: text !== "",
    discard: () => change(""),
    retainAfterUnmount: false,
  });
  function locate(start: number, end: number) {
    input.current?.focus();
    input.current?.setSelectionRange(start, end);
  }
  function parse() {
    setIssue(undefined);
    setResult(undefined);
    if (text.length > textLimit) {
      setIssue(t("workbench.escape.textLimit", { textLimit }));
      return;
    }
    try {
      setResult(decode(parseHex(text)));
    } catch (error) {
      if (error instanceof HexInputError) {
        locate(error.start, error.end);
        setIssue(t("workbench.escape.hex"));
      } else {
        const problem = describe(error);
        if (!problem) throw error;
        locate(...byteSpan(text, problem.offset, problem.offset + 1));
        setIssue(problem.message);
      }
    }
  }
  return (
    <div className="mt-2 space-y-2 text-sm">
      <FrameSamplePicker
        frames={frames}
        limit={limit}
        text={text}
        change={change}
      />
      <label className="grid gap-1">
        {inputLabel}
        <Textarea
          className="min-h-20 font-mono text-xs"
          value={text}
          ref={input}
          spellCheck={false}
          aria-invalid={!!issue}
          aria-describedby={id + (issue ? "-error" : "-help")}
          onChange={(event) => change(event.target.value)}
        />
      </label>
      <p className="text-xs text-muted-foreground" id={id + "-help"}>
        {help}
      </p>
      {issue && (
        <p role="alert" id={id + "-error"} className="text-xs text-destructive">
          {issue}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" onClick={parse}>
          {parseLabel}
        </Button>
        <ProtocolDraftButton
          size="sm"
          label={exampleLabel}
          affected={[changedDraft(inputLabel, text, sample)]}
          onApply={() => {
            if (text !== sample) change(sample);
          }}
        />
      </div>

      {result !== undefined &&
        children(result, (start, end) => locate(...byteSpan(text, start, end)))}
    </div>
  );
}
