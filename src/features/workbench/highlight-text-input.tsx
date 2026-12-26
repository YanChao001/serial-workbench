import { useId, useState } from "react";
import { Input } from "@/components/ui/input";
import { MAX_HIGHLIGHT_PATTERN } from "./stream-highlight";

export function HighlightTextInput({
  id,
  label,
  value,
  onChange,
  tooLong,
  error,
}: {
  id?: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  tooLong: string;
  error?: string;
}) {
  const errorId = useId();
  const [rejected, setRejected] = useState<number>();
  const notice = rejected
    ? `${tooLong} (${rejected}/${MAX_HIGHLIGHT_PATTERN})`
    : error;
  return (
    <span className="grid min-w-28 flex-1 gap-1">
      <Input
        id={id}
        className="min-w-0 font-mono"
        aria-label={label}
        aria-invalid={!!error || undefined}
        aria-describedby={notice ? errorId : undefined}
        spellCheck={false}
        value={value}
        onChange={(event) => {
          const text = event.target.value;
          // 整次拒绝，避免匹配被截断的表达式或试样。
          if (text.length > MAX_HIGHLIGHT_PATTERN) {
            setRejected(text.length);
            return;
          }
          setRejected(undefined);
          onChange(text);
        }}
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
