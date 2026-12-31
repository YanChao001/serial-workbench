import {
  useContext,
  useId,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { useTheme } from "next-themes";
import { FitAddon } from "@xterm/addon-fit";
import { Terminal, type ITheme } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import type {
  StreamItem,
  TerminalTypography,
  TextEncoding,
} from "@serial-workbench/contracts";
import { defaults } from "@serial-workbench/contracts";
import { guardActionEnter } from "@/commands/guard-action-enter";
import { isImeKey, shortcutClaimsKey } from "@/commands/shortcuts";
import { shortcutAvailable } from "@/commands/types";
import type { ReactNode } from "react";
import { Download, SlidersHorizontal } from "lucide-react";
import { AnsiToolPanel } from "./ansi-tool-panel";
import { Button } from "@/components/ui/button";
import { handleAnsiPanelKey } from "./ansi-panel-key";
import { AnsiKeyHelp } from "./ansi-key-help";
import { ExternalLink } from "@/components/external-link";
import { Switch } from "@/components/ui/switch";
import { useOpenExternal } from "@/hooks/use-external-links";
import { useTextEncoding } from "@/hooks/use-text-encoding";
import { isMacOS } from "@/lib/platform";
import { saveTextExport } from "@/lib/tauri";
import { CommandsContext } from "@/providers/commands-context";
import type { WorkbenchLabels } from "./labels";
import {
  ansiReceiveTail,
  createAnsiBatchDecoder,
  type AnsiReceive,
} from "./ansi-receive";
import { ANSI_PALETTES, ansiColorSnapshot } from "./ansi-colors";
import {
  createAnsiKeyboardWriter,
  encodeAnsiKey,
  type AnsiKeyboardTarget,
} from "./ansi-keyboard";
import {
  ansiLinkUrl,
  createAnsiLinkIndex,
  createAnsiLinkInput,
} from "./ansi-links";
import { bindAnsiMouse, selectsAnsiText } from "./ansi-mouse";
import { observeAnsiHistory, type AnsiHistorySnapshot } from "./ansi-history";
import { createAnsiCast } from "./ansi-cast";
import { AnsiHistoryControls } from "./ansi-history-controls";
import { AnsiSearchControls } from "./ansi-search-controls";
import { AnsiShellControls } from "./ansi-shell-controls";
import { appendAnsiLocalEcho } from "./ansi-local-echo";
import { terminalTypographyStyle } from "./stream-presentation";
import { AnsiPasteConfirmation } from "./ansi-paste-confirmation";
import { createPtyResize, type PtyControl } from "./ansi-pty";
import { useSessionAnnouncement } from "./use-session-announcement";
import { useAnsiPaste } from "./use-ansi-paste";

function joinOperatorRuns(text: string): [number, number][] {
  return Array.from(text.matchAll(/[!#%&*+./:;<=>?^|~-]{2,}/g), (match) => [
    match.index,
    match.index + match[0].length,
  ]);
}

type Projection = {
  terminal: Terminal;
  fit: FitAddon;
  cast: ReturnType<typeof createAnsiCast>;
  decodeBatch: ReturnType<typeof createAnsiBatchDecoder>;
  linkInput?: (text: string) => string;
  stopFitting: () => void;
  wanted: readonly AnsiReceive[];
  offset: number;
  writing: boolean;
  queryAfter?: number;
  disposed: boolean;
  encoding: TextEncoding;
  convertEol: boolean;
  allowTerminalLinks: boolean;
  scrollback: number;
  typography?: TerminalTypography;
  ligatureJoiner?: number;
  disposeMouse?: () => void;
  disposeHistory?: () => void;
};

function project(
  element: HTMLDivElement,
  encoding: TextEncoding,
  convertEol: boolean,
  palette: ITheme,
  scrollback: number,
  allowTerminalLinks: boolean,
): Projection {
  const terminal = new Terminal({
    allowProposedApi: true,
    disableStdin: true,
    macOptionIsMeta: true,
    macOptionClickForcesSelection: true,
    screenReaderMode: true,
    convertEol,
    scrollback,
    // xterm 仅将允许的窗口操作交给自定义解析器。下方处理器消费查询，不调用内置回复。
    windowOptions: { getWinSizeChars: true, setWinSizeChars: false },
    cursorInactiveStyle: "none",
    theme: palette,
  });
  // Device-originated OSC 52 cannot access the system clipboard.
  terminal.parser.registerOscHandler(52, () => true);
  const fit = new FitAddon();
  terminal.loadAddon(fit);
  terminal.open(element);
  // xterm 会随设备像素比更新行高，即使外框尺寸不变。等它完成布局后再换算行列。
  const grid = terminal.element?.querySelector(".xterm-screen");
  let pending = 0;
  const fitVisible = () => {
    if (!element.clientWidth || !element.clientHeight) return;
    fit.fit();
  };
  const observer = new ResizeObserver((entries) => {
    cancelAnimationFrame(pending);
    if (entries.some(({ target }) => target === element)) fitVisible();
    // 连续跨屏时，像素比可能先于实际行高更新。以网格尺寸为准，下一帧合并重算。
    else pending = requestAnimationFrame(fitVisible);
  });
  observer.observe(element);
  if (grid) observer.observe(grid);
  return {
    terminal,
    fit,
    cast: createAnsiCast(),
    decodeBatch: createAnsiBatchDecoder(encoding),
    linkInput: allowTerminalLinks ? createAnsiLinkInput() : undefined,
    stopFitting() {
      observer.disconnect();
      cancelAnimationFrame(pending);
    },
    wanted: [],
    offset: 0,
    writing: false,
    disposed: false,
    encoding,
    convertEol,
    allowTerminalLinks,
    scrollback,
  };
}

function dispose(projection: Projection | null) {
  if (!projection) return;
  projection.disposed = true;
  projection.stopFitting();
  projection.disposeMouse?.();
  projection.disposeHistory?.();
  projection.terminal.dispose();
}

/** Keep at most one write queued. If the source changes, dispose its parser. */
function drain(projection: Projection) {
  if (
    projection.disposed ||
    projection.writing ||
    projection.offset >= projection.wanted.length
  )
    return;

  const { offset, text } = projection.decodeBatch(
    projection.wanted,
    projection.offset,
  );
  projection.cast.observe(projection.terminal, offset);
  projection.offset = offset;
  projection.writing = true;
  projection.terminal.write(projection.linkInput?.(text) ?? text, () => {
    projection.writing = false;
    drain(projection);
  });
}

export default function AnsiScreen({
  pageTools,
  pageFooter,
  items,
  sourceItems,
  encoding,
  convertEol,
  sendEncoding,
  allowTerminalLinks,
  keyboard,
  typography = defaults.terminalTypography,
  scrollback,
  onScrollbackChange,
  rawTrimmed,
  labels,
}: {
  pageTools?: ReactNode;
  pageFooter?: (status: ReactNode) => ReactNode;
  items: readonly StreamItem[];
  sourceItems?: readonly StreamItem[];
  encoding: TextEncoding;
  convertEol: boolean;
  sendEncoding: TextEncoding;
  allowTerminalLinks: boolean;
  keyboard?: AnsiKeyboardTarget;
  typography?: TerminalTypography;
  scrollback: number;
  onScrollbackChange?: (value: number) => void;
  rawTrimmed?: boolean;
  labels: WorkbenchLabels;
}) {
  const element = useRef<HTMLDivElement>(null);
  const keyboardSwitch = useRef<HTMLButtonElement>(null);
  const sizeResult = useRef<HTMLParagraphElement>(null);
  const localEchoText = useRef<HTMLPreElement>(null);
  const active = useRef<Projection | null>(null);
  const savingSnapshot = useRef(false);
  const [snapshotStatus, setSnapshotStatus] = useState<
    | { kind: "saving" }
    | {
        kind: "error";
        projection: Projection;
        issue: "ansiCastLimit" | "ansiCastFailed" | "ansiExportColorsFailed";
      }
    | undefined
  >();
  const status = useTextEncoding(encoding);
  const sendStatus = useTextEncoding(sendEncoding);
  const commands = useContext(CommandsContext);
  const openExternal = useOpenExternal();
  const [linkIndex] = useState(createAnsiLinkIndex);
  const links = useSyncExternalStore(linkIndex.subscribe, linkIndex.snapshot);
  const [history, setHistory] = useState<{
    terminal: Terminal;
    snapshot: AnsiHistorySnapshot;
  }>();
  const exporting = snapshotStatus?.kind === "saving";
  const exportError =
    snapshotStatus?.kind === "error" &&
    snapshotStatus.projection.terminal === history?.terminal
      ? snapshotStatus.issue
      : undefined;
  function jumpToLine(line: number | "latest") {
    const terminal = active.current?.terminal;
    if (!terminal) return;
    if (line === "latest") terminal.scrollToBottom();
    else if (line >= 1 && line <= terminal.buffer.active.length)
      terminal.scrollToLine(line - 1);
  }
  async function exportSnapshot(cast = false) {
    const projection = active.current;
    const root = element.current;
    if (!projection || !root || savingSnapshot.current) return;
    savingSnapshot.current = true;
    setSnapshotStatus({ kind: "saving" });
    try {
      if (cast) {
        const content = projection.cast.serialize(
          projection.wanted,
          projection.encoding,
        );
        if (content === undefined) {
          setSnapshotStatus({
            kind: "error",
            projection,
            issue: "ansiCastLimit",
          });
          return;
        }
        await saveTextExport("serial-workbench-ansi.cast.txt", content);
      } else {
        const content = ansiColorSnapshot(root);
        if (content === undefined)
          throw new Error("ANSI viewport is unavailable");
        await saveTextExport("serial-workbench-ansi-screen.txt", content);
      }
      setSnapshotStatus(undefined);
    } catch {
      setSnapshotStatus(
        active.current === projection
          ? {
              kind: "error",
              projection,
              issue: cast ? "ansiCastFailed" : "ansiExportColorsFailed",
            }
          : undefined,
      );
    } finally {
      savingSnapshot.current = false;
    }
  }
  const writer = useRef<ReturnType<typeof createAnsiKeyboardWriter> | null>(
    null,
  );
  const heldKeys = useRef(new Set<string>());
  const [armed, setArmed] = useState<string | null>(null);
  const [mouseArmed, setMouseArmed] = useState<string | null>(null);
  const live = useSessionAnnouncement();
  const sizeHintId = useId();
  const [writtenSize, setWrittenSize] = useState<string | null>(null);
  const [sizeRequested, setSizeRequested] = useState(false);
  const [oncePending, setOncePending] = useState(false);
  const ptyWriter = useRef<ReturnType<typeof createPtyResize> | null>(null);
  const [ptyState, setPtyState] = useState<{
    scope: string;
    result?: "error" | { cols: number; rows: number };
  }>();
  const [sizeArmed, setSizeArmed] = useState<string | null>(null);
  const [localEcho, setLocalEcho] = useState<string | null>(null);
  const [failure, setFailure] = useState<
    "encoding" | "overflow" | "operation" | null
  >(null);
  const keyboardScope =
    keyboard && sendStatus === "ready" && status === "ready"
      ? JSON.stringify([keyboard.scope, sendEncoding])
      : null;
  const enabled = armed !== null && armed === keyboardScope;
  if (armed !== null && !enabled) setArmed(null);
  if (!enabled && localEcho !== null) setLocalEcho(null);
  const mouseEnabled = enabled && mouseArmed === keyboardScope;
  if (mouseArmed !== null && !mouseEnabled) setMouseArmed(null);
  const sizeReportEnabled = enabled && sizeArmed === keyboardScope;
  if (sizeArmed !== null && !sizeReportEnabled) setSizeArmed(null);
  if (!enabled && writtenSize !== null) setWrittenSize(null);
  const paste = useAnsiPaste(
    enabled ? keyboardScope : null,
    keyboard?.paste,
    sendEncoding,
  );
  const ptyScope = enabled && keyboard?.pty ? keyboardScope : null;
  if (ptyState && ptyState.scope !== ptyScope) setPtyState(undefined);
  const ptyEnabled =
    !!ptyState && ptyState.scope === ptyScope && ptyState.result !== "error";
  const hasPastePreview = !!paste.preview;
  const pasteAvailable = !!keyboard?.paste;
  const hadPastePreview = useRef(false);
  useLayoutEffect(() => {
    if (
      hadPastePreview.current &&
      enabled &&
      !pasteAvailable &&
      document.hasFocus() &&
      document.activeElement === document.body
    )
      keyboardSwitch.current?.focus();
    hadPastePreview.current = hasPastePreview;
  }, [enabled, hasPastePreview, pasteAvailable]);
  const pasteBlocksKeys = hasPastePreview || paste.busy;
  const canReplySize =
    sizeRequested &&
    !ptyEnabled &&
    !sizeReportEnabled &&
    !pasteBlocksKeys &&
    !oncePending;
  if ((!enabled || pasteBlocksKeys) && oncePending) setOncePending(false);
  const { resolvedTheme } = useTheme();
  const palette =
    resolvedTheme === "dark" ? ANSI_PALETTES.dark : ANSI_PALETTES.light;
  const packets = useMemo(
    () => ansiReceiveTail(items, sourceItems),
    [items, sourceItems],
  );

  const sendBatch = useEffectEvent(
    (scope: string, bytes: Uint8Array, signal: AbortSignal) => {
      if (!enabled || scope !== keyboardScope || !keyboard)
        throw new Error("Terminal keyboard scope has changed");
      return keyboard.send(bytes, signal);
    },
  );
  const acceptsKey = useEffectEvent(
    (terminal: Terminal, event: KeyboardEvent) => {
      const key = event.code || event.key;
      if (event.type === "keyup") heldKeys.current.delete(key);
      if (
        !enabled ||
        !event.isTrusted ||
        event.defaultPrevented ||
        isImeKey(event) ||
        event.target !== terminal.textarea ||
        !terminal.textarea?.ownerDocument.hasFocus() ||
        terminal.textarea.ownerDocument.activeElement !== terminal.textarea ||
        event.metaKey
      )
        return false;
      if (event.key === "Tab" && event.shiftKey) {
        if (event.type === "keydown" && !event.ctrlKey && !event.altKey) {
          event.preventDefault();
          keyboardSwitch.current?.focus();
        }
        return false;
      }
      if (
        !isMacOS() &&
        terminal.hasSelection() &&
        event.ctrlKey &&
        !event.altKey &&
        event.key.toLowerCase() === "c"
      )
        return false;
      if (
        pasteBlocksKeys ||
        // 粘贴能力消失时也不能让 xterm 把 Ctrl+V 作为 0x16 发给设备。
        (!isMacOS() &&
          event.ctrlKey &&
          !event.altKey &&
          event.key.toLowerCase() === "v")
      )
        return false;
      const reserved = commands?.commands.some(
        (command) =>
          shortcutAvailable(command) &&
          (command.inactiveShortcut
            ? shortcutClaimsKey(event, command.inactiveShortcut.binding)
            : command.shortcuts?.some((shortcut) =>
                shortcutClaimsKey(event, shortcut),
              )),
      );
      // 按住按钮上的 Enter 切回终端时，重复事件不能替用户执行命令。
      if (event.repeat && (reserved || !heldKeys.current.has(key))) {
        event.preventDefault();
        return false;
      }
      if (reserved) return false;
      if (event.type === "keydown") heldKeys.current.add(key);
      return true;
    },
  );
  const receiveKey = useEffectEvent((value: string, event: KeyboardEvent) => {
    if (!writer.current || !event.isTrusted) return;
    try {
      if (writer.current.enqueue(encodeAnsiKey(value, event, sendEncoding)))
        setLocalEcho((text) =>
          text === null ? null : appendAnsiLocalEcho(text, value),
        );
    } catch {
      setFailure("encoding");
    }
  });
  const acceptsMouse = useEffectEvent(
    () => mouseEnabled && !pasteBlocksKeys && writer.current !== null,
  );
  const receiveMouse = useEffectEvent((bytes: Uint8Array) => {
    writer.current?.enqueue(bytes);
  });
  const controlPty = useEffectEvent<PtyControl>((params, signal) => {
    if (!ptyEnabled || !keyboard?.pty)
      throw new Error("Terminal resize scope has changed");
    return keyboard.pty(params, signal);
  });
  useLayoutEffect(() => {
    if (!ptyEnabled || !ptyScope || pasteBlocksKeys) return;
    const current = createPtyResize(
      (params, signal) => controlPty(params, signal),
      (size) => setPtyState({ scope: ptyScope, result: size }),
      () => setPtyState({ scope: ptyScope, result: "error" }),
    );
    ptyWriter.current = current;
    return () => {
      current.cancel();
      ptyWriter.current = null;
    };
  }, [ptyEnabled, ptyScope, pasteBlocksKeys]);
  const reportWindowSize = useEffectEvent(
    (terminal: Terminal, { rows, cols }: { rows: number; cols: number }) => {
      if (pasteBlocksKeys || active.current?.terminal !== terminal) return;
      if (ptyEnabled) ptyWriter.current?.report({ rows, cols });
      else if (sizeReportEnabled) writer.current?.reportWindowSize(rows, cols);
    },
  );
  const activateLink = useEffectEvent(
    (terminal: Terminal, event: MouseEvent, uri: string) => {
      if (
        !allowTerminalLinks ||
        active.current?.terminal !== terminal ||
        !event.isTrusted ||
        (event.button !== 0 && event.button !== 1) ||
        selectsAnsiText(event) ||
        (mouseEnabled && terminal.modes.mouseTrackingMode !== "none")
      )
        return;
      const href = ansiLinkUrl(uri);
      if (href) {
        event.preventDefault();
        openExternal(href);
      }
    },
  );
  function guardLinkActivation(event: ReactMouseEvent<HTMLAnchorElement>) {
    if (
      !allowTerminalLinks ||
      !event.nativeEvent.isTrusted ||
      !linkIndex.snapshot().includes(event.currentTarget.href)
    )
      event.preventDefault();
  }

  useLayoutEffect(() => {
    heldKeys.current.clear();
    if (!enabled || !keyboardScope || pasteBlocksKeys) return;
    const current = createAnsiKeyboardWriter(
      (bytes, signal) => sendBatch(keyboardScope, bytes, signal),
      (reason) => {
        setFailure(reason);
        setArmed(null);
      },
      (sequence) => {
        setOncePending(false);
        setWrittenSize(sequence);
      },
    );
    writer.current = current;
    // 切窗时当前元素可以不变，返回后的重复按键仍须重新起按。
    const releaseKeys = () => heldKeys.current.clear();
    window.addEventListener("blur", releaseKeys);
    return () => {
      window.removeEventListener("blur", releaseKeys);
      current.cancel();
      writer.current = null;
    };
  }, [enabled, keyboardScope, pasteBlocksKeys]);

  useLayoutEffect(
    () => () => {
      dispose(active.current);
      active.current = null;
    },
    [],
  );
  const showEcho = enabled && localEcho !== null;
  useLayoutEffect(() => {
    const echo = localEchoText.current;
    if (echo) echo.scrollTop = echo.scrollHeight;
  }, [localEcho]);
  useLayoutEffect(() => {
    const echo = localEchoText.current;
    if (!showEcho || !echo) return;
    // 缩窄后旧行重新折行，即使没有新按键也要保留输入末尾。
    const observer = new ResizeObserver(() => {
      echo.scrollTop = echo.scrollHeight;
    });
    observer.observe(echo);
    return () => observer.disconnect();
  }, [showEcho]);
  useLayoutEffect(() => {
    if (!sizeReportEnabled) writer.current?.clearWindowSize();
  }, [sizeReportEnabled]);
  useLayoutEffect(() => {
    if (status !== "ready" || !element.current) {
      dispose(active.current);
      active.current = null;
      linkIndex.clear();
      return;
    }
    Terminal.strings.promptLabel = labels.ansiScreen;
    Terminal.strings.tooMuchOutput = labels.ansiScreenBusy;
    let screen = active.current;
    if (
      !screen ||
      screen.encoding !== encoding ||
      screen.convertEol !== convertEol ||
      screen.allowTerminalLinks !== allowTerminalLinks ||
      screen.scrollback !== scrollback ||
      !screen.wanted.every((packet, index) => packet === packets[index])
    ) {
      const previousInput = screen?.terminal.textarea;
      const restoreFocus =
        enabled &&
        !!previousInput &&
        previousInput.ownerDocument.activeElement === previousInput;
      dispose(screen);
      linkIndex.clear();
      screen = project(
        element.current,
        encoding,
        convertEol,
        palette,
        scrollback,
        allowTerminalLinks,
      );
      active.current = screen;
      const terminal = screen.terminal;
      screen.disposeHistory = observeAnsiHistory(terminal, (snapshot) => {
        if (active.current?.terminal === terminal)
          setHistory({ terminal, snapshot });
      });
      terminal.options.linkHandler = {
        activate: (event, uri) => activateLink(terminal, event, uri),
        allowNonHttpProtocols: false,
      };
      terminal.parser.registerOscHandler(8, (data) => {
        return (
          !allowTerminalLinks ||
          active.current?.terminal !== terminal ||
          !linkIndex.acceptsOsc(data)
        );
      });
      terminal.attachCustomKeyEventHandler((event) =>
        acceptsKey(terminal, event),
      );
      terminal.onKey(({ key, domEvent }) => receiveKey(key, domEvent));
      const current = screen;
      terminal.parser.registerCsiHandler({ final: "t" }, (params) => {
        if (params.length !== 1 || params[0] !== 18) return true;
        // 只提示本轮授权后的新增数据。查询本身永远不触发写入。
        if (
          active.current === current &&
          current.queryAfter !== undefined &&
          current.offset > current.queryAfter
        )
          setSizeRequested(true);
        return true;
      });
      terminal.onResize((size) => {
        current.cast.observe(size, current.offset);
        reportWindowSize(terminal, size);
      });
      screen.disposeMouse = bindAnsiMouse(
        terminal,
        () => acceptsMouse(),
        (bytes) => receiveMouse(bytes),
      );
      if (restoreFocus) terminal.focus();
    }
    if (screen.typography !== typography) {
      screen.typography = typography;
      screen.terminal.options.fontFamily = getComputedStyle(
        element.current,
      ).fontFamily;
      screen.terminal.options.fontSize = typography.fontSize;
      screen.terminal.options.lineHeight = typography.lineHeightPercent / 100;
      screen.terminal.element?.style.setProperty(
        "font-feature-settings",
        typography.ligatures ? '"calt" on' : "",
      );
      if (typography.ligatures && screen.ligatureJoiner === undefined) {
        screen.ligatureJoiner =
          screen.terminal.registerCharacterJoiner(joinOperatorRuns);
      } else if (!typography.ligatures && screen.ligatureJoiner !== undefined) {
        screen.terminal.deregisterCharacterJoiner(screen.ligatureJoiner);
        screen.ligatureJoiner = undefined;
      }
      screen.fit.fit();
    }
    screen.terminal.options.theme = palette;
    screen.terminal.options.disableStdin = !enabled;
    screen.terminal.textarea?.setAttribute("aria-label", labels.ansiScreen);
    screen.terminal.textarea?.setAttribute(
      "aria-readonly",
      String(!enabled || pasteBlocksKeys),
    );
    if (!enabled || pasteBlocksKeys || sizeReportEnabled || ptyEnabled) {
      screen.queryAfter = undefined;
      setSizeRequested(false);
    } else if (screen.queryAfter === undefined) {
      screen.queryAfter = packets.length;
      setSizeRequested(false);
    }
    screen.wanted = packets;
    drain(screen);
    reportWindowSize(screen.terminal, screen.terminal);
  }, [
    allowTerminalLinks,
    encoding,
    convertEol,
    enabled,
    labels,
    linkIndex,
    packets,
    palette,
    pasteBlocksKeys,
    scrollback,
    sizeReportEnabled,
    ptyEnabled,
    ptyScope,
    status,
    typography,
  ]);
  // Focus only on activation, after xterm has made its textarea writable.
  useLayoutEffect(() => {
    if (enabled) active.current?.terminal.focus();
  }, [enabled]);

  function sizeStatus() {
    const result = ptyState?.result;
    if (ptyEnabled) {
      if (!result || result === "error") return labels.ansiPtyWaiting;
      return labels.ansiPtySize
        .replace("{cols}", String(result.cols))
        .replace("{rows}", String(result.rows));
    }
    if (sizeRequested) return labels.ansiSizeQuery;
    if (writtenSize)
      return labels.ansiSizeWritten.replace(
        "{sequence}",
        writtenSize.replace("\x1b[", "CSI "),
      );
    if (sizeReportEnabled || oncePending) return labels.ansiSizeWaiting;
    return result === "error" ? labels.ansiPtyError : undefined;
  }

  const sizeMessage = sizeStatus();
  // 独立终端使用固定高度的状态栏，避免尺寸查询和回执自己改变回复的行数。
  const sizeReply = enabled && (!pageTools || sizeRequested) && (
    <Button
      type="button"
      size="sm"
      variant="outline"
      className={pageTools ? "workbench-size-reply" : undefined}
      aria-describedby={sizeRequested ? sizeHintId + "-status" : undefined}
      aria-disabled={!canReplySize}
      tabIndex={canReplySize ? undefined : -1}
      onKeyDown={guardActionEnter}
      onClick={() => {
        if (!canReplySize) return;
        const terminal = active.current?.terminal;
        if (
          terminal &&
          writer.current?.reportWindowSize(terminal.rows, terminal.cols, "once")
        ) {
          if (pageTools) sizeResult.current?.focus({ preventScroll: true });
          setSizeRequested(false);
          setOncePending(true);
          setWrittenSize(null);
        }
      }}
    >
      {labels.ansiSizeOnce}
    </Button>
  );
  const sizeNotice = enabled && (
    <p
      ref={sizeResult}
      id={sizeHintId + "-status"}
      aria-live={live}
      tabIndex={pageTools ? -1 : undefined}
      title={pageTools ? sizeMessage : undefined}
      className={
        pageTools
          ? "min-w-0 truncate tabular-nums focus-visible:outline-1 focus-visible:-outline-offset-1"
          : "min-w-0 tabular-nums"
      }
    >
      {sizeMessage ?? (pageTools ? null : labels.ansiSizeReportHint)}
    </p>
  );
  const activeModes = [
    mouseEnabled && labels.ansiMouse,
    sizeReportEnabled && labels.ansiSizeReport,
    ptyEnabled && labels.ansiPtyResize,
    localEcho !== null && labels.ansiLocalEcho,
  ].filter(Boolean);
  const inputTitle = [labels.ansiInputSettings, ...activeModes].join(" · ");
  const inputOptions = enabled && (
    <>
      <label className="flex items-center gap-2">
        <Switch
          onKeyDown={guardActionEnter}
          checked={mouseEnabled}
          disabled={pasteBlocksKeys}
          onCheckedChange={(next) => {
            setMouseArmed(next ? keyboardScope : null);
            if (next) active.current?.terminal.focus();
          }}
        />
        {labels.ansiMouse}
      </label>
      <label
        className="flex items-center gap-2"
        title={labels.ansiSizeReportHint}
      >
        <Switch
          onKeyDown={guardActionEnter}
          aria-describedby={sizeHintId}
          checked={sizeReportEnabled}
          disabled={pasteBlocksKeys || oncePending || ptyEnabled}
          onCheckedChange={(next) => {
            setPtyState(undefined);
            setWrittenSize(null);
            setSizeArmed(next ? keyboardScope : null);
          }}
        />
        {labels.ansiSizeReport}
      </label>
      {ptyScope && (
        <label className="flex items-center gap-2">
          <Switch
            onKeyDown={guardActionEnter}
            aria-describedby={sizeHintId + "-status"}
            checked={ptyEnabled}
            disabled={pasteBlocksKeys || oncePending || sizeReportEnabled}
            onCheckedChange={(next) => {
              setWrittenSize(null);
              setPtyState(next ? { scope: ptyScope } : undefined);
            }}
          />
          {labels.ansiPtyResize}
        </label>
      )}
      <label className="flex items-center gap-2">
        <Switch
          onKeyDown={guardActionEnter}
          checked={localEcho !== null}
          onCheckedChange={(next) => {
            setLocalEcho(next ? "" : null);
            if (next) active.current?.terminal.focus();
          }}
        />
        {labels.ansiLocalEcho}
      </label>
    </>
  );
  const echo = showEcho && (
    <section
      aria-label={labels.ansiLocalEcho}
      className="workbench-ansi-local-echo"
    >
      <p>{labels.ansiLocalEchoHint}</p>
      <pre ref={localEchoText}>{localEcho}</pre>
    </section>
  );
  const screenBody =
    status === "ready" ? (
      <div
        ref={element}
        className="workbench-ansi-screen"
        style={pageTools ? terminalTypographyStyle(typography) : undefined}
        onFocusCapture={() => heldKeys.current.clear()}
        onPasteCapture={(event) => {
          const terminal = active.current?.terminal;
          const input = terminal?.textarea;
          if (!input || event.target !== input) return;
          event.preventDefault();
          event.stopPropagation();
          if (
            enabled &&
            pasteAvailable &&
            event.nativeEvent.isTrusted &&
            input.ownerDocument.hasFocus() &&
            input.ownerDocument.activeElement === input
          )
            paste.prepare(
              event.clipboardData.getData("text/plain"),
              terminal.modes.bracketedPasteMode,
            );
        }}
      />
    ) : (
      <p role="status" aria-live={live}>
        {status === "error"
          ? labels.encodingLoadFailed
          : labels.encodingLoading}
      </p>
    );
  return (
    <div
      role="region"
      aria-label={labels.ansiScreen}
      className="workbench-ansi-view"
      style={pageTools ? undefined : terminalTypographyStyle(typography)}
    >
      <div
        className={
          pageTools
            ? "workbench-ansi-tools workbench-toolbar workbench-receive-toolbar"
            : "workbench-ansi-tools"
        }
        data-surface={pageTools ? "transparent" : undefined}
      >
        {pageTools}
        <div className="workbench-ansi-controls">
          <label
            className="flex items-center gap-2"
            title={labels.ansiKeyboard}
          >
            <Switch
              onKeyDown={guardActionEnter}
              ref={keyboardSwitch}
              checked={enabled}
              disabled={!keyboardScope}
              onCheckedChange={(next) => {
                setFailure(null);
                setArmed(next ? keyboardScope : null);
              }}
            />
            <span className="ansi-keyboard-full">{labels.ansiKeyboard}</span>
            {pageTools && (
              <span className="ansi-keyboard-short">
                {labels.ansiKeyboardShort}
              </span>
            )}
          </label>
          {enabled &&
            (pageTools ? (
              <AnsiToolPanel
                compact
                className="ansi-input-settings"
                label={labels.ansiInputSettings}
                title={inputTitle}
                trigger={
                  <>
                    <SlidersHorizontal aria-hidden="true" />
                    <span className="sr-only">{inputTitle}</span>
                    {activeModes.length > 0 && (
                      <span
                        aria-hidden="true"
                        className="absolute end-0.5 top-0.5 size-1.5 rounded-full bg-primary"
                      />
                    )}
                  </>
                }
              >
                <div className="grid gap-2 text-sm">{inputOptions}</div>
                <p className="border-t pt-2 text-muted-foreground">
                  {labels.ansiSizeReportHint}
                </p>
                <p className="text-muted-foreground">
                  {labels.ansiKeyboardExit}
                </p>
              </AnsiToolPanel>
            ) : (
              inputOptions
            ))}
          {!pageTools && sizeReply}
          {keyboardScope && <AnsiKeyHelp label={labels.ansiKeyHelp} />}
          {failure && (
            <span role="status" aria-live={live}>
              {
                {
                  encoding: labels.unrepresentableEncoding,
                  overflow: labels.ansiKeyboardOverflow,
                  operation: labels.ansiKeyboardError,
                }[failure]
              }
            </span>
          )}
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={status !== "ready" || !history}
            aria-disabled={exporting || undefined}
            onKeyDown={guardActionEnter}
            className={pageTools ? "workbench-icon-button" : undefined}
            title={labels.ansiExportColors}
            onClick={() => void exportSnapshot()}
          >
            <Download aria-hidden="true" className="ansi-tool-icon" />
            <span className="ansi-tool-label">{labels.ansiExportColors}</span>
          </Button>
          {exportError === "ansiExportColorsFailed" && (
            <span role="status" aria-live={live} className="text-destructive">
              {labels[exportError]}
            </span>
          )}
        </div>
        {enabled && (
          <div
            className={
              pageTools && pasteAvailable
                ? "sr-only"
                : "flex flex-wrap gap-x-4 gap-y-1 font-sans text-xs text-muted-foreground wrap-anywhere"
            }
          >
            <span className={pageTools ? "sr-only" : undefined}>
              {labels.ansiKeyboardExit}
            </span>
            {!pasteAvailable && (
              <span aria-live={live}>{labels.ansiPasteUnavailable}</span>
            )}
            <p id={sizeHintId} hidden>
              {labels.ansiSizeReportHint}
            </p>
            {!pageTools && sizeNotice}
          </div>
        )}
        {!pageTools && echo}
        <div className="workbench-ansi-panels">
          <AnsiHistoryControls
            compact={!!pageTools}
            labels={labels}
            limit={scrollback}
            onLimitChange={onScrollbackChange}
            snapshot={status === "ready" ? history?.snapshot : undefined}
            rawTrimmed={rawTrimmed}
            onJump={jumpToLine}
            exporting={exporting}
            exportError={
              exportError && exportError !== "ansiExportColorsFailed"
                ? labels[exportError]
                : undefined
            }
            onExport={
              packets.length ? () => void exportSnapshot(true) : undefined
            }
          />
          <AnsiSearchControls
            compact={!!pageTools}
            terminal={status === "ready" ? history?.terminal : undefined}
            isCurrent={(terminal) => active.current?.terminal === terminal}
            labels={labels}
          />
          {enabled && keyboardScope && keyboard && (
            <AnsiShellControls
              compact={!!pageTools}
              key={keyboardScope}
              destination={keyboard.destination}
              live={live}
              disabled={pasteBlocksKeys || !history}
              labels={labels}
              size={history?.snapshot}
              insert={(command) => {
                const terminal = active.current?.terminal;
                if (
                  !terminal ||
                  terminal.rows !== history?.snapshot.rows ||
                  terminal.cols !== history.snapshot.cols ||
                  pasteBlocksKeys ||
                  !writer.current?.enqueue(new TextEncoder().encode(command))
                )
                  return false;
                setLocalEcho((text) =>
                  text === null ? null : appendAnsiLocalEcho(text, command),
                );
                terminal.focus();
                return true;
              }}
            />
          )}
          {allowTerminalLinks && links.length > 0 && (
            <details
              className="workbench-ansi-links"
              onKeyDown={handleAnsiPanelKey}
            >
              <summary>{labels.ansiLinks}</summary>
              <ul>
                {links.map((href) => (
                  <li key={href}>
                    <ExternalLink
                      href={href}
                      onClick={guardLinkActivation}
                      onAuxClick={guardLinkActivation}
                    >
                      {href}
                    </ExternalLink>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
        {pageTools && echo}
        {paste.preview && paste.payload && keyboard?.paste && (
          <AnsiPasteConfirmation
            key={paste.preview.id}
            destination={keyboard.paste.destination}
            labels={labels}
            paste={paste}
            onSend={() => {
              const terminal = active.current?.terminal;
              if (!terminal) return;
              const bracketed = terminal.modes.bracketedPasteMode;
              void paste.send(bracketed);
              if (bracketed === paste.preview?.bracketAvailable)
                terminal.focus();
            }}
            onCancel={() => {
              void paste.cancel();
              active.current?.terminal.focus();
            }}
          />
        )}
        {paste.current && (
          <div className="workbench-ansi-controls">
            <span role="status" aria-live={live}>
              {
                {
                  sending: labels.ansiPasteSending,
                  cancelling: labels.ansiPasteCancelling,
                  sent: labels.ansiPasteSent,
                  cancelled: labels.ansiPasteCancelled,
                  failed: labels.ansiPasteFailed,
                  unconfirmed: labels.ansiPasteUnconfirmed,
                  cancelFailed: labels.ansiPasteCancelFailed,
                }[paste.current.phase]
              }
              {paste.current.accepted !== undefined &&
                ` ${labels.ansiPasteAccepted} ${paste.current.accepted}`}
              {paste.current.unknown !== undefined &&
                paste.current.unknown !== "0" &&
                ` · ${labels.unknownBytes} ${paste.current.unknown}`}
            </span>
            {paste.busy && (
              <Button
                size="sm"
                variant="outline"
                disabled={paste.current.phase === "cancelling"}
                onKeyDown={guardActionEnter}
                onClick={() => void paste.cancel()}
              >
                {labels.cancel}
              </Button>
            )}
          </div>
        )}
      </div>
      {pageTools ? (
        <div
          className="workbench-ansi-body"
          style={{ backgroundColor: palette.background }}
        >
          {screenBody}
          {pageFooter?.(
            <>
              {sizeReply}
              {sizeNotice}
            </>,
          )}
        </div>
      ) : (
        screenBody
      )}
    </div>
  );
}
