import { useId, type RefObject } from "react";
import { OptionsSelect } from "@/components/options-select";
import { useI18n } from "@/providers/i18n";
import { frameId, type FramingFrame } from "./framing-model";

// parseHex has already validated complete pairs. Preserve offsets in the original paste.
export function byteSpan(text: string, start: number, end: number) {
  let index = 0,
    from = text.length;
  for (const match of text.matchAll(/[0-9a-f]{2}/gi)) {
    if (index === start) from = match.index;
    if (++index === end) return [from, match.index + 2] as const;
  }
  return [from, text.length] as const;
}

export function FrameSamplePicker({
  frames,
  limit,
  text,
  change,
  input,
}: {
  frames: readonly FramingFrame[];
  limit: number;
  text: string;
  change: (value: string) => void;
  input: RefObject<HTMLTextAreaElement | null>;
}) {
  const { t } = useI18n();
  const id = useId();
  const samples = frames.filter((entry) => entry.hex.length <= limit * 3);
  if (!samples.length) return null;
  return (
    <div className="grid min-w-0 gap-1">
      <label htmlFor={id + "-sample"}>{t("workbench.escape.sample")}</label>
      <OptionsSelect
        id={id + "-sample"}
        focusAfterSelection={input}
        multiline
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
          const sample = samples.find((entry) => frameId(entry) === value);
          if (sample && !text) change(sample.hex);
        }}
      />
    </div>
  );
}
