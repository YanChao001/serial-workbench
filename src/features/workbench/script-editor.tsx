import {
  useEffectEvent,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type Ref,
} from "react";
import { autocompletion, closeCompletion } from "@codemirror/autocomplete";
import {
  defaultKeymap,
  history,
  historyKeymap,
  isolateHistory,
} from "@codemirror/commands";
import { javascript, localCompletionSource } from "@codemirror/lang-javascript";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import {
  forEachDiagnostic,
  linter,
  setDiagnosticsEffect,
} from "@codemirror/lint";
import {
  Annotation,
  Compartment,
  EditorState,
  Transaction,
} from "@codemirror/state";
import {
  drawSelection,
  EditorView,
  highlightActiveLine,
  keymap,
  lineNumbers,
  type ViewUpdate,
} from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { SingleTokenInput } from "./single-token-input";
import { keepComposition, useSingleLinePreedit } from "./use-draft-input";
import { allSessionHooks, sessionHooksSource } from "./script-session-hooks";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useI18n } from "@/providers/i18n";
import { dismissWorkbenchPopup } from "./workbench-dialog-exit";
import {
  completeScriptSdk,
  scriptSnippets,
  scriptSyntaxDiagnostics,
  type ScriptLanguage,
} from "./script-editor-model";
import {
  scriptDebugMarks,
  scriptLineOffset,
  setScriptDebugMarks,
} from "./script-editor-debug";
import { frameCodecSample, sessionFrameSource } from "./script-frame-codec";
import "./script-editor.css";

const externalSource = Annotation.define<boolean>();
const noBreakpoints: readonly number[] = [];
const highlight = syntaxHighlighting(
  HighlightStyle.define([
    { tag: tags.keyword, class: "script-code-keyword" },
    { tag: [tags.string, tags.regexp], class: "script-code-string" },
    { tag: [tags.number, tags.bool, tags.null], class: "script-code-literal" },
    { tag: tags.comment, class: "script-code-comment" },
    {
      tag: [tags.function(tags.variableName), tags.function(tags.propertyName)],
      class: "script-code-call",
    },
    {
      tag: [tags.typeName, tags.className, tags.propertyName],
      class: "script-code-property",
    },
  ]),
);

export type ScriptEditorHandle = {
  focus(): void;
  reveal(): void;
  locate(line: number, column: number): void;
};
type Report = { from: number; line: number; column: number };

