import type { StreamHighlightRule } from "./stream-highlight";
import type {
  CaptureRecord,
  ReplayArchiveRange,
  ReplayControlParams,
  ReplayReadResult,
  ReplaySearchHit,
  TextEncoding,
  SessionSnapshot,
  TerminalSettings,
} from "@serial-workbench/contracts";
import { ContractValidationError } from "@serial-workbench/contracts";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useEffectEvent,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  BookOpen,
  ChartLine,
  ChevronLeft,
  ChevronRight,
  GitCompareArrows,
  CornerDownRight,
  Gauge,
  Info,
  List,
  Pause,
  Play,
  StepForward,
} from "lucide-react";
import { ToolbarStatus } from "@/components/toolbar-status";
import { matchesShortcut } from "@/commands/shortcuts";
import { guardControlActivation } from "@/commands/guard-action-enter";
import { pasteSeparatedLines } from "./single-line-paste";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import { nativeErrorCode } from "@/lib/native-error";
import { parseU64 } from "@/lib/u64";
import type { HostActionCheckInput } from "@/providers/host-context";
import type {
  ComparisonSide,
  ReplayComparisonSample,
} from "./session-comparison-model";
import { captureRecordItems } from "./capture-record-items";
import { CaptureProvenance } from "./capture-provenance";
import type {
  ProtocolLearningAccess,
  ReplayProtocolLearningAccess,
} from "./protocol-learning-model";
import { replaySourceUnavailable } from "./replay-source-unavailable";
import { StreamView } from "./stream-view";
import { CaptureRedactedRecords } from "./capture-redacted-records";
import { WorkbenchIconButton } from "./workbench-icon-button";
import { WorkbenchDialog } from "./workbench-dialog";
import {
  ReplaySearchTool,
  type ReplaySearchOptions,
} from "./replay-search-tool";
import { useToolActionObservation } from "./use-tool-action-availability";
import type { ChartSourceSelection } from "./stream-chart-selection";
import { WorkbenchNotice, operationFailureEventKey } from "./workbench-notice";
import { workbenchStatus } from "./stream-presentation";
import { TxReceiptFacts } from "./tx-receipt-facts";
import type { WorkbenchLabels } from "./labels";
import type { StreamPresentationLabels } from "./stream-presentation";
import type { ReplayChartAccess } from "./replay-range-chart-reader";
import {
  ARCHIVE_PAGE_RECORDS,
  checkedArchivePage,
  type ArchivePage,
  type ReplayReader,
  type ReplayRecordReader,
} from "./replay-archive-page";
export type { ReplayReader, ReplayRecordReader } from "./replay-archive-page";

const ReplayFieldChart = lazy(() => import("./replay-field-chart"));
export type ReplayController = (
  params: ReplayControlParams,
  signal?: AbortSignal,
) => Promise<ReplayReadResult>;
export type ReplayPanelProps = {
  session: SessionSnapshot;
  read: ReplayReader;
  readRecord: ReplayRecordReader;
  control: ReplayController;
  playbackSupported?: boolean;
  archiveAccess?: Pick<ReplaySearchOptions, "hostId" | "watchActions">;
  remoteAccess?: Pick<ReplaySearchOptions, "hostId" | "watchActions">;
  search?: ReplaySearchOptions;
  learning?: ReplayProtocolLearningAccess;
  recordingName?: string;
  searchEncoding?: TextEncoding;
  disabled: boolean;
  labels: WorkbenchLabels;
  terminalSettings?: TerminalSettings;
  presentationLabels?: StreamPresentationLabels;
  highlightRules?: readonly StreamHighlightRule[];
  onHighlightRulesChange?: (rules: StreamHighlightRule[]) => void;
  comparison?: {
    label: string;
    count: number;
    stage: (side: ComparisonSide, sample: ReplayComparisonSample) => void;
    open: (trigger: HTMLElement) => void;
  };
};
function ReplayComparisonButton({
  comparison,
  disabled,
}: {
  comparison: NonNullable<ReplayPanelProps["comparison"]>;
  disabled: boolean;
}) {
  return (
    <WorkbenchIconButton
      label={comparison.label}
      disabled={disabled || comparison.count === 0}
      onClick={(event) => comparison.open(event.currentTarget)}
    >
      <GitCompareArrows aria-hidden="true" />
    </WorkbenchIconButton>
  );
}

