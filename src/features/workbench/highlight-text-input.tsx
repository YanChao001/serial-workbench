import { useId, useState } from "react";
import { SingleLineDraftInput } from "@/components/single-line-draft-input";
import { useI18n } from "@/providers/i18n";
import { draftCompositionEvents, useDraftPreedit } from "./use-draft-input";
import { MAX_HIGHLIGHT_PATTERN } from "./stream-highlight";

export function HighlightTextInput({
  id,
  label,
  value,
  onChange,
  onComposingChange,
  tooLong,
  error,
}: {
  id?: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  onComposingChange: (active: boolean) => void;
  tooLong: string;
  error?: string;
}) {
  const errorId = useId();
  const { t } = useI18n();
  const [rejected, setRejected] = useState<number | "multiline">();
  const draft = useDraftPreedit(value, (text) => {
    // 仅校验已确认的文字，候选本身可能比最终表达式长。
    if (text.length > MAX_HIGHLIGHT_PATTERN) {
      setRejected(text.length);
      return;
    }
    setRejected(undefined);
    if (text !== value) onChange(text);
  });
  const notice =
    rejected === "multiline"
      ? t("workbench.singleLineRequired")
      : rejected
        ? `${tooLong} (${rejected}/${MAX_HIGHLIGHT_PATTERN})`
        : error;
  return (
    <span className="grid min-w-28 flex-1 gap-1">
      <SingleLineDraftInput
        type="text"
        id={id}
        className="min-w-0 font-mono"
        aria-label={label}
        aria-invalid={!!error || undefined}
        aria-describedby={notice ? errorId : undefined}
        spellCheck={false}
        value={draft.input.value}
        onValueChange={draft.onValueChange}
        clearOnReject={false}
        onRejected={() => setRejected("multiline")}
        {...draftCompositionEvents(draft.composing, (active, text) => {
          draft.input.onCompositionChange(active, text);
          onComposingChange(active);
        })}
      />
      {notice && (
        <span
          id={errorId}
          role="status"
          className="wrap-anywhere text-xs text-destructive"
        >
          {notice}
        </span>
      )}
    </span>
  );
}
