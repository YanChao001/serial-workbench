import type { ClipboardEvent } from "react";

// A single-line input strips newlines, silently joining digits from different lines.
export function pasteSeparatedLines(
  event: ClipboardEvent<HTMLInputElement>,
  change: (value: string) => void,
) {
  if (event.currentTarget.readOnly || event.currentTarget.matches(":disabled"))
    return;
  const text = event.clipboardData.getData("text/plain");
  if (!/[\r\n]/.test(text)) return;
  event.preventDefault();
  const input = event.currentTarget;
  const replacement = text.replace(/\r\n?|\n/g, " ");
  const start = input.selectionStart ?? 0;
  const end = input.selectionEnd ?? start;
  // 通过 value 写入，确保受控输入能识别紧接着恢复到粘贴前原值的编辑。
  input.value =
    input.value.slice(0, start) + replacement + input.value.slice(end);
  const caret = start + replacement.length;
  input.setSelectionRange(caret, caret);
  change(input.value);
}
