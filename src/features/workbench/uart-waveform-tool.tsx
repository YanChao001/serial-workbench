import { useId, useRef, useState } from "react";
import type { Target } from "@serial-workbench/contracts";
import { OptionsSelect } from "@/components/options-select";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { nativeErrorText } from "@/lib/native-error";
import { parseU64 } from "@/lib/u64";
import { useI18n } from "@/providers/i18n";
import { useUnsavedWork } from "@/providers/unsaved-work";
import { useToolAction } from "./transfer-capture-actions";
import { sessionMarkers, type MarkerSource } from "./uart-waveform-alignment";
import { UartWaveformResult } from "./uart-waveform-result";
import { WorkbenchFileField } from "./workbench-file-field";
import {
  baudMeasurement,
  callWaveform,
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
const parameterGrid =
  "grid grid-cols-[repeat(auto-fit,minmax(min(100%,9rem),1fr))] gap-3";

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
  const rateValid =
    capture?.format !== "csv" || Boolean(parseU64(sampleRateHz));
  const rx = clock?.channels[Number(draft.rx)];
  const tx = clock?.channels[Number(draft.tx)];
  const canDecode = Boolean(
    clock && (rx || tx) && rx !== tx && parseU64(draft.baud),
  );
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
  const snapshotButton = useRef<HTMLButtonElement>(null);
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
        const index = found.channels.findIndex((channel) => name.test(channel));
        return index < 0 ? "-" : String(index);
      }
      const selected = { rx: find("rx"), tx: find("tx") };
      if (
        selected.rx === "-" &&
        selected.tx === "-" &&
        found.channels.length === 1
      )
        selected.rx = "0";
      setDraft((current) => ({ ...current, ...selected }));
      setApplied((current) => ({ ...current, ...selected }));
      setAppliedRate(sampleRateHz);
      setClock(found);
      setPage(undefined);
    });
  }

  const channel = rx ?? tx;
  function measure() {
    if (!capture || !input || !clock || !channel || !measureAction || rx === tx)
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

  return (
    <form
      className="min-w-0 space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        decode({
          number: 1,
          channels: { ...(rx && { rx }), ...(tx && { tx }) },
        });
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
          <Button
            type="button"
            size="sm"
            variant="outline"
            ref={snapshotButton}
            disabled={action.busy}
            onClick={() =>
              setHeld({
                key: markerKey,
                points: sessionMarkers(markerSource),
                applied: false,
              })
            }
          >
            {t("workbench.uart.snapshot")}
          </Button>
          {held && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={action.busy}
              onClick={() => {
                setHeld(undefined);
                snapshotButton.current?.focus();
              }}
            >
              {t("workbench.uart.clearSnapshot")}
            </Button>
          )}
          <p
            role="status"
            className="text-xs text-muted-foreground wrap-anywhere"
          >
            {held
              ? held.points.length < 2
                ? t("workbench.uart.noPair")
                : t("workbench.uart.held", {
                    count: held.points.length,
                    clock: held.points[0]!.clockId,
                  })
              : t("workbench.uart.beforeFile")}
          </p>
        </div>
      )}
      <fieldset className="min-w-0 space-y-3" disabled={action.busy}>
        {capture?.format === "csv" && (
          <label className="workbench-form-row">
            <span>{t("workbench.uart.sampleRate")}</span>
            <Input
              inputMode="numeric"
              value={sampleRateHz}
              maxLength={20}
              aria-invalid={sampleRateHz !== "" && !rateValid}
              onChange={(event) => {
                setMeasurement(undefined);
                setRate(event.target.value);
                setClock(undefined);
                setPage(undefined);
              }}
            />
          </label>
        )}
        {capture ? (
          <Button
            variant="outline"
            size="sm"
            type="button"
            disabled={!rateValid}
            onClick={inspect}
          >
            {t("workbench.uart.inspect")}
          </Button>
        ) : (
          <p className="text-sm text-muted-foreground">
            {t("workbench.uart.inputHint")}
          </p>
        )}
        {clock && (
          <>
            <div className={parameterGrid}>
              <div className={labelStyle}>
                <label htmlFor={`${id}-rx`}>RX</label>
                <OptionsSelect
                  id={`${id}-rx`}
                  value={draft.rx}
                  options={channels}
                  onValueChange={(value) => update("rx", value)}
                />
              </div>
              <div className={labelStyle}>
                <label htmlFor={`${id}-tx`}>TX</label>
                <OptionsSelect
                  id={`${id}-tx`}
                  value={draft.tx}
                  options={channels}
                  onValueChange={(value) => update("tx", value)}
                />
              </div>
              <label className={labelStyle}>
                {t("workbench.uart.baud")}
                <Input
                  inputMode="numeric"
                  value={draft.baud}
                  maxLength={20}
                  aria-invalid={!parseU64(draft.baud)}
                  onChange={(event) => update("baud", event.target.value)}
                />
              </label>
            </div>
            {measureAction && (
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!channel || rx === tx}
                  onClick={measure}
                >
                  {t("workbench.uart.measure")}
                </Button>
                <span className="text-muted-foreground wrap-anywhere">
                  {t("workbench.uart.measureHint", { channel: channel ?? "—" })}
                </span>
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
            <div className={parameterGrid}>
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
            <label className="flex w-fit items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={draft.inverted}
                onChange={(event) => update("inverted", event.target.checked)}
              />
              {t("workbench.uart.inverted")}
            </label>
            {rx === tx && rx && (
              <p className="text-sm">{t("workbench.uart.distinct")}</p>
            )}
            <Button type="submit" size="sm" disabled={!canDecode}>
              {t("workbench.uart.decode")}
            </Button>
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
    </form>
  );
}
