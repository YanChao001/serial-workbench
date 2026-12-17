import { useState } from "react";
import { Input } from "@/components/ui/input";

// A valid window may start with an out-of-range digit after old frames expire.
// Keep the edit local until it names a window, including while new data arrives.
export function ChartWindowInput({
  min,
  max,
  value,
  disabled,
  className,
  onSelect,
}: {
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
