import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import type { Target } from "@serial-workbench/contracts";
import { isInitialShortcutPress, isImeKey } from "@/commands/shortcuts";
import { OptionsSelect } from "@/components/options-select";
import { Button } from "@/components/ui/button";
import { SingleTokenInput } from "./single-token-input";
import { nativeErrorText } from "@/lib/native-error";
import { parseU64 } from "@/lib/u64";
import { useI18n } from "@/providers/i18n";
import { useUnsavedWork } from "@/providers/unsaved-work";
import { useToolAction } from "./transfer-capture-actions";
import { sessionMarkers, type MarkerSource } from "./uart-waveform-alignment";
import { SnapshotButtons, UartWaveformResult } from "./uart-waveform-result";
import { WorkbenchFileField } from "./workbench-file-field";
import {
  baudMeasurement,
  callWaveform,
  maxCsvSampleRate,
  maxWaveformBaud,
  pickWaveform,
  WaveformInputError,
  waveformClock,
  waveformPage,
  type WaveformAccess,
  type WaveformActions,
  type WaveformClock,
  type WaveformChannels,
  type WaveformInput,
  type WaveformPage,
} from "./uart-waveform-model";

// 仅保存游标和当时仍在解码的通道。回看时重解，不保留旧页面和采样位。
type SegmentCursor = {
  number: number;
  channels: WaveformChannels;
  previous?: SegmentCursor;
};

const parityOptions = ["none", "even", "odd", "mark", "space"] as const;
const dataOptions = ["5", "6", "7", "8"] as const;
const stopOptions = ["1", "1.5", "2"] as const;
const initialDraft = {
  rx: "-",
  tx: "-",
  baud: "115200",
  dataBits: "8" as (typeof dataOptions)[number],
  parity: "none" as (typeof parityOptions)[number],
  stopBits: "1" as (typeof stopOptions)[number],
  inverted: false,
};
const labelStyle = "grid min-w-0 gap-1 text-sm";
function enter(event: KeyboardEvent<HTMLInputElement>, run: () => void) {
  if (event.key !== "Enter" || isImeKey(event.nativeEvent)) return;
  event.preventDefault();
  if (isInitialShortcutPress(event.nativeEvent)) run();
}

