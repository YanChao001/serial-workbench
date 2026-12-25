import {
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
} from "react";
import { cn } from "cn";
import {
  ariaShortcut,
  matchesShortcut,
  MIXED_COMMENT_SHORTCUT,
  REDO_EDIT_ALTERNATE,
  REDO_EDIT_SHORTCUT,
  UNDO_EDIT_SHORTCUT,
  type Shortcut,
} from "@/commands/shortcuts";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { CLIENT_DRAFT_MAX_BYTES } from "@/lib/client-settings";
import {
  editMultilineDraft,
  indentSendDraft,
  sendDraftTokens,
  toggleSendDraftComment,
  type DraftEdit,
  type DraftSelection,
  type SendDraftGrammar,
} from "./send-draft-editor-model";

const INDENT: Shortcut = { key: "]", primary: true, allowInEditable: true };
const OUTDENT: Shortcut = { key: "[", primary: true, allowInEditable: true };

const FALLBACK_HISTORY = 24;

type Command = "indent" | "outdent" | "comment";
type Snapshot = { value: string; selection: DraftSelection };
type NativeFallback = { before: Snapshot; after: Snapshot };
type DraftEditorProps = Omit<
  ComponentProps<"textarea">,
  "value" | "defaultValue" | "onChange" | "wrap"
> & {
  value: string;
  onValueChange: (value: string) => void;
  grammar: SendDraftGrammar;
  editLabels?: {
    indent: string;
    outdent: string;
    comment: string;
    invalidComment: string;
  };
};

function readSelection(target: HTMLTextAreaElement): DraftSelection {
  return {
    start: target.selectionStart,
    end: target.selectionEnd,
    direction: target.selectionDirection,
  };
}

