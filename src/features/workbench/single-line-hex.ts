import type { ClipboardEvent } from "react";

// Single-line inputs strip newlines and can join two incomplete bytes.
export function pasteHexLines(
  event: ClipboardEvent<HTMLInputElement>,
  change: (value: string) => void,
) {
  const text = event.clipboardData.getData("text/plain");
  if (!/[\r\n]/.test(text)) return;
  event.preventDefault();
  const input = event.currentTarget;
  input.setRangeText(
    text.replace(/\r\n?|\n/g, " "),
    input.selectionStart ?? 0,
    input.selectionEnd ?? 0,
    "end",
  );
  change(input.value);
}
