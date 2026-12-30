import {
  useCallback,
  useContext,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import type { StreamItem } from "@serial-workbench/contracts";
import { formatHex } from "@serial-workbench/host-client";
import { guardControlActivation } from "@/commands/guard-action-enter";
import { isInitialShortcutPress } from "@/commands/shortcuts";
import { dismissWorkbenchPopup } from "./workbench-dialog-exit";
import { OptionsSelect } from "@/components/options-select";
import { Button } from "@/components/ui/button";
import { GuardedActionButton } from "./guarded-action-button";
import type { HostState } from "@/providers/host-context";
import { useI18n } from "@/providers/i18n";
import { LocalTimelineContext } from "@/providers/host-context";
import type { MetricsReader } from "./timeline-clock";
import { LocalTimeline } from "./local-timeline";
import { sessionSource } from "./device-timeline-model";
import { deviceLabelsById } from "./device-names";
import { distinctLabels } from "@/lib/distinct-labels";
import { sliceRawBytes } from "./stream-model";
import {
  liveReceiveRows,
  matchLiveReceiveRow,
  receiveComparisonModes,
  receiveComparisonToleranceMs,
  type ReceiveComparisonMode,
  type ReceiveComparisonRow,
} from "./live-session-comparison-model";

type Side = "left" | "right";
const sides = ["left", "right"] as const;

const rowHeight = 56;
const previewBytes = 24;
const detailBytes = 256;

type ComparisonSource = Parameters<typeof liveReceiveRows>[1];

export default function LiveSessionComparison({
  state,
  watchIds,
  remoteMetrics,
  selectedSession,
  attachment,
}: {
  state: HostState;
  watchIds: string;
  remoteMetrics?: MetricsReader;
  selectedSession?: string;
  attachment?: Pick<ComparisonSource, "hostId" | "instanceEpoch">;
}) {
  const { t } = useI18n();
  const keyboardHint = useId();
  const alignmentTrigger = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const trigger = alignmentTrigger.current;
    if (trigger?.closest(".workbench-dialog-body") === document.activeElement)
      trigger?.focus({ preventScroll: true });
  }, []);
  const watchedSessions = useMemo(() => {
    const watched = new Set(watchIds.split("\0"));
    return state.status === "ready" && attachment
      ? state.sessions.filter((session) => watched.has(session.sessionId))
      : [];
  }, [state.status, state.sessions, watchIds, attachment]);
  const sessions = watchedSessions.filter(
    (session) => session.state === "open",
  );
  const [selection, setSelection] = useState(() => {
    const left =
      sessions.find((session) => session.sessionId === selectedSession) ??
      sessions[0];
    const right = sessions.find(
      (session) => session.sessionId !== left?.sessionId,
    );
    return { left: left?.sessionId, right: right?.sessionId };
  });
  const [policy, setPolicy] = useState({
    mode: "time" as ReceiveComparisonMode,
    linked: true,
    revision: 0,
  });
  const { mode, linked } = policy;
  // 来源沿用连接栏的完整目录，同名会话断开后仍能认出两侧。只有打开的会话参与读流。
  const deviceLabels = useMemo(
    () => deviceLabelsById(state.devices),
    [state.devices],
  );
  const names = new Map(
    distinctLabels(
      watchedSessions.map((session) => ({
        value: session.sessionId,
        label: deviceLabels.get(session.deviceId) ?? session.deviceId,
      })),
    ).map(({ value, label }) => [value, label]),
  );
  const choices = sessions.map(({ sessionId }) => ({
    value: sessionId,
    label: names.get(sessionId)!,
  }));
  const [timeline, setTimeline] = useState(false);
  const positions = useRef(new Map<string, { key: string; inset: number }>());
  const beforeSwap = useRef(new Set<() => void>());
  const local = useContext(LocalTimelineContext);
  const sources = sides.map((side) => ({
    side,
    ...sessionSource(
      state,
      attachment,
      sessions.find((candidate) => candidate.sessionId === selection[side]),
    ),
  }));
  useLayoutEffect(() => {
    for (const id of positions.current.keys()) {
      if (!sources.some((source) => source.identity === id))
        positions.current.delete(id);
    }
  });
  const lanes = timeline
    ? sessions.map((session, index) => ({
        ...sessionSource(state, attachment, session),
        label: choices[index]!.label,
      }))
    : [];
  const rules = receiveComparisonModes.map((value) => ({
    value,
    label: t(`liveCompare.mode.${value}`),
  }));
  // 交换左右不改变这对来源。只有会话或读流换代才撤销按压，正常接收不打断操作。
  const pairKey = JSON.stringify(sources.map((pane) => pane.identity).sort());
  const paired = sources.every((pane) => pane.source);
  const ready = paired && sources.every((pane) => !pane.unavailable);
  return (
    <div
      className="workbench-live-compare"
      onKeyDownCapture={guardControlActivation}
    >
      <div className="workbench-live-compare-actions">
        {timeline && (
          <strong className="text-sm">{t("liveCompare.timeline")}</strong>
        )}
        {!timeline && (
          <>
            <OptionsSelect
              label={t("liveCompare.rule")}
              triggerRef={alignmentTrigger}
              disabled={!ready}
              options={rules}
              value={mode}
              onValueChange={(value) => {
                const next = receiveComparisonModes.find(
                  (entry) => entry === value,
                );
                if (next)
                  setPolicy((current) => ({
                    ...current,
                    mode: next,
                    revision: current.revision + 1,
                  }));
              }}
            />
            <GuardedActionButton
              scope={pairKey}
              focusTargetId={keyboardHint}
              size="sm"
              variant={ready && linked ? "secondary" : "outline"}
              disabled={!ready}
              aria-pressed={ready && linked}
              onClick={() =>
                setPolicy((current) => ({
                  ...current,
                  linked: !current.linked,
                  revision: current.revision + 1,
                }))
              }
            >
              {t("liveCompare.link")}
            </GuardedActionButton>
            <GuardedActionButton
              scope={pairKey}
              focusTargetId={keyboardHint}
              size="sm"
              variant="outline"
              disabled={!paired}
              onClick={() => {
                // 滚动事件可能还在下一帧排队，交换前以两个视口的实际位置为准。
                for (const measure of beforeSwap.current) measure();
                setSelection(({ left, right }) => ({
                  left: right,
                  right: left,
                }));
              }}
            >
              {t("liveCompare.swap")}
            </GuardedActionButton>
          </>
        )}
        <Button
          size="sm"
          variant={timeline ? "secondary" : "outline"}
          className="ms-auto"
          onClick={() => setTimeline(!timeline)}
        >
          {t(timeline ? "timeline.back" : "liveCompare.timeline")}
        </Button>
      </div>
      {timeline ? (
        <LocalTimeline
          remoteMetrics={remoteMetrics}
          local={attachment ? local : undefined}
          lanes={lanes}
        />
      ) : (
        <>
          <p
            className="text-xs text-muted-foreground"
            id={keyboardHint}
            tabIndex={-1}
          >
            {ready
              ? linked
                ? t(`liveCompare.rule.${mode}`, {
                    ms: receiveComparisonToleranceMs,
                  })
                : t("liveCompare.independent")
              : !paired
                ? t("liveCompare.needSessions")
                : t("liveCompare.paused")}
            {sources.some((pane) => !pane.unavailable) && (
              <> {t("liveCompare.keys")}</>
            )}
          </p>
          <LinkedPanes
            keyboardHint={keyboardHint}
            policy={policy}
            panes={sources.map((pane) => {
              const side = pane.side;
              const other = side === "left" ? "right" : "left";
              const label = t(`liveCompare.${side}`);
              const disconnected = watchedSessions.find(
                (session) =>
                  session.sessionId === selection[side] &&
                  session.state === "disconnected",
              );
              return {
                ...pane,
                disconnected: !!disconnected,
                positions,
                beforeSwap,
                label,
                picker: (
                  <OptionsSelect
                    label={label}
                    multiline
                    placeholder={
                      disconnected
                        ? names.get(disconnected.sessionId)
                        : t("liveCompare.choose")
                    }
                    disabled={choices.every(
                      (choice) => choice.value === selection[other],
                    )}
                    options={choices.filter(
                      (choice) => choice.value !== selection[other],
                    )}
                    value={
                      choices.some((choice) => choice.value === selection[side])
                        ? (selection[side] ?? "")
                        : ""
                    }
                    onValueChange={(id) =>
                      setSelection((current) => ({ ...current, [side]: id }))
                    }
                  />
                ),
              };
            })}
          />
        </>
      )}
    </div>
  );
}