function SessionHookControls({
  language,
  disabled,
  sourceComposing,
  onInsert,
  id,
}: {
  language: ScriptLanguage;
  disabled: boolean;
  sourceComposing: boolean;
  onInsert: (text: string) => void;
  id: string;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [start, setStart] = useState("1");
  const { input, composing, reset } = useSingleLinePreedit(start, setStart);
  const editing = sourceComposing || composing;
  const locked = sourceComposing || disabled;
  const [selected, setSelected] = useState(allSessionHooks);
  const source = open
    ? sessionHooksSource(language, start, selected)
    : undefined;
  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="outline"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        disabled={editing}
        {...(editing && keepComposition)}
        onClick={() => {
          reset();
          setOpen(!open);
        }}
      >
        {t("scriptEditor.events")}
      </Button>
      {open && (
        <fieldset
          id={id}
          disabled={locked}
          {...(sourceComposing && keepComposition)}
          className="order-last grid min-w-0 basis-full gap-2 rounded-md border p-2 text-sm"
        >
          <legend className="sr-only">{t("scriptEditor.events")}</legend>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            {(
              [
                "onConnect",
                "onReceive",
                "onSend",
                "onDisconnect",
                "onError",
              ] as const
            ).map((key) => (
              <label key={key} className="flex items-center gap-1.5">
                <Checkbox
                  disabled={locked || key === "onError"}
                  checked={key === "onError" || selected[key]}
                  onCheckedChange={(value) =>
                    setSelected({ ...selected, [key]: value === true })
                  }
                />
                {t(`scriptEditor.${key}`)}
              </label>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex min-w-0 max-w-full flex-[1_1_12rem] flex-wrap items-center gap-2 sm:flex-initial">
              {t("scriptEditor.eventStart")}
              <SingleTokenInput
                inputMode="numeric"
                className="w-[calc(21ch+1.25rem)] max-w-full grow tabular-nums sm:grow-0"
                {...input}
                aria-invalid={!source}
                aria-describedby={source ? undefined : id + "-event-error"}
              />
            </label>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={locked || !source || composing}
              {...(composing && keepComposition)}
              onClick={() => {
                if (!locked && !composing && source) {
                  setOpen(false);
                  onInsert(source);
                }
              }}
            >
              {t("scriptEditor.insertEvents")}
            </Button>
          </div>
          {!source && (
            <p
              role="alert"
              id={id + "-event-error"}
              className="text-destructive wrap-anywhere"
            >
              {t("workbench.eventInvalid")}
            </p>
          )}
          <p className="text-xs text-muted-foreground">
            {t(disabled ? "scriptEditor.eventEmpty" : "scriptEditor.eventHint")}
          </p>
        </fieldset>
      )}
    </>
  );
}

export function ScriptEditor({
  ref,
  id,
  language,
  source,
  oversize,
  scriptFrame,
  readOnly = false,
  breakpoints = noBreakpoints,
  activeLine,
  composing,
  onComposing,
  onToggleBreakpoint,
  onChange,
}: {
  ref?: Ref<ScriptEditorHandle>;
  id: string;
  language: ScriptLanguage;
  source: string;
  oversize: boolean;
  scriptFrame?: import("./framing-model").FramingFrame;
  readOnly?: boolean;
  breakpoints?: readonly number[];
  activeLine?: number;
  composing: boolean;
  onComposing(active: boolean): void;
  onToggleBreakpoint?(line: number): void;
  onChange(source: string, breakpoints: number[]): void;
}) {
  const { t } = useI18n();
  const container = useRef<HTMLDivElement>(null);
  const editor = useRef<EditorView | null>(null);
  // CodeMirror 的文档包含临时拼写。只让编辑器跟随候选和行号，换会话时也不带走候选。
  const preedit = useRef<{
    source: string;
    breakpoints: readonly number[];
  } | null>(null);
  function finishComposition() {
    const next = preedit.current;
    if (!next) return;
    preedit.current = null;
    if (next.source !== source) onChange(next.source, [...next.breakpoints]);
    onComposing(false);
  }
  const insertedFromMenu = useRef(false);
  // 断点、诊断和片段按钮会把焦点交回源码，不能把按钮的长按续键写进草稿。
  const editorKey = useRef<string | null>(null);
  const [lang] = useState(() => new Compartment());
  const [attrs] = useState(() => new Compartment());
  const [reports, setReports] = useState<Report[]>([]);
  const labelId = id + "-label";
  const bytesId = id + "-bytes";

  useImperativeHandle(
    ref,
    () => ({
      focus: () => editor.current?.focus(),
      reveal() {
        const view = editor.current;
        if (!view) return;
        view.focus();
        view.dom.scrollIntoView({ block: "nearest" });
      },
      locate(line, column) {
        const view = editor.current;
        if (!view) return;
        const position = scriptLineOffset(view.state.doc, line, column);
        if (position !== undefined) {
          view.dispatch({
            selection: { anchor: position },
            scrollIntoView: true,
          });
          view.focus();
        }
      },
    }),
    [],
  );
  const syntaxMessage = useEffectEvent(() => t("scriptEditor.syntax"));
  const change = useEffectEvent((update: ViewUpdate) => {
    if (update.docChanged) {
      setReports([]);
      if (
        !update.transactions.some((transaction) =>
          transaction.annotation(externalSource),
        )
      ) {
        const text = update.state.doc.toString();
        const lines = [
          ...new Set(
            (preedit.current?.breakpoints ?? breakpoints)
              .filter((line) => line <= update.startState.doc.lines)
              .map((line) => {
                const start = update.startState.doc.line(line).from;
                return update.state.doc.lineAt(update.changes.mapPos(start, 1))
                  .number;
              }),
          ),
        ].sort((a, b) => a - b);
        if (preedit.current)
          preedit.current = { source: text, breakpoints: lines };
        else onChange(text, lines);
      }
    }
    if (
      update.transactions.some((transaction) =>
        transaction.effects.some((effect) => effect.is(setDiagnosticsEffect)),
      )
    ) {
      const next: Report[] = [];
      forEachDiagnostic(update.state, (_diagnostic, from) => {
        const line = update.state.doc.lineAt(from);
        next.push({ from, line: line.number, column: from - line.from + 1 });
      });
      setReports(next);
    }
  });

  const toggle = useEffectEvent((line: number) => {
    if (!onToggleBreakpoint || readOnly || !source.trim()) return false;
    onToggleBreakpoint(line);
    return true;
  });

  useLayoutEffect(() => {
    if (!container.current) return;
    const view = new EditorView({
      parent: container.current,
      extensions: [
        // 桌面打包后 Tauri 为启动样式设置 nonce。缺少它时行号栏会把源码挤出视口。
        EditorView.cspNonce.of(
          container.current.ownerDocument.head.querySelector<HTMLStyleElement>(
            "style[nonce]",
          )?.nonce ?? "",
        ),
        lang.of([]),
        attrs.of([]),
        EditorState.tabSize.of(2),
        lineNumbers({
          domEventHandlers: {
            mousedown(view, line, event) {
              if (!(event instanceof MouseEvent) || event.button !== 0)
                return false;
              // 选词时消费行号按压，避免默认失焦提交未确认的拼写。
              if (preedit.current) return true;
              if (!toggle(view.state.doc.lineAt(line.from).number))
                return false;
              view.focus();
              return true;
            },
          },
        }),
        scriptDebugMarks,
        history(),
        drawSelection(),
        highlightActiveLine(),
        highlight,
        EditorView.lineWrapping,
        autocompletion({
          override: [completeScriptSdk, localCompletionSource],
          maxRenderedOptions: 12,
          icons: false,
        }),
        EditorView.updateListener.of((update) => change(update)),
        keymap.of([...defaultKeymap, ...historyKeymap]),
      ],
    });
    editor.current = view;
    function dismiss(event: Event) {
      if (view.compositionStarted || closeCompletion(view))
        event.preventDefault();
    }
    view.contentDOM.addEventListener(dismissWorkbenchPopup, dismiss);
    return () => {
      view.contentDOM.removeEventListener(dismissWorkbenchPopup, dismiss);
      view.destroy();
      editor.current = null;
    };
  }, [lang, attrs]);

  useLayoutEffect(() => {
    const view = editor.current;
    if (!view || view.state.doc.toString() === source) return;
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: source },
      annotations: [
        externalSource.of(true),
        Transaction.addToHistory.of(false),
      ],
    });
  }, [source]);

  useLayoutEffect(() => {
    editor.current?.dispatch({
      effects: lang.reconfigure([
        javascript({ typescript: language === "ts" }),
        linter((view) => scriptSyntaxDiagnostics(view.state, syntaxMessage()), {
          delay: 180,
        }),
      ]),
    });
  }, [lang, language, t]);

  useLayoutEffect(() => {
    editor.current?.dispatch({
      effects: attrs.reconfigure([
        EditorView.contentAttributes.of({
          id,
          "aria-labelledby": labelId,
          "aria-describedby": bytesId,
          "aria-invalid": String(oversize),
          dir: "ltr",
          tabindex: "0",
        }),
        EditorState.readOnly.of(readOnly),
        EditorView.editable.of(!readOnly),
        EditorState.phrases.of({
          Completions: t("scriptEditor.completions"),
          "Selection deleted": t("scriptEditor.selectionDeleted"),
        }),
      ]),
    });
  }, [attrs, id, labelId, bytesId, oversize, readOnly, t]);

  useLayoutEffect(() => {
    editor.current?.dispatch({
      effects: setScriptDebugMarks.of({ breakpoints, activeLine }),
    });
  }, [breakpoints, activeLine]);

  function disabled(snippet: (typeof scriptSnippets)[number]) {
    return (
      composing ||
      readOnly ||
      ("wholeFile" in snippet && Boolean(source.trim()))
    );
  }

  function insertSnippet(snippet: (typeof scriptSnippets)[number]) {
    insert(snippet.text(language), snippet.id === "codec" && !!scriptFrame);
  }

  function insert(text: string, selectSample = false) {
    const view = editor.current;
    if (!view || readOnly || preedit.current) return;
    const change = view.state.replaceSelection(text);
    // 只在新模板里选中示例，已编辑的源码始终使用用户选区。
    const offset = selectSample ? text.indexOf(frameCodecSample) : -1;
    if (offset >= 0) {
      const anchor = view.state.selection.main.from + offset;
      change.selection = { anchor, head: anchor + frameCodecSample.length };
    }
    view.dispatch({
      ...change,
      annotations: isolateHistory.of("full"),
      scrollIntoView: true,
      userEvent: "input",
    });
    view.focus();
  }

  function locate(from: number) {
    const view = editor.current;
    if (!view) return;
    view.dispatch({ selection: { anchor: from }, scrollIntoView: true });
    view.focus();
  }

  return (
    <div className="grid min-w-0 gap-2 @container/script-source">
      <div className="grid min-w-0 gap-2 @min-[36rem]/script-source:grid-cols-[10rem_minmax(0,1fr)]">
        <div className="hidden min-w-0 flex-col gap-1 border-e pe-2 @min-[36rem]/script-source:flex">
          <span className="px-2 text-sm font-medium">
            {t("scriptEditor.snippets")}
          </span>
          {scriptSnippets.map((snippet) => (
            <Button
              key={snippet.id}
              size="sm"
              variant="ghost"
              className="h-auto min-h-6 justify-start whitespace-normal text-start wrap-anywhere"
              disabled={disabled(snippet)}
              {...(composing && keepComposition)}
              onClick={() => insertSnippet(snippet)}
            >
              {t(snippet.label)}
            </Button>
          ))}
        </div>
        <div className="grid min-w-0 grid-rows-[auto_1fr] gap-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <span id={labelId} className="me-auto text-sm font-medium">
              {t("trustedScript.source")}
            </span>
            <div className="@min-[36rem]/script-source:hidden">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={composing}
                    {...(composing && keepComposition)}
                  >
                    {t("scriptEditor.insert")}
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  align="start"
                  onCloseAutoFocus={(event) => {
                    if (!insertedFromMenu.current) return;
                    insertedFromMenu.current = false;
                    event.preventDefault();
                    editor.current?.focus();
                  }}
                >
                  {scriptSnippets.map((snippet) => (
                    <DropdownMenuItem
                      key={snippet.id}
                      disabled={disabled(snippet)}
                      onSelect={() => {
                        insertedFromMenu.current = true;
                        insertSnippet(snippet);
                      }}
                    >
                      {t(snippet.label)}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
            {scriptFrame && (
              <div className="flex flex-wrap items-center gap-1">
                <span className="text-xs text-muted-foreground">
                  {t("workbench.framing.range", { ...scriptFrame })}
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={composing || readOnly || oversize}
                  {...(composing && keepComposition)}
                  onClick={() =>
                    insert(
                      sessionFrameSource(
                        language,
                        scriptFrame.hex,
                        !source.trim(),
                      ),
                    )
                  }
                >
                  {t("scriptEditor.insertFrame")}
                </Button>
              </div>
            )}
            {onToggleBreakpoint && (
              <Button
                size="sm"
                variant="outline"
                disabled={composing || readOnly || !source.trim()}
                {...(composing && keepComposition)}
                onClick={() => {
                  const view = editor.current;
                  if (!view) return;
                  onToggleBreakpoint(
                    view.state.doc.lineAt(view.state.selection.main.head)
                      .number,
                  );
                  view.focus();
                }}
              >
                {t("scriptDebug.toggle")}
              </Button>
            )}
            <SessionHookControls
              id={id + "-events"}
              language={language}
              disabled={readOnly || Boolean(source.trim())}
              sourceComposing={composing}
              onInsert={insert}
            />
          </div>
          <div
            ref={container}
            className="script-source-editor"
            onCompositionStartCapture={() => {
              preedit.current ??= { source, breakpoints };
              onComposing(true);
            }}
            onCompositionEnd={finishComposition}
            onBlurCapture={({ target }) => {
              editorKey.current = null;
              if (target.ownerDocument.activeElement !== target)
                finishComposition();
            }}
            onKeyDownCapture={(event) => {
              const key = event.nativeEvent;
              if (key.key !== "Enter" && key.key !== " ") return;
              if (key.isComposing || key.keyCode === 229) return;
              if (!key.repeat) editorKey.current = key.key;
              else if (editorKey.current !== key.key) {
                event.preventDefault();
                event.stopPropagation();
              }
            }}
            data-breakpoints-editable={
              Boolean(onToggleBreakpoint) && !readOnly && !composing
            }
          />
          {reports.length > 0 && (
            <ul
              aria-label={t("scriptEditor.problems")}
              className="grid min-w-0 gap-1"
            >
              {reports.map((report) => (
                <li key={report.from}>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-auto max-w-full whitespace-normal text-start text-destructive"
                    onClick={() => locate(report.from)}
                  >
                    {t("scriptEditor.problem", {
                      line: report.line,
                      column: report.column,
                    })}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