export function UartWaveformTool({
  markerSource,
  access,
  target,
  actions,
  measureAction,
}: {
  markerSource?: MarkerSource;
  access: WaveformAccess;
  target: Target;
  actions: WaveformActions;
  measureAction?: string;
}) {
  const { t } = useI18n();
  const id = useId();
  const [capture, setCapture] = useState<WaveformInput>();
  const [sampleRateHz, setRate] = useState("");
  const [appliedRate, setAppliedRate] = useState("");
  const [clock, setClock] = useState<WaveformClock>();
  const inspectionFields = useRef<HTMLFieldSetElement>(null);
  const nextChannel = useRef<"rx" | "tx" | null>(null);
  useLayoutEffect(() => {
    const field = nextChannel.current;
    nextChannel.current = null;
    if (field && clock)
      inspectionFields.current?.ownerDocument
        .getElementById(id + "-" + field)
        ?.focus();
  }, [clock, id]);
  const [draft, setDraft] = useState(initialDraft);
  const [applied, setApplied] = useState(initialDraft);
  const [page, setPage] = useState<{
    result: WaveformPage;
    cursor: SegmentCursor;
  }>();
  const [measurement, setMeasurement] =
    useState<ReturnType<typeof baudMeasurement>>();
  const [stage, setStage] = useState<
    "choose" | "inspect" | "decode" | "measure"
  >();
  const action = useToolAction((error) =>
    error instanceof WaveformInputError
      ? t(error.key)
      : nativeErrorText(error, t),
  );
  const dirty =
    sampleRateHz !== appliedRate ||
    JSON.stringify(draft) !== JSON.stringify(applied);
  useUnsavedWork({
    id,
    label: t("workbench.uart.title"),
    dirty,
    discard: () => {
      setMeasurement(undefined);
      setDraft(applied);
      setRate(appliedRate);
    },
    retainAfterUnmount: false,
  });

  const input = capture && {
    format: capture.format,
    captureBase64: capture.captureBase64,
    ...(capture.format === "csv" && { sampleRateHz }),
  };
  const sampleRate =
    capture?.format === "csv" ? parseU64(sampleRateHz) : undefined;
  const rateValid =
    capture?.format !== "csv" ||
    (!!sampleRate && sampleRate <= maxCsvSampleRate);
  const rateIssue = sampleRateHz !== "" && !rateValid;
  const rx = draft.rx ? clock?.channels[Number(draft.rx)] : undefined;
  const tx = draft.tx ? clock?.channels[Number(draft.tx)] : undefined;
  const needsChoice = !draft.rx || !draft.tx;
  const channelIssue = needsChoice
    ? t("workbench.uart.ambiguousChannel")
    : rx === tx
      ? t(rx ? "workbench.uart.distinct" : "workbench.uart.noChannel")
      : undefined;
  const baud = parseU64(draft.baud);
  const limit = clock && maxWaveformBaud(clock, sampleRate);
  const baudIssue =
    limit === 0n
      ? t("workbench.uart.slowClock")
      : !baud
        ? t("workbench.uart.invalidBaud")
        : limit !== undefined && baud > limit
          ? t("workbench.uart.baudLimit", { limit: String(limit) })
          : undefined;
  const canDecode = !!clock && !channelIssue && !baudIssue;
  const channels = [
    { value: "-", label: t("workbench.uart.skipChannel") },
    ...(clock?.channels ?? []).map((label, index) => ({
      value: String(index),
      label,
    })),
  ];
  const segment = dirty ? undefined : page;
  const result = segment?.result;
  const markerKey = JSON.stringify([
    markerSource?.target.hostId,
    markerSource?.instanceEpoch,
    markerSource?.target.sessionId,
    markerSource?.target.sessionEpoch,
  ]);
  const [held, setHeld] = useState<{
    key: string;
    points: ReturnType<typeof sessionMarkers>;
    applied: boolean;
  }>();
  // 选文件和读取通道期间保留预取事件。解码结果失效或来源变化后不复用旧时钟。
  if (held && (held.key !== markerKey || (held.applied && !result)))
    setHeld(undefined);
  else if (held && !held.applied && result) setHeld({ ...held, applied: true });
  const previous = segment?.cursor.previous;
  const rxAfter = result?.rx?.nextTick;
  const txAfter = result?.tx?.nextTick;
  const next: SegmentCursor | undefined =
    segment && (rxAfter || txAfter)
      ? {
          number: segment.cursor.number + 1,
          previous: segment.cursor,
          channels: {
            ...(rxAfter && { rx, rxAfter }),
            ...(txAfter && { tx, txAfter }),
          },
        }
      : undefined;
  const uart = {
    baud: draft.baud,
    dataBits: Number(draft.dataBits),
    parity: draft.parity,
    stopBits: draft.stopBits,
    inverted: draft.inverted,
  };

  function update<K extends keyof typeof draft>(
    key: K,
    value: (typeof draft)[K],
  ) {
    if (key === "rx" || key === "tx" || key === "inverted")
      setMeasurement(undefined);
    setDraft((current) => ({ ...current, [key]: value }));
  }

  function choose() {
    void action.run(async (signal) => {
      setStage("choose");
      const selected = await pickWaveform(access, signal);
      if (!selected) return;
      setMeasurement(undefined);
      if (capture) setHeld(undefined);
      setCapture(selected);
      setRate("");
      setAppliedRate("");
      setClock(undefined);
      setPage(undefined);
      setDraft((current) => ({ ...current, rx: "-", tx: "-" }));
      setApplied((current) => ({ ...current, rx: "-", tx: "-" }));
    });
  }

  function inspect() {
    if (!capture || !input || !rateValid) return;
    void action.run(async (signal) => {
      setMeasurement(undefined);
      setStage("inspect");
      const found = waveformClock(
        await callWaveform(
          access,
          target,
          capture.sourceRef,
          actions.inspect,
          input,
          signal,
        ),
      );
      signal.throwIfAborted();
      function find(direction: "rx" | "tx") {
        const name = new RegExp(`(?:^|[./])${direction}d?$`, "i");
        const matches = found.channels.filter((channel) => name.test(channel));
        if (matches.length > 1) return "";
        return matches[0] === undefined
          ? "-"
          : String(found.channels.indexOf(matches[0]));
      }
      const selected = { rx: find("rx"), tx: find("tx") };
      if (
        selected.rx === "-" &&
        selected.tx === "-" &&
        found.channels.length === 1
      )
        selected.rx = "0";
      const fields = inspectionFields.current;
      if (fields?.contains(fields.ownerDocument.activeElement))
        nextChannel.current =
          selected.tx === "" && selected.rx !== "" ? "tx" : "rx";
      setDraft((current) => ({ ...current, ...selected }));
      setApplied((current) => ({ ...current, ...selected }));
      setAppliedRate(sampleRateHz);
      setClock(found);
      setPage(undefined);
    });
  }

  const channel = rx ?? tx;
  function measure() {
    if (
      !capture ||
      !input ||
      !clock ||
      !channel ||
      !measureAction ||
      channelIssue
    )
      return;
    void action.run(async (signal) => {
      setStage("measure");
      setMeasurement(undefined);
      const result = await callWaveform(
        access,
        target,
        capture.sourceRef,
        measureAction,
        { ...input, channel, inverted: draft.inverted },
        signal,
      );
      signal.throwIfAborted();
      setMeasurement(baudMeasurement(result, clock));
    });
  }

  function decode(cursor: SegmentCursor | undefined) {
    if (!cursor || !capture || !input || !clock || !canDecode) return;
    void action.run(async (signal) => {
      setStage("decode");
      const decoded = waveformPage(
        await callWaveform(
          access,
          target,
          capture.sourceRef,
          actions.decode,
          {
            ...input,
            ...cursor.channels,
            uart,
          },
          signal,
        ),
        clock,
        cursor.channels,
      );
      signal.throwIfAborted();
      setApplied(draft);
      setPage({ result: decoded, cursor });
    });
  }

  function decodeFirst() {
    decode({ number: 1, channels: { ...(rx && { rx }), ...(tx && { tx }) } });
  }
  return (
    <div
      className="min-w-0 space-y-3"
      onKeyDownCapture={(event) => {
        if (
          event.key === "Enter" &&
          event.repeat &&
          !isImeKey(event.nativeEvent) &&
          event.target instanceof HTMLButtonElement
        )
          event.preventDefault();
      }}
    >
      <WorkbenchFileField
        label={t("workbench.uart.captureFile")}
        actionLabel={t("workbench.uart.choose")}
        filename={capture?.name}
        ariaDisabled={action.busy}
        onChoose={choose}
      />
      {markerSource && !result && (
        <div className="flex flex-wrap items-center gap-2">
          <SnapshotButtons
            key={markerKey}
            source={markerSource}
            disabled={action.busy}
            clearLabel={held && t("workbench.uart.clearSnapshot")}
            onChange={(points) =>
              setHeld(points && { key: markerKey, points, applied: false })
            }
          />
          <p
            role="status"
            className="text-xs text-muted-foreground wrap-anywhere"
          >
            {held
              ? held.points.length < 2
                ? t("workbench.uart.noPair")
                : t("workbench.uart.held", {
                    count: held.points.length,
                    first: held.points[0]!.seq,
                    last: held.points.at(-1)!.seq,
                    clock: held.points[0]!.clockId,
                  })
              : t("workbench.uart.beforeFile")}
          </p>
        </div>
      )}
      <fieldset
        ref={inspectionFields}
        className="min-w-0 space-y-3"
        disabled={action.busy && stage !== "inspect"}
      >
        {capture?.format === "csv" && (
          <label className="workbench-form-row">
            <span>{t("workbench.uart.sampleRate")}</span>
            <SingleTokenInput
              inputMode="numeric"
              value={sampleRateHz}
              readOnly={action.busy}
              aria-invalid={rateIssue}
              aria-describedby={rateIssue ? id + "-rate-error" : undefined}
              onKeyDown={(event) => {
                if (!clock) enter(event, inspect);
              }}
              onValueChange={(nextText) => {
                setMeasurement(undefined);
                setRate(nextText);
                setClock(undefined);
                setPage(undefined);
              }}
            />
          </label>
        )}
        {rateIssue && (
          <p id={id + "-rate-error"} className="text-xs text-destructive">
            {t("workbench.uart.rateRange")}
          </p>
        )}
        {!clock &&
          (capture ? (
            <Button
              variant="outline"
              size="sm"
              type="button"
              disabled={!rateValid}
              aria-disabled={action.busy || !rateValid}
              onClick={inspect}
            >
              {t("workbench.uart.inspect")}
            </Button>
          ) : (
            <p className="text-sm text-muted-foreground">
              {t("workbench.uart.inputHint")}
            </p>
          ))}
        {clock && (
          <>
            <div className="grid grid-cols-2 gap-3">
              <div className={labelStyle}>
                <label htmlFor={`${id}-rx`}>RX</label>
                <OptionsSelect
                  id={`${id}-rx`}
                  value={draft.rx}
                  placeholder={t("workbench.uart.pickChannel")}
                  aria-invalid={!draft.rx || (!!rx && rx === tx)}
                  aria-describedby={
                    channelIssue ? id + "-channel-error" : undefined
                  }
                  options={channels}
                  onValueChange={(value) => update("rx", value)}
                />
              </div>
              <div className={labelStyle}>
                <label htmlFor={`${id}-tx`}>TX</label>
                <OptionsSelect
                  id={`${id}-tx`}
                  value={draft.tx}
                  placeholder={t("workbench.uart.pickChannel")}
                  aria-invalid={!draft.tx || (!!rx && rx === tx)}
                  aria-describedby={
                    channelIssue ? id + "-channel-error" : undefined
                  }
                  options={channels}
                  onValueChange={(value) => update("tx", value)}
                />
              </div>
            </div>
            {channelIssue && (
              <p
                role="status"
                id={id + "-channel-error"}
                className="text-xs text-muted-foreground"
              >
                {channelIssue}
              </p>
            )}
            {measureAction && (
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!!channelIssue}
                  onClick={measure}
                >
                  {t("workbench.uart.measure")}
                </Button>
                {!channelIssue && channel && (
                  <span className="text-muted-foreground wrap-anywhere">
                    {t("workbench.uart.measureHint", { channel })}
                  </span>
                )}
                {measurement && (
                  <span role="status" className="wrap-anywhere">
                    {measurement.status === "detected"
                      ? t("workbench.uart.detected", {
                          baud: measurement.baud,
                          frames: measurement.frames,
                          start: measurement.startTick,
                          end: measurement.endTick,
                        })
                      : t(`workbench.uart.${measurement.status}`)}
                  </span>
                )}
                {measurement?.status === "detected" && (
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => update("baud", measurement.baud)}
                  >
                    {t("workbench.uart.applyBaud")}
                  </Button>
                )}
              </div>
            )}
            <div className="@container">
              <div className="grid grid-cols-2 gap-3 @min-[32rem]:grid-cols-4">
                <label className={labelStyle}>
                  {t("workbench.uart.baud")}
                  <SingleTokenInput
                    inputMode="numeric"
                    value={draft.baud}
                    aria-invalid={!!baudIssue}
                    aria-describedby={
                      baudIssue ? id + "-baud-error" : undefined
                    }
                    onValueChange={(nextText) => update("baud", nextText)}
                    onKeyDown={(event) => enter(event, decodeFirst)}
                  />
                </label>
                <div className={labelStyle}>
                  <label htmlFor={`${id}-data`}>
                    {t("workbench.uart.dataBits")}
                  </label>
                  <OptionsSelect
                    id={`${id}-data`}
                    value={draft.dataBits}
                    options={dataOptions.map((value) => ({
                      value,
                      label: value,
                    }))}
                    onValueChange={(value) => update("dataBits", value)}
                  />
                </div>
                <div className={labelStyle}>
                  <label htmlFor={`${id}-parity`}>
                    {t("workbench.uart.parity")}
                  </label>
                  <OptionsSelect
                    id={`${id}-parity`}
                    value={draft.parity}
                    options={parityOptions.map((value) => ({
                      value,
                      label: t(`workbench.uart.${value}`),
                    }))}
                    onValueChange={(value) => update("parity", value)}
                  />
                </div>
                <div className={labelStyle}>
                  <label htmlFor={`${id}-stop`}>
                    {t("workbench.uart.stopBits")}
                  </label>
                  <OptionsSelect
                    id={`${id}-stop`}
                    value={draft.stopBits}
                    options={stopOptions.map((value) => ({
                      value,
                      label: value,
                    }))}
                    onValueChange={(value) => update("stopBits", value)}
                  />
                </div>
              </div>
            </div>
            {baudIssue && (
              <p id={id + "-baud-error"} className="text-xs text-destructive">
                {baudIssue}
              </p>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="flex w-fit items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={draft.inverted}
                  onChange={(event) => update("inverted", event.target.checked)}
                />
                {t("workbench.uart.inverted")}
              </label>
              <Button
                type="button"
                onClick={decodeFirst}
                size="sm"
                disabled={!canDecode}
              >
                {t("workbench.uart.decode")}
              </Button>
            </div>
          </>
        )}
      </fieldset>
      {action.busy && stage && (
        <p role="status" className="text-sm text-muted-foreground">
          {t(`workbench.uart.pending.${stage}`)}
        </p>
      )}
      {action.error && (
        <p role="alert" className="break-words text-sm text-destructive">
          {action.error}
        </p>
      )}
      {capture && clock && result && (
        <>
          <UartWaveformResult
            key={markerKey}
            snapshot={held?.points}
            onSnapshot={(points) =>
              setHeld(
                points ? { key: markerKey, points, applied: true } : undefined,
              )
            }
            access={access}
            markerSource={markerSource}
            clock={clock}
            page={result}
            waveform={{
              format: capture.format,
              sha256: capture.sha256,
              sampleRateHz: input?.sampleRateHz,
              rx,
              tx,
              uart,
              startTick: clock.startTick,
              endTick: clock.endTick,
              tickFs: clock.tickFs,
              tickDivisor: clock.tickDivisor,
            }}
          />
          {segment && (previous || next) && (
            <div className="flex flex-wrap items-center justify-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                aria-disabled={action.busy || !previous}
                onClick={() => decode(previous)}
              >
                {t("workbench.uart.previous")}
              </Button>
              <span role="status" className="text-sm tabular-nums">
                {t("workbench.uart.segment", { count: segment.cursor.number })}
              </span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                aria-disabled={action.busy || !next}
                onClick={() => decode(next)}
              >
                {t("workbench.uart.next")}
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
