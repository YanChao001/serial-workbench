import { useId, useRef, useState } from "react";
import { guardActionEnter } from "@/commands/guard-action-enter";
import { isImeKey, isInitialShortcutPress } from "@/commands/shortcuts";
import { useI18n } from "@/providers/i18n";
import { Button } from "@/components/ui/button";
import { SingleTokenInput } from "./single-token-input";
import { NumericDraftInput } from "./numeric-draft-input";

export function ChartFrameJump({
  first,
  last,
  onJump,
}: {
  first: number;
  last: number;
  onJump: (index: number, trigger: HTMLElement) => void;
}) {
  const { t } = useI18n();
  const [draft, setDraft] = useState("");
  const hint = useId();
  const input = useRef<HTMLInputElement>(null);
  const frame = Number(draft);
  const valid = /^\d+$/.test(draft) && frame >= first && frame <= last;
  const invalid = draft !== "" && !valid;

  function submit() {
    if (!valid || !input.current) return;
    input.current.focus();
    setDraft("");
    onJump(frame - 1, input.current);
  }

  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1">
      <label className="flex min-w-0 items-center gap-2">
        {t("workbench.fieldChart.frameNumber")}
        <SingleTokenInput
          ref={input}
          className="w-28 tabular-nums"
          inputMode="numeric"
          value={draft}
          aria-invalid={invalid}
          aria-describedby={invalid ? hint : undefined}
          onValueChange={setDraft}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || isImeKey(event.nativeEvent)) return;
            event.preventDefault();
            if (
              isInitialShortcutPress(event.nativeEvent) &&
              !event.altKey &&
              !event.ctrlKey &&
              !event.metaKey &&
              !event.shiftKey
            )
              submit();
          }}
        />
      </label>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={!valid}
        onKeyDown={guardActionEnter}
        onClick={submit}
      >
        {t("workbench.locationJump")}
      </Button>
      {invalid && (
        <span id={hint} className="text-destructive tabular-nums">
          {t("workbench.fieldChart.frameRange", { first, last })}
        </span>
      )}
    </div>
  );
}

// A valid window may start with an out-of-range digit after old frames expire.
// Keep the edit local until it names a window, including while new data arrives.
export function ChartWindowInput({
  id,
  min,
  max,
  value,
  disabled,
  className,
  onSelect,
}: {
  id?: string;
  min: number;
  max: number;
  value: number;
  disabled?: boolean;
  className: string;
  onSelect: (value: number) => void;
}) {
  const { t } = useI18n();
  const [draft, setDraft] = useState<string>();
  function valid(text: string) {
    const n = Number(text);
    return !!text && Number.isInteger(n) && n >= min && n <= max;
  }
  const invalid = !disabled && draft !== undefined && !valid(draft);
  return (
    <NumericDraftInput
      id={id}
      className={className}
      min={min}
      max={max}
      value={String(disabled ? value : (draft ?? value))}
      aria-invalid={invalid || undefined}
      aria-description={
        invalid ? t("workbench.integerRange", { min, max }) : undefined
      }
      disabled={disabled}
      onValueChange={(text) => {
        setDraft(text);
        if (valid(text)) onSelect(Number(text));
      }}
      onBlur={() => setDraft(undefined)}
      onKeyDown={(event) => {
        if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
        event.preventDefault();
        setDraft(undefined);
      }}
    />
  );
}
