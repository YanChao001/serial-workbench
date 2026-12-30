import {
  lazy,
  memo,
  Suspense,
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useLayoutEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useCallback,
  useContext,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import {
  ArrowDown,
  WrapText,
  ArrowUp,
  Binary,
  CaseSensitive,
  ChartLine,
  Check,
  Circle,
  Download,
  Eraser,
  Eye,
  EyeOff,
  FileText,
  Gauge,
  Info,
  Pause,
  Play,
  Regex,
  Replace,
  Search,
  Settings2,
  TriangleAlert,
  Upload,
  WholeWord,
  X,
} from "lucide-react";
import type {
  StreamItem,
  TxReceipt,
  TerminalSettings,
  TerminalMode,
  TextEncoding,
} from "@serial-workbench/contracts";
import type { CSSProperties, ReactNode } from "react";
import { formatHex } from "@serial-workbench/host-client";
import { notifyMessage } from "@/lib/notifications";
import { copyText } from "@/lib/clipboard";
import { Button } from "@/components/ui/button";
import { WindowReadingFrost } from "@/components/window-background";
import { DEFAULT_ANSI_SCROLLBACK_LINES } from "@/lib/client-settings";
import { CommandsContext } from "@/providers/commands-context";
import { SettingsContext } from "@/providers/settings-context";
import { NotificationDetails } from "@/components/notification-content";
import { TextEncodingSelect } from "./text-encoding-select";
import type { AnsiKeyboardTarget } from "./ansi-keyboard";
import { ENCODING_NAMES, receiveEncodingFor } from "@/lib/text-encoding";
import { useEncodingDetection } from "@/hooks/use-encoding-detection";
import { receiveEncodingSample } from "./encoding-sample";
import type { CharacterRemapRules } from "./character-remap";
import {
  mappedReceiveEncodingSample,
  projectMappedReceive,
} from "./mapped-receive";
import { MappedReceiveView } from "./mapped-receive-view";
import {
  ariaShortcut,
  formatShortcut,
  isInitialShortcutPress,
  isImeKey,
} from "@/commands/shortcuts";
import { paneShortcut } from "@/commands/view-navigation";
import {
  guardControlActivation,
  searchEnterStep,
} from "@/commands/guard-action-enter";
import { useQueryInput } from "@/hooks/use-query-input";
import { useByteSearchCommand } from "./use-byte-search-command";
import { WorkbenchIconButton } from "./workbench-icon-button";
import { WorkbenchNotice } from "./workbench-notice";
import { historicalGapText } from "./capture-ranges";
import { useStreamNotices } from "./stream-notices";
import { nativeErrorCode } from "@/lib/native-error";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Toggle } from "@/components/ui/toggle";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import type { WorkbenchLabels } from "./labels";
import { continuesMessage, isEmptyMessage } from "@/lib/stream-source";
import {
  countPendingUpdates,
  streamReviewBoundary,
  type StreamReviewBoundary,
  projectStreamItems,
  type StreamMatch,
} from "./stream-model";
import {
  presentStreamTimes,
  streamDuration,
  streamRowTime,
  streamTimeTitle,
  terminalTypographyStyle,
  compactStreamTime,
  compileTimePattern,
  defaultTimePattern,
  MAX_TIME_PATTERN_LENGTH,
  type TimePattern,
  timeFormats,
  timeUnits,
  workbenchStatus,
  type StreamPresentationLabels,
  type StreamTimeFormat,
  type StreamTimeUnit,
} from "./stream-presentation";
import {
  defaultHexFormat,
  formatStreamHex,
  hexByteCount,
  HEX_COLUMNS,
  HEX_GROUPS,
  type HexFormat,
} from "./stream-hex";
import {
  readStreamHexSelection,
  restoreStreamHexSelection,
  type StreamHexSelection,
} from "./stream-hex-selection";
import { StreamCopyPopover } from "./stream-copy-popover";
import {
  StreamContextMenu,
  type StreamContextPoint,
  type StreamContextSend,
} from "./stream-context-menu";
import {
  chartSelectionRows,
  retainedChartSelection,
  rxItemAtOffset,
  sourceSelectionFromDisplay,
  streamHexEventSource,
  type ChartSourceSelection,
  type RxEvent,
} from "./stream-chart-selection";
import {
  collectLongStreamRecords,
  createStreamRowTextDecoder,
  visibleLongRecordPages,
} from "./stream-long-record";
import {
  resetsStreamText,
  usePlaybackRowText,
  type PlaybackCursor,
} from "./use-playback-row-text";
import {
  LongStreamRecordView,
  type LongRecordReading,
} from "./stream-long-record-view";
import { readStreamCopySample, readWholeMessage } from "./stream-copy";
import {
  enterLogBackward,
  movePastPayloads,
  reviewBody,
} from "./stream-keyboard";
import { useSelectionActivation } from "./stream-selection-activation";
import { indexStreamSourceEvents } from "./stream-record-source";
import { useTerminalHexFont } from "./terminal-hex-font";
import { StreamNumberInspector } from "./stream-number-inspector";
import { streamNumberSample, type StreamNumberSample } from "./stream-number";
import { TxReceiptFacts } from "./tx-receipt-facts";
import { formatByteSize } from "./metric-format";
import { requestStreamSearch } from "./stream-search-client";
import type { StreamSearchResult } from "./stream-search";
import { announceAccessibility } from "@/lib/tauri";
import {
  hasVisibleHighlightStyle,
  type StreamHighlightRule,
} from "./stream-highlight";
import { StreamHighlightEditor } from "./stream-highlight-editor";
import {
  renderStreamHighlights,
  streamTextMatch,
} from "./stream-highlight-text";
import { useStreamHighlights } from "./use-stream-highlights";
import {
  readingPosition,
  visibleAnchor,
  type ReadingPosition,
  useStreamRowWindow,
} from "./use-stream-row-window";
import {
  filterStreamRows,
  streamMatchRanges,
  type MatchVisibility,
  type SearchDirection,
} from "./stream-filter";
import { StreamFilterControls } from "./stream-filter-controls";
import {
  StreamLocationPopover,
  StreamRecordNumbers,
} from "./stream-location-controls";
import {
  findStreamLocation,
  numberStreamRows,
  streamEventBookmark,
  streamLocationReference,
  type StreamBookmark,
  type StreamLocationKind,
} from "./stream-location";
import { ReceiveHistoryControls } from "./receive-history-controls";
import { ReceiveText, shouldStageReceiveText } from "./receive-text";
import {
  DEFAULT_RECEIVE_HISTORY,
  RECEIVE_IDLE_MS,
  ReceiveHistoryBuffer,
  type ReceiveSnapshot,
  historyTxRecordKey,
  type ReceiveHistory,
  type ReceiveHistoryUsage,
  type ReceiveIdleMs,
  type HistoryStreamItem,
} from "@/lib/receive-history";

// Chromium 可能省略选区末尾的换行。高亮只改变样式，同一正文内都按原范围读取。
// 跨记录选择保留浏览器的行间分隔，HEX 仍走字节选区。
function selectedPayloadText(root: HTMLElement, selection: Selection | null) {
  if (!selection || selection.rangeCount !== 1 || selection.isCollapsed) return;
  const range = selection.getRangeAt(0);
  const node = range.commonAncestorContainer;
  const element = node instanceof Element ? node : node.parentElement;
  const payload = element?.closest(".workbench-payload:not([data-hex-source])");
  if (payload && root.contains(payload)) return range.toString();
}

function atStreamEnd(element: HTMLElement) {
  return element.scrollHeight - element.scrollTop - element.clientHeight <= 1;
}

type ScrollIntent =
  | { top: number; direction: "up" | "down" }
  | { top: number; direction: "drag"; review: () => void };

function movedUp(element: HTMLElement, intent: ScrollIntent | null) {
  return (
    intent !== null &&
    intent.direction !== "down" &&
    element.scrollTop < intent.top - 0.5 &&
    !atStreamEnd(element)
  );
}

const RECEIVE_DIRECTION_GLYPH = "↓";

const StreamRowMetadata = memo(function StreamRowMetadata({
  item,
  labels,
  replayLabel,
  missingTime,
  timeFormat,
  timePattern,
  timeUnit,
  relativeTime,
  direction,
  txOutcome,
  byteStart,
  byteEnd,
}: {
  item: HistoryStreamItem;
  labels: WorkbenchLabels;
  replayLabel?: string;
  missingTime: string;
  timeFormat: StreamTimeFormat;
  timePattern?: TimePattern;
  timeUnit: StreamTimeUnit;
  /** Undefined in wall-clock mode. Null means the selected delta is unavailable. */
  relativeTime?: string | null;
  direction?: "rx" | "tx";
  txOutcome?: TxReceipt["outcome"];
  byteStart?: string;
  byteEnd?: string;
}) {
  const time =
    item.kind === "source" ? (item.displayTime ?? item.event.time) : undefined;
  const absolute = time?.sourceWallTime ?? time?.receivedWallTime;
  const text =
    relativeTime === undefined
      ? absolute && time
        ? compactStreamTime(absolute, undefined, {
            format: timeFormat,
            pattern: timePattern,
            unit: timeUnit,
            resolutionNs: time.precision.resolutionNs,
          })
        : missingTime
      : relativeTime === null
        ? missingTime
        : streamDuration(relativeTime, timeUnit);
  const bytes =
    byteStart !== undefined && byteEnd !== undefined
      ? (BigInt(byteEnd) - BigInt(byteStart)).toString()
      : undefined;
  const details = streamTimeTitle(item, labels);
  const customTime =
    relativeTime === undefined
      ? timeFormat !== "localDateTime" || timeUnit !== "ms"
      : timeUnit !== "ns";
  return (
    <div className="workbench-stream-meta">
      {direction === "tx" && txOutcome !== "accepted" && (
        <strong className="me-auto inline-flex items-center gap-1 font-medium text-foreground">
          {txOutcome && <TriangleAlert aria-hidden="true" className="size-3" />}
          {txOutcome ? workbenchStatus(txOutcome, labels) : labels.noReceipt}
        </strong>
      )}
      {replayLabel && `${replayLabel} · `}
      <time
        className="workbench-stream-time"
        dateTime={absolute}
        title={customTime ? (details ? text + "\n" + details : text) : details}
      >
        {text}
      </time>
      {direction && bytes !== undefined && (
        <span title={`${bytes} B`}>
          {`${direction === "rx" ? RECEIVE_DIRECTION_GLYPH : "↑"} ${formatByteSize(bytes)}`}
        </span>
      )}
    </div>
  );
});

const AnsiScreen = lazy(() => import("./ansi-screen"));

export type StreamReadings = Map<
  string,
  | {
      sessionId: string;
      kind: "log";
      position: ReadingPosition;
      boundary: StreamReviewBoundary;
    }
  | { kind: "ansi"; sessionId: string; convertEol: boolean }
>;
export type InspectHex = (event?: RxEvent) => HTMLElement | null;