export function ReplayPanel({
  session,
  read,
  readRecord,
  control,
  playbackSupported = false,
  archiveAccess,
  remoteAccess,
  search,
  learning,
  recordingName,
  searchEncoding = "utf-8",
  disabled,
  labels,
  terminalSettings,
  presentationLabels,
  highlightRules,
  onHighlightRulesChange,
  comparison,
}: ReplayPanelProps) {
  const [playbackPage, setPage] = useState<ReplayReadResult>();
  const [archivePage, setArchivePage] = useState<ArchivePage>();
  const [archiveRecovery, setArchiveRecovery] = useState<{
    range: ReplayArchiveRange;
    reading: boolean;
  }>();
  const [searchLocation, setSearchLocation] = useState<{
    page: ReplayReadResult;
    hit: ReplaySearchHit;
  }>();
  const latestPage = useRef<ReplayReadResult | undefined>(undefined);
  const [expanded, setExpanded] = useState<Record<string, CaptureRecord>>({});
  const [seek, setSeek] = useState("");
  const [breakpointDraft, setBreakpointDraft] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ code: string; eventKey: string }>();
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [chartOpen, setChartOpen] = useState(false);
  const chartTrigger = useRef<HTMLButtonElement | null>(null);
  const [chartLink, setChartLink] = useState<{
    page: ReplayReadResult;
    selection?: ChartSourceSelection;
    reveal?: ChartSourceSelection;
  }>();
  const noticeId = useId();
  const attempts = useRef(0);
  const browseTrigger = useRef<HTMLButtonElement>(null);
  const seekInput = useRef<HTMLInputElement>(null);
  const breakpointInput = useRef<HTMLInputElement>(null);
  const pending = useRef<{
    controller: AbortController;
    scope: "archive" | "playback";
  } | null>(null);
  const sourceAccess =
    remoteAccess ?? archiveAccess ?? (playbackSupported ? search : undefined);
  const sourceHostId = sourceAccess?.hostId ?? learning?.target.hostId;
  const closePageDetails = useCallback(() => {
    setExpanded({});
    setChartLink(undefined);
    setChartOpen(false);
    setDetailsOpen(false);
    setSearchLocation(undefined);
  }, []);
  const hasRemoteAccess = remoteAccess !== undefined;
  const clearArchive = useCallback(
    (reason: "archive" | "source" | "recheck" = "archive") => {
      if (
        pending.current &&
        (reason === "source" ||
          (reason === "archive" && pending.current.scope === "archive") ||
          (reason === "recheck" &&
            hasRemoteAccess &&
            pending.current.scope === "playback"))
      ) {
        pending.current.controller.abort();
        pending.current = null;
        setBusy(false);
      }
      const focused = seekInput.current?.ownerDocument.activeElement;
      if (focused?.hasAttribute("data-archive-page-action"))
        (browseTrigger.current ?? seekInput.current)?.focus();
      if (reason !== "recheck" || hasRemoteAccess) setPage(undefined);
      setArchivePage(undefined);
      closePageDetails();
    },
    [closePageDetails, hasRemoteAccess],
  );
  useEffect(() => {
    setBusy(false);
    setPage(undefined);
    setArchivePage(undefined);
    setArchiveRecovery(undefined);
    closePageDetails();
    setSeek("");
    setBreakpointDraft(undefined);
    setError(undefined);
    return () => {
      pending.current?.controller.abort();
      pending.current = null;
    };
  }, [
    read,
    readRecord,
    control,
    session.sessionId,
    session.sessionEpoch,
    sourceHostId,
    closePageDetails,
  ]);
  async function act(
    action: (signal: AbortSignal) => Promise<void>,
    scope: "archive" | "playback" = "playback",
  ) {
    if (pending.current || !sourceAllowed) return false;
    const controller = new AbortController();
    pending.current = { controller, scope };
    const attempt = ++attempts.current;
    setBusy(true);
    setError(undefined);
    try {
      await action(controller.signal);
      return !controller.signal.aborted;
    } catch (reason) {
      if (
        !controller.signal.aborted &&
        !(reason instanceof DOMException && reason.name === "AbortError")
      ) {
        const code = nativeErrorCode(reason) ?? "INTERNAL";
        if (
          (scope === "archive" || remoteAccess) &&
          replaySourceUnavailable(code)
        )
          clearArchive(remoteAccess ? "source" : "archive");
        setError({
          code,
          eventKey:
            operationFailureEventKey(reason) ?? `${noticeId}:replay:${attempt}`,
        });
      }
      return false;
    } finally {
      if (pending.current?.controller === controller) pending.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  const target = {
    sessionId: session.sessionId,
    sessionEpoch: session.sessionEpoch,
  };
  const sourceChecks = useMemo<HostActionCheckInput[]>(
    () =>
      sourceHostId && !disabled
        ? [
            {
              actionId: "replay.read",
              target: {
                hostId: sourceHostId,
                kind: "session",
                id: session.sessionId,
                sessionId: session.sessionId,
                sessionEpoch: session.sessionEpoch,
              },
              params: {
                sessionId: session.sessionId,
                sessionEpoch: session.sessionEpoch,
                maxRecords: "1",
                maxBytes: "65536",
              },
            },
          ]
        : [],
    [sourceHostId, disabled, session.sessionId, session.sessionEpoch],
  );
  const sourceCheck = useToolActionObservation(
    sourceChecks,
    sourceAccess?.watchActions ?? learning?.watchActions,
  )(sourceChecks[0]);
  const canReadSource =
    sourceCheck?.result?.allowed === true && sourceCheck.error === null;
  const sourceCheckPending =
    !disabled &&
    !!archiveAccess &&
    (!sourceCheck ||
      (sourceCheck.result === null && sourceCheck.error === null));
  const archiveRenewing = sourceCheckPending && sourceCheck?.renewing === true;
  const sourceAllowed = !remoteAccess || canReadSource;
  const archiveAllowed = !!archiveAccess && canReadSource;
  const activeArchive = archiveAllowed ? archivePage : undefined;
  const rangeAccess = useMemo<ReplayChartAccess | undefined>(
    () =>
      (activeArchive &&
        !disabled && {
          archive: activeArchive,
          session: {
            sessionId: session.sessionId,
            sessionEpoch: session.sessionEpoch,
          },
          read,
          readRecord,
        }) ||
      undefined,
    [
      activeArchive,
      disabled,
      session.sessionId,
      session.sessionEpoch,
      read,
      readRecord,
    ],
  );
  const page = sourceAllowed
    ? (activeArchive?.result ??
      (archivePage || archiveRecovery ? undefined : playbackPage))
    : undefined;
  latestPage.current = page;
  const restoreArchive = useEffectEvent((range: ReplayArchiveRange) => {
    const reading = { range, reading: true };
    setArchiveRecovery(reading);
    void browsePage(range).then((completed) => {
      if (!completed) {
        setArchiveRecovery((current) =>
          current === reading ? undefined : current,
        );
      }
    });
  });
  useEffect(() => {
    if (archiveRenewing) return;
    if (sourceCheckPending) {
      if (archivePage && !archiveRecovery) {
        setArchiveRecovery({ range: archivePage.range, reading: false });
        clearArchive("recheck");
      } else if (
        !sourceAllowed &&
        (playbackPage || pending.current?.scope === "playback")
      ) {
        clearArchive("recheck");
      }
      return;
    }
    if (!archiveAllowed) {
      setArchiveRecovery(undefined);
      if (
        !sourceAllowed ||
        archivePage ||
        archiveRecovery ||
        pending.current?.scope === "archive"
      )
        clearArchive(sourceAllowed ? "archive" : "source");
      return;
    }
    if (archiveRecovery) {
      if (archivePage) setArchiveRecovery(undefined);
      else if (!archiveRecovery.reading && !busy)
        restoreArchive(archiveRecovery.range);
    }
  }, [
    archiveAllowed,
    archiveRenewing,
    archivePage,
    archiveRecovery,
    busy,
    playbackPage,
    sourceAllowed,
    sourceCheckPending,
    clearArchive,
  ]);

  const pageRecords = page?.records;
  const records = useMemo(
    () =>
      pageRecords?.flatMap((record) =>
        record.kind === "inline"
          ? [record.record]
          : expanded[record.recordOrdinal]
            ? [expanded[record.recordOrdinal]!]
            : [],
      ) ?? [],
    [expanded, pageRecords],
  );
  const archiveMode = !!activeArchive;
  const archiveNavigation =
    archivePage !== undefined || archiveRecovery !== undefined;
  const items = useMemo(
    () => captureRecordItems(records, archiveMode),
    [records, archiveMode],
  );
  const firstRecord = archiveMode ? records[0] : undefined;
  const firstSettlement =
    firstRecord?.entry.kind === "tx_settlement"
      ? `${labels.receipt} #${firstRecord.recordOrdinal} · ${workbenchStatus(firstRecord.entry.value.receipt.outcome, labels)}`
      : undefined;
  const redacted = page?.mode === "redacted";
  const learningSource = sourceChecks[0];
  const latestLearning = useRef({ access: learning, canReadSource });
  latestLearning.current = { access: learning, canReadSource };
  const learningForPage: ProtocolLearningAccess | undefined =
    page &&
    !redacted &&
    canReadSource &&
    learningSource &&
    learning &&
    learning.target.hostId === learningSource.target.hostId
      ? {
          ...learning,
          target: learningSource.target,
          invoke: async (input, signal) => {
            await requireLearningSource(signal);
            return learning.invoke(input, signal);
          },
          readFile: async (params, signal) => {
            await requireLearningSource(signal);
            const value = await learning.readFile(params, signal);
            await requireLearningSource(signal);
            return value;
          },
        }
      : undefined;

  async function requireLearningSource(signal?: AbortSignal) {
    function requireCurrent() {
      signal?.throwIfAborted();
      if (
        latestPage.current !== page ||
        latestLearning.current.access !== learning
      )
        throw new DOMException("Replay learning source changed", "AbortError");
      if (!latestLearning.current.canReadSource)
        throw { code: "PERMISSION_DENIED" };
    }
    requireCurrent();
    if (!learning || !learningSource) throw { code: "PERMISSION_DENIED" };
    const access = await learning.checkAction(learningSource, signal);
    requireCurrent();
    if (!access.allowed) throw { code: "PERMISSION_DENIED" };
  }
  const linked = chartLink?.page === page ? chartLink : undefined;
  const searchAllowed =
    !redacted && canReadSource && (playbackSupported || !!activeArchive);
  if (!searchAllowed && searchLocation) setSearchLocation(undefined);
  const playback = page?.playback;
  const controlsAllowed = !disabled && sourceAllowed && !archiveRecovery;
  const availableControls = controlsAllowed && !busy;

  // 等待回执时保留键盘焦点，长按回车不能在响应后继续推进记录。
  function playbackAction(allowed: boolean, run: () => Promise<boolean>) {
    return {
      disabled: !allowed,
      "aria-disabled": busy || undefined,
      onClick() {
        if (allowed && !busy) void run();
      },
    };
  }
  const canGoBack =
    availableControls && !!activeArchive && activeArchive.first > 1n;
  const canGoForward =
    availableControls && !!activeArchive && !activeArchive.result.atEnd;
  const breakpoint = breakpointDraft ?? playback?.breakpointRecord ?? "";
  const seekOrdinal = parseU64(seek);
  const breakpointOrdinal = parseU64(breakpoint);
  const validSeek =
    seekOrdinal !== undefined &&
    seekOrdinal > 0n &&
    (!activeArchive || seekOrdinal <= activeArchive.total);
  const validBreakpoint =
    breakpointOrdinal !== undefined && breakpointOrdinal > 0n;
  const seekIssue =
    seek && !validSeek
      ? activeArchive
        ? activeArchive.total === 0n
          ? labels.captureEmpty
          : labels.replayRecordRange(activeArchive.total.toString())
        : labels.replayRecordInvalid
      : undefined;
  const breakpointInvalid = !!breakpoint && !validBreakpoint;
  const timedSpeeds = [25, 50, 100, 150, 200, 300, 400];
  const rate = playback?.rate;
  const speed = rate?.kind === "timed" ? rate.speedPercent : undefined;
  const speeds =
    speed !== undefined && !timedSpeeds.includes(speed)
      ? [...timedSpeeds, speed].sort((a, b) => a - b)
      : timedSpeeds;
  const archiveStatus =
    activeArchive &&
    (activeArchive.total === 0n
      ? labels.captureEmpty
      : labels.replayArchiveRange(
          activeArchive.first.toString(),
          (BigInt(activeArchive.result.nextRecord) - 1n).toString(),
          activeArchive.total.toString(),
        ));
  const playbackStatus = page?.atEnd
    ? labels.atEnd
    : playback?.breakpointHit && playback.breakpointRecord !== undefined
      ? labels.replayBreakpointHit + " " + playback.breakpointRecord
      : playback?.paused
        ? labels.replayPaused
        : playbackSupported && page
          ? labels.replayNextRecord + " " + page.nextRecord
          : "";

  const status = archiveStatus ?? playbackStatus;

  const browsePage = (
    range: ReplayArchiveRange,
    location?: {
      hit: ReplaySearchHit;
      waiting: AbortSignal;
    },
  ) =>
    act(async (owned) => {
      const signal = location
        ? AbortSignal.any([owned, location.waiting])
        : owned;
      signal.throwIfAborted();
      const result = await read(
        {
          ...target,
          archive: range,
          maxRecords: String(ARCHIVE_PAGE_RECORDS),
          maxBytes: "65536",
        },
        signal,
      );
      signal.throwIfAborted();
      const next = checkedArchivePage(range, result, attempts.current);
      if (activeArchive && activeArchive.total !== next.total)
        throw new ContractValidationError("Replay archive size changed");
      const reference = result.records.find(
        (record) => record.kind === "reference",
      );
      let expandedRecord: CaptureRecord | undefined;
      if (reference?.kind === "reference") {
        expandedRecord = await readRecord(reference, signal);
        signal.throwIfAborted();
        if (expandedRecord.recordOrdinal !== reference.recordOrdinal)
          throw new ContractValidationError("Replay archive record changed");
      }
      closePageDetails();
      if (expandedRecord)
        setExpanded({ [expandedRecord.recordOrdinal]: expandedRecord });
      setArchivePage(next);
      if (location) setSearchLocation({ page: result, hit: location.hit });
    }, "archive");

  function handleSeek() {
    if (!availableControls || !validSeek || (archiveNavigation && !archiveMode))
      return;
    const record = seekOrdinal.toString();
    if (activeArchive) void browsePage({ kind: "from", record });
    else void sendControl(true, { seekRecord: record });
  }

  const readPage = (singleStep = false) =>
    act(async (signal) => {
      const result = await read(
        {
          ...target,
          maxRecords: singleStep ? "1" : "100",
          maxBytes: "65536",
          ...(playbackSupported ? { reportPlayback: true } : {}),
          ...(singleStep ? { singleStep: true } : {}),
        },
        signal,
      );
      if (signal.aborted) return;
      if (
        (playbackSupported && !result.playback) ||
        (singleStep && result.records.length > 1)
      )
        throw new ContractValidationError("Replay read result changed");
      setPage(result);
      setExpanded({});
      setChartLink(undefined);
    });
  const sendControl = (
    paused: boolean,
    update: Pick<ReplayControlParams, "seekRecord" | "playback"> = {},
  ) =>
    act(async (signal) => {
      const { playback: _legacyPlayback, ...terminalPosition } = await control(
        { ...target, paused, ...update },
        signal,
      );
      if (signal.aborted) return;
      if (
        terminalPosition.records.length ||
        (update.seekRecord !== undefined &&
          terminalPosition.nextRecord !== update.seekRecord)
      )
        throw new ContractValidationError("Replay control result changed");

      let position: ReplayReadResult = terminalPosition;
      try {
        if (playbackSupported) {
          const snapshot = await read(
            {
              ...target,
              maxRecords: "1",
              maxBytes: "65536",
              inspectPlayback: true,
            },
            signal,
          );
          if (!snapshot.playback || snapshot.records.length)
            throw new ContractValidationError(
              "Replay playback snapshot changed",
            );
          position = snapshot;
        }
      } finally {
        if (!signal.aborted) {
          if (
            !page ||
            update.seekRecord !== undefined ||
            page.readerGeneration !== position.readerGeneration
          ) {
            setPage(position);
            setExpanded({});
            setChartLink(undefined);
          } else {
            setPage({ ...position, records: page.records });
          }
          if (update.playback?.kind === "set_breakpoint")
            setBreakpointDraft(undefined);
        }
      }
    });
  const locateSearchHit = (hit: ReplaySearchHit, waiting: AbortSignal) =>
    activeArchive
      ? browsePage({ kind: "from", record: hit.firstRecord }, { hit, waiting })
      : act(async (owned) => {
          const signal = AbortSignal.any([owned, waiting]);
          signal.throwIfAborted();
          const position = await control(
            { ...target, paused: true, seekRecord: hit.firstRecord },
            signal,
          );
          signal.throwIfAborted();
          if (
            position.nextRecord !== hit.firstRecord ||
            position.records.length
          )
            throw new ContractValidationError("Replay search position changed");
          const result = await read(
            {
              ...target,
              singleStep: true,
              reportPlayback: true,
              maxRecords: "1",
              maxBytes: "65536",
            },
            signal,
          );
          signal.throwIfAborted();
          const record = result.records[0];
          const ordinal =
            record?.kind === "inline"
              ? record.record.recordOrdinal
              : record?.recordOrdinal;
          if (
            result.records.length !== 1 ||
            ordinal !== hit.firstRecord ||
            !result.playback?.paused ||
            result.readerGeneration !== position.readerGeneration
          )
            throw new ContractValidationError("Replay search record changed");
          setPage(result);
          setExpanded({});
          setChartLink(undefined);
          setSearchLocation({ page: result, hit });
        });
  const located =
    searchAllowed && searchLocation?.page === page
      ? searchLocation?.hit
      : undefined;
  const locatedLabel =
    located &&
    search?.t("workbench.replaySearchLocated", {
      record: located.firstRecord,
      start: located.byteStart,
      end: located.byteEnd,
    });
  return (
    <section aria-label={labels.replay} className="workbench-replay">
      <div
        className="workbench-toolbar workbench-replay-toolbar"
        onKeyDownCapture={guardControlActivation}
      >
        <h2 className="sr-only">{labels.replay}</h2>
        {(archiveAccess || archivePage) && (
          <WorkbenchIconButton
            ref={browseTrigger}
            label={labels.browseReplay}
            aria-pressed={archiveNavigation}
            variant={archiveNavigation ? "secondary" : "ghost"}
            aria-disabled={!archiveAllowed || !availableControls}
            onClick={() => {
              if (!archiveAllowed || !availableControls) return;
              if (activeArchive) {
                setArchivePage(undefined);
                closePageDetails();
              } else {
                void browsePage({ kind: "from", record: "1" });
              }
            }}
          >
            <List aria-hidden="true" />
          </WorkbenchIconButton>
        )}
        {archiveNavigation ? (
          <>
            <WorkbenchIconButton
              data-archive-page-action
              label={labels.previousReplayPage}
              aria-disabled={!canGoBack}
              onClick={() => {
                if (canGoBack && archivePage)
                  void browsePage({
                    kind: "before",
                    record: archivePage.first.toString(),
                  });
              }}
            >
              <ChevronLeft aria-hidden="true" />
            </WorkbenchIconButton>
            <WorkbenchIconButton
              data-archive-page-action
              label={labels.nextReplayPage}
              aria-disabled={!canGoForward}
              onClick={() => {
                if (canGoForward && archivePage)
                  void browsePage({
                    kind: "from",
                    record: archivePage.result.nextRecord,
                  });
              }}
            >
              <ChevronRight aria-hidden="true" />
            </WorkbenchIconButton>
          </>
        ) : (
          <>
            <WorkbenchIconButton
              label={labels.readReplay}
              {...playbackAction(sourceAllowed, () => readPage())}
            >
              <BookOpen aria-hidden="true" />
            </WorkbenchIconButton>
            <WorkbenchIconButton
              label={labels.pauseReplay}
              {...playbackAction(controlsAllowed, () => sendControl(true))}
            >
              <Pause aria-hidden="true" />
            </WorkbenchIconButton>
            <WorkbenchIconButton
              label={labels.resumeReplay}
              {...playbackAction(controlsAllowed, () => sendControl(false))}
            >
              <Play aria-hidden="true" />
            </WorkbenchIconButton>
            {playbackSupported ? (
              <WorkbenchIconButton
                label={labels.stepReplay}
                {...playbackAction(controlsAllowed && !page?.atEnd, () =>
                  readPage(true),
                )}
              >
                <StepForward aria-hidden="true" />
              </WorkbenchIconButton>
            ) : null}
          </>
        )}
        <Input
          ref={seekInput}
          aria-label={labels.seekRecord}
          value={seek}
          aria-invalid={!!seekIssue}
          aria-describedby={seekIssue ? noticeId + "-seek-issue" : undefined}
          onPaste={(event) => pasteSeparatedLines(event, setSeek)}
          onChange={(event) => setSeek(event.target.value)}
          onKeyDown={(event) => {
            if (
              matchesShortcut(event.nativeEvent, {
                key: "Enter",
                allowInEditable: true,
              })
            ) {
              event.preventDefault();
              handleSeek();
            }
          }}
          inputMode="numeric"
          className="workbench-replay-seek"
        />
        <WorkbenchIconButton
          label={labels.seekRecord}
          disabled={!archivePage && (!controlsAllowed || !validSeek)}
          aria-disabled={
            busy ||
            (archivePage
              ? !availableControls || !validSeek || !archiveMode
              : undefined)
          }
          onClick={handleSeek}
        >
          <CornerDownRight aria-hidden="true" />
        </WorkbenchIconButton>
        {search && searchAllowed && (
          <ReplaySearchTool
            key={
              error && replaySourceUnavailable(error.code)
                ? error.eventKey
                : undefined
            }
            search={search}
            target={target}
            recording={recordingName ?? labels.replay}
            initialEncoding={searchEncoding}
            closeLabel={labels.closeView}
            jumpDisabled={!availableControls}
            fallbackFocus={
              archiveAccess
                ? {
                    get current() {
                      return browseTrigger.current?.isConnected
                        ? browseTrigger.current
                        : seekInput.current;
                    },
                  }
                : undefined
            }
            onSourceUnavailable={archiveAccess ? clearArchive : undefined}
            onJump={locateSearchHit}
          />
        )}
        <ToolbarStatus className="workbench-replay-status">
          <span role="status" title={seekIssue || locatedLabel || status}>
            {seekIssue && (
              <>
                <span
                  id={noticeId + "-seek-issue"}
                  className="text-destructive"
                >
                  {seekIssue}
                </span>
                {(status || locatedLabel) && " · "}
              </>
            )}
            {locatedLabel
              ? [status, locatedLabel].filter(Boolean).join(" · ")
              : status}
          </span>
          {redacted && <span>{labels.captureRedacted}</span>}
        </ToolbarStatus>
        {playbackSupported && !activeArchive ? (
          <Popover>
            <PopoverTrigger asChild>
              <WorkbenchIconButton label={labels.replayPlayback}>
                <Gauge aria-hidden="true" />
              </WorkbenchIconButton>
            </PopoverTrigger>
            <PopoverContent
              aria-label={labels.replayPlayback}
              align="end"
              className="w-64 max-w-[calc(100vw-1.5rem)] space-y-3"
            >
              <div className="space-y-1.5">
                <Label htmlFor={noticeId + "-speed"}>{labels.replayRate}</Label>
                <Select
                  disabled={!availableControls}
                  value={
                    rate?.kind === "timed"
                      ? String(rate.speedPercent)
                      : (rate?.kind ?? "")
                  }
                  onValueChange={(value) =>
                    void sendControl(playback?.paused ?? false, {
                      playback: {
                        kind: "set_rate",
                        rate:
                          value === "fastest"
                            ? { kind: "fastest" }
                            : { kind: "timed", speedPercent: Number(value) },
                      },
                    })
                  }
                >
                  <SelectTrigger id={noticeId + "-speed"} className="w-full">
                    <SelectValue placeholder={labels.replayRate} />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="fastest">
                      {labels.replayFastest}
                    </SelectItem>
                    {speeds.map((option) => (
                      <SelectItem key={option} value={String(option)}>
                        {option}%
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={noticeId + "-breakpoint"}>
                  {labels.replayBreakpoint}
                </Label>
                <Input
                  ref={breakpointInput}
                  id={noticeId + "-breakpoint"}
                  disabled={!controlsAllowed}
                  readOnly={busy}
                  aria-invalid={breakpointInvalid}
                  aria-describedby={
                    breakpointInvalid
                      ? noticeId + "-breakpoint-issue"
                      : undefined
                  }
                  onPaste={(event) =>
                    pasteSeparatedLines(event, setBreakpointDraft)
                  }
                  inputMode="numeric"
                  value={breakpoint}
                  onChange={(event) => setBreakpointDraft(event.target.value)}
                />
                {breakpointInvalid && (
                  <p
                    role="status"
                    className="text-sm text-destructive"
                    id={noticeId + "-breakpoint-issue"}
                  >
                    {labels.replayRecordInvalid}
                  </p>
                )}
                <div className="flex flex-wrap gap-1.5">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!availableControls || !validBreakpoint}
                    onClick={() => {
                      if (!availableControls || !validBreakpoint) return;
                      breakpointInput.current?.focus();
                      void sendControl(playback?.paused ?? false, {
                        playback: {
                          kind: "set_breakpoint",
                          record: breakpointOrdinal.toString(),
                        },
                      });
                    }}
                  >
                    {labels.setReplayBreakpoint}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={
                      !availableControls ||
                      playback?.breakpointRecord === undefined
                    }
                    onClick={() => {
                      if (
                        !availableControls ||
                        playback?.breakpointRecord === undefined
                      )
                        return;
                      breakpointInput.current?.focus();
                      void sendControl(playback.paused, {
                        playback: { kind: "set_breakpoint" },
                      });
                    }}
                  >
                    {labels.clearReplayBreakpoint}
                  </Button>
                </div>
              </div>
            </PopoverContent>
          </Popover>
        ) : null}
        {!redacted && (
          <WorkbenchIconButton
            label={labels.replayFieldChart}
            disabled={
              busy ||
              !items.some(
                (item) => item.kind === "source" && item.event.kind === "rx",
              )
            }
            onClick={(event) => {
              if (pending.current) return;
              chartTrigger.current = event.currentTarget;
              setChartLink(undefined);
              setChartOpen(true);
            }}
          >
            <ChartLine aria-hidden="true" />
          </WorkbenchIconButton>
        )}
        {!redacted && comparison ? (
          <ReplayComparisonButton comparison={comparison} disabled={disabled} />
        ) : null}
        <Popover open={detailsOpen} onOpenChange={setDetailsOpen}>
          <PopoverTrigger asChild>
            <WorkbenchIconButton
              label={labels.captureProvenance.details}
              disabled={!page && !error}
            >
              <Info aria-hidden="true" />
            </WorkbenchIconButton>
          </PopoverTrigger>
          <PopoverContent
            aria-label={labels.captureProvenance.details}
            align="end"
            className="workbench-detail-popover workbench-replay-details"
          >
            <PopoverTitle>{labels.captureProvenance.details}</PopoverTitle>
            {error && <p>{labels.operationText.failure(error.code)}</p>}
            {page &&
              (page.records.length ? (
                <CaptureProvenance
                  records={page.records}
                  expanded={expanded}
                  labels={labels.captureProvenance}
                  replay={{
                    busy,
                    read: (record) =>
                      void act(
                        async (signal) => {
                          const result = await readRecord(record, signal);
                          signal.throwIfAborted();
                          if (result.recordOrdinal !== record.recordOrdinal)
                            throw new ContractValidationError(
                              "Replay record changed",
                            );
                          setExpanded((current) => ({
                            ...current,
                            [record.recordOrdinal]: result,
                          }));
                        },
                        archiveMode ? "archive" : "playback",
                      ),
                    receipt: (receipt) => (
                      <div>
                        <p>{workbenchStatus(receipt.outcome, labels)}</p>
                        <TxReceiptFacts receipt={receipt} labels={labels} />
                      </div>
                    ),
                  }}
                />
              ) : (
                <p className="text-muted-foreground">{labels.captureEmpty}</p>
              ))}
          </PopoverContent>
        </Popover>
      </div>
      <WorkbenchNotice
        noticeKey={`replay:${error?.code ?? "none"}`}
        eventKey={error?.eventKey}
        log={
          error
            ? {
                module: "capture",
                level: "error",
                code: error.code,
                message: labels.operationText.failure(error.code),
                context: labels.replay,
              }
            : undefined
        }
      >
        {error ? (
          <span role="alert">{labels.operationText.failure(error.code)}</span>
        ) : null}
      </WorkbenchNotice>
      {firstSettlement && <p className="text-xs">{firstSettlement}</p>}
      {redacted ? (
        <CaptureRedactedRecords
          key={activeArchive?.request}
          records={records}
          labels={labels}
        />
      ) : (
        <StreamView
          key={playbackPage?.readerGeneration ?? "unread"}
          fixedPageKey={archivePage?.request}
          replay
          playbackCursor={
            !archiveMode && page && records.length === page.records.length
              ? {
                  first: records[0]?.recordOrdinal ?? page.nextRecord,
                  next: page.nextRecord,
                }
              : undefined
          }
          items={items}
          chartReveal={linked?.reveal}
          onChartSelection={
            page && !busy
              ? (selection, trigger) => {
                  if (pending.current) return;
                  chartTrigger.current = trigger;
                  setChartLink({ page, selection });
                  setChartOpen(true);
                }
              : undefined
          }
          labels={labels}
          terminalSettings={terminalSettings}
          presentationLabels={presentationLabels}
          highlightRules={highlightRules}
          onHighlightRulesChange={onHighlightRulesChange}
        />
      )}
      <WorkbenchDialog
        open={chartOpen && !redacted}
        size="large"
        scopeKey={JSON.stringify([
          session.sessionId,
          session.sessionEpoch,
          page?.readerGeneration,
          page?.nextRecord,
        ])}
        title={labels.replayFieldChart}
        closeLabel={labels.closeView}
        returnFocus={chartTrigger}
        onRequestClose={() => setChartOpen(false)}
      >
        {(beforeReplace) => (
          <Suspense>
            <ReplayFieldChart
              records={records}
              replaySession={session}
              rangeAccess={rangeAccess}
              sourceSelection={linked?.selection}
              learning={learningForPage}
              onStageComparison={
                page && comparison && !disabled
                  ? (side, sample) =>
                      void beforeReplace().then((allowed) => {
                        if (!allowed || latestPage.current !== page) return;
                        comparison.stage(side, sample);
                        setChartOpen(false);
                      })
                  : undefined
              }
              onRevealSource={
                page
                  ? (source, stillCurrent) =>
                      void beforeReplace().then((allowed) => {
                        if (
                          !allowed ||
                          latestPage.current !== page ||
                          stillCurrent?.() === false
                        )
                          return;
                        if (
                          learningForPage &&
                          (!latestLearning.current.canReadSource ||
                            latestLearning.current.access !== learning)
                        )
                          return;
                        setChartLink({ page, reveal: source });
                        setChartOpen(false);
                      })
                  : undefined
              }
            />
          </Suspense>
        )}
      </WorkbenchDialog>
    </section>
  );
}