function restoreSelection(
  input: HTMLTextAreaElement,
  selection: DraftSelection,
) {
  input.setSelectionRange(selection.start, selection.end, selection.direction);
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

export function SendDraftEditor({
  value,
  onValueChange,
  grammar,
  editLabels,
  className,
  style,
  ref: providedRef,
  onKeyDown,
  onScroll,
  maxLength,
  ...props
}: DraftEditorProps) {
  const input = useRef<HTMLTextAreaElement>(null);
  const gutter = useRef<HTMLPreElement>(null);
  const backdrop = useRef<HTMLPreElement>(null);
  const displayed = useRef<string | undefined>(undefined);
  const source = useMemo(() => value.replace(/\r\n?/g, "\n"), [value]);
  const preserveBreaks = grammar === "text" && source !== value;
  const beforeInput = useRef<DraftSelection | undefined>(undefined);
  const history = useRef<{ undo: NativeFallback[]; redo: NativeFallback[] }>({
    undo: [],
    redo: [],
  });
  const [invalidComment, setInvalidComment] = useState(false);
  const inputRef = useCallback(
    (element: HTMLTextAreaElement | null) => {
      input.current = element;
      if (typeof providedRef === "function") return providedRef(element);
      if (providedRef) providedRef.current = element;
    },
    [providedRef],
  );

  useLayoutEffect(() => {
    if (input.current) return guardDraftInput(input.current);
  }, []);

  // 相邻的 CRLF 和 LF 在屏幕上都是空行，单靠前后缀无法确定删掉的是哪一行。
  useLayoutEffect(() => {
    const target = input.current;
    if (!preserveBreaks || !target) return;
    const remember = () => {
      beforeInput.current = readSelection(target);
    };
    target.addEventListener("beforeinput", remember);
    return () => {
      target.removeEventListener("beforeinput", remember);
      beforeInput.current = undefined;
    };
  }, [preserveBreaks]);

  function publish(next: string) {
    if (displayed.current === next) return;
    displayed.current = next;
    setInvalidComment(false);
    onValueChange(next);
  }

  function rememberEdit(before: Snapshot, after: Snapshot) {
    const { undo } = history.current;
    undo.push({ before, after });
    if (undo.length > FALLBACK_HISTORY) undo.shift();
    history.current.redo = [];
  }

  function change(target: HTMLTextAreaElement) {
    let next = target.value;
    if (preserveBreaks) {
      const selection = beforeInput.current;
      beforeInput.current = undefined;
      const edit = editMultilineDraft(
        value,
        source,
        next,
        selection,
        target.selectionStart,
      );
      next = edit.value;
      const merged = edit.mergedAt;
      if (merged !== undefined) {
        const after = readSelection(target);
        target.value = next;
        if (after.start > merged) after.start--;
        if (after.end > merged) after.end--;
        restoreSelection(target, after);
      }
      // 原生撤销只能还原 LF。需要恢复原始 CR 时复用编辑器的有界历史。
      if (edit.needsUndo && selection) {
        rememberEdit(
          { value, selection },
          { value: next, selection: readSelection(target) },
        );
        publish(next);
        return;
      }
    }
    history.current = { undo: [], redo: [] };
    publish(next);
  }

  const syncScroll = useCallback((target: HTMLTextAreaElement) => {
    const top = -target.scrollTop;
    const left = backdrop.current ? -target.scrollLeft : 0;
    if (gutter.current) gutter.current.style.transform = `translateY(${top}px)`;
    if (backdrop.current)
      backdrop.current.style.transform = `translate(${left}px, ${top}px)`;
  }, []);

  useLayoutEffect(() => {
    const target = input.current;
    if (!target) return;
    // 普通输入由滚动事件对齐行号，避免在接收正文更新时强制同步排版。
    // 外部替换和新出现的高亮层仍需立即对齐。
    if (displayed.current === value && grammar === "text") return;
    if (displayed.current !== value) {
      if (target.value !== value) target.value = value;
      displayed.current = value;
      beforeInput.current = undefined;
      history.current = { undo: [], redo: [] };
    }
    syncScroll(target);
  }, [grammar, syncScroll, value]);

  function perform(command: Command) {
    const target = input.current;
    if (!target || target.readOnly || target.disabled) return;
    const selection = readSelection(target);
    const before = target.value;
    const edit: DraftEdit | undefined =
      command === "comment"
        ? toggleSendDraftComment(before, selection)
        : indentSendDraft(before, selection, command === "outdent");
    if (!edit) {
      setInvalidComment(true);
      target.focus();
      return;
    }
    if (before.slice(edit.start, edit.end) === edit.text) return;
    // Keep the selection intact if the whole transaction would exceed the draft limit.
    if (
      before.length + edit.text.length - (edit.end - edit.start) >
      (maxLength ?? CLIENT_DRAFT_MAX_BYTES)
    )
      return;
    target.focus();
    target.setSelectionRange(edit.start, edit.end, selection.direction);
    // insertText/delete keep the browser's undo buffer for the native textarea.
    if (!preserveBreaks)
      target.ownerDocument.execCommand?.(
        edit.text ? "insertText" : "delete",
        false,
        edit.text,
      );
    let next = target.value;
    if (next === before) {
      target.setRangeText(edit.text, edit.start, edit.end);
      next = target.value;
      if (preserveBreaks) {
        // 文本缩进不增减行数，按原顺序保留每个换行。
        const breaks = value.match(/\r\n?|\n/g)!;
        let index = 0;
        next = next.replace(/\n/g, () => breaks[index++]!);
      }
      rememberEdit(
        { value, selection },
        { value: next, selection: edit.selection },
      );
    }
    restoreSelection(target, edit.selection);
    publish(next);
    syncScroll(target);
  }

  function restoreFallback(direction: "undo" | "redo") {
    const target = input.current;
    const historyEntries = history.current[direction];
    const entry = historyEntries.at(-1);
    if (!target || !entry) return false;
    const prior = direction === "undo" ? entry.after : entry.before;
    if (prior.value !== displayed.current || target.value !== source)
      return false;
    const next = direction === "undo" ? entry.before : entry.after;
    historyEntries.pop();
    history.current[direction === "undo" ? "redo" : "undo"].push(entry);
    target.value = next.value;
    restoreSelection(target, next.selection);
    publish(next.value);
    syncScroll(target);
    return true;
  }

  // 普通编辑只计换行；行数不变时复用整列行号。
  const lineCount = useMemo(() => {
    if (source.length > CLIENT_DRAFT_MAX_BYTES) return 1;
    let count = 1;
    for (
      let i = source.indexOf("\n");
      i !== -1;
      i = source.indexOf("\n", i + 1)
    )
      count++;
    return count;
  }, [source]);
  const numbers = useMemo(
    () => Array.from({ length: lineCount }, (_, index) => index + 1).join("\n"),
    [lineCount],
  );
  const painted = useMemo(() => {
    if (source.length > CLIENT_DRAFT_MAX_BYTES) return undefined;
    const tokens = sendDraftTokens(source, grammar);
    if (!tokens.length) return undefined;
    let offset = 0;
    const parts = tokens.flatMap(({ start, end, kind }) => {
      const gap = source.slice(offset, start);
      offset = end;
      return [
        gap,
        <span key={start} data-source-token={kind}>
          {source.slice(start, end)}
        </span>,
      ];
    });
    return [...parts, source.slice(offset)];
  }, [grammar, source]);
  // A draft without line breaks keeps the soft wrapping of the plain send field.
  const softWrap = lineCount === 1;
  const editor = (
    <div
      className="workbench-source-editor"
      data-syntax={painted ? "" : undefined}
      data-soft-wrap={softWrap || undefined}
      style={style}
    >
      <div className="workbench-source-gutter" aria-hidden="true">
        <pre ref={gutter} className="workbench-source-lines">
          {numbers}
        </pre>
      </div>
      <div className="workbench-source-canvas">
        {painted && (
          <div className="workbench-source-backdrop" aria-hidden="true">
            <pre ref={backdrop} className="workbench-source-ink">
              {painted}
            </pre>
          </div>
        )}
        <Textarea
          {...props}
          ref={inputRef}
          className={cn("workbench-draft", className)}
          style={style}
          maxLength={maxLength}
          wrap={softWrap ? "soft" : "off"}
          aria-keyshortcuts={[
            props["aria-keyshortcuts"],
            ariaShortcut(INDENT),
            ariaShortcut(OUTDENT),
            grammar === "mixed" && ariaShortcut(MIXED_COMMENT_SHORTCUT),
          ]
            .filter(Boolean)
            .join(" ")}
          onChange={(event) => change(event.currentTarget)}
          onScroll={(event) => {
            syncScroll(event.currentTarget);
            onScroll?.(event);
          }}
          onKeyDown={(event) => {
            onKeyDown?.(event);
            if (event.currentTarget.readOnly || event.currentTarget.disabled)
              return;
            const key = event.nativeEvent;
            if (matchesShortcut(key, INDENT)) {
              event.preventDefault();
              perform("indent");
            } else if (matchesShortcut(key, OUTDENT)) {
              event.preventDefault();
              perform("outdent");
            } else if (
              grammar === "mixed" &&
              matchesShortcut(key, MIXED_COMMENT_SHORTCUT)
            ) {
              event.preventDefault();
              perform("comment");
            } else if (
              matchesShortcut(key, UNDO_EDIT_SHORTCUT) &&
              restoreFallback("undo")
            ) {
              event.preventDefault();
            } else if (
              (matchesShortcut(key, REDO_EDIT_SHORTCUT) ||
                matchesShortcut(key, REDO_EDIT_ALTERNATE)) &&
              restoreFallback("redo")
            ) {
              event.preventDefault();
            }
          }}
        />
      </div>
    </div>
  );

  if (!editLabels) return editor;
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap gap-1">
        {(["indent", "outdent", "comment"] as const).map((command) => (
          <Button
            key={command}
            type="button"
            size="sm"
            variant="outline"
            disabled={props.readOnly || props.disabled}
            onClick={() => perform(command)}
          >
            {editLabels[command]}
          </Button>
        ))}
      </div>
      <div className="workbench-mixed-source" data-surface="reading">
        {editor}
      </div>
      {invalidComment && <p role="status">{editLabels.invalidComment}</p>}
    </div>
  );
}
