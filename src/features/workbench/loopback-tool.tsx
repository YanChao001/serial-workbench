import {
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { guardControlActivation } from "@/commands/guard-action-enter";
import {
  ContractValidationError,
  type Operation,
  type StreamItem,
  type Target,
} from "@serial-workbench/contracts";
import {
  RoundCountdown,
  waitForRound,
  type RoundWait,
} from "./loopback-interval";
import { validateSourceRange } from "../../../packages/contracts/src/generated/validators.mjs";
import {
  matchesSessionOperation,
  sameSessionIdentity,
} from "@/lib/host-target";
import { isOperationActive } from "@/lib/operation-state";
import { Button } from "@/components/ui/button";
import { CompactLabel } from "@/components/compact-label";
import { Checkbox } from "@/components/ui/checkbox";
import { NumericDraftInput } from "./numeric-draft-input";
import { readVerifiedFile } from "@/lib/host-reader";
import { nativeErrorCode, nativeErrorText } from "@/lib/native-error";
import { isRecord } from "@/lib/settings-model";
import type {
  HostContextValue,
  HostInvocation,
} from "@/providers/host-context";
import { useI18n } from "@/providers/i18n";
import { formatByteSize, formatElapsedTime } from "./metric-format";
import {
  MemoryTrend,
  SeriesExport,
  seriesMemory,
  seriesFrames,
  seriesTotals,
  type LoopbackSeries,
} from "./loopback-series";
import { reviewLoopback } from "./loopback-review";

export const loopbackAction = "swb.builtin.automation.loopback";

const limits = {
  frameBytes: { min: 24, max: 256, initial: "64" },
  count: { min: 1, max: 16, initial: "4" },
  seed: { min: 0, max: 4294967295, initial: "1" },
  timeoutMs: { min: 50, max: 5000, initial: "500" },
} as const;
type Field = keyof typeof limits;
const fields = Object.keys(limits) as Field[];
const initial = {
  frameBytes: limits.frameBytes.initial,
  count: limits.count.initial,
  seed: limits.seed.initial,
  timeoutMs: limits.timeoutMs.initial,
};
type Settings = Record<Field, number>;
type LoopbackSource = "virtual_echo" | "serial_loopback";
type Access = Pick<
  HostContextValue,
  "invoke" | "waitForOperation" | "readFile"
> & {
  target: Target;
  port: string;
  source: LoopbackSource;
  origin: LoopbackSeries["origin"];
  metrics?: (signal: AbortSignal) => Promise<{ rssBytes: string }>;
  prepare(
    params: Settings & { wired: boolean },
    signal: AbortSignal,
    continuing: boolean,
  ): Promise<HostInvocation>;
  cancel?: (operation: Operation, signal: AbortSignal) => Promise<void>;
};

const outcomes = [
  "completed",
  "duration_limit",
  "marker_mismatch",
  "missing_bytes",
  "response_timeout",
  "unexpected_bytes",
  "source_changed",
  "transmit_unconfirmed",
  "timing_unavailable",
] as const;
const frameOutcomes = ["compared", ...outcomes] as const;

function matches(operation: Operation, target: Target) {
  return (
    operation.actionId === loopbackAction &&
    matchesSessionOperation(operation, target)
  );
}

const nonnegative = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;

async function readResult(
  access: Access,
  completed: Operation,
  signal: AbortSignal,
) {
  const reference =
    completed.result?.kind === "reference"
      ? completed.result.value.resultRef
      : undefined;
  if (
    reference?.kind !== "plugin_result" ||
    reference.hostId !== access.target.hostId ||
    reference.id !== completed.operationId
  )
    throw new ContractValidationError(
      "Loopback result belongs to another operation",
    );
  const payload = await readVerifiedFile(reference, access.readFile, signal);
  const value: unknown = JSON.parse(
    new TextDecoder("utf-8", { fatal: true }).decode(payload),
  );
  signal.throwIfAborted();
  if (!isRecord(value))
    throw new ContractValidationError("Invalid loopback report");
  const outcome = outcomes.find((item) => item === value.outcome);
  const {
    frames,
    seed,
    runTag,
    frameBytes,
    sentBytes,
    comparedBits,
    bitErrors,
    bitErrorRate,
    throughputBytesPerSecond,
    latencyNs,
  } = value;
  if (
    !outcome ||
    value.source !== access.source ||
    !nonnegative(seed) ||
    !Number.isInteger(seed) ||
    seed > limits.seed.max ||
    typeof runTag !== "string" ||
    !/^[0-9a-f]{16}$/.test(runTag) ||
    !nonnegative(frameBytes) ||
    !Number.isInteger(frameBytes) ||
    frameBytes < limits.frameBytes.min ||
    frameBytes > limits.frameBytes.max ||
    !nonnegative(sentBytes) ||
    !nonnegative(comparedBits) ||
    !nonnegative(bitErrors) ||
    bitErrors > comparedBits ||
    !(
      bitErrorRate === null ||
      (nonnegative(bitErrorRate) && bitErrorRate <= 1)
    ) ||
    !(
      throughputBytesPerSecond === null || nonnegative(throughputBytesPerSecond)
    ) ||
    !(
      latencyNs === null ||
      (isRecord(latencyNs) && nonnegative(latencyNs.mean))
    ) ||
    !Array.isArray(frames) ||
    frames.length > limits.count.max
  )
    throw new ContractValidationError("Invalid loopback report");
  const report = {
    target: access.target,
    requestedFrames: value.requestedFrames,
    comparedFrames: value.comparedFrames,
    outcome,
    seed,
    runTag,
    frameBytes,
    sentBytes,
    comparedBits,
    bitErrors,
    bitErrorRate,
    throughputBytesPerSecond,
    latencyMs: latencyNs === null ? null : Number(latencyNs.mean) / 1e6,
    frames: frames.map((frame: unknown, index) => {
      if (!isRecord(frame))
        throw new ContractValidationError("Invalid loopback frame");
      const state = frameOutcomes.find((item) => item === frame.outcome);
      if (
        !state ||
        frame.sequence !== index + 1 ||
        !nonnegative(frame.receivedBytes) ||
        !Number.isInteger(frame.receivedBytes) ||
        frame.receivedBytes > frameBytes ||
        typeof frame.operationId !== "string"
      )
        throw new ContractValidationError("Invalid loopback frame");
      const { bitErrors, comparedBits, latencyNs } = frame;
      let measurement;
      if (
        state === "compared" &&
        bitErrors !== undefined &&
        comparedBits !== undefined &&
        latencyNs !== undefined
      ) {
        if (
          !nonnegative(bitErrors) ||
          !Number.isInteger(bitErrors) ||
          // The 16-byte marker identifies the run, seed and sequence.
          comparedBits !== (frameBytes - 16) * 8 ||
          bitErrors > comparedBits ||
          frame.receivedBytes !== frameBytes ||
          !nonnegative(latencyNs)
        )
          throw new ContractValidationError("Invalid loopback comparison");
        measurement = { bitErrors, comparedBits, latencyNs };
      }
      const source = frame.source;
      if (
        source !== undefined &&
        (!validateSourceRange(source) ||
          source.direction !== "rx" ||
          !sameSessionIdentity(source, access.target))
      )
        throw new ContractValidationError("Invalid loopback source");
      return {
        state,
        measurement,
        sequence: index + 1,
        receivedBytes: frame.receivedBytes,
        operationId: frame.operationId,
        source,
      };
    }),
  };
  // The plugin withholds the mean for mixed clocks or overlapping frames.
  let pairs = 0;
  let totalNs = 0;
  if (report.latencyMs !== null) {
    let previous: number | undefined;
    for (const frame of report.frames) {
      const current = frame.measurement?.latencyNs;
      if (previous !== undefined && current !== undefined) {
        totalNs += Math.abs(current - previous);
        pairs++;
      }
      previous = current;
    }
  }
  return {
    ...report,
    roundTripVariation:
      pairs && Number.isFinite(totalNs)
        ? { pairs, meanAbsoluteDeltaMs: totalNs / pairs / 1e6 }
        : null,
  };
}

type Result = Awaited<ReturnType<typeof readResult>>;
function seriesRound(
  report: Result,
  settings: Settings,
  operationId: string,
  elapsedMs: number,
) {
  const {
    frames,
    outcome,
    runTag,
    frameBytes,
    sentBytes,
    bitErrors,
    comparedBits,
    latencyMs,
    throughputBytesPerSecond,
  } = report;
  // A duration limit is checked before sending the next frame.
  const failedFrame = outcome !== "completed" && outcome !== "duration_limit";
  const last = failedFrame ? frames.at(-1) : undefined;
  const compared = failedFrame ? frames.slice(0, -1) : frames;
  const measuredErrors = compared.reduce(
    (sum, frame) => sum + (frame.measurement?.bitErrors ?? 0),
    0,
  );
  const allMeasured = compared.every((frame) => frame.measurement);
  const confirmedFrames =
    outcome === "transmit_unconfirmed" ? compared.length : frames.length;
  if (
    report.seed !== settings.seed ||
    frameBytes !== settings.frameBytes ||
    frames.length > settings.count ||
    (outcome === "completed"
      ? frames.length !== settings.count
      : compared.length >= settings.count) ||
    (failedFrame && last?.state !== outcome) ||
    (outcome === "missing_bytes" &&
      (!last?.receivedBytes || last.receivedBytes >= frameBytes)) ||
    report.requestedFrames !== settings.count ||
    report.comparedFrames !== compared.length ||
    compared.some(
      (frame) =>
        frame.state !== "compared" || frame.receivedBytes !== frameBytes,
    ) ||
    measuredErrors > bitErrors ||
    (allMeasured && measuredErrors !== bitErrors) ||
    (sentBytes !== frameBytes * confirmedFrames &&
      sentBytes !== frameBytes * frames.length) ||
    comparedBits !== (frameBytes - 16) * 8 * compared.length ||
    !Number.isInteger(bitErrors)
  )
    throw new ContractValidationError("Inconsistent loopback series report");

  const row = {
    operationId,
    elapsedMs,
    runTag,
    firstErrorSequence: allMeasured
      ? (compared.find((frame) => frame.measurement?.bitErrors)?.sequence ??
        null)
      : null,
    sentBytes,
    comparedBits,
    bitErrors,
    latencyMs,
    frameLatencyNs: compared.map((frame) =>
      latencyMs === null ? null : (frame.measurement?.latencyNs ?? null),
    ),
    roundTripVariation: report.roundTripVariation,
    throughputBytesPerSecond,
  };
  if (outcome === "completed") return { row };
  return {
    interruptedRound: {
      ...row,
      outcome,
      confirmedFrames,
      comparedFrames: compared.length,
      missingBytes:
        last && (outcome === "response_timeout" || outcome === "missing_bytes")
          ? frameBytes - last.receivedBytes
          : null,
      lastFrame: last
        ? {
            sequence: last.sequence,
            operationId: last.operationId,
            receivedBytes: last.receivedBytes,
          }
        : null,
    },
  };
}

const maxRounds = 100;
const maxInterval = 3600;

export function LoopbackTool({
  access,
  operations,
  sourceItems,
}: {
  access?: Access;
  sourceItems?: readonly StreamItem[];
  operations: readonly Operation[];
}) {
  const { t, language } = useI18n();
  const [draft, setDraft] = useState<Record<Field, string>>(initial);
  const [intervalDraft, setIntervalDraft] = useState("0");
  const [waitingRound, setWaitingRound] = useState<RoundWait>();
  const stopButton = useRef<HTMLButtonElement>(null);
  const pauseButton = useRef<HTMLButtonElement>(null);
  const intervalRequest = useRef<AbortController | null>(null);
  const [stopOnBitError, setStopOnBitError] = useState(false);
  const [roundDraft, setRoundDraft] = useState("1");
  const [series, setSeries] = useState<LoopbackSeries>();
  const [samples, setSamples] = useState<Record<string, string>>({});
  const sampleRequest = useRef<AbortController | null>(null);
  const [running, setRunning] = useState(false);
  const [interrupting, setInterrupting] = useState(false);
  const stopRequested = useRef<"user_stop" | "access_lost" | undefined>(
    undefined,
  );
  const validationId = useId();
  const portId = useId();
  const [confirmedWiring, setConfirmedWiring] = useState<string>();
  const wiringTarget =
    access?.source === "serial_loopback"
      ? JSON.stringify([access.port, access.origin])
      : undefined;
  const wired = wiringTarget !== undefined && wiringTarget === confirmedWiring;
  const [submitted, setSubmitted] = useState<Operation>();
  const [starting, setStarting] = useState(false);
  const [stopping, setStopping] = useState<string>();
  const [notice, setNotice] = useState<
    | "not_submitted"
    | "access_lost"
    | {
        error: unknown;
        cancelled?: boolean;
        nextRound?: boolean;
      }
  >();
  const [result, setResult] = useState<{ id: string; report: Result }>();
  const startRequest = useRef<AbortController | null>(null);
  const admissionRequest = useRef<AbortController | null>(null);
  const stopRequest = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      sampleRequest.current?.abort();
      intervalRequest.current?.abort();
      startRequest.current?.abort();
      // Closing the panel must not withdraw a stop the user already requested.
      if (stopRequested.current !== "user_stop") {
        admissionRequest.current?.abort();
        stopRequest.current?.abort();
      }
    },
    [],
  );

  const projected =
    access &&
    operations.reduce<Operation | undefined>(
      (last, item) =>
        matches(item, access.target) &&
        (!submitted || item.operationId === submitted.operationId)
          ? item
          : last,
      undefined,
    );
  const operation =
    submitted && !isOperationActive(submitted.state)
      ? submitted
      : (projected ?? submitted);
  const active = operation && isOperationActive(operation.state);
  const id = operation?.operationId;
  async function settle(
    access: Access,
    operation: Operation,
    signal: AbortSignal,
  ) {
    const expectedId = operation.operationId;
    try {
      const completed = await access.waitForOperation(
        operation,
        signal,
        "terminal",
      );
      signal.throwIfAborted();
      if (
        !matches(completed, access.target) ||
        completed.operationId !== expectedId ||
        isOperationActive(completed.state)
      )
        throw new ContractValidationError("Unexpected loopback operation");
      // 操作被活动列表淘汰后仍保留已确认的终态。
      setSubmitted((current) =>
        current?.operationId === expectedId ? completed : current,
      );
      if (completed.state !== "succeeded" || completed.error) {
        setNotice({
          error: completed.error,
          cancelled:
            completed.state === "cancelled" ||
            completed.error?.code === "CANCELLED",
        });
        return;
      }
      const report = await readResult(access, completed, signal);
      signal.throwIfAborted();
      setResult({ id: expectedId, report });
      return report;
    } catch (error) {
      if (!signal.aborted)
        setNotice({
          error,
          cancelled:
            nativeErrorCode(error) === "CANCELLED" ||
            operation.state === "cancelled",
        });
    }
  }
  const observe = useEffectEvent((expectedId: string, signal: AbortSignal) => {
    if (access && operation?.operationId === expectedId)
      void settle(access, operation, signal);
  });
  useEffect(() => {
    if (!id || submitted || startRequest.current) return;
    const controller = new AbortController();
    observe(id, controller.signal);
    return () => controller.abort();
  }, [id, submitted]);
  // 接线确认只属于当前端口与线路配置。准备结果晚到时，不能凭旧确认提交。
  useLayoutEffect(() => {
    if (access && (confirmedWiring === undefined || wired)) return;
    if (confirmedWiring !== undefined) setConfirmedWiring(undefined);
    stopRequested.current ??= "access_lost";
    intervalRequest.current?.abort();
  }, [access, confirmedWiring, wired]);

  const settings = {
    frameBytes: Number(draft.frameBytes),
    count: Number(draft.count),
    seed: Number(draft.seed),
    timeoutMs: Number(draft.timeoutMs),
  };
  const invalid = fields.find(
    (field) =>
      !/^[0-9]+$/.test(draft[field]) ||
      !Number.isSafeInteger(settings[field]) ||
      settings[field] < limits[field].min ||
      settings[field] > limits[field].max,
  );
  const durationInvalid = settings.count * settings.timeoutMs > 15000;
  const physical = access?.source === "serial_loopback";
  const virtual = access?.source === "virtual_echo";
  const rounds = virtual ? Number(roundDraft) : 1;
  const badRounds =
    virtual &&
    (!/^[0-9]+$/.test(roundDraft) || rounds < 1 || rounds > maxRounds);
  const multiRound = virtual && !badRounds && rounds > 1;
  const interval = multiRound ? Number(intervalDraft) : 0;
  const badInterval =
    multiRound && (!/^[0-9]+$/.test(intervalDraft) || interval > maxInterval);
  const rangeProblem = invalid
    ? {
        label: t(`loopback.field.${invalid}`),
        min: limits[invalid].min,
        max: limits[invalid].max,
      }
    : badRounds
      ? { label: t("loopback.rounds"), min: 1, max: maxRounds }
      : badInterval
        ? { label: t("loopback.interval"), min: 0, max: maxInterval }
        : undefined;
  const validation = rangeProblem
    ? `${rangeProblem.label} · ${t("workbench.integerRange", { min: rangeProblem.min, max: rangeProblem.max })}`
    : durationInvalid
      ? t("loopback.duration")
      : undefined;
  const busy = running || active;
  const canStart =
    access &&
    !busy &&
    !rangeProblem &&
    !durationInvalid &&
    (!physical || wired);
  const report = result?.id === id ? result?.report : undefined;
  const instanceEpoch = access?.origin.instanceEpoch;
  const review = useMemo(
    () =>
      report && sourceItems && instanceEpoch
        ? reviewLoopback(sourceItems, instanceEpoch, report)
        : [],
    [sourceItems, instanceEpoch, report],
  );
  const verified = review.filter((pair) => pair !== undefined);
  const formatter = new Intl.NumberFormat(language, {
    maximumSignificantDigits: 5,
  });
  const number = (value: number | null) =>
    value === null ? t("loopback.notMeasured") : formatter.format(value);

  const incompleteSeries = series && series.rows.length < series.total;
  const frameCounts = series && seriesFrames(series);
  const totals = useMemo(
    () => seriesTotals(series?.rows ?? []),
    [series?.rows],
  );
  const latency = totals.latency;
  const memory = seriesMemory(series?.rows ?? [], samples);
  const delta = memory?.changeBytes;
  const change = !delta
    ? t("loopback.notMeasured")
    : delta.startsWith("-")
      ? "-" + formatByteSize(delta.slice(1))
      : (delta === "0" ? "" : "+") + formatByteSize(delta);

  async function start() {
    if (!canStart || !access || startRequest.current) return;
    const request = new AbortController();
    const { signal } = request;
    stopRequest.current?.abort();
    stopRequest.current = null;
    setStopping(undefined);
    startRequest.current = request;
    stopRequested.current = undefined;
    setNotice(undefined);
    setInterrupting(false);
    setRunning(true);
    const startedAt = performance.now();
    const plan = {
      origin: access.origin,
      total: rounds,
      settings: { ...settings, intervalSeconds: interval, stopOnBitError },
    };
    const rows: LoopbackSeries["rows"] = [];
    let reason: LoopbackSeries["stopReason"];
    const ids = new Set<string>();
    let readMetrics = access.metrics;
    // Only one observation in flight. A slow Host must never delay the next write.
    async function sampleMemory(runTag: string) {
      if (!readMetrics || sampleRequest.current) return;
      const controller = new AbortController();
      sampleRequest.current = controller;
      try {
        const { rssBytes } = await readMetrics(controller.signal);
        if (!controller.signal.aborted)
          setSamples((previous) => ({ ...previous, [runTag]: rssBytes }));
      } catch (error) {
        if (nativeErrorCode(error) === "PERMISSION_DENIED")
          readMetrics = undefined;
      } finally {
        if (sampleRequest.current === controller) sampleRequest.current = null;
      }
    }
    try {
      for (let round = 0; round < rounds; round++) {
        signal.throwIfAborted();
        setStarting(true);
        const input = await access.prepare(
          { ...settings, wired: physical && wired },
          signal,
          // 上次测试也会取得并释放租约，显式重启时同样需要刷新虚拟会话版本。
          round > 0 || (virtual && submitted !== undefined),
        );
        signal.throwIfAborted();
        if (stopRequested.current) {
          if (!round)
            setNotice(
              stopRequested.current === "user_stop"
                ? "not_submitted"
                : "access_lost",
            );
          break;
        }
        const admission = new AbortController();
        admissionRequest.current = admission;
        const accepted = await access.invoke(input, admission.signal);
        admissionRequest.current = null;
        if (!matches(accepted, access.target) || ids.has(accepted.operationId))
          throw new ContractValidationError("Unexpected loopback admission");
        const needsCancel =
          stopRequested.current &&
          isOperationActive(accepted.state) &&
          accepted.state !== "cancel_requested";
        if (signal.aborted) {
          if (needsCancel && stopRequested.current === "user_stop")
            await access.cancel?.(accepted, admission.signal);
          return;
        }
        ids.add(accepted.operationId);
        if (!round) {
          sampleRequest.current?.abort();
          sampleRequest.current = null;
          setSamples({});
          setSeries(rounds > 1 ? { ...plan, rows: [] } : undefined);
        }
        setResult(undefined);
        setSubmitted(accepted);
        setStarting(false);
        if (needsCancel) void cancel(accepted);
        const measured = await settle(access, accepted, signal);
        if (!measured || rounds === 1) break;
        if (rows.some((row) => row.runTag === measured.runTag))
          throw new ContractValidationError("Repeated loopback run");
        const result = seriesRound(
          measured,
          settings,
          accepted.operationId,
          Math.floor(performance.now() - startedAt),
        );
        if (result.interruptedRound) {
          setSeries({
            ...plan,
            rows,
            interruptedRound: result.interruptedRound,
            stopReason: "round_interrupted",
          });
          break;
        }
        rows.push(result.row);
        const stopForErrors =
          !stopRequested.current &&
          stopOnBitError &&
          result.row.bitErrors > 0 &&
          rows.length < rounds;
        setSeries({
          ...plan,
          rows: [...rows],
          stopReason: stopForErrors ? "bit_errors" : undefined,
        });
        void sampleMemory(measured.runTag);
        if (stopRequested.current || stopForErrors) break;
        if (interval && round + 1 < rounds) {
          // 只取消轮间等待。已接纳的操作仍按原任务回执结算。
          const pause = new AbortController();
          intervalRequest.current = pause;
          try {
            await waitForRound(
              round + 2,
              interval,
              pause.signal,
              setWaitingRound,
            );
          } finally {
            intervalRequest.current = null;
            if (!signal.aborted) {
              if (pauseButton.current === document.activeElement)
                stopButton.current?.focus();
              setWaitingRound(undefined);
            }
          }
          if (stopRequested.current || signal.aborted) break;
        }
      }
    } catch (error) {
      if (nativeErrorCode(error) === "AUTOMATION_SESSION_CHANGED")
        reason = "session_changed";
      if (!signal.aborted) setNotice({ error, nextRound: rows.length > 0 });
    } finally {
      admissionRequest.current = null;
      if (startRequest.current === request) startRequest.current = null;
      if (!signal.aborted) {
        if (rows.length > 0 && rows.length < rounds) {
          // 只补记本次已接纳的序列，保留已核验的误码和中断轮结果。
          const stopReason =
            stopRequested.current ?? reason ?? "round_unverified";
          setSeries((current) =>
            current?.settings === plan.settings && !current.stopReason
              ? { ...current, stopReason }
              : current,
          );
        }
        setStarting(false);
        setRunning(false);
      }
    }
  }

  const stopDisabled =
    (starting
      ? interrupting
      : !active && (!running || rounds === 1 || interrupting)) ||
    (!access?.cancel && !waitingRound) ||
    (stopping !== undefined && stopping === id) ||
    operation?.state === "cancel_requested";

  function stop() {
    if (stopDisabled) return;
    stopRequested.current ??= "user_stop";
    setInterrupting(true);
    intervalRequest.current?.abort();
    if (!starting && active && operation) void cancel(operation);
  }

  async function cancel(operation: Operation) {
    if (!access?.cancel || stopRequest.current) return;
    const request = new AbortController();
    stopRequest.current = request;
    setStopping(operation.operationId);
    setNotice(undefined);
    try {
      await access.cancel(operation, request.signal);
    } catch (error) {
      if (!request.signal.aborted) {
        setStopping(undefined);
        setNotice({ error });
      }
    } finally {
      if (stopRequest.current === request) stopRequest.current = null;
    }
  }

  return (
    <section
      className="workbench-tool-form workbench-tool-form-fixed text-sm"
      onKeyDownCapture={guardControlActivation}
    >
      {access ? (
        <div className="grid min-w-0 shrink-0 gap-2">
          <p className="flex min-w-0 items-center gap-2">
            <span className="min-w-0 truncate font-medium" title={access.port}>
              <span aria-hidden="true">
                <CompactLabel name={access.port} />
              </span>
              <span className="sr-only" id={portId}>
                {access.port}
              </span>
            </span>
            <span className="shrink-0 border-s ps-2 text-muted-foreground">
              {t(`loopback.source.${access.source}`)}
            </span>
          </p>
          {physical && (
            <label key={wiringTarget} className="flex items-center gap-2">
              <Checkbox
                aria-labelledby={portId + "-wiring " + portId}
                checked={wired}
                onCheckedChange={(value) =>
                  setConfirmedWiring(value === true ? wiringTarget : undefined)
                }
                disabled={busy}
              />
              <span id={portId + "-wiring"}>{t("loopback.wired")}</span>
            </label>
          )}
        </div>
      ) : (
        <p role="status">{t("loopback.unavailable")}</p>
      )}
      <div className="workbench-tool-page grid flex-1 content-start gap-3">
        <div className="workbench-form-grid workbench-form-grid-pair">
          {fields.map((field) => {
            const affected =
              invalid === field ||
              (!rangeProblem &&
                durationInvalid &&
                (field === "count" || field === "timeoutMs"));
            return (
              <label key={field} className="workbench-form-row">
                <span>{t(`loopback.field.${field}`)}</span>
                <NumericDraftInput
                  step={1}
                  min={limits[field].min}
                  max={limits[field].max}
                  value={draft[field]}
                  disabled={busy || !access}
                  aria-invalid={affected || undefined}
                  aria-describedby={affected ? validationId : undefined}
                  onValueChange={(value) => {
                    setDraft((current) => ({ ...current, [field]: value }));
                  }}
                />
              </label>
            );
          })}
          {virtual && (
            <label className="workbench-form-row">
              <span>{t("loopback.rounds")}</span>
              <NumericDraftInput
                min={1}
                max={maxRounds}
                step={1}
                value={roundDraft}
                disabled={busy}
                aria-invalid={badRounds || undefined}
                aria-describedby={
                  badRounds && !invalid ? validationId : undefined
                }
                onValueChange={setRoundDraft}
              />
            </label>
          )}
          {multiRound && (
            <label className="workbench-form-row">
              <span>{t("loopback.interval")}</span>
              <NumericDraftInput
                min={0}
                max={maxInterval}
                step={1}
                value={intervalDraft}
                disabled={busy}
                aria-invalid={badInterval || undefined}
                aria-describedby={
                  badInterval && !invalid ? validationId : undefined
                }
                onValueChange={setIntervalDraft}
              />
            </label>
          )}
        </div>
        {multiRound && (
          <label className="flex items-start gap-2">
            <Checkbox
              checked={stopOnBitError}
              onCheckedChange={(value) => setStopOnBitError(value === true)}
              disabled={busy}
            />
            <span>{t("loopback.stopOnBitError")}</span>
          </label>
        )}
        {multiRound && <p>{t("loopback.seriesHint")}</p>}
        {interval > 0 && !badInterval && (
          <p>
            {t("loopback.waitTotal", {
              time: formatElapsedTime(String((rounds - 1) * interval * 1000)),
            })}
          </p>
        )}
        {series && (
          <div className="grid gap-1 tabular-nums">
            <p role="status">
              {t("loopback.roundProgress", {
                done: series.rows.length,
                total: series.total,
              })}
            </p>
            {frameCounts && (
              <p className="text-xs wrap-anywhere">
                {t("loopback.frameCounts", frameCounts)}
                {!!frameCounts.uncompared &&
                  t("loopback.uncompared", { count: frameCounts.uncompared })}
                {!!frameCounts.unconfirmed &&
                  t("loopback.unconfirmed", { count: frameCounts.unconfirmed })}
                {!busy &&
                  !!frameCounts.unreported &&
                  t("loopback.unreported", { count: frameCounts.unreported })}
              </p>
            )}
            {!!series.rows.length && (
              <p className="text-xs text-muted-foreground wrap-anywhere">
                {memory
                  ? t("loopback.memoryTrend", {
                      count: memory.count,
                      total: series.rows.length,
                      first: formatByteSize(memory.first.bytes),
                      last: formatByteSize(memory.last.bytes),
                      peak: formatByteSize(memory.peak.bytes),
                      peakRound: memory.peak.round,
                      firstRound: memory.first.round,
                      lastRound: memory.last.round,
                      change,
                    })
                  : t("loopback.noMemorySamples")}
              </p>
            )}
            {latency && (
              <p className="select-text text-xs wrap-anywhere">
                {t("loopback.frameLatency", {
                  samples: latency.samples,
                  frames: latency.frames,
                  p50: number(latency.p50Ns / 1e6),
                  p95: number(latency.p95Ns / 1e6),
                  p99: number(latency.p99Ns / 1e6),
                  peak: number(latency.peak.ns / 1e6),
                  round: latency.peak.round,
                  frame: latency.peak.sequence,
                })}
              </p>
            )}
            {totals.firstErrorRound !== null && (
              <p className="select-text">
                {t("loopback.firstError", {
                  count: totals.errorRounds,
                  round: totals.firstErrorRound,
                  frame:
                    totals.firstErrorSequence ?? t("loopback.frameUnknown"),
                })}
              </p>
            )}
            {!!series.rows.length && (
              <details>
                <summary className="cursor-pointer">
                  {t("loopback.roundSummary", {
                    bytes: totals.sentBytes,
                    errors: totals.bitErrors,
                    bits: totals.comparedBits,
                  })}
                </summary>
                <MemoryTrend
                  key={series.rows[0]!.runTag}
                  rows={series.rows}
                  samples={samples}
                />
                <ol
                  className="max-h-40 list-decimal overflow-auto pl-6 wrap-anywhere"
                  tabIndex={0}
                >
                  {series.rows.map((row) => (
                    <li key={row.runTag}>
                      {t("loopback.elapsed", {
                        time: formatElapsedTime(String(row.elapsedMs)),
                      })}{" "}
                      ·{" "}
                      {t("loopback.roundRow", {
                        tag: row.runTag,
                        errors: row.bitErrors,
                        bits: row.comparedBits,
                        latency: number(row.latencyMs),
                        rate: number(row.throughputBytesPerSecond),
                      })}
                      {" · "}
                      <span title={samples[row.runTag]}>
                        {t("loopback.memoryRow", {
                          value: formatByteSize(samples[row.runTag]),
                        })}
                      </span>
                    </li>
                  ))}
                </ol>
              </details>
            )}
            {series.interruptedRound && (
              <p className="text-xs wrap-anywhere">
                {t("loopback.interrupted", {
                  round: series.rows.length + 1,
                  confirmed: series.interruptedRound.confirmedFrames,
                  compared: series.interruptedRound.comparedFrames,
                })}
                {series.interruptedRound.missingBytes !== null && (
                  <>
                    {" "}
                    ·{" "}
                    {series.interruptedRound.missingBytes === 0
                      ? t("loopback.lateResponse")
                      : t("loopback.missingBytes", {
                          bytes: series.interruptedRound.missingBytes,
                        })}
                  </>
                )}
              </p>
            )}
            {(series.rows.length > 0 || series.interruptedRound) && (
              <SeriesExport
                key={
                  series.rows[0]?.operationId ??
                  series.interruptedRound?.operationId
                }
                memory={memory}
                series={series}
                totals={totals}
                samples={samples}
              />
            )}
          </div>
        )}
        {report && (
          <div className="grid gap-2 border-t pt-2">
            <p className="wrap-anywhere select-text text-xs">
              {t("loopback.run", {
                tag: report.runTag,
                seed: report.seed,
                bytes: report.frameBytes,
              })}
            </p>
            <dl className="workbench-form-fields tabular-nums">
              <div className="workbench-form-row">
                <dt>{t("loopback.sent")}</dt>
                <dd>{number(report.sentBytes)} B</dd>
              </div>
              <div className="workbench-form-row">
                <dt>{t("loopback.bits")}</dt>
                <dd>
                  {number(report.bitErrors)} / {number(report.comparedBits)}
                </dd>
              </div>
              <div className="workbench-form-row">
                <dt>{t("loopback.ber")}</dt>
                <dd>
                  {report.bitErrorRate === null
                    ? t("loopback.notMeasured")
                    : number(report.bitErrorRate * 100) + "%"}
                </dd>
              </div>
              <div className="workbench-form-row">
                <dt>{t("loopback.throughput")}</dt>
                <dd>
                  {report.throughputBytesPerSecond === null
                    ? t("loopback.notMeasured")
                    : number(report.throughputBytesPerSecond) + " B/s"}
                </dd>
              </div>
              <div className="workbench-form-row">
                <dt>{t("loopback.latency")}</dt>
                <dd>
                  {report.latencyMs === null
                    ? t("loopback.notMeasured")
                    : number(report.latencyMs) + " ms"}
                </dd>
              </div>
              <div className="workbench-form-row">
                <dt>{t("loopback.variation")}</dt>
                <dd>
                  {report.roundTripVariation
                    ? t("loopback.variationValue", {
                        ms: number(
                          report.roundTripVariation.meanAbsoluteDeltaMs,
                        ),
                        pairs: report.roundTripVariation.pairs,
                      })
                    : t("loopback.notMeasured")}
                </dd>
              </div>
            </dl>
            {verified.length > 0 && (
              <p>
                {t("loopback.review", {
                  total: report.frames.length,
                  checked: verified.length,
                  matching: verified.filter((pair) => pair.tx === pair.rx)
                    .length,
                  repeated: verified.filter((pair) => pair.repeated).length,
                })}
              </p>
            )}
            {report.frames.length > 0 && (
              <details>
                <summary>{t("loopback.details")}</summary>
                <ol className="grid gap-2 text-muted-foreground">
                  {report.frames.map((frame, index) => {
                    const pair = review[index];
                    return (
                      <li key={frame.operationId} className="wrap-anywhere">
                        {t("loopback.frame", {
                          number: frame.sequence,
                          bytes: frame.receivedBytes,
                          outcome: t(`loopback.outcome.${frame.state}`),
                        })}
                        {frame.source?.byteStart &&
                          frame.source.byteEnd &&
                          " · " +
                            t("loopback.range", {
                              start: frame.source.byteStart,
                              end: frame.source.byteEnd,
                            })}
                        {frame.measurement && (
                          <div className="tabular-nums text-foreground">
                            {t("loopback.measurement", {
                              errors: number(frame.measurement.bitErrors),
                              bits: number(frame.measurement.comparedBits),
                              ms: number(frame.measurement.latencyNs / 1e6),
                            })}
                          </div>
                        )}
                        <div className="font-mono">
                          {pair
                            ? t("loopback.crc", {
                                sequence: pair.received ?? "—",
                                tx: pair.tx,
                                rx: pair.rx,
                              })
                            : t("loopback.unverified")}
                          {pair?.repeated && " · " + t("loopback.repeated")}
                        </div>
                        <div className="select-text font-mono">
                          {frame.operationId}
                        </div>
                      </li>
                    );
                  })}
                </ol>
              </details>
            )}
          </div>
        )}
      </div>
      {waitingRound && (
        <RoundCountdown
          key={`${waitingRound.round}-${waitingRound.startedAt}-${waitingRound.paused}`}
          wait={waitingRound}
        />
      )}
      {starting && (
        <p role="status">
          {t(interrupting ? "loopback.stopPending" : "loopback.starting")}
        </p>
      )}
      {active && (
        <p role="status">
          {t(
            stopping === id || operation.state === "cancel_requested"
              ? "loopback.stopping"
              : "loopback.running",
            {
              completed: operation.progress?.completed ?? "0",
              total: operation.progress?.total ?? draft.count,
            },
          )}
        </p>
      )}
      {notice && (
        <p role="status" className="wrap-anywhere">
          {notice === "not_submitted"
            ? t("loopback.notSubmitted")
            : notice === "access_lost"
              ? t("loopback.notSubmittedChanged")
              : notice.cancelled
                ? t("loopback.cancelled")
                : notice.nextRound &&
                    nativeErrorCode(notice.error) ===
                      "AUTOMATION_SESSION_CHANGED"
                  ? t("loopback.nextRoundChanged")
                  : nativeErrorText(notice.error, t)}
        </p>
      )}
      {incompleteSeries && !running && (
        <p role="status">
          {series.stopReason === "bit_errors"
            ? t("loopback.bitErrorStop", {
                round: series.rows.length,
                errors: totals.bitErrors,
              })
            : t("loopback.seriesEnded")}
        </p>
      )}
      {report && (!incompleteSeries || report.outcome !== "completed") && (
        <p role="status">{t(`loopback.outcome.${report.outcome}`)}</p>
      )}
      {validation && (
        <p
          id={validationId}
          role="status"
          className="wrap-anywhere text-destructive"
        >
          {validation}
        </p>
      )}
      <div className="workbench-tool-footer">
        {!busy && !validation && access && (
          <span className="me-auto text-xs tabular-nums wrap-anywhere">
            {t(
              multiRound && stopOnBitError
                ? "loopback.previewLimit"
                : "loopback.preview",
              { bytes: settings.frameBytes * settings.count * rounds },
            )}
          </span>
        )}
        <Button
          type="button"
          onClick={() => void start()}
          disabled={!busy && !canStart}
          aria-disabled={busy || undefined}
        >
          {t("loopback.start")}
        </Button>
        <Button
          type="button"
          variant="outline"
          ref={stopButton}
          onClick={stop}
          aria-disabled={stopDisabled || undefined}
          tabIndex={stopDisabled ? -1 : undefined}
        >
          {t("loopback.stop")}
        </Button>
        {waitingRound && (
          <Button
            type="button"
            variant="outline"
            ref={pauseButton}
            onClick={waitingRound.toggle}
          >
            {t(
              waitingRound.paused
                ? "loopback.resumeWait"
                : "loopback.pauseWait",
            )}
          </Button>
        )}
      </div>
    </section>
  );
}
