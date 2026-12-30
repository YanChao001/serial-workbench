import { useLayoutEffect, useRef } from "react";

export function focusDraftIssue(
  input: HTMLTextAreaElement | null,
  range?: { start: number; end: number },
) {
  input?.focus();
  if (range) input?.setSelectionRange(range.start, range.end);
}

export function useDraftInput(visible = true) {
  const input = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    if (visible && input.current) return guardDraftInput(input.current);
  }, [visible]);
  return input;
}

function guardDraftInput(input: HTMLTextAreaElement) {
  const controller = new AbortController();
  const options = { signal: controller.signal };
  let active = false;
  // 只延续本编辑器实际插入的换行或空格，避免按钮长按移焦后覆盖选区。
  let repeatKey: "Enter" | " " | undefined;
  input.addEventListener(
    "blur",
    () => {
      if (input.ownerDocument.activeElement !== input) active = false;
      repeatKey = undefined;
    },
    options,
  );
  input.addEventListener(
    "input",
    (event) => {
      repeatKey = undefined;
      if (active || !(event instanceof InputEvent) || event.isComposing) return;
      if (event.inputType === "insertLineBreak") repeatKey = "Enter";
      if (event.inputType === "insertText" && event.data === " ")
        repeatKey = " ";
    },
    options,
  );
  // X11 上系统热键收起 Fcitx 候选时，WebKitGTK 可能补送更早的按键并重复提交拼写。
  // 只在第二次写入前取消，保留原生撤销。
  let commit: { time: number; text: string; caret: number } | undefined;
  let replay = false;
  input.addEventListener(
    "compositionstart",
    () => {
      active = true;
      repeatKey = undefined;
      commit = undefined;
    },
    options,
  );
  input.addEventListener(
    "compositionend",
    (event) => {
      const caret = input.selectionStart;
      commit =
        active &&
        event.data &&
        caret === input.selectionEnd &&
        input.value.slice(caret - event.data.length, caret) === event.data
          ? { time: event.timeStamp, text: event.data, caret }
          : undefined;
      active = false;
      replay = false;
    },
    options,
  );
  input.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "Enter" || event.key === " ") {
        if (!event.repeat) repeatKey = undefined;
        if (
          (active
            ? event.key === "Enter"
            : event.repeat && event.key !== repeatKey) &&
          !event.isComposing &&
          event.keyCode !== 229
        )
          event.preventDefault();
      }
      replay =
        !!commit &&
        event.key === "Unidentified" &&
        event.timeStamp <= commit.time;
      if (!replay) commit = undefined;
    },
    options,
  );
  input.addEventListener(
    "beforeinput",
    (event) => {
      // Chromium 的选词回车可能在 compositionend 前单独请求换行。
      // 只取消额外的换行，不拦截候选提交或正常的多行输入。
      if (active && !event.isComposing && event.inputType === "insertLineBreak")
        event.preventDefault();
      if (
        replay &&
        commit &&
        event.isComposing &&
        event.inputType === "insertFromComposition" &&
        event.data === commit.text &&
        input.selectionStart === commit.caret &&
        input.selectionEnd === commit.caret
      )
        event.preventDefault();
      commit = undefined;
    },
    options,
  );
  return () => controller.abort();
}
