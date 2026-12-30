import {
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { Link } from "react-router-dom";
import {
  formatHex,
  parseHex,
  HexInputError,
} from "@serial-workbench/host-client";
import { OptionsSelect } from "@/components/options-select";
import {
  guardActionEnter,
  guardControlActivation,
} from "@/commands/guard-action-enter";
import { Button } from "@/components/ui/button";
import { NumericDraftInput } from "./numeric-draft-input";
import { Textarea } from "@/components/ui/textarea";
import { bytesToBase64 } from "@/lib/base64";
import { useI18n } from "@/providers/i18n";
import { useUnsavedWork } from "@/providers/unsaved-work";
import { changedDraft, ProtocolDraftButton } from "./protocol-draft-button";
import { ModbusWriteReview } from "./modbus-write-review";
import { ModbusWriteValues } from "./modbus-write-values";
import {
  draftCompositionEvents,
  focusDraftIssue,
  keepComposition,
  useDraftInput,
  useDraftPreedit,
  useSingleLinePreedit,
} from "./use-draft-input";
import {
  decodeModbusFrame,
  encodeModbusFrame,
  type ModbusTransport,
} from "../../../packages/plugin-sdk/examples/reference-protocol-fields/modbus-frame";
import {
  parseModbusTimeline,
  timelineAxis,
  timingMilliseconds,
  type TimelineAttempt,
} from "./modbus-timeline-model";
import {
  runModbusTransaction,
  useModbusAction,
  type ModbusTransactionAccess,
} from "./modbus-transaction";

const transports = [
  { value: "rtu", label: "RTU" },
  { value: "ascii", label: "ASCII" },
  { value: "tcp", label: "TCP" },
] as const;

function AttemptTiming({
  attempt,
  timeout,
  lateWindow,
  axis,
}: {
  attempt: TimelineAttempt;
  timeout: number;
  lateWindow: number;
  axis: ReturnType<typeof timelineAxis>;
}) {
  const { t } = useI18n();
  const { tx, response } = attempt;
  if (!tx) return <p>{t("workbench.timeline.noSource")}</p>;
  const first = response ? response.first.ns - tx.ns : 0n;
  const last = response ? response.last.ns - tx.ns : 0n;
  const deadline = BigInt(timeout) * 1_000_000n;
  const window = BigInt(timeout + lateWindow) * 1_000_000n;
  const sharedAxis = axis?.clockId === tx.clockId ? axis : undefined;
  const left = sharedAxis ? sharedAxis.start - tx.ns : first < 0n ? first : 0n;
  const right = sharedAxis
    ? sharedAxis.end - tx.ns
    : last > window
      ? last
      : window;
  const offset = sharedAxis ? tx.ns - sharedAxis.baseline : 0n;
  const percent = (value: bigint) =>
    (Number(value - left) / Number(right - left)) * 100;
  return (
    <>
      <div
        className="relative mx-1 my-2 h-4 rounded-sm bg-muted"
        aria-hidden="true"
      >
        <span
          className="absolute inset-y-0 border-l-2 border-foreground"
          style={{ left: `${percent(0n)}%` }}
        />
        <span
          className="absolute inset-y-0 border-l border-dashed border-muted-foreground"
          style={{ left: `${percent(deadline)}%` }}
        />
        {response ? (
          <span
            className="absolute top-1/2 h-2 min-w-1 -translate-y-1/2 rounded-sm bg-primary"
            style={{
              left: `${percent(first)}%`,
              width: `${percent(last) - percent(first)}%`,
            }}
          />
        ) : null}
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
        <dt>{t("workbench.timeline.clock")}</dt>
        <dd className="break-all font-mono">{tx.clockId}</dd>
        <dt>TX</dt>
        <dd>
          <code>
            {timingMilliseconds(offset)} ms · #{String(tx.event)}
          </code>{" "}
          {t(`workbench.timeline.precision.${tx.source}`)} /{" "}
          {String(tx.resolution)} ns
        </dd>
        <dt>{t("workbench.timeline.deadline")}</dt>
        <dd>
          <code>{timeout} ms</code>
        </dd>
        {response ? (
          <>
            <dt>{response.late ? t("workbench.timeline.late") : "RX"}</dt>
            <dd>
              <code>
                {timingMilliseconds(first)}–{timingMilliseconds(last)} ms
              </code>{" "}
              {t(`workbench.timeline.precision.${response.first.source}`)} /{" "}
              {String(response.first.resolution)} ns
              {response.last.event !== response.first.event ? (
                <>
                  {" "}
                  → {t(
                    `workbench.timeline.precision.${response.last.source}`,
                  )}{" "}
                  / {String(response.last.resolution)} ns
                </>
              ) : null}
            </dd>
            <dt>{t("workbench.timeline.elapsed")}</dt>
            <dd>
              {response.attributionKnown ? (
                <code>{timingMilliseconds(last)} ms</code>
              ) : (
                t("workbench.timeline.indeterminate")
              )}
            </dd>
            <dt>{t("workbench.timeline.span")}</dt>
            <dd>
              <code>{timingMilliseconds(last - first)} ms</code>
            </dd>
            <dt>{t("workbench.timeline.bytes")}</dt>
            <dd>
              <code>
                #{String(response.first.event)}–#{String(response.last.event)} ·
                [{String(response.byteStart)}, {String(response.byteEnd)})
              </code>
            </dd>
            {response.exceptionCode !== undefined ? (
              <>
                <dt>{t("workbench.timeline.exception")}</dt>
                <dd>
                  <code>{response.exceptionCode}</code>
                </dd>
              </>
            ) : null}
          </>
        ) : null}
        {attempt.ignoredFrames ? (
          <>
            <dt>{t("workbench.timeline.ignored")}</dt>
            <dd>
              <code>{attempt.ignoredFrames}</code>
            </dd>
          </>
        ) : null}
      </dl>
    </>
  );
}

const requestTextLimit = 2048;

export default function ModbusTimelineTool({
  access,
}: {
  access: ModbusTransactionAccess;
}) {
  const { t } = useI18n();
  const id = useId();
  const input = useDraftInput(access.available);
  const [transport, setTransport] = useState<ModbusTransport>("rtu");
  const [routing, setRouting] = useState<"gateway" | "direct">("gateway");
  const [request, setRequest] = useState("");
  const [timeout, setTimeoutMs] = useState("1000");
  const [late, setLate] = useState("100");
  const [retry, setRetry] = useState<"0" | "1" | "2">("0");
  const [reviewing, setReviewing] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const [issue, setIssue] = useState(false);
  const frameDraft = useDraftPreedit(request, (text) => {
    setRequest(text);
    setIssue(false);
  });
  const timeoutDraft = useSingleLinePreedit(timeout, setTimeoutMs);
  const lateDraft = useSingleLinePreedit(late, setLate);
  const composing =
    frameDraft.composing || timeoutDraft.composing || lateDraft.composing;
  if (!access.available && composing) {
    frameDraft.reset();
    timeoutDraft.reset();
    lateDraft.reset();
  }
  const [report, setReport] = useState<
    ReturnType<typeof parseModbusTimeline> & {
      requestHex: string;
      draftKey: string;
      broadcast: boolean;
      transport: ModbusTransport;
      routing?: "gateway" | "direct";
      timeout: number;
      late: number;
      retryLimit: number;
      latency?: { min: bigint; max: bigint; count: number };
    }
  >();
  const previousSamples = useRef<{ key: string; values: bigint[] }>(undefined);
  const action = useModbusAction(access);
  const parsed = useMemo(() => {
    if (request.length > requestTextLimit) return;

    try {
      const bytes = parseHex(request);
      const { broadcast, packet } = decodeModbusFrame(
        transport,
        "request",
        bytes,
      );
      const { pdu } = packet;
      if (!("address" in pdu)) return;
      const values =
        "value" in pdu ? [pdu.value] : "values" in pdu ? pdu.values : undefined;
      return {
        broadcast,
        write: values && {
          unit: packet.unitId,
          transactionId:
            "transactionId" in packet ? packet.transactionId : undefined,
          code: String(pdu.functionCode).padStart(2, "0"),
          address: pdu.address,
          values,
        },
        requestBase64: bytesToBase64(bytes),
        requestHex: formatHex(bytes),
        // The TCP transaction ID pairs a single exchange, not a latency series.
        sampleRequest: bytesToBase64(
          transport === "tcp" ? bytes.subarray(2) : bytes,
        ),
        canRetry: pdu.functionCode >= 1 && pdu.functionCode <= 4,
      };
    } catch (error) {
      if (error instanceof HexInputError) return error;
    }
  }, [request, transport]);
  const frame = parsed instanceof HexInputError ? undefined : parsed;
  const tooLong = request.length > requestTextLimit;
  const retries = frame?.canRetry ? retry : "0";
  const write = frame?.write;
  const minLate = transport !== "tcp" && retries !== "0" ? 50 : 0;
  // Match the bundled transaction action. Reserve 4 s for release and
  // 4 s per send within the 30 s retry lease (scripts/modbus-transaction.test.mjs).
  const maxWait = Math.floor((30_000 - 4000) / (Number(retries) + 1)) - 4000;
  const totalWait = Number(timeout) + Number(late);
  const timeoutError =
    !frame?.broadcast &&
    (!timeout ||
      !Number.isInteger(Number(timeout)) ||
      Number(timeout) < 50 ||
      Number(timeout) > 5000);
  const lateError =
    !frame?.broadcast &&
    (!late ||
      !Number.isInteger(Number(late)) ||
      Number(late) < 0 ||
      Number(late) > 3000);
  const shortWindow = !lateError && minLate > 0 && Number(late) < minLate;
  const overBudget =
    !timeoutError && !lateError && retries !== "0" && totalWait > maxWait;
  const timingError = shortWindow
    ? t("workbench.timeline.serialWindow", { min: minLate })
    : overBudget
      ? t("workbench.timeline.waitLimit", { total: totalWait, max: maxWait })
      : undefined;
  const invalidTiming = timeoutError || lateError || !!timingError;
  const timingHint = timingError ? `${id}-timing` : undefined;
  const draftKey = JSON.stringify([
    transport,
    transport === "tcp" ? routing : undefined,
    tooLong ? null : request,
    timeout,
    late,
    retries,
  ]);
  useLayoutEffect(() => {
    setReviewing(false);
    setIssue(false);
  }, [action.scope, access.sourceName, draftKey]);
  useLayoutEffect(() => {
    setReport(undefined);
    previousSamples.current = undefined;
  }, [action.scope]);
  useUnsavedWork({
    id,
    label: t("workbench.timeline.title"),
    dirty: composing || request.trim().length > 0,
    retainAfterUnmount: false,
    discard: () => {
      action.invalidate();
      setRequest("");
      previousSamples.current = undefined;
      setReport(undefined);
    },
  });

  const example = useMemo(
    () =>
      formatHex(
        encodeModbusFrame(transport, "request", {
          unitId: 1,
          ...(transport === "tcp" ? { transactionId: 1 } : {}),
          pdu: { functionCode: 3, address: 0, quantity: 1 },
        }),
      ),
    [transport],
  );

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (composing || !access.available || action.busy || invalidTiming) return;
    if (!frame) {
      setIssue(true);
      focusDraftIssue(
        input.current,
        tooLong
          ? { start: requestTextLimit, end: request.length }
          : parsed instanceof HexInputError
            ? parsed
            : undefined,
      );
      return;
    }
    setIssue(false);
    if (write) setReviewing(true);
    else handleSend();
  }

  function handleSend() {
    if (
      composing ||
      !frame ||
      !access.available ||
      action.busy ||
      invalidTiming ||
      (write && !reviewing)
    )
      return;
    setReviewing(false);
    const { requestBase64 } = frame;
    // 广播只等周转时间，不能把隐藏的未填字段当作事务参数。
    const timeoutMs = frame.broadcast ? 1000 : Number(timeout);
    const lateMs = frame.broadcast ? 0 : Number(late);
    void action.run(async (signal, valid) => {
      setReport(undefined);
      const timeline = await runModbusTransaction(
        access,
        {
          transport,
          requestBase64,
          ...(transport === "tcp" && { unitRouting: routing }),
          responseTimeoutMs: timeoutMs,
          lateResponseWaitMs: lateMs,
          retryLimit: Number(retries),
        },
        { signal, current: valid },
      );
      if (!timeline || valid.aborted) return;
      const first = timeline.attempts[0];
      let latency;
      if (
        timeline.attempts.length === 1 &&
        first?.tx &&
        first.outcome === "matched" &&
        first.response?.attributionKnown
      ) {
        const key = JSON.stringify([
          transport,
          transport === "tcp" ? routing : undefined,
          frame.sampleRequest,
          timeoutMs,
          lateMs,
          first.tx.clockId,
          first.tx.source,
          String(first.tx.resolution),
          first.response.last.source,
          String(first.response.last.resolution),
        ]);
        const previous = previousSamples.current;
        const values = [
          ...(previous?.key === key ? previous.values.slice(-7) : []),
          first.response.last.ns - first.tx.ns,
        ];
        previousSamples.current = { key, values };
        latency = {
          count: values.length,
          min: values.reduce((a, b) => (a < b ? a : b)),
          max: values.reduce((a, b) => (a > b ? a : b)),
        };
      }
      setReport({
        ...timeline,
        draftKey,
        broadcast: frame.broadcast,
        requestHex: frame.requestHex,
        transport,
        ...(transport === "tcp" && { routing }),
        timeout: timeoutMs,
        late: lateMs,
        retryLimit: Number(retries),
        latency,
      });
    });
  }

  const lastAttempt = report?.attempts.at(-1);
  const axis = report
    ? timelineAxis(
        report.attempts,
        BigInt(report.timeout + report.late) * 1_000_000n,
      )
    : undefined;
  return (
    <details
      data-protocol-tool="timeline"
      onToggle={(event) => {
        if (!event.currentTarget.open) setReviewing(false);
      }}
      className="rounded-md border border-border bg-card px-3 py-2"
    >
      <summary className="cursor-pointer text-sm font-medium">
        {t("workbench.timeline.title")}
      </summary>
      {!access.available ? (
        <p className="mt-2 text-sm">
          {t("workbench.timeline.unavailable")}{" "}
          <Link className="underline underline-offset-4" to="/plugins">
            {t("workbench.framing.openPlugins")}
          </Link>
        </p>
      ) : (
        <form
          className="mt-2 space-y-2"
          onSubmit={handleSubmit}
          onChange={action.clearError}
        >
          <fieldset
            disabled={action.busy}
            className="modbus-transaction-fields"
          >
            <div className="modbus-route flex flex-wrap gap-2 [&>div]:min-w-0 [&>div]:grow">
              <div className="space-y-1">
                <label htmlFor={`${id}-transport`}>
                  {t("workbench.modbus.transport")}
                </label>
                <OptionsSelect<ModbusTransport>
                  id={`${id}-transport`}
                  value={transport}
                  onValueChange={setTransport}
                  options={transports}
                />
              </div>
              {transport === "tcp" ? (
                <div className="space-y-1">
                  <label htmlFor={`${id}-routing`}>
                    {t("workbench.modbus.routing")}
                  </label>
                  <OptionsSelect<"gateway" | "direct">
                    id={`${id}-routing`}
                    value={routing}
                    onValueChange={setRouting}
                    options={[
                      {
                        value: "gateway",
                        label: t("workbench.modbus.gateway"),
                      },
                      { value: "direct", label: t("workbench.modbus.direct") },
                    ]}
                  />
                </div>
              ) : null}
            </div>
            <div className="modbus-request space-y-1">
              <label htmlFor={`${id}-request`}>
                {t("workbench.modbus.requestFrame")}
              </label>
              <Textarea
                ref={input}
                id={`${id}-request`}
                className="font-mono"
                required
                rows={2}
                spellCheck={false}
                value={frameDraft.input.value}
                {...draftCompositionEvents(
                  frameDraft.composing,
                  frameDraft.input.onCompositionChange,
                )}
                onChange={frameDraft.input.onChange}
                aria-invalid={issue || undefined}
                aria-describedby={issue ? `${id}-invalid` : undefined}
              />
              {issue ? (
                <p
                  id={`${id}-invalid`}
                  role="alert"
                  className="text-destructive"
                >
                  {tooLong
                    ? t("workbench.escape.textLimit", {
                        textLimit: requestTextLimit,
                      })
                    : t("workbench.timeline.invalidRequest")}
                </p>
              ) : null}
            </div>
            {!frame?.broadcast && (
              <div className="workbench-form-grid modbus-timing">
                <div>
                  <label htmlFor={`${id}-timeout`}>
                    {t("workbench.timeline.timeout")}
                  </label>
                  <NumericDraftInput
                    onKeyDown={guardActionEnter}
                    id={`${id}-timeout`}
                    required
                    min={50}
                    max={5000}
                    aria-invalid={timeoutError || overBudget || undefined}
                    aria-describedby={
                      timeoutError
                        ? id + "-timeout-error"
                        : overBudget
                          ? timingHint
                          : undefined
                    }
                    {...timeoutDraft.input}
                  />
                  {timeoutError && (
                    <p
                      role="alert"
                      className="text-destructive"
                      id={id + "-timeout-error"}
                    >
                      {t("workbench.integerRange", { min: 50, max: 5000 })}
                    </p>
                  )}
                </div>
                <div>
                  <label htmlFor={`${id}-late`}>
                    {t("workbench.timeline.lateWindow")}
                  </label>
                  <NumericDraftInput
                    onKeyDown={guardActionEnter}
                    id={`${id}-late`}
                    required
                    min={minLate}
                    aria-invalid={lateError || timingError ? true : undefined}
                    aria-describedby={
                      lateError ? id + "-late-error" : timingHint
                    }
                    max={3000}
                    {...lateDraft.input}
                  />
                  {lateError && (
                    <p
                      role="alert"
                      className="text-destructive"
                      id={id + "-late-error"}
                    >
                      {t("workbench.integerRange", { min: minLate, max: 3000 })}
                    </p>
                  )}
                </div>
                <div>
                  <label htmlFor={`${id}-retry`}>
                    {t("workbench.timeline.retry")}
                  </label>
                  <OptionsSelect<"0" | "1" | "2">
                    id={`${id}-retry`}
                    disabled={!frame?.canRetry}
                    aria-describedby={timingHint}
                    value={retries}
                    onValueChange={setRetry}
                    options={[
                      { value: "0", label: "0" },
                      { value: "1", label: "1" },
                      { value: "2", label: "2" },
                    ]}
                  />
                </div>
              </div>
            )}
            {timingError && (
              <p id={timingHint} role="status" className="text-destructive">
                {timingError}
              </p>
            )}
            {write && (
              <p
                className={
                  frame.broadcast ? "text-destructive" : "text-muted-foreground"
                }
              >
                {frame.broadcast
                  ? t("workbench.timeline.noReply")
                  : t("workbench.timeline.reviewHint", {
                      unit: write.unit,
                      range:
                        write.values.length === 1
                          ? String(write.address)
                          : write.address +
                            "–" +
                            (write.address + write.values.length - 1),
                    })}
              </p>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <Button
                ref={trigger}
                onKeyDown={guardControlActivation}
                type="submit"
                {...(composing && keepComposition)}
                disabled={composing || invalidTiming}
                aria-haspopup={write ? "dialog" : undefined}
                variant={frame?.broadcast ? "destructive" : "default"}
              >
                {write
                  ? t(
                      frame.broadcast
                        ? "workbench.timeline.reviewBroadcast"
                        : "workbench.timeline.review",
                      { code: write.code },
                    )
                  : t("workbench.timeline.send")}
              </Button>
              <ProtocolDraftButton
                composing={composing}
                label={t("workbench.modbus.example")}
                affected={[
                  changedDraft(
                    t("workbench.modbus.requestFrame"),
                    request,
                    example,
                  ),
                ]}
                onApply={() => {
                  if (request !== example) {
                    setIssue(false);
                    action.clearError();
                    setRequest(example);
                  }
                }}
              />
            </div>
          </fieldset>
          {action.busy ? (
            <p role="status">{t("workbench.timeline.pending")}</p>
          ) : null}
          {action.error ? (
            <p role="alert" className="text-destructive">
              {action.error}
            </p>
          ) : null}
        </form>
      )}
      {reviewing && write && access.available && !action.busy && (
        <ModbusWriteReview
          access={access}
          transport={transport}
          routing={routing}
          unit={write.unit}
          broadcast={frame.broadcast}
          trigger={trigger}
          onCancel={() => setReviewing(false)}
          onConfirm={handleSend}
          title={t(
            frame.broadcast
              ? "workbench.timeline.broadcastTitle"
              : "workbench.timeline.writeTitle",
            { code: write.code },
          )}
        >
          <ModbusWriteValues
            address={write.address}
            values={write.values}
            transactionId={write.transactionId}
          />
        </ModbusWriteReview>
      )}
      {report ? (
        <section
          className="mt-3 space-y-2"
          aria-label={t("workbench.timeline.result")}
        >
          {report.draftKey !== draftKey && (
            <p className="font-medium">{t("workbench.timeline.prior")}</p>
          )}
          <p className="text-xs">
            {t("workbench.timeline.submitted")} ·{" "}
            {report.transport.toUpperCase()}
            {report.routing ? (
              <> · {t(`workbench.modbus.${report.routing}`)}</>
            ) : null}
            <code className="block break-words">{report.requestHex}</code>
          </p>
          {!report.broadcast ? (
            <div role="status" className="space-y-1 text-xs">
              {lastAttempt && (
                <span className="sr-only">
                  {t(`workbench.timeline.outcome.${lastAttempt.outcome}`)}
                </span>
              )}
              <p>
                {t("workbench.timeline.deadline")} {report.timeout} ms ·{" "}
                {t("workbench.timeline.lateWindow")} {report.late} ·{" "}
                {t("workbench.timeline.timeouts")}{" "}
                {
                  report.attempts.filter(
                    (attempt) => attempt.outcome === "response_timeout",
                  ).length
                }
                /{report.attempts.length}
                {" · "}
                {t("workbench.timeline.lateCount")}{" "}
                {
                  report.attempts.filter((attempt) => attempt.response?.late)
                    .length
                }
              </p>
              {report.retryLimit > 0 && (
                <p className="font-medium">
                  {t("workbench.timeline.retryCount", {
                    count: report.attempts.length - 1,
                    limit: report.retryLimit,
                  })}
                  {report.retryStopped && (
                    <>
                      {" "}
                      · {t(`workbench.timeline.stop.${report.retryStopped}`)}
                    </>
                  )}
                </p>
              )}
            </div>
          ) : null}
          {report.turnaroundMs !== undefined ? (
            <p role="status">
              {t("workbench.timeline.broadcast")}{" "}
              <code>{report.turnaroundMs} ms</code>
            </p>
          ) : (
            <ol className="divide-y divide-border">
              {report.attempts.map((attempt, index) => (
                <li key={attempt.operationId} className="space-y-1 py-2">
                  <h3 className="text-sm font-medium">
                    {t("workbench.timeline.attempt")} {index + 1} ·{" "}
                    {t(`workbench.timeline.outcome.${attempt.outcome}`)}
                    {attempt.transactionId !== undefined ? (
                      <>
                        {" "}
                        · <code>ID {attempt.transactionId}</code>
                      </>
                    ) : null}
                  </h3>
                  <AttemptTiming
                    attempt={attempt}
                    timeout={report.timeout}
                    lateWindow={report.late}
                    axis={axis}
                  />
                </li>
              ))}
            </ol>
          )}
          {report.latency ? (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span>
                {t("workbench.timeline.samples", {
                  count: report.latency.count,
                })}
              </span>
              {report.latency.count > 1 ? (
                <>
                  <code>
                    {timingMilliseconds(report.latency.min)}–
                    {timingMilliseconds(report.latency.max)} ms
                  </code>
                  <span>
                    {t("workbench.timeline.jitter")}{" "}
                    <code>
                      {timingMilliseconds(
                        report.latency.max - report.latency.min,
                      )}{" "}
                      ms
                    </code>
                  </span>
                </>
              ) : null}
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={action.busy}
                onClick={() => {
                  previousSamples.current = undefined;
                  setReport({ ...report, latency: undefined });
                  input.current?.focus();
                }}
              >
                {t("workbench.timeline.clearSamples")}
              </Button>
            </div>
          ) : null}
        </section>
      ) : null}
    </details>
  );
}