type PaneSource = {
  disconnected: boolean;
  positions: RefObject<Map<string, { key: string; inset: number }>>;
  beforeSwap: RefObject<Set<() => void>>;
  side: Side;
  identity: string;
  source?: ComparisonSource;
  items: readonly StreamItem[];
  trimmed: boolean;
  unavailable: boolean;
  label: string;
  picker: ReactNode;
};
type Alignment = {
  revision: number;
  side: Side;
  sourceKey: string;
  targetKey?: string;
  timeDeltaNs?: bigint;
};

function LinkedPanes({
  keyboardHint,
  panes,
  policy,
}: {
  keyboardHint: string;
  panes: readonly PaneSource[];
  policy: { mode: ReceiveComparisonMode; linked: boolean; revision: number };
}) {
  const { t } = useI18n();
  const left = panes[0]!;
  const right = panes[1]!;
  const leftRows = useReceiveRows(left);
  const rightRows = useReceiveRows(right);
  const [alignment, setAlignment] = useState<Alignment>();
  const rowsBySide = { left: leftRows, right: rightRows };
  const [details, setDetails] = useState<{
    side: Side;
    key: string;
    trigger: HTMLButtonElement;
  }>();
  const closeDetails = useCallback(() => setDetails(undefined), []);
  const identities = { left: left.identity, right: right.identity };
  const [previousIdentities, setPreviousIdentities] = useState(identities);
  if (
    previousIdentities.left !== identities.left ||
    previousIdentities.right !== identities.right
  ) {
    setPreviousIdentities(identities);
    setAlignment(undefined);
    if (
      details &&
      previousIdentities[details.side] !== identities[details.side]
    )
      setDetails(undefined);
  }
  const selected =
    details && rowsBySide[details.side].find((row) => row.key === details.key);
  const inspected = selected?.kind === "rx" ? selected : undefined;
  if (details && !inspected) setDetails(undefined);
  const current =
    alignment?.revision === policy.revision ? alignment : undefined;
  const active =
    current &&
    rowsBySide[current.side].some((row) => row.key === current.sourceKey)
      ? current
      : undefined;
  const aligned =
    active?.targetKey &&
    rowsBySide[active.side === "left" ? "right" : "left"].some(
      (row) => row.key === active.targetKey,
    );

  function align(side: Side, source: ReceiveComparisonRow) {
    if (!policy.linked || left.unavailable || right.unavailable) return;
    const targetSide = side === "left" ? "right" : "left";
    const match = matchLiveReceiveRow(
      source,
      rowsBySide[targetSide],
      policy.mode,
    );
    setAlignment({
      revision: policy.revision,
      side,
      sourceKey: source.key,
      targetKey: match?.key,
      timeDeltaNs: match?.timeDeltaNs,
    });
  }

  return (
    <>
      <p
        role="status"
        className="workbench-live-compare-status text-xs text-muted-foreground"
      >
        {current &&
          (aligned
            ? active?.timeDeltaNs === undefined
              ? t("liveCompare.aligned")
              : t("liveCompare.alignedTime", {
                  delta: active.timeDeltaNs.toString(),
                })
            : t("liveCompare.noMatch"))}
      </p>
      <div className="workbench-live-compare-panes">
        {panes.map((pane) => (
          <ComparisonPane
            key={pane.source ? pane.identity : pane.side}
            keyboardHint={keyboardHint}
            pane={pane}
            rows={rowsBySide[pane.side]}
            alignment={
              aligned && active?.side !== pane.side ? active : undefined
            }
            onAnchor={align}
            inspectedKey={
              inspected && details?.side === pane.side
                ? inspected.key
                : undefined
            }
            onInspect={(side, row, trigger) => {
              setDetails((current) =>
                current?.side === side && current.key === row.key
                  ? undefined
                  : { side, key: row.key, trigger },
              );
              align(side, row);
            }}
          />
        ))}
      </div>
      {inspected && details && (
        <ReceiveDetail
          key={details.side + inspected.key}
          label={details.side === "left" ? left.label : right.label}
          row={inspected}
          trigger={details.trigger}
          onClose={closeDetails}
        />
      )}
    </>
  );
}

