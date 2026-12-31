import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type ChangeEvent,
  type CompositionEvent,
  type FocusEvent,
  type PointerEvent,
} from "react";

// 按下到点击之间的失焦会结束组字并重新启用按钮。保留指针命中，阻止本次按下转移焦点。
export const keepComposition = {
  style: { pointerEvents: "auto" },
  onPointerDownCapture(event: PointerEvent<HTMLElement>) {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    // 即使松手前选词完成，释放也应归属外层，不能在重新启用的按钮上合成点击。
    event.currentTarget.parentElement?.setPointerCapture(event.pointerId);
  },
} as const;

type DraftField = HTMLInputElement | HTMLTextAreaElement;

export function draftCompositionEvents(
  composing: boolean,
  change: (active: boolean, text: string) => void,
) {
  return {
    onCompositionStart({ currentTarget }: CompositionEvent<DraftField>) {
      change(true, currentTarget.value);
    },
    onCompositionEnd({ currentTarget }: CompositionEvent<DraftField>) {
      change(false, currentTarget.value);
    },
    onBlur({ currentTarget }: FocusEvent<DraftField>) {
      if (
        composing &&
        currentTarget.ownerDocument.activeElement !== currentTarget
      )
        change(false, currentTarget.value);
    },
  };
}

// 临时候选只写回编辑框。确认后才更新定义，以免预览、参数绑定和执行读取拼写。
export function useDraftPreedit(value: string, commit: (text: string) => void) {
  const [preedit, setPreedit] = useState<string>();
  const composing = preedit !== undefined;
  const reset = useCallback(() => setPreedit(undefined), []);
  function onValueChange(text: string) {
    if (composing) setPreedit(text);
    else commit(text);
  }
  return {
    composing,
    reset,
    onValueChange,
    input: {
      value: preedit ?? value,
      onCompositionChange(active: boolean, text: string) {
        setPreedit(active ? text : undefined);
        if (!active && text !== value) commit(text);
      },
      onChange({ currentTarget }: ChangeEvent<HTMLTextAreaElement>) {
        onValueChange(currentTarget.value);
      },
    },
  };
}

export function useSingleLinePreedit(
  value: string,
  commit: (text: string) => void,
) {
  const { composing, reset, input, onValueChange } = useDraftPreedit(
    value,
    commit,
  );
  return {
    composing,
    reset,
    input: {
      value: input.value,
      onValueChange,
      ...draftCompositionEvents(composing, input.onCompositionChange),
    },
  };
}

// 多字段表单只有当前输入框持有候选，预览与提交始终读取已确认的草稿。
export function useDraftFields<Key extends string>(
  values: Record<Key, string> | ((key: Key) => string),
  commit: (key: Key, text: string) => void,
) {
  const { bind, ...state } = useDraftBindings();
  function field(key: Key) {
    const value = typeof values === "function" ? values(key) : values[key];
    return bind(key, value, (text) => commit(key, text));
  }
  function textarea(key: Key) {
    const { onChange, ...props } = field(key);
    return {
      ...props,
      onChange(event: ChangeEvent<HTMLTextAreaElement>) {
        onChange(event.currentTarget.value);
      },
    };
  }
  return { field, textarea, ...state };
}

// 动态增删的样本按稳定字段标识绑定，不能用显示行号关联候选。
export function useDraftBindings() {
  const [candidate, setCandidate] = useState<{ key: string; text: string }>();
  function bind(key: string, value: string, commit: (text: string) => void) {
    const active = candidate?.key === key;
    return {
      value: active ? candidate.text : value,
      onChange(text: string) {
        if (active) setCandidate({ key, text });
        else if (text !== value) commit(text);
      },
      ...draftCompositionEvents(active, (editing, text) => {
        if (editing) setCandidate({ key, text });
        else if (active) {
          setCandidate(undefined);
          if (text !== value) commit(text);
        }
      }),
    };
  }
  const composing = candidate !== undefined;
  return {
    bind,
    composing,
    protect: composing && keepComposition,
    reset: useCallback(() => setCandidate(undefined), []),
  };
}

export function useDraftComposition(onStart?: () => void) {
  const [composing, setComposing] = useState(false);
  const finish = () => setComposing(false);
  return {
    composing,
    onCompositionStart() {
      onStart?.();
      setComposing(true);
    },
    onCompositionEnd: finish,
    onBlur(event: FocusEvent<HTMLTextAreaElement>) {
      // 窗口切到后台时，草稿仍可能持有文档焦点和未确认的候选。
      if (
        event.currentTarget.ownerDocument.activeElement !== event.currentTarget
      )
        finish();
    },
  };
}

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
