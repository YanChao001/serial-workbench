// parseHex 已验证完整字节。按原文换行和分隔符保留真实字符偏移。
export function byteSpan(text: string, start: number, end: number) {
  let index = 0,
    from = text.length;
  for (const match of text.matchAll(/[0-9a-f]{2}/gi)) {
    if (index === start) from = match.index;
    if (++index === end) return [from, match.index + 2] as const;
  }
  return [from, text.length] as const;
}

export function selectSampleText(
  input: HTMLTextAreaElement,
  start: number,
  end: number,
) {
  input.focus({ preventScroll: true });
  input.setSelectionRange(start, end);
  input.scrollIntoView({ block: "center" });
  if (input.scrollHeight <= input.clientHeight || start >= input.value.length)
    return;

  // setSelectionRange 不保证选区滚入多行框。只在定位时按实际行宽测量首个字符，
  // 避免用字节占比推算行号，也不临时改写输入值或撤销历史。
  const doc = input.ownerDocument;
  const style = getComputedStyle(input);
  const mirror = doc.createElement("div");
  Object.assign(mirror.style, {
    position: "fixed",
    top: "0",
    left: "0",
    visibility: "hidden",
    boxSizing: "border-box",
    width: input.clientWidth + "px",
    padding: style.padding,
    font: style.font,
    lineHeight: style.lineHeight,
    letterSpacing: style.letterSpacing,
    tabSize: style.tabSize,
    whiteSpace: style.whiteSpace,
    overflowWrap: style.overflowWrap,
    wordBreak: style.wordBreak,
  });
  const text = doc.createTextNode(input.value);
  mirror.append(text);
  doc.body.append(mirror);
  try {
    const range = doc.createRange();
    range.setStart(text, start);
    range.setEnd(text, start + 1);
    const rect = range.getBoundingClientRect();
    input.scrollTop =
      rect.top -
      mirror.getBoundingClientRect().top +
      (rect.height - input.clientHeight) / 2;
  } finally {
    mirror.remove();
  }
}
