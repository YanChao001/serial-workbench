import { useId, useRef, useState } from "react";
import { guardActionEnter } from "@/commands/guard-action-enter";
import { isImeKey, isInitialShortcutPress } from "@/commands/shortcuts";
import { useI18n } from "@/providers/i18n";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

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
        <Input
          ref={input}
          className="w-28 tabular-nums"
          inputMode="numeric"
          value={draft}
          aria-invalid={invalid}
          aria-describedby={invalid ? hint : undefined}
          onChange={(event) => setDraft(event.currentTarget.value)}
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
  const [draft, setDraft] = useState<string>();
  return (
    <Input
      id={id}
      className={className}
      type="number"
      min={min}
      max={max}
      value={disabled ? value : (draft ?? value)}
      disabled={disabled}
      onChange={(event) => {
        const { value: text, valueAsNumber: next } = event.currentTarget;
        setDraft(text);
        if (Number.isInteger(next) && next >= min && next <= max)
          onSelect(next);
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