// 撤权可能一起卸载记录区、当前行和详情。只在焦点随原控件丢失时接回同侧。
function restoreComparisonFocus(
  root: Element | null,
  side: string | undefined,
  log: HTMLElement | null,
  trigger?: HTMLButtonElement,
) {
  queueMicrotask(() => {
    if (!root?.isConnected) return;
    // 弹窗会先接住卸载时丢失的焦点。用户已移到别的控件时不再接管。
    const active = root.ownerDocument.activeElement;
    if (active && !active.contains(root)) return;
    const target = trigger?.isConnected
      ? trigger
      : log?.isConnected
        ? log
        : (root.querySelector<HTMLElement>(`[data-compare-side="${side}"]`) ??
          root.querySelector<HTMLElement>(
            ".workbench-live-compare-log,button:enabled",
          ));
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "nearest" });
  });
}

function ReceiveDetail({
  label,
  row,
  trigger,
  onClose,
}: {
  label: string;
  row: Extract<ReceiveComparisonRow, { kind: "rx" }>;
  trigger: HTMLButtonElement;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [offset, setOffset] = useState(0);
  const panel = useRef<HTMLElement>(null);
  const title = useId();
  const length = Number(row.end - row.start);
  const end = Math.min(length, offset + detailBytes);
  const paged = length > detailBytes;
  useLayoutEffect(() => {
    const element = panel.current;
    if (!element) return;
    const log = trigger.closest<HTMLElement>(".workbench-live-compare-log");
    const root = element.closest(".workbench-live-compare");
    const side = log?.dataset.compareSide;
    function dismiss(event: Event) {
      event.preventDefault();
      onClose();
    }
    element.addEventListener(dismissWorkbenchPopup, dismiss, true);
    element.focus({ preventScroll: true });
    element.scrollIntoView({ block: "nearest" });
    return () => {
      element.removeEventListener(dismissWorkbenchPopup, dismiss, true);
      if (!element.contains(document.activeElement)) return;
      restoreComparisonFocus(root, side, log, trigger);
    };
  }, [trigger, onClose]);
  return (
    <section
      ref={panel}
      aria-labelledby={title}
      tabIndex={-1}
      className="workbench-live-compare-detail"
    >
      <div className="flex flex-wrap items-center gap-2 text-xs tabular-nums">
        <span className="font-medium" id={title}>
          {label} · {t("liveCompare.event", { value: row.event.eventSeq })}
        </span>
        <span aria-live="polite">
          {t("liveCompare.detail", {
            start: String(row.start + BigInt(offset)),
            end: String(row.start + BigInt(end)),
          })}
        </span>
        {paged && (
          <>
            <Button
              size="sm"
              variant="outline"
              aria-disabled={offset === 0}
              onClick={() => {
                if (offset > 0) setOffset(offset - detailBytes);
              }}
            >
              {t("liveCompare.previous")}
            </Button>
            <Button
              size="sm"
              variant="outline"
              aria-disabled={end >= length}
              onClick={() => {
                if (end < length) setOffset(end);
              }}
            >
              {t("liveCompare.next")}
            </Button>
          </>
        )}
        <Button
          size="sm"
          className="ms-auto"
          variant="outline"
          onClick={onClose}
        >
          {t("liveCompare.close")}
        </Button>
      </div>
      <pre
        key={offset}
        data-surface="reading"
        tabIndex={length > previewBytes ? 0 : undefined}
      >
        {formatHex(bytePage(row, offset, detailBytes) ?? new Uint8Array())}
      </pre>
    </section>
  );
}

function useReceiveRows({ items, source, unavailable }: PaneSource) {
  const { hostId, instanceEpoch, sessionId, sessionEpoch } = source ?? {};
  return useMemo(
    () =>
      !unavailable && hostId && instanceEpoch && sessionId && sessionEpoch
        ? liveReceiveRows(items, {
            hostId,
            instanceEpoch,
            sessionId,
            sessionEpoch,
          })
        : [],
    [items, unavailable, hostId, instanceEpoch, sessionId, sessionEpoch],
  );
}

function bytePage(
  row: Extract<ReceiveComparisonRow, { kind: "rx" }>,
  from: number,
  budget: number,
) {
  const length = row.end - row.start;
  return sliceRawBytes(
    row.event.payload.bytesBase64,
    length,
    from,
    Math.min(Number(length), from + budget),
  );
}

function ComparisonPane({
  keyboardHint,
  pane,
  rows,
  alignment,
  onAnchor,
  inspectedKey,
  onInspect,
}: {
  keyboardHint: string;
  pane: PaneSource;
  rows: readonly ReceiveComparisonRow[];
  alignment?: Alignment;
  onAnchor: (side: Side, row: ReceiveComparisonRow) => void;
  inspectedKey?: string;
  onInspect: (
    side: Side,
    row: ReceiveComparisonRow,
    trigger: HTMLButtonElement,
  ) => void;
}) {
  const { t } = useI18n();
  const viewport = useRef<HTMLDivElement>(null);
  const previousSide = useRef(pane.side);
  const pendingFocus = useRef<number | null>(null);
  const suppressedTop = useRef<number | undefined>(undefined);
  const lastAnchor = useRef<string | undefined>(undefined);
  const [view, setView] = useState({ top: 0, height: 280 });
  const index = alignment
    ? rows.findIndex((row) => row.key === alignment.targetKey)
    : -1;
  const first = Math.max(0, Math.floor(view.top / rowHeight) - 3);
  const last = Math.ceil((view.top + view.height) / rowHeight) + 3;
  const scrollLabel = t("liveCompare.records", { pane: pane.label });
  const { identity, positions, beforeSwap } = pane;
  const currentRows = useEffectEvent(() => rows);

  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element) return;
    // 只记读流身份与行坐标，时间轴打开期间即使缓存裁剪也不误定位到另一条记录。
    const cache = positions.current;
    const saved = cache.get(identity);
    cache.delete(identity);
    if (saved) {
      const index = currentRows().findIndex((row) => row.key === saved.key);
      if (index >= 0) {
        element.scrollTop = index * rowHeight + saved.inset;
        suppressedTop.current = element.scrollTop;
      }
    }
    const measure = () =>
      setView({ top: element.scrollTop, height: element.clientHeight });
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    const measurements = beforeSwap.current;
    measurements.add(measure);
    measure();
    return () => {
      measurements.delete(measure);
      observer.disconnect();
      if (element.contains(element.ownerDocument.activeElement))
        restoreComparisonFocus(
          element.closest(".workbench-live-compare"),
          element.dataset.compareSide,
          element,
        );
      const top = element.scrollTop;
      const row = currentRows()[Math.floor(top / rowHeight)];
      if (row)
        cache.set(identity, {
          key: row.key,
          inset: top % rowHeight,
        });
    };
  }, [identity, positions, beforeSwap]);

  useLayoutEffect(() => {
    if (previousSide.current === pane.side) return;
    previousSide.current = pane.side;
    lastAnchor.current = undefined;
    const element = viewport.current;
    if (!element) return;
    // 交换面板会移动 DOM 节点，浏览器可能把位置重置到顶部且不触发滚动事件。
    element.scrollTop = view.top;
    suppressedTop.current = element.scrollTop;
  }, [pane.side, view.top]);

  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element || index < 0) return;
    lastAnchor.current = undefined;
    const before = element.scrollTop;
    element.scrollTop = index * rowHeight;
    if (before !== element.scrollTop) {
      suppressedTop.current = element.scrollTop;
      setView({ top: element.scrollTop, height: element.clientHeight });
    }
  }, [index, alignment]);

  useLayoutEffect(() => {
    const target = pendingFocus.current;
    if (target === null) return;
    pendingFocus.current = null;
    viewport.current
      ?.querySelector<HTMLElement>(`[data-record-index="${target}"]`)
      ?.focus({ preventScroll: true });
  }, [view]);

  return (
    <div className="workbench-live-compare-pane">
      <label className="grid min-w-0 gap-1 text-sm">
        {pane.label}
        {pane.picker}
      </label>
      {(pane.source || pane.disconnected) && (
        <div
          ref={viewport}
          tabIndex={0}
          role="region"
          data-compare-side={pane.side}
          aria-label={scrollLabel}
          aria-describedby={keyboardHint}
          onKeyDown={(event) => {
            const key = event.nativeEvent;
            if (
              !rows.length ||
              key.isComposing ||
              key.keyCode === 229 ||
              key.altKey ||
              key.metaKey ||
              key.ctrlKey ||
              key.shiftKey
            )
              return;
            const log = event.currentTarget;
            const target = event.target;
            if (!(target instanceof HTMLElement)) return;
            const at =
              target === log
                ? Math.floor(log.scrollTop / rowHeight)
                : Number(target.dataset.recordIndex);
            if (!Number.isInteger(at)) return;
            let next;
            switch (event.key) {
              case "Enter":
                if (target !== log || !isInitialShortcutPress(key)) return;
                next = at;
                break;
              case "ArrowDown":
                next = target === log ? at : at + 1;
                break;
              case "ArrowUp":
                next = at - 1;
                break;
              case "Home":
                next = 0;
                break;
              case "End":
                next = rows.length - 1;
                break;
              case "PageUp":
              case "PageDown":
                if (target === log) return;
                next =
                  at +
                  (event.key === "PageUp" ? -1 : 1) *
                    Math.max(1, Math.floor(log.clientHeight / rowHeight));
                break;
              default:
                return;
            }
            event.preventDefault();
            next = Math.max(0, Math.min(rows.length - 1, next));
            pendingFocus.current = next;
            const top = next * rowHeight;
            if (top < log.scrollTop) log.scrollTop = top;
            else if (top + rowHeight > log.scrollTop + log.clientHeight)
              log.scrollTop = top + rowHeight - log.clientHeight;
            setView({ top: log.scrollTop, height: log.clientHeight });
          }}
          data-surface="reading"
          className="workbench-live-compare-log app-scroll-region"
          onScroll={(event) => {
            const element = event.currentTarget;
            setView({ top: element.scrollTop, height: element.clientHeight });
            const suppressed = suppressedTop.current;
            suppressedTop.current = undefined;
            if (
              suppressed !== undefined &&
              Math.abs(element.scrollTop - suppressed) < 1
            )
              return;
            const row =
              rows[
                Math.min(
                  rows.length - 1,
                  Math.floor(element.scrollTop / rowHeight),
                )
              ];
            if (!row || row.key === lastAnchor.current) return;
            lastAnchor.current = row.key;
            onAnchor(pane.side, row);
          }}
        >
          {rows.length ? (
            <ol
              className="workbench-live-compare-rows"
              style={{ height: rows.length * rowHeight }}
            >
              {rows.slice(first, last).map((row, relative) => {
                const match = index === first + relative;
                return (
                  <li
                    key={row.key}
                    style={{
                      top: (first + relative) * rowHeight,
                      height: rowHeight,
                    }}
                    data-aligned={match || undefined}
                    data-source-event={
                      row.kind === "rx" ? row.event.eventSeq : undefined
                    }
                  >
                    {row.kind === "rx" ? (
                      <Button
                        variant="ghost"
                        type="button"
                        className="workbench-live-compare-row"
                        tabIndex={-1}
                        data-record-index={first + relative}
                        aria-expanded={inspectedKey === row.key}
                        onClick={(event) =>
                          onInspect(pane.side, row, event.currentTarget)
                        }
                      >
                        <span className="workbench-live-compare-coordinates">
                          <span>
                            {t("liveCompare.event", {
                              value: row.event.eventSeq,
                            })}
                          </span>
                          <span>
                            {t("liveCompare.offset", {
                              value: row.event.payload.byteStart,
                            })}
                          </span>
                          <time
                            title={
                              row.event.time.sourceWallTime ??
                              row.event.time.receivedWallTime
                            }
                          >
                            {(
                              row.event.time.sourceWallTime ??
                              row.event.time.receivedWallTime
                            ).slice(11, 23)}
                          </time>
                        </span>
                        <span className="workbench-live-compare-bytes">
                          {formatHex(
                            bytePage(row, 0, previewBytes) ?? new Uint8Array(),
                          )}
                          {row.end - row.start > previewBytes ? " …" : ""}
                        </span>
                      </Button>
                    ) : (
                      <div
                        tabIndex={-1}
                        data-record-index={first + relative}
                        className="workbench-live-compare-boundary"
                      >
                        {t(
                          row.kind === "gap"
                            ? "liveCompare.gap"
                            : "liveCompare.configuration",
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ol>
          ) : pane.disconnected ? (
            <p role="status" className="p-3 text-sm">
              {t("workbench.disconnected")}
            </p>
          ) : (
            <p className="p-3 text-sm text-muted-foreground">
              {t(
                pane.unavailable
                  ? "liveCompare.unavailable"
                  : "liveCompare.empty",
              )}
            </p>
          )}
        </div>
      )}
      {pane.trimmed && (
        <p className="text-xs text-muted-foreground">
          {t("liveCompare.trimmed")}
        </p>
      )}
    </div>
  );
}