export type StreamViewProps = {
  inspectHexRef?: React.Ref<InspectHex>;
  reading?: { positions: StreamReadings; scope: string; sessionId: string };
  keyboard?: AnsiKeyboardTarget;
  historyUsage?: ReceiveHistoryUsage;
  otherHistoryUsage?: () => ReceiveHistoryUsage[];
  historyLimits?: Readonly<ReceiveHistory>;
  onHistoryLimitsChange?: (value: ReceiveHistory) => void;
  receiveIdleMs?: ReceiveIdleMs;
  onReceiveIdleMsChange?: (value: ReceiveIdleMs) => void;
  highlightRules?: readonly StreamHighlightRule[];
  onHighlightRulesChange?: (rules: StreamHighlightRule[]) => void;
  encoding?: TextEncoding | null;
  sendEncoding?: TextEncoding;
  onEncodingChange?: (encoding: TextEncoding | null) => void;
  mode?: TerminalMode;
  onReceiveModeChange?: (mode: TerminalMode) => void;
  terminalPage?: boolean;
  ansiSelected?: boolean;
  onAnsiSelectedChange?: (selected: boolean) => void;
  terminalSettings?: TerminalSettings;
  presentationLabels?: StreamPresentationLabels;
  replay?: boolean;
  /** 录制尾部或上一会话的静态记录，保留普通接收区交互。 */
  historyOnly?: boolean;
  playbackCursor?: PlaybackCursor;
  fixedPageKey?: number;
  allowTerminalLinks?: boolean;
  collapseRs485Echo?: string;
  mappedReceive?: { rules: CharacterRemapRules; label: string };
  initialMode?: "text" | "hex";
  items: readonly HistoryStreamItem[];
  labels: WorkbenchLabels;
  panelHandle?: ReactNode;
  onRevealSearch?: () => void;
  toolbarStatus?: ReactNode;
  error?: Error | null;
  readDenialInline?: boolean;
  trimmed?: boolean;
  sourceTrimmed?: boolean;
  onOpenCapture?: (trigger: HTMLButtonElement) => void;
  onOpenActivity?: () => void;
  onInspectMetrics?: (trigger: HTMLButtonElement) => void;
  onClearView?: () => void;
  captureActive?: boolean;
  chartReveal?: ChartSourceSelection;
  chartSourceItems?: readonly StreamItem[];
  annotations?: import("./session-annotations").AnnotationSource;
  contextSender?: StreamContextSend;
  bookmarks?: readonly StreamBookmark[];
  onBookmarksChange?: (value: readonly StreamBookmark[]) => void;
  onChartSelection?: (
    selection: ChartSourceSelection,
    trigger: HTMLButtonElement,
  ) => void;
  displayLabels?: {
    displayOptions: string;
    clearView: string;
  };
};
export function StreamView({
  keyboard,
  historyLimits,
  historyUsage,
  otherHistoryUsage,
  onHistoryLimitsChange,
  receiveIdleMs,
  onReceiveIdleMsChange,
  highlightRules: sharedHighlightRules,
  onHighlightRulesChange,
  items,
  labels,
  panelHandle,
  onRevealSearch,
  toolbarStatus,
  error,
  readDenialInline,
  trimmed,
  sourceTrimmed,
  initialMode = "text",
  mode: controlledMode,
  onReceiveModeChange,
  terminalPage = false,
  ansiSelected: controlledAnsiSelected,
  onAnsiSelectedChange,
  encoding: controlledEncoding,
  sendEncoding,
  onEncodingChange,
  terminalSettings,
  presentationLabels,
  replay = false,
  historyOnly = false,
  playbackCursor,
  fixedPageKey,
  reading,
  allowTerminalLinks = false,
  collapseRs485Echo,
  mappedReceive,
  onOpenCapture,
  onOpenActivity,
  onInspectMetrics,
  onClearView,
  captureActive = false,
  chartReveal,
  inspectHexRef,
  chartSourceItems,
  annotations,
  contextSender,
  bookmarks,
  onBookmarksChange,
  onChartSelection,
  displayLabels,
}: StreamViewProps) {
  const id = useId();
  const settings = useContext(SettingsContext);
  const [localEncoding, setEncoding] = useState<TextEncoding | null>();
  const [encodingMenuOpen, setEncodingMenuOpen] = useState(false);
  const encoding = receiveEncodingFor(
    controlledEncoding,
    localEncoding,
    terminalSettings?.receiveEncoding,
  );
  const [localMode, setMode] = useState<TerminalMode | null>(null);
  const [showRecordNumbers, setShowRecordNumbers] = useState(false);
  const [locationOpen, setLocationOpen] = useState(false);
  const [viewBookmarks, setViewBookmarks] = useState<readonly StreamBookmark[]>(
    [],
  );
  const currentBookmarks = bookmarks ?? viewBookmarks;
  const changeBookmarks = onBookmarksChange ?? setViewBookmarks;
  const [locationTarget, setLocationTarget] = useState<{
    source: readonly StreamItem[];
    itemIndex: number;
    sourceOffset?: bigint;
  }>();
  const [split, setSplit] = useState(false);
  const streamCode = nativeErrorCode(error);
  const readDenied = streamCode === "PERMISSION_DENIED";
  const [savedView] = useState(() =>
    !readDenied && reading ? reading.positions.get(reading.scope) : undefined,
  );
  const [localAnsiSelected, setLocalAnsiSelected] = useState(
    savedView?.kind === "ansi" && !mappedReceive,
  );
  const ansiSelected = controlledAnsiSelected ?? localAnsiSelected;
  const setShowAnsi = onAnsiSelectedChange ?? setLocalAnsiSelected;
  const receiveRules = mappedReceive?.rules;
  const [unmappedRules, setUnmappedRules] = useState<CharacterRemapRules>();
  const showMapped =
    !terminalPage &&
    receiveRules !== undefined &&
    receiveRules !== unmappedRules &&
    !error;
  const showAnsi = terminalPage || (ansiSelected && !showMapped);
  const showSplit = split && !showMapped && !showAnsi;
  const commands = useContext(CommandsContext);
  // 只有当前工作台的主接收区响应定位键。历史及回放视图也会挂载 StreamView。
  const receiveShortcut = onRevealSearch
    ? paneShortcut(commands?.commands, "receive")
    : undefined;
  const [displayOpen, setDisplayOpen] = useState(false);
  const displayTrigger = useRef<HTMLButtonElement>(null);
  const openingHighlights = useRef(false);
  const [highlightEditorOpen, setHighlightEditorOpen] = useState(false);
  const [localHighlightRules, setLocalHighlightRules] = useState<
    StreamHighlightRule[]
  >([]);
  const highlightRules = sharedHighlightRules ?? localHighlightRules;
  const setHighlightRules = onHighlightRulesChange ?? setLocalHighlightRules;
  const [longTexts, setLongTexts] = useState<ReadonlyMap<string, string>>(
    () => new Map(),
  );
  const trackLongText = useCallback((key: string, text?: string) => {
    setLongTexts((previous) => {
      if (previous.get(key) === text) return previous;
      const next = new Map(previous);
      if (text === undefined) next.delete(key);
      else next.set(key, text);
      return next;
    });
  }, []);
  const [ansiConvertEol, setAnsiConvertEol] = useState(
    savedView?.kind === "ansi" ? savedView.convertEol : true,
  );
  const [wrapReceiveText, setWrapReceiveText] = useState(true);
  const [showTransmitEcho, setShowTransmitEcho] = useState(true);
  const [hexFormat, setHexFormat] = useState(defaultHexFormat);
  const [chartRevealResult, setChartRevealResult] = useState<{
    request: ChartSourceSelection;
    snapshot?: readonly HistoryStreamItem[];
    first?: number;
    last?: number;
    ownsFreeze?: boolean;
    previousFreeze?: ReceiveSnapshot;
    unavailable?: boolean;
  }>();
  const [numberSample, setNumberSample] = useState<StreamNumberSample>();
  const previousHexSelection = useRef<StreamHexSelection | undefined>(
    undefined,
  );
  const changedHexFormat = useRef(false);
  function updateHexFormat(patch: Partial<HexFormat>) {
    changedHexFormat.current = true;
    setHexFormat((current) => {
      const next = { ...current, ...patch };
      if ((next.offsets || next.ascii) && next.columns === "0")
        next.columns = "16";
      return next;
    });
  }
  const mode = split
    ? "split"
    : (controlledMode ??
      localMode ??
      terminalSettings?.receiveMode ??
      initialMode);
  const streamHelp = readDenied
    ? labels.streamPermissionHelp
    : streamCode === "CURSOR_EXPIRED"
      ? labels.streamCursorHelp
      : streamCode === "BACKEND_DISCONNECTED"
        ? labels.disconnectHelp
        : labels.streamStoppedHelp;
  const streamError = readDenied
    ? labels.streamDenied
    : labels.streamUnavailable;
  const showHexTools =
    !readDenied && !showAnsi && !showMapped && mode !== "text";
  const hexFont = useTerminalHexFont(
    showHexTools,
    terminalSettings?.typography,
  );
  const [timeMode, setTimeMode] = useState<
    "absolute" | "relative" | "interval"
  >("absolute");
  const [timeFormat, setTimeFormat] =
    useState<StreamTimeFormat>("localDateTime");
  const [patternText, setPatternText] = useState(defaultTimePattern);
  const customFormat =
    timeMode === "absolute" &&
    (timeFormat === "customLocal" || timeFormat === "customUtc");
  const timePattern = useMemo(
    () => (customFormat ? compileTimePattern(patternText) : undefined),
    [customFormat, patternText],
  );
  const patternError = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    if (displayOpen && customFormat && !timePattern)
      patternError.current?.scrollIntoView?.({ block: "nearest" });
  }, [displayOpen, customFormat, timePattern]);
  const [wallUnit, setWallUnit] = useState<StreamTimeUnit>("ms");
  const [durationUnit, setDurationUnit] = useState<StreamTimeUnit>("ns");
  const timeUnit = timeMode === "absolute" ? wallUnit : durationUnit;
  const [heldSnapshot, setFreeze] = useState<ReceiveSnapshot | null>(null);
  const freeze = readDenied ? null : heldSnapshot;
  const frozen = freeze?.display ?? null;
  const rawItems = chartSourceItems ?? items;
  const [initialReading] = useState(() =>
    !showAnsi && !showMapped && savedView?.kind === "log"
      ? savedView
      : undefined,
  );
  const [reviewed, setReviewed] = useState<StreamReviewBoundary | null>(
    initialReading?.boundary ?? null,
  );
  const [query, setQuery] = useState("");
  const [queryMode, setQueryMode] = useState<"text" | "hex">("text");
  const [searchDirection, setSearchDirection] =
    useState<SearchDirection>("all");
  const [matchVisibility, setMatchVisibility] =
    useState<MatchVisibility>("all");
  const [searchRows, setSearchRows] = useState<{
    key: string;
    source: readonly StreamItem[];
    ranges?: ReturnType<typeof streamMatchRanges>;
    partial?: true;
    error?: StreamSearchResult["error"] | "timeout" | "failed";
  }>();
  const [match, setMatch] = useState<StreamMatch | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const rawSearchOpen =
    !terminalPage && searchOpen && !showMapped && !readDenied;
  const [textCaseSensitive, setCaseSensitive] = useState(false);
  const [textWholeWord, setWholeWord] = useState(false);
  const [textRegex, setRegex] = useState(false);
  const [searchCount, setSearchCount] = useState(0);
  const [searchIndex, setSearchIndex] = useState(0);
  const searching = useRef<AbortController | null>(null);
  const delayedSearch = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const autoSearch = useRef(true);
  const pauseSearch = useCallback(() => {
    autoSearch.current = false;
    clearTimeout(delayedSearch.current);
  }, []);
  const { composing, inputProps: queryInput } = useQueryInput(
    rawSearchOpen ? query : undefined,
    (value) => {
      setQuery(value);
      setMatch(null);
    },
    pauseSearch,
  );
  const found = useRef<
    | {
        key: string;
        queryKey: string;
        source: readonly StreamItem[];
        matches: StreamMatch[];
        index: number;
      }
    | undefined
  >(undefined);
  const searchTrigger = useRef<HTMLButtonElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const receivePanel = useRef<HTMLElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const chartHexFallback = useRef<HTMLElement>(null);
  const chartCursor = useRef<
    | { anchor: Node | null; focus: Node | null; start: number; end: number }
    | undefined
  >(undefined);
  const content = useRef<HTMLDivElement>(null);
  // 只保留阅读位置或 ANSI 显示偏好。键盘发送、粘贴正文和冻结快照随视图销毁。
  const rememberReading = useEffectEvent(() => {
    if (!reading || terminalPage) return;
    const { positions, scope } = reading;
    positions.delete(scope);
    if (readDenied || showMapped) return;
    if (showAnsi) {
      positions.set(scope, {
        kind: "ansi",
        sessionId: reading.sessionId,
        convertEol: ansiConvertEol,
      });
    } else {
      if (!reviewed || frozen || !viewport.current || !content.current) return;
      const position = readingPosition(viewport.current, content.current);
      if (!position) return;
      positions.set(scope, {
        kind: "log",
        sessionId: reading.sessionId,
        position,
        boundary: reviewed,
      });
    }
    const oldest = positions.keys().next().value;
    if (positions.size > 8 && oldest !== undefined) positions.delete(oldest);
  });
  useLayoutEffect(() => () => rememberReading(), []);
  const followInset = useRef(0);
  const scrollIntent = useRef<ScrollIntent | null>(null);
  const lastLogTop = useRef(0);
  const followingActive = useRef(true);
  const touchY = useRef<number | null>(null);
  const [longRecordReading] = useState(
    () => new Map<string, LongRecordReading>(),
  );
  const displayed = frozen ?? items;
  const readHexSelection = () =>
    readStreamHexSelection(viewport.current, hexFormat);
  const numberSelection = useSelectionActivation(readHexSelection);
  const displaySelection = useSelectionActivation(readHexSelection);
  const chartSelection = useSelectionActivation(readChartSelection);
  const visibleChartSelection =
    chartRevealResult?.request === chartReveal &&
    chartRevealResult?.snapshot === frozen
      ? chartReveal
      : undefined;
  function readChartSelection(): ChartSourceSelection | undefined {
    const sources = chartSourceItems ?? items;
    const shown = readHexSelection();
    if (shown) {
      const range = sourceSelectionFromDisplay(displayed, sources, shown);
      const retained = range && retainedChartSelection(sources, range);
      if (range && retained) return { range, hex: retained.hex };
      return;
    }
    const text = chartHexFallback.current?.firstChild;
    const selected = viewport.current?.ownerDocument.getSelection();
    if (
      !visibleChartSelection ||
      !text ||
      selected?.anchorNode !== text ||
      selected.focusNode !== text
    )
      return;
    if (
      Math.abs(selected.anchorOffset - selected.focusOffset) ===
      text.textContent?.length
    )
      return visibleChartSelection;
  }
  useEffect(() => {
    if (!chartReveal) {
      if (!chartRevealResult) return;
      const previous = chartRevealResult.snapshot;
      if (previous) {
        const selected = viewport.current?.ownerDocument.getSelection();
        const cursor = chartCursor.current;
        if (
          selected &&
          cursor &&
          selected.anchorNode === cursor.anchor &&
          selected.focusNode === cursor.focus &&
          selected.anchorOffset === cursor.start &&
          selected.focusOffset === cursor.end
        )
          selected.removeAllRanges();
        chartCursor.current = undefined;
        if (chartRevealResult.ownsFreeze)
          setFreeze((current) =>
            current?.display === previous
              ? (chartRevealResult.previousFreeze ?? null)
              : current,
          );
        setLocationTarget((target) =>
          target?.source === previous &&
          target.itemIndex === chartRevealResult.first
            ? undefined
            : target,
        );
      }
      setChartRevealResult(undefined);
      return;
    }
    if (chartRevealResult?.request === chartReveal) return;
    const sources = chartSourceItems ?? items;
    const retained = retainedChartSelection(sources, chartReveal.range);
    const originalView =
      frozen && chartSelectionRows(sources, frozen, chartReveal.range);
    const snapshot = originalView ? frozen! : items;
    const bounds =
      originalView || chartSelectionRows(sources, items, chartReveal.range);
    if (!retained || retained.hex !== chartReveal.hex || !bounds) {
      setChartRevealResult({ request: chartReveal, unavailable: true });
      return;
    }
    setChartRevealResult({
      request: chartReveal,
      snapshot,
      ...bounds,
      ownsFreeze: snapshot !== frozen,
      previousFreeze: snapshot !== frozen ? (freeze ?? undefined) : undefined,
    });
    if (snapshot !== frozen) setFreeze({ display: snapshot, source: rawItems });
    setSearchOpen(false);
    setUnmappedRules(receiveRules);
    setShowAnsi(false);
    setSplit(false);
    setMode("hex");
    onReceiveModeChange?.("hex");
    setLocationTarget({ source: snapshot, itemIndex: bounds.first });
  }, [
    chartReveal,
    chartRevealResult,
    chartSourceItems,
    freeze,
    frozen,
    items,
    rawItems,
    onReceiveModeChange,
    receiveRules,
    setShowAnsi,
  ]);
  useEffect(() => {
    const previous = chartRevealResult?.snapshot;
    if (
      previous &&
      previous !== frozen &&
      chartRevealResult.request === chartReveal
    ) {
      setLocationTarget((target) =>
        target?.source === previous &&
        target.itemIndex === chartRevealResult.first
          ? undefined
          : target,
      );
      setChartRevealResult({ request: chartRevealResult.request });
    }
  }, [chartReveal, chartRevealResult, frozen]);
  const historyMaxRecords = historyLimits?.maxRecords;
  const historyMaxBytes = historyLimits?.maxBytes;
  const preferWholeRecords = historyLimits?.preferWholeRecords ?? false;
  useEffect(() => {
    setFreeze((snapshot) => {
      if (!snapshot) return snapshot;
      return ReceiveHistoryBuffer.resizeSnapshot(snapshot, {
        maxRecords: historyMaxRecords ?? DEFAULT_RECEIVE_HISTORY.maxRecords,
        maxBytes: historyMaxBytes ?? DEFAULT_RECEIVE_HISTORY.maxBytes,
        preferWholeRecords,
      });
    });
  }, [historyMaxRecords, historyMaxBytes, preferWholeRecords]);
  // 拖动时 scrollTop 可能先于 scroll 事件改变。追加和松手都不能抹掉这次上滚。
  const reviewPendingDrag = useCallback(() => {
    const log = viewport.current;
    const intent = scrollIntent.current;
    if (
      !followingActive.current ||
      !log ||
      intent?.direction !== "drag" ||
      !movedUp(log, intent)
    )
      return false;
    intent.review();
    return true;
  }, []);
  useEffect(() => {
    const release = (event: Event) => {
      if (event.type === "pointerup") reviewPendingDrag();
      if (
        event.type !== "pointerup" ||
        scrollIntent.current?.direction === "drag"
      )
        scrollIntent.current = null;
      touchY.current = null;
    };
    window.addEventListener("pointerup", release, true);
    window.addEventListener("pointercancel", release, true);
    window.addEventListener("blur", release);
    return () => {
      window.removeEventListener("pointerup", release, true);
      window.removeEventListener("pointercancel", release, true);
      window.removeEventListener("blur", release);
    };
  }, [reviewPendingDrag]);
  const historical = replay || historyOnly;
  useStreamNotices(historical ? undefined : items, labels);
  const pendingBoundary = useMemo(
    () => (frozen ? streamReviewBoundary(frozen) : reviewed),
    [frozen, reviewed],
  );
  const pendingCount = useMemo(
    () => (pendingBoundary ? countPendingUpdates(pendingBoundary, items) : 0),
    [pendingBoundary, items],
  );
  const fixedPage = fixedPageKey !== undefined;
  const following = !fixedPage && !frozen && !reviewed;
  const reviewHistory = () => {
    if (frozen || fixedPage) return;
    setReviewed((current) => current ?? streamReviewBoundary(items));
  };
  const resume = useCallback(() => {
    pauseSearch();
    scrollIntent.current = null;
    searching.current?.abort();
    found.current = undefined;
    setSearchRows(undefined);
    setMatch(null);
    setMatchVisibility("all");
    setLocationTarget(undefined);
    setFreeze(null);
    setReviewed(null);
  }, [pauseSearch]);
  // 清空或回到最新后按钮会禁用或消失。ANSI 区只接管面板焦点，不进入终端输入。
  function resumeAndFocus() {
    resume();
    (showAnsi ? receivePanel : viewport).current?.focus({
      preventScroll: true,
    });
  }
  // 撤权时清除快照与查找结果，保留发送预览，让用户看到无法确认的原因。
  useLayoutEffect(() => {
    if (!readDenied) return;
    setSearchOpen(false);
    setNumberSample(undefined);
    previousHexSelection.current = undefined;
    resume();
  }, [readDenied, resume]);
  const fixedPageHasRows = fixedPage && items.length > 0;
  const fixedPageScroll = useRef<{
    key: number | undefined;
    hasRows: boolean;
    position: number | "end";
    restoring: boolean;
  }>({ key: undefined, hasRows: false, position: 0, restoring: false });
  const foldEcho =
    !!collapseRs485Echo &&
    !replay &&
    !showMapped &&
    !showAnsi &&
    !rawSearchOpen &&
    !chartReveal &&
    locationTarget?.source !== displayed;
  const projected = useMemo(
    () => projectStreamItems(displayed, foldEcho),
    [displayed, foldEcho],
  );
  const detectEncoding = encoding === null || encodingMenuOpen;
  const mappedSource = freeze?.source ?? rawItems;
  const encodingSample = useMemo(
    () =>
      !detectEncoding
        ? ""
        : showMapped
          ? mappedReceiveEncodingSample(mappedSource)
          : receiveEncodingSample(displayed),
    [detectEncoding, displayed, mappedSource, showMapped],
  );
  const { detection, failed: detectionFailed } = useEncodingDetection(
    detectEncoding ? encodingSample : undefined,
  );
  const receiveCodec = encoding ?? detection?.encoding ?? "utf-8";
  const mappedProjection = useMemo(() => {
    if (!showMapped || !receiveRules) return;
    return projectMappedReceive(mappedSource, receiveCodec, receiveRules);
  }, [mappedSource, receiveCodec, receiveRules, showMapped]);
  const sendCodec = sendEncoding ?? terminalSettings?.sendEncoding ?? "utf-8";
  // 文本偏好跨模式保留。HEX 按字节匹配，未参与查找的编码变化不能重新冻结画面。
  const textSearch = queryMode === "text";
  const caseSensitive = textSearch && textCaseSensitive;
  const wholeWord = textSearch && textWholeWord;
  const regex = textSearch && textRegex;
  const searchReceive = textSearch && searchDirection !== "tx";
  const manualEncoding = searchReceive ? encoding : undefined;
  const searchReceiveCodec = searchReceive ? receiveCodec : undefined;
  const searchSendCodec =
    textSearch && searchDirection !== "rx" ? sendCodec : undefined;
  const queryKey = JSON.stringify([
    query,
    queryMode,
    caseSensitive,
    wholeWord,
    regex,
    searchDirection,
  ]);
  const searchKey =
    queryKey + ":" + (searchReceiveCodec ?? "") + ":" + (searchSendCodec ?? "");
  const currentSearch =
    searchRows?.key === searchKey && searchRows.source === displayed
      ? searchRows
      : undefined;
  const activeMatch =
    rawSearchOpen &&
    currentSearch &&
    !currentSearch.error &&
    matchVisibility !== "hide"
      ? match
      : null;
  const hiddenTransmitHit =
    !showTransmitEcho && activeMatch?.span?.direction === "tx";
  const invalidQuery = currentSearch?.error === "syntax";
  const searchMessage = currentSearch?.error
    ? {
        syntax: queryMode === "hex" ? labels.invalidHex : labels.searchInvalid,
        timeout: labels.searchTimeout,
        encoding: labels.searchEncoding,
        limit: labels.searchLimit,
        failed: labels.searchFailed,
      }[currentSearch.error]
    : undefined;
  useEffect(() => {
    const input = searchInput.current;
    if (
      !searchMessage ||
      !rawSearchOpen ||
      !input ||
      input.ownerDocument.activeElement !== input ||
      !input.ownerDocument.hasFocus()
    )
      return;
    // 只发送固定提示。系统辅助功能不可用时保留页面状态和输入说明。
    void announceAccessibility(searchMessage).catch(() => {});
  }, [rawSearchOpen, searchMessage]);
  const longRecords = useMemo(
    () => collectLongStreamRecords(projected, displayed),
    [projected, displayed],
  );
  useEffect(() => {
    if (!longRecordReading.size) return;
    const retained = new Set(
      Array.from(longRecords.values(), (record) => record.key),
    );
    for (const key of longRecordReading.keys()) {
      if (!retained.has(key)) longRecordReading.delete(key);
    }
  }, [longRecordReading, longRecords]);
  const background =
    playbackCursor && frozen && frozen !== items ? items : undefined;
  const incoming = useMemo(() => {
    if (!background) return;
    const projection = projectStreamItems(background);
    return {
      projection,
      hasLongRecords: collectLongStreamRecords(projection, background).size > 0,
    };
  }, [background]);
  const playback =
    playbackCursor &&
    !readDenied &&
    !(incoming?.hasLongRecords ?? longRecords.size)
      ? {
          ...playbackCursor,
          source: items,
          projection: incoming?.projection ?? projected,
        }
      : undefined;
  const playbackRx = usePlaybackRowText(playback, frozen, "rx", receiveCodec);
  const playbackTx = usePlaybackRowText(playback, frozen, "tx", sendCodec);
  const awaitingPage = !!playback && !frozen && (!playbackRx || !playbackTx);
  const rows = useMemo(() => {
    if (awaitingPage) return [];
    const receive = createStreamRowTextDecoder(receiveCodec);
    const send = createStreamRowTextDecoder(sendCodec);
    const gapCounts = new Map<string, number>();
    function gapKey(itemIndex: number) {
      // 重叠批次可能再次带来同一缺口。行标识区分每次出现，通知仍按缺口去重。
      const item = displayed[itemIndex]!;
      const identity = item.displayRecord ?? streamItemIdentity(item);
      const occurrence = gapCounts.get(identity) ?? 0;
      gapCounts.set(identity, occurrence + 1);
      return JSON.stringify(["gap", identity, occurrence]);
    }
    const decoded = projected.map(({ item, itemIndex }, displayIndex) => {
      if (resetsStreamText(item)) {
        receive.reset();
        send.reset();
      }
      if (item.kind === "reader_gap") {
        const { reason, missingEventRange: range } = item.gap;
        return {
          itemIndex,
          displayIndex,
          kind: "gap",
          gapKey: gapKey(itemIndex),
          text: historical
            ? historicalGapText(item.gap, labels.captureProvenance)
            : `${labels.captureProvenance.gapReasons[reason]} [${range.start}, ${range.end})`,
        };
      }
      const event = item.event;
      if (event.kind === "gap") {
        const { reason, missingByteRange: range } = event.payload;
        return {
          itemIndex,
          displayIndex,
          kind: "gap",
          gapKey: gapKey(itemIndex),
          text: historical
            ? historicalGapText(event.payload, labels.captureProvenance)
            : `${labels.captureProvenance.gapReasons[reason]}${range ? ` [${range.start}, ${range.end})` : ""}`,
        };
      }
      if (event.kind === "rx") {
        const longRecord = longRecords.get(itemIndex);
        const previous = projected[displayIndex - 1]?.item;
        const { source, text, bytes } =
          playbackRx?.get(itemIndex) ??
          receive.present(event, longRecord !== undefined);
        return {
          itemIndex,
          displayIndex,
          kind: "rx",
          longRecord,
          // 原始回放没有显示分组，仍须按报文边界分行。
          joinsPrevious:
            previous?.kind === "source" &&
            previous.event.kind === "rx" &&
            continuesMessage(previous.event, event),
          emptyMessage: isEmptyMessage(event),
          text,
          hex: bytes && mode !== "text" ? formatHex(bytes) : undefined,
          hexSource: streamHexEventSource(event),
          hexLane:
            mode === "text"
              ? undefined
              : JSON.stringify([
                  source,
                  event.kind,
                  event.configurationRevision,
                ]),
          offset: event.payload.byteStart,
          byteEnd: event.payload.byteEnd,
          source: JSON.stringify([
            source,
            event.configurationRevision,
            event.time.clockId,
          ]),
          recordId: displayed[itemIndex]?.displayRecord,
        };
      }
      if (event.kind === "tx" || event.kind === "tx_intent") {
        const longRecord = longRecords.get(itemIndex);
        const { source, text, bytes } =
          playbackTx?.get(itemIndex) ??
          send.present(event, longRecord !== undefined);
        return {
          itemIndex,
          displayIndex,
          kind: "tx",
          longRecord,
          text,
          hex: bytes && mode !== "text" ? formatHex(bytes) : undefined,
          hexSource: JSON.stringify([source, event.eventSeq]),
          hexLane:
            mode === "text"
              ? undefined
              : JSON.stringify([
                  source,
                  event.kind,
                  event.configurationRevision,
                ]),
          offset: event.payload.byteStart,
          byteEnd: event.payload.byteEnd,
          receipt: event.kind === "tx" ? event.payload : undefined,
        };
      }
      const text = (() => {
        if (event.kind === "configuration_boundary")
          return event.payload.certainty === "confirmed"
            ? labels.configurationApplied
            : labels.configurationUncertain;
        if (event.kind === "lifecycle") {
          const state = event.payload.state;
          switch (state) {
            case "open":
            case "opening":
            case "closed":
            case "closing":
            case "disconnected":
              return workbenchStatus(state, labels);
            default:
              return `${labels.sessionLabel} · ${labels.unknown}`;
          }
        }
        if (
          event.kind === "control" &&
          event.payload.kind === "rs485Echo" &&
          collapseRs485Echo
        )
          return collapseRs485Echo;
        return labels.controlEvent;
      })();
      return {
        itemIndex,
        displayIndex,
        kind: event.kind,
        text,
      };
    });
    const joined: ((typeof decoded)[number] & { itemIndexes: number[] })[] = [];
    for (const row of decoded) {
      const previous = joined.at(-1);
      // 连续段共享记录边界，单个渲染块仍有界。
      const sameLongRecord =
        row.longRecord && row.longRecord === previous?.longRecord;
      const joinInline =
        !row.longRecord &&
        !previous?.longRecord &&
        (mode === "text" || !!row.recordId) &&
        row.kind === "rx" &&
        previous?.kind === "rx" &&
        row.joinsPrevious &&
        row.source === previous.source &&
        row.offset === previous.byteEnd &&
        row.recordId === previous.recordId &&
        BigInt(row.byteEnd!) - BigInt(previous.offset!) <= 131072n;
      if (previous && (sameLongRecord || joinInline)) {
        previous.text += row.text;
        if (row.hex) previous.hex = `${previous.hex} ${row.hex}`;
        previous.byteEnd = row.byteEnd;
        previous.displayIndex = row.displayIndex;
        previous.itemIndexes.push(row.itemIndex);
      } else joined.push({ ...row, itemIndexes: [row.itemIndex] });
    }
    let recordStart: string | undefined;
    return joined
      .map((row, index) => {
        const continuation =
          !!row.recordId && row.recordId === joined[index - 1]?.recordId;
        const continues =
          !!row.recordId && row.recordId === joined[index + 1]?.recordId;
        if (!continuation) recordStart = row.offset;
        return { ...row, continuation, continues, recordStart };
      })
      .filter((row) => replay || row.kind !== "configuration_boundary");
  }, [
    projected,
    collapseRs485Echo,
    displayed,
    mode,
    receiveCodec,
    sendCodec,
    labels,
    replay,
    historical,
    longRecords,
    awaitingPage,
    playbackRx,
    playbackTx,
  ]);
  useEffect(() => {
    if (
      !visibleChartSelection ||
      !chartRevealResult ||
      mode !== "hex" ||
      showAnsi
    )
      return;
    const first = rows.find(
      (row) =>
        chartRevealResult.first !== undefined &&
        row.itemIndexes.includes(chartRevealResult.first),
    );
    const last = rows.find(
      (row) =>
        chartRevealResult.last !== undefined &&
        row.itemIndexes.includes(chartRevealResult.last),
    );
    const animation = requestAnimationFrame(() => {
      const { range } = visibleChartSelection;
      const root = viewport.current;
      const selected = root?.ownerDocument.getSelection();
      if (!selected) return;
      const restored =
        first?.hexSource &&
        first === last &&
        restoreStreamHexSelection(
          root,
          {
            ...range,
            start: { ...range.start, source: first.hexSource },
            end: { ...range.end, source: first.hexSource },
          },
          hexFormat,
        );
      if (!restored) {
        const text = chartHexFallback.current?.firstChild;
        if (!text) return;
        selected.setBaseAndExtent(text, 0, text, text.textContent?.length ?? 0);
      }
      chartCursor.current = {
        anchor: selected.anchorNode,
        focus: selected.focusNode,
        start: selected.anchorOffset,
        end: selected.focusOffset,
      };
    });
    return () => cancelAnimationFrame(animation);
  }, [
    visibleChartSelection,
    chartRevealResult,
    rows,
    mode,
    showAnsi,
    hexFormat,
  ]);
  // 回放页同时保留发送意图和回执。合并行的复制与书签仍从原事件定位。
  const locationSource = chartSourceItems
    ? (freeze?.source ?? chartSourceItems)
    : replay
      ? displayed
      : undefined;
  const locationSources = useMemo(
    () =>
      locationSource && (showRecordNumbers || locationOpen)
        ? indexStreamSourceEvents(locationSource)
        : undefined,
    [locationSource, showRecordNumbers, locationOpen],
  );
  const locations = useMemo(
    () =>
      showRecordNumbers || locationOpen
        ? numberStreamRows(rows, projected, displayed, locationSources)
        : undefined,
    [
      showRecordNumbers,
      locationOpen,
      rows,
      projected,
      displayed,
      locationSources,
    ],
  );
  function readLocationSources() {
    return (
      locationSources ??
      (locationSource && indexStreamSourceEvents(locationSource))
    );
  }
  function recordLocations() {
    return (
      locations ??
      numberStreamRows(rows, projected, displayed, readLocationSources())
    );
  }
  const location =
    locationTarget?.source === displayed ? locationTarget : undefined;
  const locatedItem = location?.itemIndex;
  const locatedOffset = location?.sourceOffset;
  const locateRequest = useMemo(() => location && {}, [location]);
  function locateRecord(
    kind: StreamLocationKind,
    input: string,
  ): ReturnType<typeof findStreamLocation> {
    const result = findStreamLocation(recordLocations(), kind, input);
    if (result.kind === "found") {
      // Clear the display filter so a retained target can be reached.
      setUnmappedRules(receiveRules);
      setSearchOpen(false);
      setFreeze(
        (current) => current ?? { display: displayed, source: rawItems },
      );
      const offset = result.event?.locator[5];
      setLocationTarget({
        source: displayed,
        itemIndex: result.row.itemIndex,
        sourceOffset:
          offset && (kind === "event" || kind === "reference")
            ? BigInt(offset)
            : undefined,
      });
    }
    return result;
  }
  function selectOriginalMode(value: TerminalMode) {
    setUnmappedRules(receiveRules);
    setShowAnsi(false);
    setSplit(false);
    setMode(value);
    onReceiveModeChange?.(value);
  }
  function revealRx(
    snapshot: ReceiveSnapshot,
    event: RxEvent,
    sourceOffset: bigint,
  ) {
    const itemIndex = rxItemAtOffset(
      snapshot.display,
      event,
      sourceOffset,
      false,
    );
    if (itemIndex < 0) {
      notifyMessage("info", labels.selectionUnavailable);
      return false;
    }
    selectOriginalMode("hex");
    setSearchOpen(false);
    setMatchVisibility("all");
    setFreeze(snapshot);
    setLocationTarget({ source: snapshot.display, itemIndex, sourceOffset });
    return true;
  }
  function revealMappedSource(index: number, start: string) {
    const item = mappedSource[index];
    if (item?.kind !== "source" || item.event.kind !== "rx") return;
    if (
      revealRx(
        freeze ?? { display: items, source: rawItems },
        item.event,
        BigInt(start),
      )
    )
      viewport.current?.focus({ preventScroll: true });
  }
  useImperativeHandle(inspectHexRef, () => (event) => {
    if (readDenied || !viewport.current) return null;
    if (!event) {
      selectOriginalMode("hex");
      return viewport.current;
    }
    // 向导只交接当前订阅仍持有的原始事件。切换会话后不能按相同偏移误定位。
    if (
      !rawItems.some((item) => item.kind === "source" && item.event === event)
    )
      return null;
    if (
      !revealRx(
        { display: items, source: rawItems },
        event,
        BigInt(event.payload.byteStart),
      )
    )
      return null;
    setChartRevealResult(undefined);
    return viewport.current;
  });
  const copyLocation = useCallback(
    (reference: string) => {
      void copyText(reference).then(
        () => notifyMessage("success", labels.copyDone),
        () => notifyMessage("error", labels.copyFailed),
      );
    },
    [labels.copyDone, labels.copyFailed],
  );
  function showSearch(open: boolean) {
    setUnmappedRules(receiveRules);
    setShowAnsi(false);
    setSearchOpen(open);
  }
  const searchShortcut = useByteSearchCommand(
    searchInput,
    onRevealSearch && !readDenied
      ? () => {
          onRevealSearch();
          showSearch(true);
        }
      : undefined,
  );
  useEffect(() => {
    if (rawSearchOpen) searchInput.current?.focus();
  }, [rawSearchOpen]);
  const followToEnd = useCallback(() => {
    const element = viewport.current;
    if (!followingActive.current || !element || reviewPendingDrag()) return;
    if (import.meta.env.VITE_SWB_TRACE_APPEND === "1")
      performance.mark("swb-follow-read");
    const viewportHeight = element.clientHeight;
    if (import.meta.env.VITE_SWB_TRACE_APPEND === "1")
      performance.mark("swb-follow-read-end");
    if (viewportHeight === 0) return;
    const scrollHeight = element.scrollHeight;
    const body = content.current;
    if (scrollHeight <= viewportHeight) {
      if (body && followInset.current !== 0) {
        followInset.current = 0;
        body.style.paddingBlockStart = "";
      }
      if (scrollIntent.current) scrollIntent.current.top = 0;
      return;
    }
    if (body) {
      // scrollHeight 按 CSS 像素取整，不能改按设备像素舍入。
      // 在起始处补齐不足一像素的高度，稳定末行与时间戳的位置。
      const height = body.getBoundingClientRect().height - followInset.current;
      const inset = Math.max(0, Math.ceil(height) - height);
      if (inset !== followInset.current) {
        followInset.current = inset;
        body.style.paddingBlockStart = `${inset}px`;
      }
    }
    // 新补齐量不足一个 CSS 像素，浏览器会将目标钳制到末尾。
    element.scrollTop = scrollHeight + 1;
    if (scrollIntent.current) scrollIntent.current.top = element.scrollTop;
  }, [reviewPendingDrag]);
  const highlightEnabled =
    !showAnsi &&
    mode !== "hex" &&
    highlightRules.some(hasVisibleHighlightStyle);
  const stageTail =
    !replay &&
    !showAnsi &&
    !showMapped &&
    following &&
    !searchOpen &&
    mode === "text" &&
    !highlightEnabled;
  const tail = rows.at(-1);
  const plainRx = stageTail && tail?.kind === "rx" && !tail.longRecord;
  const followAfterLayout = useMemo(
    () => plainRx && shouldStageReceiveText(tail.text, 0),
    [plainRx, tail],
  );
  const layoutObserver = useRef<ResizeObserver | null>(null);
  const rxLayout = useRef<"empty" | "pending" | "done">("done");
  useLayoutEffect(() => {
    followingActive.current = following;
    if (showAnsi || !following || !viewport.current || !content.current) return;
    let frame: number | undefined;
    const observer = new ResizeObserver(() => {
      if (layoutObserver.current !== observer) return;
      if (followAfterLayout || rxLayout.current === "pending") {
        rxLayout.current = "done";
        followToEnd();
        return;
      }
      frame ??= requestAnimationFrame(() => {
        frame = undefined;
        // 空视图排队的帧可能晚于首批提交，由本次尺寸回调统一跟随。
        if (rxLayout.current !== "pending") followToEnd();
      });
    });
    layoutObserver.current = observer;
    observer.observe(viewport.current);
    observer.observe(content.current);
    return () => {
      layoutObserver.current = null;
      if (rxLayout.current === "pending") rxLayout.current = "done";
      observer.disconnect();
      if (frame !== undefined) cancelAnimationFrame(frame);
    };
  }, [following, followAfterLayout, followToEnd, showAnsi]);
  const followAfterAppend = useCallback(() => {
    const observer = layoutObserver.current;
    const body = content.current;
    if (!observer || !body) return followToEnd();
    // 可读前缀之后也会分段追加。按实际追加等待排版，重新观察也覆盖等高替换。
    // 同一次排版前的多次追加共用一次尺寸通知。
    if (rxLayout.current === "pending") return;
    rxLayout.current = "pending";
    observer.unobserve(body);
    observer.observe(body);
  }, [followToEnd]);
  useLayoutEffect(() => {
    // 首批接收可能和草稿首键同次提交，避免在输入回调里同步排版接收正文。
    if (!rows.length) rxLayout.current = "empty";
    else if (!plainRx) rxLayout.current = "done";
    if (!following || showAnsi) return;
    if (plainRx && (followAfterLayout || rxLayout.current !== "done"))
      followAfterAppend();
    else followToEnd();
  }, [
    displayed,
    following,
    followAfterAppend,
    followAfterLayout,
    followToEnd,
    plainRx,
    rows.length,
    searchOpen,
    showAnsi,
    showMapped,
  ]);
  const find = useCallback(
    async (
      direction = 1,
      anchor?: { source: readonly StreamItem[]; match: StreamMatch },
    ) => {
      clearTimeout(delayedSearch.current);
      autoSearch.current = true;
      const key = searchKey;
      const cached = found.current;
      if (
        cached?.key === key &&
        cached.source === displayed &&
        cached.matches.length
      ) {
        cached.index =
          (cached.index + direction + cached.matches.length) %
          cached.matches.length;
        // 重新定位唯一命中时，用户可能已手动翻页或折叠这条记录。
        setMatch({ ...cached.matches[cached.index]! });
        setSearchIndex(cached.index);
        return;
      }
      searching.current?.abort();
      const controller = new AbortController();
      searching.current = controller;
      setFreeze(
        (current) => current ?? { display: displayed, source: rawItems },
      );
      try {
        const result = await requestStreamSearch(
          displayed,
          query,
          queryMode,
          {
            caseSensitive,
            wholeWord,
            regex,
            encoding: searchReceiveCodec,
            transmitEncoding: searchSendCodec,
            direction: searchDirection,
          },
          controller.signal,
        );
        if (controller.signal.aborted) return;
        const previous =
          anchor?.source === displayed ? anchor.match : undefined;
        const retained = previous
          ? result.matches.findIndex(
              (candidate) =>
                candidate.itemIndex === previous.itemIndex &&
                candidate.offset === previous.offset &&
                candidate.end === previous.end,
            )
          : -1;
        const index =
          retained >= 0
            ? retained
            : direction < 0
              ? Math.max(0, result.matches.length - 1)
              : 0;
        found.current = {
          key,
          queryKey,
          source: displayed,
          matches: result.matches,
          index,
        };
        setSearchCount(result.matches.length);
        setSearchIndex(index);
        setMatch(result.matches[index] ?? null);
        setSearchRows({
          key,
          source: displayed,
          error: result.error,
          ranges:
            result.error || result.partial
              ? undefined
              : streamMatchRanges(result.matches),
          partial: result.partial,
        });
      } catch (error) {
        if (!controller.signal.aborted) {
          setSearchRows({
            key,
            source: displayed,
            error:
              error instanceof Error && error.message === "SEARCH_TIMEOUT"
                ? "timeout"
                : "failed",
          });
          setMatch(null);
          setSearchCount(0);
        }
      }
    },
    [
      displayed,
      rawItems,
      query,
      queryMode,
      caseSensitive,
      wholeWord,
      regex,
      searchReceiveCodec,
      searchSendCodec,
      searchDirection,
      queryKey,
      searchKey,
    ],
  );
  const latestFind = useRef(find);
  latestFind.current = find;
  // 用户改条件、手选相关编码、重开查找或手动定位才恢复搜索。自动识别变动不抢回画面。
  useEffect(() => {
    autoSearch.current = true;
  }, [queryKey, manualEncoding, searchSendCodec, rawSearchOpen]);
  useEffect(() => {
    searching.current?.abort();
    const cached = found.current;
    const anchor =
      cached?.queryKey === queryKey && cached.matches.length
        ? { source: cached.source, match: cached.matches[cached.index]! }
        : undefined;
    found.current = undefined;
    setMatch(null);
    setSearchCount(0);
    setSearchRows(undefined);
    if (!rawSearchOpen || !query || !autoSearch.current) return;
    delayedSearch.current = setTimeout(
      () => void latestFind.current(1, anchor),
      120,
    );
    return () => {
      clearTimeout(delayedSearch.current);
      searching.current?.abort();
    };
  }, [queryKey, searchKey, rawSearchOpen, query, manualEncoding]);
  useEffect(() => () => searching.current?.abort(), []);
  const visibleRows = useMemo(
    () =>
      rawSearchOpen
        ? filterStreamRows(
            rows,
            searchDirection,
            matchVisibility,
            currentSearch?.ranges,
          )
        : rows,
    [
      rows,
      rawSearchOpen,
      searchDirection,
      matchVisibility,
      currentSearch?.ranges,
    ],
  );
  const relativeTimes = Boolean(presentationLabels) && timeMode !== "absolute";
  const intervalRows = timeMode === "interval" ? visibleRows : undefined;
  const times = useMemo(() => {
    if (!relativeTimes) return;
    let rowEnds: Set<number> | undefined;
    if (intervalRows) {
      rowEnds = new Set();
      for (const row of intervalRows)
        if (!row.continues) rowEnds.add(row.displayIndex);
    }
    return presentStreamTimes(
      projected.map(({ itemIndex }) => displayed[itemIndex]!),
      rowEnds,
    );
  }, [displayed, projected, relativeTimes, intervalRows]);
  const rowKey = useCallback(
    (row: (typeof rows)[number]) => {
      if (row.gapKey) return row.gapKey;
      const item = displayed[row.itemIndex]!;
      const identity =
        item.displayRecord ??
        historyTxRecordKey(item) ??
        streamItemIdentity(item);
      return JSON.stringify([row.kind, identity, row.offset]);
    },
    [displayed],
  );
  const findVisibleRow = useCallback(
    (key: string) => visibleRows.findIndex((row) => rowKey(row) === key),
    [rowKey, visibleRows],
  );
  const firstVisibleRow = visibleRows[0];
  const rowWindow = useStreamRowWindow({
    count: showAnsi || mappedProjection ? 0 : visibleRows.length,
    sourceKey: firstVisibleRow && rowKey(firstVisibleRow),
    scrollResetKey: fixedPageKey,
    initialReading: initialReading?.position,
    layoutKey: JSON.stringify({
      receiveCodec,
      sendCodec,
      mode,
      hexFormat,
      hexFont,
      showTransmitEcho,
      wrapReceiveText,
      showRecordNumbers,
      typography: terminalSettings?.typography,
      searchDirection: rawSearchOpen && searchDirection,
      matchVisibility: rawSearchOpen && matchVisibility,
    }),
    following,
    viewport,
    body: content,
    findRow: findVisibleRow,
  });
  const restoreFixedPagePosition = useEffectEvent(
    (log: HTMLDivElement, position: number | "end") => {
      log.scrollTop = position === "end" ? log.scrollHeight : position;
      rowWindow.sync(log);
    },
  );
  useLayoutEffect(() => {
    const previous = fixedPageScroll.current;
    const log = viewport.current;
    if (previous.key !== fixedPageKey) {
      fixedPageScroll.current = {
        key: fixedPageKey,
        hasRows: fixedPageHasRows,
        position: 0,
        restoring: false,
      };
      resume();
      if (fixedPageKey !== undefined && log) log.scrollTop = 0;
      return;
    }
    const restore = fixedPageHasRows && !previous.hasRows;
    previous.hasRows = fixedPageHasRows;
    const body = content.current;
    if (!restore || !log || !body) return;
    // Wait for the authorized rows to set the scroll range before restoring it.
    previous.restoring = true;
    const observer = new ResizeObserver(() => {
      observer.disconnect();
      previous.restoring = false;
      if (fixedPageScroll.current === previous && previous.hasRows)
        restoreFixedPagePosition(log, previous.position);
    });
    observer.observe(body);
    return () => {
      observer.disconnect();
      previous.restoring = false;
    };
  }, [fixedPageHasRows, fixedPageKey, resume]);
  const rowIndexForItem = (itemIndex: number) =>
    visibleRows.findIndex((row) => row.itemIndexes.includes(itemIndex));
  const mountedRowAt = (index: number) =>
    index < 0
      ? null
      : content.current?.querySelector<HTMLDivElement>(
          `[data-stream-row-index="${index}"]`,
        );
  function navigateRecord(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (
      showMapped ||
      isImeKey(event.nativeEvent) ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey
    )
      return;
    const log = event.currentTarget;
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    if (event.key === "Tab") {
      // Home 等操作已改变位置，scroll 事件可能还没送达。移交焦点前记下实际位置。
      lastLogTop.current = log.scrollTop;
      if (target !== log || !event.shiftKey)
        movePastPayloads(log, target, event.shiftKey);
      return;
    }
    if (event.shiftKey) return;
    if (event.key === "Enter" || event.key === "Escape") {
      reviewBody(event, target);
      if (event.defaultPrevented) return;
    }
    let row: HTMLElement | null | undefined;
    if (target === log && event.key === "Enter" && content.current) {
      if (!isInitialShortcutPress(event.nativeEvent)) {
        event.preventDefault();
        return;
      }
      row = visibleAnchor(log, content.current)?.row;
    } else if (target.dataset.streamRowIndex !== undefined) {
      if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
      event.preventDefault();
      const index = Number(target.dataset.streamRowIndex);
      row = mountedRowAt(index + (event.key === "ArrowDown" ? 1 : -1));
    }
    if (!row) return;
    event.preventDefault();
    scrollIntent.current = null;
    reviewHistory();
    row.focus({ preventScroll: true });
    if (target !== log)
      row.scrollIntoView({ block: "nearest", inline: "nearest" });
  }

  const mountedRowForItem = useEffectEvent((itemIndex: number) =>
    mountedRowAt(rowIndexForItem(itemIndex)),
  );
  const revealUnmounted = useEffectEvent((itemIndex: number) => {
    if (!rowWindow.enabled) return;
    const index = rowIndexForItem(itemIndex);
    if (index < 0 || mountedRowAt(index)) return;
    scrollIntent.current = null;
    rowWindow.reveal(index);
  });
  useLayoutEffect(() => {
    if (locatedItem === undefined || showAnsi) return;
    revealUnmounted(locatedItem);
    let frame: number;
    let attempts = 0;
    let previouslyVisible = false;
    const center = () => {
      const row = mountedRowForItem(locatedItem);
      const log = viewport.current;
      if (!log) return;
      if (!row) {
        if (++attempts < 8) frame = requestAnimationFrame(center);
        return;
      }
      const bounds = row.getBoundingClientRect();
      const viewportBounds = log.getBoundingClientRect();
      const visible =
        bounds.top < viewportBounds.bottom &&
        bounds.bottom > viewportBounds.top;
      if (!attempts || !visible) row.scrollIntoView({ block: "center" });
      else if (previouslyVisible) return;
      previouslyVisible = visible && attempts > 0;
      // 新窗口和旧行的实测高度可能在下一帧才稳定。
      if (++attempts < 8) frame = requestAnimationFrame(center);
    };
    frame = requestAnimationFrame(center);
    return () => cancelAnimationFrame(frame);
  }, [locatedItem, locationTarget, searchOpen, showAnsi, showMapped]);

  useLayoutEffect(() => {
    if (!activeMatch) return;
    let frame: number;
    const scrollToMatch = () => {
      revealUnmounted(activeMatch.itemIndex);
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const row = mountedRowForItem(activeMatch.itemIndex);
        const target = row?.querySelector(".workbench-payload mark") ?? row;
        target?.scrollIntoView({ block: "nearest", inline: "nearest" });
      });
    };
    scrollToMatch();
    const log = viewport.current;
    if (!log) return () => cancelAnimationFrame(frame);
    let width = log.clientWidth;
    let height = log.clientHeight;
    const observer = new ResizeObserver(() => {
      if (log.clientWidth === width && log.clientHeight === height) return;
      width = log.clientWidth;
      height = log.clientHeight;
      // 仍在编辑搜索词时保持命中可见；离开搜索框后可继续手动阅读。
      if (document.activeElement === searchInput.current) scrollToMatch();
    });
    observer.observe(log);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [activeMatch, showTransmitEcho, mode, wrapReceiveText]);
  const highlightTexts = useMemo(
    () =>
      highlightEnabled
        ? [
            ...longTexts.values(),
            ...[...visibleRows]
              .reverse()
              .flatMap((row) =>
                !row.longRecord &&
                (row.kind === "rx" || (row.kind === "tx" && showTransmitEcho))
                  ? [row.text]
                  : [],
              ),
          ]
        : [],
    [highlightEnabled, longTexts, visibleRows, showTransmitEcho],
  );
  const highlights = useStreamHighlights(
    highlightRules,
    highlightTexts,
    highlightEnabled,
  );
  const highlightText = useCallback(
    (text: string, current?: ReturnType<typeof streamTextMatch>) =>
      renderStreamHighlights(
        text,
        highlights?.rows.get(text)?.ranges,
        highlightRules,
        current,
      ),
    [highlightRules, highlights],
  );
  const highlightLimited = useMemo(
    () =>
      highlights &&
      highlightTexts.some((text) => highlights.rows.get(text)?.limited),
    [highlightTexts, highlights],
  );

  const totals = useMemo(() => {
    let rx = 0n,
      tx = 0n;
    const visible =
      visibleRows === rows
        ? undefined
        : new Set(visibleRows.flatMap((row) => row.itemIndexes));
    for (const { item, itemIndex } of projected) {
      if (item.kind !== "source" || (visible && !visible.has(itemIndex)))
        continue;
      const { event } = item;
      if (event.kind === "rx")
        rx += BigInt(event.payload.byteEnd) - BigInt(event.payload.byteStart);
      if (event.kind === "tx")
        for (const range of event.payload.acceptedRanges)
          tx += BigInt(range.end) - BigInt(range.start);
    }
    return { rx: rx.toString(), tx: tx.toString() };
  }, [projected, rows, visibleRows]);
  function readCopySample(selection: StreamHexSelection, allowUntimed = false) {
    if (error && !allowUntimed) return;
    const pages = visibleLongRecordPages(visibleRows, viewport.current);
    const sources = readLocationSources();
    const sample = readStreamCopySample(pages, projected, selection, sources);
    if (sample || !allowUntimed || !sources) return sample;
    // 原始事件可能先于显示段淘汰。字节仍可复制，段尾时间不能代替原事件时间。
    const retained = readStreamCopySample(pages, projected, selection);
    if (retained)
      return {
        ...retained,
        timeUnavailable:
          presentationLabels?.missingTime ?? labels.captureProvenance.unknown,
      };
  }

  function readContext(target: EventTarget | null): StreamContextPoint {
    const root = viewport.current;
    if (!root || root.hidden || !(target instanceof Element)) return {};
    const clicked = target.closest<HTMLElement>("[data-stream-context-item]");
    // 时间详情跟随显示行，合并行内的选区与书签仍按各自原事件处理。
    const displayRow = visibleRows[Number(clicked?.dataset.streamRowIndex)];
    const rowItem =
      displayRow && displayed[projected[displayRow.displayIndex]!.itemIndex];
    const rowTime = streamRowTime(rowItem);
    const selected = root.ownerDocument.getSelection();
    const range =
      selected?.rangeCount && !selected.isCollapsed
        ? selected.getRangeAt(0)
        : undefined;
    const selectionInView =
      range &&
      root.contains(range.startContainer) &&
      root.contains(range.endContainer) &&
      (!clicked || range.intersectsNode(clicked));
    const hex = selectionInView
      ? readStreamHexSelection(root, hexFormat)
      : undefined;
    const sample = hex ? readCopySample(hex) : undefined;
    if (hex && sample)
      return { rowTime, anchor: sample.anchor, bytes: { range: hex, sample } };
    const rangeRow = selectionInView
      ? range.startContainer.parentElement?.closest<HTMLElement>(
          "[data-stream-context-item]",
        )
      : undefined;
    const position = (rangeRow ?? clicked)?.dataset.streamContextItem;
    const row =
      position === undefined
        ? undefined
        : visibleRows.find((row) => row.itemIndex === Number(position));
    const item =
      row &&
      projected.find(
        ({ item, itemIndex }) =>
          item.kind === "source" && row.itemIndexes.includes(itemIndex),
      )?.item;
    const source =
      item?.kind === "source"
        ? (readLocationSources()?.(item.event) ?? [item.event])[0]
        : undefined;
    return {
      rowTime,
      anchor: source && streamEventBookmark(source),
      message:
        !selectionInView &&
        source?.kind === "rx" &&
        source.payload.message &&
        source.payload.message.messageLength !== "0"
          ? source
          : undefined,
      text:
        selectionInView && !error
          ? (selectedPayloadText(root, selected) ?? selected?.toString())
          : undefined,
    };
  }

  function bookmark(anchor: StreamBookmark) {
    const current = findStreamLocation(
      recordLocations(),
      "reference",
      anchor.reference,
    );
    if (current.kind !== "found") {
      notifyMessage("info", labels.locationUnavailable);
      return;
    }
    if (
      !currentBookmarks.some(({ reference }) => reference === anchor.reference)
    )
      changeBookmarks([...currentBookmarks.slice(-31), anchor]);
    notifyMessage("success", labels.contextBookmarked);
  }

  function splitAt(anchor: StreamBookmark) {
    if (locateRecord("reference", anchor.reference).kind !== "found") {
      notifyMessage("info", labels.locationUnavailable);
      return;
    }
    setShowAnsi(false);
    setSplit(true);
  }

  const typography = terminalSettings?.typography;
  const typographyStyle = useMemo(
    () => terminalTypographyStyle(typography),
    [typography],
  );
  // 输入和权限续检不重建接收列表；只有源数据或显示偏好改变才重新呈现。
  const renderedRows = useMemo(() => {
    const renderRow = (row: (typeof rows)[number], index: number) => {
      const key = rowKey(row);
      const time = times?.[row.displayIndex];
      const hit =
        activeMatch && row.itemIndexes.includes(activeMatch.itemIndex);
      const span = activeMatch?.span;
      const inMatch =
        hit ||
        (span &&
          row.kind === span.direction &&
          row.itemIndexes.some(
            (item) =>
              item > activeMatch.itemIndex && item <= span.lastItemIndex,
          ));
      const matchedText =
        inMatch && textSearch && activeMatch && mode !== "hex"
          ? (text: string, offset: bigint, end: bigint) =>
              highlightText(
                text,
                streamTextMatch(
                  text,
                  row.kind === "tx" ? sendCodec : receiveCodec,
                  offset,
                  end,
                  activeMatch,
                  displayed,
                  row.itemIndexes,
                ),
              )
          : undefined;
      const unwrapped = mode !== "hex" && row.kind === "rx" && !wrapReceiveText;
      return (
        <div
          key={key}
          data-stream-row-key={key}
          data-stream-row-index={index}
          tabIndex={-1}
          data-offset={row.offset}
          data-stream-context-item={row.itemIndex}
          data-search-target={inMatch || undefined}
          data-location-target={
            (locatedItem !== undefined &&
              row.itemIndexes.includes(locatedItem)) ||
            undefined
          }
          data-direction={row.kind}
          data-outcome={row.kind === "tx" ? row.receipt?.outcome : undefined}
          data-continuation={row.continuation || undefined}
          data-continues={row.continues || undefined}
          className={`workbench-stream-row ${row.kind === "gap" ? "workbench-gap" : ""}`}
          data-theme-snapshot-block=""
        >
          <span className="workbench-offset sr-only">
            {labels.offset} {row.offset ?? "—"}
          </span>
          <span
            className={`workbench-direction ${row.kind === "tx" ? "text-primary" : replay ? "text-muted-foreground" : "text-foreground"}`}
          >
            {row.kind === "rx" &&
              !row.continuation &&
              (fixedPage ? (
                <span className="workbench-direction-glyph" aria-hidden="true">
                  {RECEIVE_DIRECTION_GLYPH}
                </span>
              ) : (
                <Download aria-hidden="true" />
              ))}
            {row.kind === "tx" && (
              <TxStreamReceipt
                receipt={row.receipt}
                byteStart={row.offset!}
                byteEnd={row.byteEnd!}
                labels={labels}
              />
            )}
            {row.kind === "rx" || row.kind === "tx" ? (
              <span className="sr-only">
                {row.kind === "rx" ? labels.terminal : labels.transmitSource}
              </span>
            ) : row.kind === "gap" ? (
              <>
                <TriangleAlert aria-hidden="true" />
                <span className="sr-only">{labels.gap}</span>
              </>
            ) : (
              <Info aria-hidden="true" />
            )}
          </span>
          {presentationLabels && !row.continues && (
            <StreamRowMetadata
              item={displayed[projected[row.displayIndex]!.itemIndex]!}
              labels={labels}
              txOutcome={row.kind === "tx" ? row.receipt?.outcome : undefined}
              replayLabel={replay ? presentationLabels.replay : undefined}
              missingTime={presentationLabels.missingTime}
              timeFormat={timeFormat}
              timePattern={timePattern}
              timeUnit={timeUnit}
              relativeTime={
                timeMode === "absolute"
                  ? undefined
                  : ((timeMode === "relative"
                      ? time?.relativeNs
                      : time?.intervalNs) ?? null)
              }
              direction={
                row.kind === "rx" || row.kind === "tx" ? row.kind : undefined
              }
              byteStart={
                row.offset === undefined
                  ? undefined
                  : (row.recordStart ?? row.offset)
              }
              byteEnd={row.byteEnd}
            />
          )}
          {showRecordNumbers && (
            <StreamRecordNumbers
              row={locations?.get(row.itemIndex)}
              labels={labels}
              onCopy={copyLocation}
            />
          )}
          <div
            className="workbench-stream-content"
            data-mode={mode}
            style={typographyStyle}
          >
            {row.kind === "tx" && !showTransmitEcho ? (
              <span className="inline-flex select-none items-center gap-1 font-sans text-xs text-muted-foreground">
                <EyeOff className="size-3" aria-hidden="true" />
                {labels.transmitHidden}
              </span>
            ) : row.emptyMessage ? (
              <span className="select-none text-xs text-muted-foreground">
                {labels.emptyMessage}
              </span>
            ) : row.longRecord ? (
              <LongStreamRecordView
                key={row.longRecord.key}
                revealRequest={hit ? activeMatch : locateRequest}
                initialOffset={
                  hit
                    ? BigInt(activeMatch.offset)
                    : locatedItem !== undefined &&
                        row.itemIndexes.includes(locatedItem)
                      ? locatedOffset
                      : undefined
                }
                record={row.longRecord}
                remembered={longRecordReading}
                labels={labels}
                mode={mode}
                encoding={row.kind === "tx" ? sendCodec : receiveCodec}
                hexFormat={hexFormat}
                hexSource={row.hexSource}
                highlight={
                  highlightEnabled || matchedText
                    ? {
                        track: highlightEnabled ? trackLongText : undefined,
                        render: matchedText ?? ((text) => highlightText(text)),
                      }
                    : undefined
                }
                receipt={row.kind === "tx" ? row.receipt : undefined}
              />
            ) : row.kind === "rx" || row.kind === "tx" ? (
              <>
                {mode !== "hex" &&
                row.kind === "rx" &&
                !highlightEnabled &&
                !matchedText ? (
                  <ReceiveText
                    text={row.text}
                    unwrapped={unwrapped}
                    stageEligible={
                      stageTail && index === visibleRows.length - 1
                    }
                    followAfterAppend={followAfterAppend}
                  />
                ) : (
                  <span
                    className={mode === "hex" ? "sr-only" : "workbench-payload"}
                    data-unwrapped={unwrapped || undefined}
                    tabIndex={unwrapped ? 0 : undefined}
                  >
                    {mode === "hex"
                      ? row.text
                      : matchedText
                        ? matchedText(
                            row.text,
                            BigInt(row.offset!),
                            BigInt(row.byteEnd!),
                          )
                        : highlightText(row.text)}
                  </span>
                )}
                {mode !== "text" && (
                  <span
                    className="workbench-payload"
                    dir="ltr"
                    data-hex-source={row.hexSource}
                    data-hex-byte-start={row.offset}
                    data-hex-byte-count={hexByteCount(row.hex ?? "")}
                    data-hex-grouped={hexFormat.columns !== "0" || undefined}
                    tabIndex={hexFormat.columns !== "0" ? 0 : undefined}
                  >
                    {formatStreamHex(row.hex ?? "", row.offset!, hexFormat)}
                  </span>
                )}
              </>
            ) : (
              <span className="workbench-payload">{row.text}</span>
            )}
          </div>
        </div>
      );
    };
    return rowWindow.windows.flatMap(({ from, to, before }) => [
      ...(before > 0
        ? [
            <div
              key={`space-${from}`}
              aria-hidden="true"
              className="workbench-stream-spacer"
              style={{ blockSize: before }}
            />,
          ]
        : []),
      ...visibleRows
        .slice(from, to)
        .map((row, index) => renderRow(row, from + index)),
    ]);
  }, [
    visibleRows,
    rowWindow.windows,
    rowKey,
    activeMatch,
    textSearch,
    locateRequest,
    longRecordReading,
    showRecordNumbers,
    locations,
    locatedItem,
    locatedOffset,
    copyLocation,
    labels,
    replay,
    fixedPage,
    stageTail,
    followAfterAppend,
    presentationLabels,
    times,
    displayed,
    projected,
    timeMode,
    timeFormat,
    timePattern,
    timeUnit,
    mode,
    typographyStyle,
    wrapReceiveText,
    showTransmitEcho,
    hexFormat,
    receiveCodec,
    sendCodec,
    highlightEnabled,
    highlightText,
    trackLongText,
  ]);
  const encodingControl = (
    <TextEncodingSelect
      value={encoding}
      label={labels.receiveEncoding}
      automatic={labels.encodingAuto}
      automaticValue={
        detectionFailed
          ? labels.encodingFallback
          : !detection || detection.reason === "pending"
            ? labels.encodingPending
            : `${labels.encodingAutoShort} · ${ENCODING_NAMES[receiveCodec]}`
      }
      hint={encoding === null ? labels.encodingGuessHelp : undefined}
      evidence={{
        failed: detectionFailed,
        detection,
        labels,
        sample: encodingMenuOpen ? encodingSample : "",
      }}
      onOpenChange={setEncodingMenuOpen}
      onChange={(value) => {
        setEncoding(value);
        onEncodingChange?.(value);
      }}
    />
  );
  const freezeControl = (
    <WorkbenchIconButton
      label={frozen ? labels.resume : labels.freeze}
      aria-pressed={Boolean(frozen)}
      disabled={readDenied}
      onKeyDown={guardControlActivation}
      onClick={() => {
        if (frozen) return resume();
        searching.current?.abort();
        found.current = undefined;
        setFreeze({ display: items, source: rawItems });
        setReviewed(null);
        setMatch(null);
      }}
    >
      {frozen ? <Play aria-hidden="true" /> : <Pause aria-hidden="true" />}
    </WorkbenchIconButton>
  );
  function renderReceiveToolbar() {
    if (terminalPage) return null;
    return (
      <div
        className="workbench-toolbar workbench-receive-toolbar"
        data-surface="transparent"
      >
        <h2 className="sr-only">{labels.terminal}</h2>
        <ToggleGroup
          type="single"
          value={showMapped ? "mapped" : showAnsi ? "" : mode}
          aria-label={labels.terminal}
          onValueChange={(value) => {
            if (value === "mapped") {
              setUnmappedRules(undefined);
              setShowAnsi(false);
              setSearchOpen(false);
            } else if (value === "text" || value === "hex") {
              selectOriginalMode(value);
            }
          }}
        >
          {(["text", "hex"] as const).map((value) => (
            <ToggleGroupItem key={value} value={value}>
              {labels[value]}
            </ToggleGroupItem>
          ))}
          {mappedReceive && !error && (
            <ToggleGroupItem
              value="mapped"
              aria-label={mappedReceive.label}
              title={mappedReceive.label}
            >
              <span className="workbench-receive-mapping-label">
                {mappedReceive.label}
              </span>
              <Replace
                className="workbench-receive-mapping-icon"
                aria-hidden="true"
              />
            </ToggleGroupItem>
          )}
        </ToggleGroup>
        {encodingControl}{" "}
        <div className="workbench-receive-actions">
          {toolbarStatus}
          {panelHandle}
          <StreamLocationPopover
            labels={labels}
            showNumbers={showRecordNumbers}
            frozen={!!frozen && !fixedPage}
            onShowNumbers={setShowRecordNumbers}
            onOpenChange={(open) => {
              setLocationOpen(open);
              if (open) {
                setUnmappedRules(receiveRules);
                setShowAnsi(false);
              }
            }}
            onLocate={locateRecord}
            onCopy={copyLocation}
            bookmarks={currentBookmarks}
            onRemoveBookmark={(reference) =>
              changeBookmarks(
                currentBookmarks.filter(
                  (bookmark) => bookmark.reference !== reference,
                ),
              )
            }
          />
          <WorkbenchIconButton
            ref={searchTrigger}
            onKeyDown={guardControlActivation}
            label={labels.search}
            aria-keyshortcuts={
              searchShortcut ? ariaShortcut(searchShortcut) : undefined
            }
            tooltip={
              searchShortcut
                ? labels.search + " · " + formatShortcut(searchShortcut)
                : undefined
            }
            disabled={readDenied}
            aria-expanded={rawSearchOpen}
            aria-controls={`${id}-search`}
            onClick={() => showSearch(showMapped || !searchOpen)}
          >
            <Search aria-hidden="true" />
          </WorkbenchIconButton>
          {freezeControl}
          {onOpenCapture && (
            <WorkbenchIconButton
              label={labels.capture}
              aria-pressed={captureActive}
              onClick={(event) => onOpenCapture(event.currentTarget)}
            >
              <Circle aria-hidden="true" />
            </WorkbenchIconButton>
          )}
          {onOpenActivity && (
            <WorkbenchIconButton
              label={labels.activity}
              onClick={onOpenActivity}
            >
              <FileText aria-hidden="true" />
            </WorkbenchIconButton>
          )}
          {showHexTools && (
            <StreamCopyPopover
              readSelection={readHexSelection}
              readSample={(selection) => readCopySample(selection, true)}
              receiveEncoding={receiveCodec}
              sendEncoding={sendCodec}
              labels={labels}
            />
          )}
          {showHexTools && onChartSelection ? (
            <WorkbenchIconButton
              label={labels.chartReceiveSelection}
              {...chartSelection.triggerProps}
              onClick={(event) => {
                const selection = chartSelection.consume();
                const sources = chartSourceItems ?? items;
                const retained =
                  selection && retainedChartSelection(sources, selection.range);
                if (selection && retained?.hex === selection.hex)
                  onChartSelection(selection, event.currentTarget);
                else
                  notifyMessage(
                    "info",
                    selection
                      ? labels.chartReceiveUnavailable
                      : labels.chartReceiveSelectionHint,
                  );
              }}
            >
              <ChartLine aria-hidden="true" />
            </WorkbenchIconButton>
          ) : null}
          {showHexTools && (
            <Popover
              onOpenChange={(open) => {
                if (!open) {
                  setNumberSample(undefined);
                  return;
                }
                const selected = numberSelection.consume();
                setNumberSample(
                  selected
                    ? streamNumberSample(
                        visibleLongRecordPages(visibleRows, viewport.current),
                        selected,
                      )
                    : undefined,
                );
              }}
            >
              <PopoverTrigger asChild>
                <WorkbenchIconButton
                  label={labels.inspectNumber}
                  {...numberSelection.triggerProps}
                >
                  <Binary aria-hidden="true" />
                </WorkbenchIconButton>
              </PopoverTrigger>
              <PopoverContent
                align="end"
                className="workbench-display-options w-80"
                aria-label={labels.inspectNumber}
              >
                <PopoverTitle>{labels.inspectNumber}</PopoverTitle>
                {numberSample ? (
                  <StreamNumberInspector
                    sample={numberSample}
                    labels={labels}
                  />
                ) : (
                  <p className="text-muted-foreground text-xs">
                    {labels.numberSelection}
                  </p>
                )}
              </PopoverContent>
            </Popover>
          )}
          <Popover
            open={displayOpen}
            onOpenChange={(open) => {
              setDisplayOpen(open);
              if (!open) return;
              changedHexFormat.current = false;
              previousHexSelection.current = displaySelection.consume();
            }}
          >
            <PopoverTrigger asChild>
              <WorkbenchIconButton
                ref={displayTrigger}
                onKeyDown={guardControlActivation}
                label={displayLabels?.displayOptions ?? labels.encodingHelp}
                {...displaySelection.triggerProps}
              >
                <Settings2 aria-hidden="true" />
              </WorkbenchIconButton>
            </PopoverTrigger>
            <PopoverContent
              align="end"
              className="workbench-display-options"
              aria-label={displayLabels?.displayOptions ?? labels.encodingHelp}
              onKeyDownCapture={guardControlActivation}
              onCloseAutoFocus={(event) => {
                if (openingHighlights.current) {
                  event.preventDefault();
                  openingHighlights.current = false;
                }
                const saved = previousHexSelection.current;
                previousHexSelection.current = undefined;
                if (saved && changedHexFormat.current)
                  queueMicrotask(() =>
                    restoreStreamHexSelection(
                      viewport.current,
                      saved,
                      hexFormat,
                    ),
                  );
              }}
            >
              <div className="flex flex-wrap items-center justify-between gap-1">
                <PopoverTitle>
                  {displayLabels?.displayOptions ?? labels.encodingHelp}
                </PopoverTitle>
                <Button
                  size="sm"
                  variant="outline"
                  aria-haspopup="dialog"
                  onClick={() => {
                    openingHighlights.current = true;
                    setDisplayOpen(false);
                    setHighlightEditorOpen(true);
                  }}
                >
                  {labels.highlightRules}
                </Button>
              </div>
              <div className="workbench-display-modes">
                <Toggle
                  size="sm"
                  variant="outline"
                  pressed={showSplit}
                  onPressedChange={(pressed) => {
                    setUnmappedRules(receiveRules);
                    setShowAnsi(false);
                    setSplit(pressed);
                  }}
                >
                  {showSplit && <Check aria-hidden="true" />}
                  {labels.split}
                </Toggle>
                <Toggle
                  size="sm"
                  variant="outline"
                  pressed={showAnsi}
                  onPressedChange={(pressed) => {
                    setUnmappedRules(receiveRules);
                    setShowAnsi(pressed);
                    if (pressed) {
                      setSearchOpen(false);
                      searching.current?.abort();
                      setMatch(null);
                    }
                  }}
                >
                  {showAnsi && <Check aria-hidden="true" />}
                  {labels.ansiScreen}
                </Toggle>
              </div>
              {receiveIdleMs !== undefined && onReceiveIdleMsChange && (
                <div className="grid gap-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                    <label htmlFor={id + "-receive-idle"}>
                      {labels.receiveIdleGap}
                    </label>
                    <Select
                      value={String(receiveIdleMs)}
                      onValueChange={(value) => {
                        const threshold = RECEIVE_IDLE_MS.find(
                          (option) => String(option) === value,
                        );
                        if (threshold !== undefined)
                          onReceiveIdleMsChange(threshold);
                      }}
                    >
                      <SelectTrigger
                        size="sm"
                        id={id + "-receive-idle"}
                        aria-describedby={id + "-receive-idle-help"}
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {RECEIVE_IDLE_MS.map((threshold) => (
                          <SelectItem key={threshold} value={String(threshold)}>
                            {threshold} ms
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <p
                    id={id + "-receive-idle-help"}
                    className="text-xs text-muted-foreground"
                  >
                    {labels.receiveIdleHelp}
                  </p>
                </div>
              )}
              {showAnsi && (
                <label className="flex items-center justify-between gap-3 text-sm">
                  {labels.ansiConvertLf}
                  <Switch
                    checked={ansiConvertEol}
                    onCheckedChange={setAnsiConvertEol}
                  />
                </label>
              )}
              {mode !== "hex" && (
                <label className="flex items-center justify-between gap-3 text-sm">
                  {labels.wrapReceiveText}
                  <Switch
                    checked={wrapReceiveText}
                    onCheckedChange={setWrapReceiveText}
                  />
                </label>
              )}
              <label className="flex items-center justify-between gap-3 text-sm">
                {labels.showTransmitEcho}
                <Switch
                  checked={showTransmitEcho}
                  onCheckedChange={setShowTransmitEcho}
                />
              </label>
              {showHexTools && (
                <>
                  <label className="flex flex-wrap items-center justify-between gap-2 text-sm">
                    {labels.hexColumns}
                    <Select
                      value={hexFormat.columns}
                      onValueChange={(value) => {
                        const columns = HEX_COLUMNS.find(
                          (option) => option === value,
                        );
                        if (columns) updateHexFormat({ columns });
                      }}
                    >
                      <SelectTrigger
                        size="sm"
                        aria-label={labels.hexColumns}
                        aria-describedby={
                          hexFormat.offsets || hexFormat.ascii
                            ? id + "-hex-fit"
                            : undefined
                        }
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {HEX_COLUMNS.map((columns) => (
                          <SelectItem
                            key={columns}
                            value={columns}
                            disabled={
                              columns === "0" &&
                              (hexFormat.offsets || hexFormat.ascii)
                            }
                          >
                            {columns === "0"
                              ? labels.automaticColumns
                              : columns}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </label>
                  {(hexFormat.offsets || hexFormat.ascii) && (
                    <p
                      className="text-xs text-muted-foreground"
                      id={id + "-hex-fit"}
                    >
                      {labels.hexFitHint}
                    </p>
                  )}
                  <label className="flex flex-wrap items-center justify-between gap-2 text-sm">
                    {labels.hexGroup}
                    <Select
                      value={hexFormat.group}
                      onValueChange={(value) => {
                        const group = HEX_GROUPS.find(
                          (option) => option === value,
                        );
                        if (group) updateHexFormat({ group });
                      }}
                    >
                      <SelectTrigger size="sm" aria-label={labels.hexGroup}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {HEX_GROUPS.map((group) => (
                          <SelectItem key={group} value={group}>
                            {group}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </label>
                  <label className="flex items-center justify-between gap-3 text-sm">
                    {labels.hexLowerCase}
                    <Switch
                      checked={hexFormat.lowerCase}
                      onCheckedChange={(lowerCase) =>
                        updateHexFormat({ lowerCase })
                      }
                    />
                  </label>
                  <label className="flex items-center justify-between gap-3 text-sm">
                    {labels.hexAddresses}
                    <Switch
                      checked={hexFormat.offsets}
                      onCheckedChange={(offsets) =>
                        updateHexFormat({ offsets })
                      }
                    />
                  </label>
                  <label className="flex items-center justify-between gap-3 text-sm">
                    {labels.hexAscii}
                    <Switch
                      checked={hexFormat.ascii}
                      onCheckedChange={(ascii) => updateHexFormat({ ascii })}
                    />
                  </label>
                </>
              )}
              {presentationLabels && (
                <div className="workbench-time-options grid gap-2 text-sm">
                  <fieldset className="workbench-choice">
                    <legend className="sr-only">
                      {presentationLabels.timeMode}
                    </legend>
                    {(["absolute", "relative", "interval"] as const).map(
                      (value) => (
                        <label key={value}>
                          <input
                            type="radio"
                            name={`${id}-time`}
                            checked={timeMode === value}
                            onChange={() => setTimeMode(value)}
                          />
                          {presentationLabels[`${value}Time`]}
                        </label>
                      ),
                    )}
                  </fieldset>
                  {timeMode === "absolute" && (
                    <label className="flex flex-wrap items-center justify-between gap-2">
                      {presentationLabels.timeFormat}
                      <Select
                        value={timeFormat}
                        onValueChange={(value) => {
                          const format = timeFormats.find(
                            (option) => option === value,
                          );
                          if (format) setTimeFormat(format);
                        }}
                      >
                        <SelectTrigger
                          size="sm"
                          aria-label={presentationLabels.timeFormat}
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {timeFormats.map((format) => (
                            <SelectItem key={format} value={format}>
                              {presentationLabels[format]}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </label>
                  )}
                  {customFormat && (
                    <div className="grid gap-1">
                      <label htmlFor={id + "-pattern"}>
                        {presentationLabels.timePattern}
                      </label>
                      <Input
                        id={id + "-pattern"}
                        value={patternText}
                        spellCheck={false}
                        autoComplete="off"
                        className="font-mono"
                        aria-invalid={!timePattern}
                        aria-describedby={
                          timePattern
                            ? id + "-pattern-help"
                            : id + "-pattern-error " + id + "-pattern-help"
                        }
                        onChange={(event) => setPatternText(event.target.value)}
                      />
                      <p
                        className="text-xs text-muted-foreground"
                        id={id + "-pattern-help"}
                      >
                        {presentationLabels.timePatternHelp}
                      </p>
                      {!timePattern && (
                        <p
                          role="status"
                          ref={patternError}
                          id={id + "-pattern-error"}
                          className="text-xs text-destructive"
                        >
                          {presentationLabels.invalidTimePattern}
                          {patternText.length > MAX_TIME_PATTERN_LENGTH &&
                            " (" +
                              patternText.length +
                              "/" +
                              MAX_TIME_PATTERN_LENGTH +
                              ")"}
                        </p>
                      )}
                    </div>
                  )}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span id={id + "-time-unit"}>
                      {timeMode === "absolute"
                        ? presentationLabels.timePrecision
                        : presentationLabels.durationUnit}
                    </span>
                    <fieldset
                      className="workbench-choice"
                      aria-labelledby={id + "-time-unit"}
                      aria-describedby={
                        timeMode === "absolute" ? id + "-time-help" : undefined
                      }
                    >
                      {timeUnits.map((unit) => (
                        <label key={unit}>
                          <input
                            type="radio"
                            name={id + "-unit"}
                            checked={unit === timeUnit}
                            onChange={() =>
                              timeMode === "absolute"
                                ? setWallUnit(unit)
                                : setDurationUnit(unit)
                            }
                          />
                          {unit}
                        </label>
                      ))}
                    </fieldset>
                  </div>
                  {timeMode === "absolute" && (
                    <p
                      id={id + "-time-help"}
                      className="text-xs text-muted-foreground"
                    >
                      {presentationLabels.timePrecisionHelp}
                    </p>
                  )}
                </div>
              )}
              <p className="text-muted-foreground text-xs">
                {labels.encodingHelp} · {ENCODING_NAMES[receiveCodec]}
              </p>
              {onHistoryLimitsChange && (
                <ReceiveHistoryControls
                  usage={historyUsage}
                  otherUsage={displayOpen ? otherHistoryUsage?.() : undefined}
                  value={historyLimits ?? DEFAULT_RECEIVE_HISTORY}
                  onChange={onHistoryLimitsChange}
                  labels={labels}
                />
              )}
            </PopoverContent>
          </Popover>
          <StreamHighlightEditor
            open={highlightEditorOpen}
            onOpenChange={setHighlightEditorOpen}
            restoreFocus={() => displayTrigger.current?.focus()}
            rules={highlightRules}
            onRulesChange={setHighlightRules}
            invalid={highlights?.invalid}
            failed={highlights?.failed}
            limited={highlightLimited}
            labels={labels}
          />
          {onClearView && (
            <WorkbenchIconButton
              label={displayLabels?.clearView ?? labels.terminal}
              disabled={!items.length}
              onKeyDown={guardControlActivation}
              onClick={() => {
                resumeAndFocus();
                onClearView();
              }}
            >
              <Eraser aria-hidden="true" />
            </WorkbenchIconButton>
          )}
        </div>
      </div>
    );
  }
  const totalsBar = (terminalStatus?: ReactNode) => (
    <div className="workbench-stream-totals" aria-live="off">
      <div className="workbench-stream-status">
        {terminalStatus}
        {frozen && <span>{labels.displayPaused}</span>}
        {frozen && pendingCount > 0 && (
          <span className="workbench-pending-count">
            {labels.pendingUpdates.replace(
              "{count}",
              pendingCount.toLocaleString(),
            )}
          </span>
        )}
        {reviewed && !frozen && (
          <Button
            variant="outline"
            size="sm"
            onClick={resumeAndFocus}
            onKeyDown={guardControlActivation}
            aria-label={labels.returnToLatest}
            title={labels.returnToLatest}
            className="workbench-follow-latest"
          >
            {pendingCount > 0
              ? labels.newUpdates.replace(
                  "{count}",
                  pendingCount.toLocaleString(),
                )
              : labels.returnToLatest}
            <ArrowDown aria-hidden="true" />
          </Button>
        )}
        {(trimmed || sourceTrimmed) && (
          <span
            className="workbench-stream-retention"
            role="status"
            aria-description={
              trimmed ? labels.historyHint : labels.sourceTrimmedHint
            }
            title={trimmed ? labels.historyHint : labels.sourceTrimmedHint}
          >
            {trimmed ? labels.historyTrimmed : labels.sourceTrimmed}
          </span>
        )}
      </div>
      {onInspectMetrics && (
        <WorkbenchIconButton
          className="workbench-stream-metrics"
          label={labels.metrics}
          aria-haspopup="dialog"
          onClick={(event) => onInspectMetrics(event.currentTarget)}
        >
          <Gauge aria-hidden="true" />
        </WorkbenchIconButton>
      )}
      <span role="group" aria-label={labels.displayedTxBytes}>
        <ArrowUp aria-hidden="true" />
        {formatByteSize(totals.tx)}
      </span>
      <span role="group" aria-label={labels.displayedRxBytes}>
        <ArrowDown aria-hidden="true" />
        {formatByteSize(totals.rx)}
      </span>
    </div>
  );
  return (
    <section
      aria-label={labels.terminal}
      className="workbench-stream"
      ref={receivePanel}
      data-panel-id="terminal"
      aria-keyshortcuts={showAnsi ? receiveShortcut : undefined}
      tabIndex={showAnsi ? -1 : undefined}
    >
      {renderReceiveToolbar()}
      {detectionFailed && !encodingMenuOpen && (
        <WorkbenchNotice noticeKey="receive-encoding-detection" level="error">
          <span role="alert">{labels.encodingLoadFailed}</span>
        </WorkbenchNotice>
      )}
      {!visibleChartSelection &&
      chartRevealResult &&
      chartRevealResult.request === chartReveal &&
      chartRevealResult.unavailable ? (
        <WorkbenchNotice noticeKey="chart-receive-unavailable" level="info">
          <span role="status">{labels.chartReceiveUnavailable}</span>
        </WorkbenchNotice>
      ) : null}
      {rawSearchOpen && (
        <form
          id={`${id}-search`}
          className="workbench-toolbar workbench-stream-search"
          data-surface="popover"
          onKeyDownCapture={guardControlActivation}
          onKeyDown={(event) => {
            if (
              event.key === "Escape" &&
              isInitialShortcutPress(event.nativeEvent) &&
              event.target instanceof Node &&
              event.currentTarget.contains(event.target)
            ) {
              event.preventDefault();
              setSearchOpen(false);
              searchTrigger.current?.focus();
            }
          }}
          onSubmit={(event) => {
            event.preventDefault();
            if (!composing && query && matchVisibility !== "hide") void find();
          }}
        >
          <Input
            ref={searchInput}
            onFocus={({ currentTarget }) => {
              // WebKitGTK 选中已有查询时，Orca 可能只读出选区。
              if (currentTarget.value && currentTarget.ownerDocument.hasFocus())
                void announceAccessibility(labels.search).catch(() => {});
            }}
            onKeyDown={(event) => {
              if (composing) return;
              const direction = searchEnterStep(event);
              if (direction && query && matchVisibility !== "hide")
                void find(direction);
            }}
            aria-label={labels.search}
            aria-invalid={invalidQuery || undefined}
            aria-describedby={invalidQuery ? id + "-search-status" : undefined}
            placeholder={labels.search}
            {...queryInput}
            className="workbench-search"
          />
          <fieldset className="workbench-choice">
            <legend className="sr-only">{labels.searchMode}</legend>
            {(["text", "hex"] as const).map((value) => (
              <label key={value}>
                <input
                  type="radio"
                  name={`${id}-search`}
                  checked={queryMode === value}
                  aria-label={`${labels[value]} ${labels.search}`}
                  onChange={() => {
                    setQueryMode(value);
                    setMatch(null);
                  }}
                />
                {labels[value]}
              </label>
            ))}
          </fieldset>
          <div className="workbench-toolbar shrink-0">
            <WorkbenchIconButton
              aria-pressed={caseSensitive}
              label={labels.searchCase}
              disabled={!textSearch}
              variant={caseSensitive ? "secondary" : "ghost"}
              onClick={() => setCaseSensitive((value) => !value)}
            >
              <CaseSensitive aria-hidden="true" />
            </WorkbenchIconButton>
            <WorkbenchIconButton
              aria-pressed={wholeWord}
              label={labels.searchWord}
              disabled={!textSearch}
              variant={wholeWord ? "secondary" : "ghost"}
              onClick={() => setWholeWord((value) => !value)}
            >
              <WholeWord aria-hidden="true" />
            </WorkbenchIconButton>
            <WorkbenchIconButton
              aria-pressed={regex}
              label={labels.searchRegex}
              disabled={!textSearch}
              variant={regex ? "secondary" : "ghost"}
              onClick={() => setRegex((value) => !value)}
            >
              <Regex aria-hidden="true" />
            </WorkbenchIconButton>
          </div>
          <span
            id={id + "-search-status"}
            role="status"
            className={currentSearch ? undefined : "sr-only"}
          >
            {currentSearch &&
              (currentSearch.error ? (
                searchMessage
              ) : currentSearch.partial ? (
                labels.searchPartial
              ) : match && matchVisibility === "hide" ? (
                labels.searchHiddenCount.replace("{count}", String(searchCount))
              ) : activeMatch ? (
                <>
                  {searchIndex + 1}/{searchCount}{" "}
                  {activeMatch.span?.direction.toUpperCase()}{" "}
                  <span title={labels.offset}>
                    <span className="sr-only">
                      {labels.offset} {activeMatch.offset}
                    </span>
                    <span aria-hidden="true">@{activeMatch.offset}</span>
                  </span>
                  {hiddenTransmitHit && (
                    <span className="sr-only"> {labels.transmitHidden}</span>
                  )}
                </>
              ) : (
                labels.noMatches
              ))}
          </span>
          {/* 收发命中交替时保持上一处、下一处按钮的位置。 */}
          {!showTransmitEcho && (
            <WorkbenchIconButton
              label={labels.showTransmitEcho}
              variant={hiddenTransmitHit ? "secondary" : "ghost"}
              onClick={() => {
                setShowTransmitEcho(true);
                searchInput.current?.focus({ preventScroll: true });
              }}
            >
              <Eye aria-hidden="true" />
            </WorkbenchIconButton>
          )}
          <div className="workbench-toolbar shrink-0">
            <WorkbenchIconButton
              label={labels.searchPrevious}
              aria-keyshortcuts="Shift+Enter"
              disabled={!query || matchVisibility === "hide"}
              onClick={() => void find(-1)}
            >
              <ArrowUp aria-hidden="true" />
            </WorkbenchIconButton>
            <WorkbenchIconButton
              label={labels.find}
              aria-keyshortcuts="Enter"
              disabled={!query || matchVisibility === "hide"}
              onClick={() => void find(1)}
            >
              <ArrowDown aria-hidden="true" />
            </WorkbenchIconButton>
            <WorkbenchIconButton
              label={labels.searchClose}
              onClick={() => {
                setSearchOpen(false);
                searchTrigger.current?.focus();
              }}
            >
              <X aria-hidden="true" />
            </WorkbenchIconButton>
            <StreamFilterControls
              labels={labels}
              direction={searchDirection}
              visibility={matchVisibility}
              hasQuery={!!query}
              onDirection={setSearchDirection}
              onVisibility={setMatchVisibility}
            />
          </div>
        </form>
      )}
      <div
        className={
          terminalPage
            ? "contents"
            : "workbench-receive-frame app-reading-surface"
        }
      >
        {!terminalPage && <WindowReadingFrost />}
        {visibleChartSelection && (
          <output
            aria-label={labels.chartReceiveBytes}
            className="workbench-stream-chart-preview"
            data-surface="popover"
          >
            <span>
              {labels.offset} [
              {String(visibleChartSelection.range.start.offset)},{" "}
              {String(visibleChartSelection.range.end.offset)})
            </span>
            <code ref={chartHexFallback} className="wrap-anywhere select-all">
              {visibleChartSelection.hex}
            </code>
          </output>
        )}
        {showAnsi && (
          <Suspense
            fallback={
              <p role="status" className="workbench-ansi-view">
                {labels.ansiScreenLoading}
              </p>
            }
          >
            <AnsiScreen
              key={terminalPage ? "page" : "inline"}
              pageFooter={terminalPage ? totalsBar : undefined}
              pageTools={
                terminalPage ? (
                  <>
                    <h2 className="sr-only">{labels.terminal}</h2>
                    {encodingControl}
                    <WorkbenchIconButton
                      label={labels.ansiConvertLf}
                      aria-pressed={ansiConvertEol}
                      onKeyDown={guardControlActivation}
                      onClick={() => setAnsiConvertEol(!ansiConvertEol)}
                    >
                      <WrapText aria-hidden="true" />
                    </WorkbenchIconButton>
                    {freezeControl}
                  </>
                ) : undefined
              }
              items={displayed}
              sourceItems={mappedSource}
              encoding={receiveCodec}
              sendEncoding={sendCodec}
              allowTerminalLinks={allowTerminalLinks}
              keyboard={frozen ? undefined : keyboard}
              convertEol={ansiConvertEol}
              typography={terminalSettings?.typography}
              scrollback={
                settings?.settings.ansiScrollbackLines ??
                DEFAULT_ANSI_SCROLLBACK_LINES
              }
              onScrollbackChange={
                settings
                  ? (ansiScrollbackLines) =>
                      settings.update({ ansiScrollbackLines })
                  : undefined
              }
              rawTrimmed={trimmed}
              labels={labels}
            />
          </Suspense>
        )}
        <StreamContextMenu
          viewport={viewport}
          labels={labels}
          receiveEncoding={receiveCodec}
          sendEncoding={sendCodec}
          sender={replay || error || showMapped ? undefined : contextSender}
          annotations={replay || error || showMapped ? undefined : annotations}
          onLocateAnnotation={(seq, reference) => {
            if (!annotations) return false;
            const match = findStreamLocation(recordLocations(), "event", seq);
            if (match.kind !== "found" || !match.event) return false;
            const { locator } = match.event;
            const { target, instanceEpoch } = annotations;
            if (
              locator[0] !== target.hostId ||
              locator[1] !== instanceEpoch ||
              locator[2] !== target.id ||
              locator[3] !== target.sessionEpoch
            )
              return false;
            if (reference)
              return streamLocationReference(locator) === reference;
            return locateRecord("event", seq).kind === "found";
          }}
          sourceAvailable={!error && !showMapped}
          read={readContext}
          retained={readCopySample}
          readMessage={(event) =>
            readWholeMessage(locationSource ?? displayed, event)
          }
          onBookmark={bookmark}
          onSplit={splitAt}
        >
          <div
            hidden={showAnsi}
            role="log"
            aria-keyshortcuts={showAnsi ? undefined : receiveShortcut}
            aria-label={labels.terminal}
            aria-description={
              !showMapped ? labels.receiveNavigation : undefined
            }
            aria-live="off"
            tabIndex={0}
            ref={viewport}
            className="workbench-stream-log app-scroll-region"
            onCopy={(event) => {
              if (
                event.defaultPrevented ||
                !event.clipboardData ||
                showAnsi ||
                error ||
                showMapped
              )
                return;
              const root = event.currentTarget;
              const selection = root.ownerDocument.getSelection();
              const text = selectedPayloadText(root, selection);
              if (!text?.endsWith("\n") || text === selection?.toString())
                return;
              event.clipboardData.setData("text/plain", text);
              event.preventDefault();
            }}
            style={
              hexFont
                ? ({ "--workbench-hex-font": hexFont } as CSSProperties)
                : undefined
            }
            data-surface="transparent"
            data-following={following}
            data-fixed-page={fixedPage || undefined}
            data-stream-windowed={rowWindow.enabled || undefined}
            onFocus={(event) => enterLogBackward(event, lastLogTop.current)}
            data-locating={locatedItem !== undefined || undefined}
            onWheel={(event) => {
              if (event.ctrlKey || event.deltaY === 0) return;
              const element = event.currentTarget;
              // 被动滚轮事件可能在合成线程已经滚到顶后才到达 JS。
              if (
                event.deltaY < 0 &&
                element.scrollHeight > element.clientHeight
              ) {
                scrollIntent.current = {
                  top: element.scrollTop,
                  direction: "up",
                };
                reviewHistory();
              } else if (event.deltaY > 0) {
                scrollIntent.current = {
                  top: element.scrollTop,
                  direction: "down",
                };
                if (!frozen && atStreamEnd(element)) setReviewed(null);
              }
            }}
            onKeyDown={(event) => {
              if (event.defaultPrevented) return;
              const element = event.currentTarget;
              const target = event.target;
              navigateRecord(event);
              if (event.defaultPrevented) return;
              const verticalPayloadKey =
                target instanceof HTMLElement &&
                target.matches(
                  'span[data-unwrapped="true"], span[data-hex-grouped="true"]',
                ) &&
                ["ArrowUp", "ArrowDown", "PageUp", "PageDown", " "].includes(
                  event.key,
                ) &&
                target.scrollHeight <= target.clientHeight;
              if (target !== element && !verticalPayloadKey) return;
              // 分栏行在进入视口时才得到真实高度，原生平滑滚动可能停在首行之后。
              if (event.key === "Home" || event.key === "End") {
                event.preventDefault();
                const position = event.key === "Home" ? 0 : "end";
                if (fixedPage) fixedPageScroll.current.position = position;
                element.scrollTop =
                  position === "end" ? element.scrollHeight : position;
                if (rowWindow.enabled || fixedPage) rowWindow.sync(element);
              }
              if (
                ["ArrowUp", "PageUp", "Home"].includes(event.key) ||
                (event.key === " " && event.shiftKey)
              ) {
                if (element.scrollHeight > element.clientHeight) {
                  scrollIntent.current = {
                    top: element.scrollTop,
                    direction: "up",
                  };
                  reviewHistory();
                }
              } else if (
                ["ArrowDown", "PageDown", "End", " "].includes(event.key)
              ) {
                scrollIntent.current = {
                  top: element.scrollTop,
                  direction: "down",
                };
                if (!frozen && (event.key === "End" || atStreamEnd(element)))
                  setReviewed(null);
              }
            }}
            onPointerDown={(event) => {
              scrollIntent.current = {
                top: event.currentTarget.scrollTop,
                direction: "drag",
                review: reviewHistory,
              };
            }}
            onTouchStart={(event) => {
              touchY.current = event.touches[0]?.clientY ?? null;
            }}
            onTouchMove={(event) => {
              const y = event.touches[0]?.clientY;
              if (
                y !== undefined &&
                touchY.current !== null &&
                y !== touchY.current
              ) {
                const element = event.currentTarget;
                const direction = y > touchY.current ? "up" : "down";
                scrollIntent.current = { top: element.scrollTop, direction };
                if (
                  direction === "up" &&
                  element.scrollHeight > element.clientHeight
                )
                  reviewHistory();
                else if (
                  direction === "down" &&
                  !frozen &&
                  atStreamEnd(element)
                )
                  setReviewed(null);
              }
              touchY.current = y ?? null;
            }}
            onScroll={(event) => {
              const element = event.currentTarget;
              lastLogTop.current = element.scrollTop;
              if (fixedPageHasRows && !fixedPageScroll.current.restoring)
                fixedPageScroll.current.position = element.scrollTop;
              rowWindow.sync(element);
              const upward = movedUp(element, scrollIntent.current);
              const downward =
                scrollIntent.current !== null &&
                scrollIntent.current.direction !== "up" &&
                element.scrollTop > scrollIntent.current.top + 0.5;
              if (scrollIntent.current)
                scrollIntent.current.top = element.scrollTop;
              if (frozen) return;
              // 只让向下到底的用户手势恢复跟随，裁剪或晚排版产生的滚动保留历史状态。
              if (upward) reviewHistory();
              else if (downward && atStreamEnd(element)) setReviewed(null);
            }}
            onScrollEnd={() => {
              if (scrollIntent.current?.direction !== "drag")
                scrollIntent.current = null;
            }}
          >
            <div ref={content}>
              {mappedProjection ? (
                <MappedReceiveView
                  projection={mappedProjection}
                  style={typographyStyle}
                  onReveal={revealMappedSource}
                />
              ) : (
                <>
                  {renderedRows}
                  {rowWindow.after > 0 && (
                    <div
                      aria-hidden="true"
                      className="workbench-stream-spacer"
                      style={{ blockSize: rowWindow.after }}
                    />
                  )}
                </>
              )}
            </div>
          </div>
        </StreamContextMenu>
        {!terminalPage && totalsBar()}
      </div>
      <WorkbenchNotice
        inline={readDenied && readDenialInline}
        noticeKey={`stream:${streamCode}:${error?.message ?? ""}:${streamHelp}`}
        log={{
          module: "display",
          level: "error",
          message: streamError,
          code: streamCode,
        }}
      >
        {error && (
          <div className="workbench-stream-error" role="alert">
            <p>{streamError}</p>
            <p className="flex items-start justify-between gap-2">
              <span className="min-w-0">{streamHelp}</span>
              <NotificationDetails label={labels.errorDetails}>
                {error.message}
              </NotificationDetails>
            </p>
          </div>
        )}
      </WorkbenchNotice>
    </section>
  );
}

function streamItemIdentity(item: StreamItem): string {
  return item.kind === "source"
    ? JSON.stringify([
        item.event.hostId,
        item.event.instanceEpoch,
        item.event.sessionId,
        item.event.sessionEpoch,
        item.event.eventSeq,
      ])
    : JSON.stringify(item.gap);
}

function TxStreamReceipt({
  receipt,
  byteStart,
  byteEnd,
  labels,
}: {
  receipt?: TxReceipt;
  byteStart: string;
  byteEnd: string;
  labels: WorkbenchLabels;
}) {
  const status = receipt
    ? workbenchStatus(receipt.outcome, labels)
    : labels.awaitingReceipt;
  const description = `${status} · [${byteStart}, ${byteEnd})`;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <WorkbenchIconButton
          label={labels.receipt}
          tooltip={`${labels.receipt} · ${description}`}
          aria-description={description}
          onKeyDown={guardControlActivation}
          className="workbench-direction-button"
        >
          <Upload aria-hidden="true" />
        </WorkbenchIconButton>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="workbench-detail-popover"
        aria-label={labels.receipt}
      >
        <PopoverTitle>{labels.receipt}</PopoverTitle>
        <p>{status}</p>
        {receipt ? (
          <TxReceiptFacts receipt={receipt} labels={labels} />
        ) : (
          <p>
            {labels.requestedBytes}: [{byteStart}, {byteEnd})
          </p>
        )}
      </PopoverContent>
    </Popover>
  );
}
