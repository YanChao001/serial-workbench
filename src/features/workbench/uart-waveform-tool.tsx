import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import type { Target } from "@serial-workbench/contracts";
import { OptionsSelect } from "@/components/options-select";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { nativeErrorText } from "@/lib/native-error";
import { parseU64 } from "@/lib/u64";
import { useI18n } from "@/providers/i18n";
import { useUnsavedWork } from "@/providers/unsaved-work";
import { useToolAction } from "./transfer-capture-actions";
import { UartWaveformResult } from "./uart-waveform-result";
import {
  callWaveform,
  pickWaveform,
  WaveformInputError,
  waveformClock,
  waveformPage,
  type WaveformAccess,
  type WaveformActions,
  type WaveformClock,
  type WaveformInput,
  type WaveformPage,
} from "./uart-waveform-model";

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
  access,
  target,
  actions,
}: {
  access: WaveformAccess;
  target: Target;
  actions: WaveformActions;
}) {
  const { t } = useI18n();
  const id = useId();
  const [capture, setCapture] = useState<WaveformInput>();
  const [sampleRateHz, setRate] = useState("");
  const [appliedRate, setAppliedRate] = useState("");
  const [clock, setClock] = useState<WaveformClock>();
  const [draft, setDraft] = useState(initialDraft);
  const [applied, setApplied] = useState(initialDraft);
  const [page, setPage] = useState<WaveformPage>();
  const [stage, setStage] = useState<"choose" | "inspect" | "decode">();
  const chooser = useRef<HTMLButtonElement>(null);
  const action = useToolAction((error) =>
    error instanceof WaveformInputError
      ? t(error.key)
      : nativeErrorText(error, t),
  );
  const dirty =
    sampleRateHz !== appliedRate ||
    JSON.stringify(draft) !== JSON.stringify(applied);
  useEffect(() => {
    if (
      stage === "choose" &&
      !action.busy &&
      document.activeElement === document.body
    )
      chooser.current?.focus();
  }, [stage, action.busy]);
  useUnsavedWork({
    id,
    label: t("workbench.uart.title"),
    dirty,
    discard: () => {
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
  const result = dirty ? undefined : page;

  function update<K extends keyof typeof draft>(
    key: K,
    value: (typeof draft)[K],
  ) {
    setDraft((current) => ({ ...current, [key]: value }));
  }

  function choose() {
    void action.run(async (signal) => {
      setStage("choose");
      const selected = await pickWaveform(access, signal);
      if (!selected) return;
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

  function decode(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    if (!capture || !input || !clock || !canDecode) return;
    const rxAfter = event ? undefined : result?.rx?.nextTick;
    const txAfter = event ? undefined : result?.tx?.nextTick;
    const receive = event || rxAfter ? rx : undefined;
    const transmit = event || txAfter ? tx : undefined;
    if (!receive && !transmit) return;
    void action.run(async (signal) => {
      setStage("decode");
      const next = waveformPage(
        await callWaveform(
          access,
          target,
          capture.sourceRef,
          actions.decode,
          {
            ...input,
            ...(receive && { rx: receive, ...(rxAfter && { rxAfter }) }),
            ...(transmit && { tx: transmit, ...(txAfter && { txAfter }) }),
            uart: {
              baud: draft.baud,
              dataBits: Number(draft.dataBits),
              parity: draft.parity,
              stopBits: draft.stopBits,
              inverted: draft.inverted,
            },
          },
          signal,
        ),
        clock,
      );
      signal.throwIfAborted();
      setApplied(draft);
      setPage(next);
    });
  }

  return (
    <form className="min-w-0 space-y-4" onSubmit={decode}>
      <fieldset className="min-w-0 space-y-3" disabled={action.busy}>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            ref={chooser}
            variant="outline"
            size="sm"
            type="button"
            onClick={choose}
          >
            {t("workbench.uart.choose")}
          </Button>
          {capture && (
            <span className="min-w-0 break-all text-sm">{capture.name}</span>
          )}
        </div>
        {capture?.format === "csv" && (
          <label className={`${labelStyle} max-w-56`}>
            {t("workbench.uart.sampleRate")}
            <Input
              inputMode="numeric"
              value={sampleRateHz}
              maxLength={20}
              aria-invalid={sampleRateHz !== "" && !rateValid}
              onChange={(event) => {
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
      {clock && result && (
        <>
          <UartWaveformResult
            clock={clock}
            page={result}
            rx={rx}
            tx={tx}
            dataBits={Number(draft.dataBits)}
            parity={draft.parity !== "none"}
          />
          {(result.rx?.nextTick || result.tx?.nextTick) && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={action.busy}
              onClick={() => decode()}
            >
              {t("workbench.uart.next")}
            </Button>
          )}
        </>
      )}
    </form>
  );
}
