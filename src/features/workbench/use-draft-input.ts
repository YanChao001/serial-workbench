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
  // 快捷键可在文档层才消费 Enter。只有此编辑器真的换行，才能延续长按。
  let repeatingLineBreak = false;
  input.addEventListener(
    "blur",
    () => {
      if (input.ownerDocument.activeElement !== input) active = false;
      repeatingLineBreak = false;
    },
    options,
  );
  input.addEventListener(
    "input",
    (event) => {
      repeatingLineBreak =
        !active &&
        event instanceof InputEvent &&
        !event.isComposing &&
        event.inputType === "insertLineBreak";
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
      repeatingLineBreak = false;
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
      if (event.key === "Enter") {
        if (!event.repeat) repeatingLineBreak = false;
        if (
          (active || (event.repeat && !repeatingLineBreak)) &&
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
