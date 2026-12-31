import {
  Gauge,
  Pencil,
  ArrowDownToLine,
  Square,
  RefreshCw,
  SlidersHorizontal,
} from "lucide-react";
import { ModbusPanel, ModbusPopup } from "./modbus-panel";
import { useBeforeWorkbenchLeave } from "./workbench-dialog-exit";
import { WorkbenchIconButton } from "./workbench-icon-button";
import { useLayoutEffect, useId, useRef, useState } from "react";
import { ContractValidationError } from "@serial-workbench/contracts";
import { OptionsSelect } from "@/components/options-select";
import {
  guardActionEnter,
  guardControlActivation,
} from "@/commands/guard-action-enter";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  RegisterInstrument,
  type InstrumentLimits,
} from "./register-instrument";
import { NumericDraftInput } from "./numeric-draft-input";
import { SingleTokenInput } from "./single-token-input";
import {
  keepComposition,
  useDraftFields,
  useSingleLinePreedit,
} from "./use-draft-input";
import { bytesToBase64 } from "@/lib/base64";
import { useI18n } from "@/providers/i18n";
import { useUnsavedWork } from "@/providers/unsaved-work";
import {
  compareRegisterWords,
  decodeRegisterValue,
  initialRegisterDraft,
  registerFormats,
  registerFields,
  registerIndex,
  registerScale,
  registerOrders,
  registerRange,
  rebaseRegisterAddress,
  registerRequest,
  registerWriteAddress,
  registerResult,
  selectRegisterWrite,
  wordText,
  type RegisterDraft,
  type RegisterWrite,
} from "./modbus-register-model";
import {
  runModbusTransaction,
  useModbusAction,
  type ModbusTransactionAccess,
} from "./modbus-transaction";
import { useSharedRegisterRead } from "./shared-register-read";
import { ModbusWriteDestination } from "./modbus-write-review";
import { ModbusRegisterReview } from "./modbus-register-review";
import { ModbusValues } from "./modbus-values";

const transports = ["rtu", "ascii", "tcp"] as const;

function waitForPoll(ms: number, signal: AbortSignal) {
  if (signal.aborted) return Promise.resolve(false);
  return new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", stop);
      resolve(true);
    }, ms);
    function stop() {
      clearTimeout(timer);
      resolve(false);
    }
    signal.addEventListener("abort", stop, { once: true });
  });
}

function valueText(value: number) {
  return Object.is(value, -0) ? "-0" : String(value);
}

export default function ModbusRegisterTool({
  access,
  initiallyExpanded,
}: {
  initiallyExpanded?: boolean;
  access: ModbusTransactionAccess;
}) {
  const { t } = useI18n();
  const id = useId();
  const [popup, setPopup] = useState<"settings" | "write" | "meter">();
  const settings = popup === "settings";
  const panel = popup === "meter";
  const editing = popup === "write" || panel;
  function toggle(kind: NonNullable<typeof popup>) {
    return (open: boolean) => {
      setPopup((previous) =>
        open ? kind : previous === kind ? undefined : previous,
      );
      if (kind === "meter") setFollow(false);
    };
  }
  useBeforeWorkbenchLeave(() => {
    setPopup(undefined);
    setReviewing(false);
    setFollow(false);
  });
  const available = access.available || (access.followOnly && !!access.feed);
  const [draft, setDraft] = useState(initialRegisterDraft);
  const [writeAddress, setWriteAddress] = useState<string>();
  const [writeValue, setWriteValue] = useState("");
  const writeValueInput = useRef<HTMLInputElement>(null);
  const returnCell = useRef<HTMLButtonElement>(null);
  const reviewTrigger = useRef<HTMLButtonElement>(null);
  const writeGroup = useRef<HTMLFieldSetElement>(null);
  const reviewReturn = useRef<HTMLElement>(null);
  const [reviewing, setReviewing] = useState(false);
  const [limits, setLimits] = useState<InstrumentLimits>();
  const [follow, setFollow] = useState(false);
  const followOnly = access.followOnly === true;
  const watchingPeer = panel && (followOnly || (follow && access.available));
  const peer = useSharedRegisterRead(access, draft, watchingPeer);
  const shared = peer?.result;
  const [localConfirmed, setConfirmed] = useState<number[]>();
  const [readback, setReadback] = useState<{
    write: RegisterWrite;
    submitted: { unit: number; address: number; value: string };
    first?: ReturnType<typeof compareRegisterWords>;
  }>();
  const [localLast, setLast] = useState<{
    result: ReturnType<typeof registerResult>;
    write?: { unit: number; address: number; value: string };
  }>();
  const action = useModbusAction(access);
  const last = watchingPeer
    ? shared
      ? { result: shared, write: undefined }
      : undefined
    : action.error
      ? undefined
      : localLast;
  const confirmed = watchingPeer ? shared?.words : localConfirmed;
  const canWrite = draft.table === "holding" && !followOnly && !watchingPeer;
  const [mode, setMode] = useState<
    "reading" | "writing" | "watch" | "stopping"
  >();
  const monitoring = mode === "watch" || mode === "stopping";
  const monitor = useRef<AbortController>(undefined);
  const nextTransaction = useRef<number>(undefined);
  const latestAccess = useRef(access);
  useLayoutEffect(() => {
    latestAccess.current = access;
  }, [access]);
  const range = registerRange(draft);
  const targetAddress = writeAddress ?? draft.address;
  const {
    input: addressInput,
    composing: editingAddress,
    reset: resetAddress,
  } = useSingleLinePreedit(targetAddress, selectAddress);
  const {
    input: valueInput,
    composing: editingValue,
    reset: resetValue,
  } = useSingleLinePreedit(writeValue, setWriteValue);
  const fields = registerFields(draft);
  const {
    field,
    composing: editingSettings,
    reset: resetSettings,
    protect,
  } = useDraftFields<keyof typeof fields>(
    (key) => draft[key],
    (key, value) => change({ [key]: value }),
  );
  const composing = editingAddress || editingValue || editingSettings;
  // 读写候选只能留在原设备的当前浮层，已确认的读写设置各自保留。
  useLayoutEffect(() => {
    resetSettings();
  }, [action.identity, popup, available, resetSettings]);
  useLayoutEffect(() => {
    resetAddress();
    resetValue();
  }, [action.identity, popup, available, canWrite, resetAddress, resetValue]);
  const write = selectRegisterWrite(draft, range, targetAddress, writeValue);
  // 确认框卸载后才归还焦点。若目标变化已清空写值，原按钮不可用。
  useLayoutEffect(() => {
    reviewReturn.current = write ? reviewTrigger.current : writeGroup.current;
  });
  const index = range && registerIndex(range, targetAddress);
  const invalidAddress = !!range && index === undefined;
  const invalidValue = !!range && !invalidAddress && !!writeValue && !write;
  const offset = range && index !== undefined ? index * range.width : undefined;
  const reading =
    range && confirmed && offset !== undefined
      ? decodeRegisterValue(
          confirmed.slice(offset, offset + range.width),
          draft,
        )
      : undefined;
  // 仅确认用户看过的线路、目标和草稿。实时收包推进游标时保留确认。
  useLayoutEffect(() => {
    setReviewing(false);
  }, [
    action.scope,
    access.sourceName,
    draft,
    targetAddress,
    writeValue,
    canWrite,
    action.busy,
  ]);
  const scale =
    panel && index !== undefined ? registerScale(draft, limits) : undefined;
  const pending = write && decodeRegisterValue(write.words, draft);
  const outsideDraft =
    scale &&
    pending !== undefined &&
    (pending < scale[0] || pending > scale[1]);
  const current =
    !!last?.result.words && !last.write && (watchingPeer || !action.error);
  // 同一会话可能换到同名设备，不能把旧设备的写入值和仪表范围带过去。
  useLayoutEffect(() => {
    returnCell.current = null;
    setWriteAddress(undefined);
    setWriteValue("");
    setLimits(undefined);
  }, [action.identity]);

  function selectAddress(address: string) {
    if (address !== targetAddress) {
      setWriteValue("");
      setLimits(undefined);
    }
    setWriteAddress(address);
  }

  useUnsavedWork({
    id,
    label: t("workbench.registers.title"),
    dirty:
      limits !== undefined ||
      writeAddress !== undefined ||
      composing ||
      writeValue !== "" ||
      JSON.stringify(draft) !== JSON.stringify(initialRegisterDraft),
    retainAfterUnmount: false,
    discard: () => {
      action.invalidate();
      change(initialRegisterDraft);
    },
  });
  useLayoutEffect(() => {
    setMode((current) => (current === "watch" ? "stopping" : current));
    setConfirmed(undefined);
    setLast(undefined);
    setReadback(undefined);
  }, [action.scope]);

  function change(patch: Partial<RegisterDraft>) {
    action.clearError();
    setDraft((previous) => ({ ...previous, ...patch }));
    setLimits(undefined);
    setWriteAddress(undefined);
    setWriteValue("");
    setConfirmed(undefined);
    setLast(undefined);
    setReadback(undefined);
  }

  function stopWatching() {
    if (!monitor.current || monitor.current.signal.aborted) return;
    monitor.current.abort();
    setMode("stopping");
  }

  function run(watch: boolean, write?: RegisterWrite) {
    if (
      composing ||
      !range ||
      watchingPeer ||
      action.busy ||
      !access.available ||
      (watch && range.interval === undefined)
    )
      return;
    const polling = watch ? new AbortController() : undefined;
    monitor.current = polling;
    setMode(watch ? "watch" : write ? "writing" : "reading");
    setLast(undefined);
    if (write) setReadback(undefined);
    void action.run(async (signal, valid) => {
      const waiting = polling
        ? AbortSignal.any([polling.signal, valid])
        : valid;
      try {
        do {
          const current = latestAccess.current;
          if (!current.available || waiting.aborted) return;
          const transactionId =
            nextTransaction.current ??
            crypto.getRandomValues(new Uint16Array(1))[0]!;
          nextTransaction.current = (transactionId + 1) & 0xffff;
          const request = registerRequest(draft, range, transactionId, write);
          const timeline = await runModbusTransaction(
            current,
            {
              transport: draft.transport,
              requestBase64: bytesToBase64(request),
              ...(draft.transport === "tcp" && { unitRouting: draft.routing }),
              responseTimeoutMs: range.timeout,
              lateResponseWaitMs: 100,
              retryLimit: 0,
            },
            { signal, current: valid, beforeSubmit: waiting },
          );
          if (!timeline || valid.aborted) return;
          const { attempts } = timeline;
          const [attempt] = attempts;
          if (
            attempts.length !== 1 ||
            !attempt ||
            (draft.transport === "tcp" &&
              attempt.transactionId !== transactionId)
          )
            throw new ContractValidationError(
              "Modbus register operation requires one attempt",
            );
          const result = registerResult(draft, request, attempt, !!write);
          const submitted = write && {
            unit: range.unitId,
            address: registerWriteAddress(range, write) + range.base,
            value: valueText(decodeRegisterValue(write.words, draft)),
          };
          setLast({ result, write: submitted });
          if (write && submitted && attempt.outcome === "matched") {
            setReadback({ write, submitted });
          }
          const words = result.words;
          if (words) {
            setConfirmed(words);
            // 后续轮询只更新当前读数，保留首次有效回读的比对结果。
            setReadback((pending) =>
              pending && !pending.first
                ? {
                    ...pending,
                    first: compareRegisterWords(pending.write, words),
                  }
                : pending,
            );
          }
          if (
            attempt.outcome !== "matched" ||
            !polling ||
            range.interval === undefined
          )
            return;
        } while (await waitForPoll(range.interval, waiting));
      } finally {
        if (monitor.current === polling) monitor.current = undefined;
        if (!signal.aborted) setMode(undefined);
      }
    });
  }

  const response = last?.result.attempt.response;
  const received = response && (
    <code>
      [{String(response.byteStart)}, {String(response.byteEnd)})
    </code>
  );
  const outcome = last ? (
    <p
      role={
        monitoring && last.result.attempt.outcome === "matched"
          ? undefined
          : "status"
      }
    >
      {last.write && last.result.attempt.outcome === "matched"
        ? t("workbench.registers.writeConfirmed")
        : t(`workbench.timeline.outcome.${last.result.attempt.outcome}`)}
      {last.result.attempt.ignoredFrames ? (
        <>
          {" "}
          · {t("workbench.timeline.ignored")}{" "}
          <code>{last.result.attempt.ignoredFrames}</code>
        </>
      ) : null}
      {last.result.attempt.response?.exceptionCode !== undefined ? (
        <>
          {" "}
          · {t("workbench.timeline.exception")}{" "}
          <code>{last.result.attempt.response.exceptionCode}</code>
        </>
      ) : null}
      {response?.late && (
        <>
          {" "}
          · {t("workbench.timeline.late")} {received}
        </>
      )}
    </p>
  ) : null;
  const orders = registerOrders(draft.format);
  const writeCode = (write ? write.words.length === 1 : orders.length === 2)
    ? "06"
    : "16";
  const wireWords = write?.words.map(wordText).join(" ");
  function numberField(key: keyof typeof fields) {
    const { onChange, ...input } = field(key);
    const { min, max, value } = fields[key];
    return (
      <label className="grid gap-1">
        {t(`workbench.registers.${key}`)}
        <NumericDraftInput
          step={1}
          min={min}
          max={max}
          aria-invalid={value === undefined || undefined}
          aria-describedby={
            value === undefined
              ? key === "interval" && range
                ? id + "-interval-error"
                : id + "-read-error"
              : undefined
          }
          {...input}
          onValueChange={onChange}
        />
      </label>
    );
  }
  const editor = (
    <div className="min-w-0 space-y-2">
      {panel && range && (
        <>
          {access.feed && (
            <label className="flex w-fit items-center gap-2">
              <Checkbox
                disabled={followOnly || action.busy}
                checked={followOnly || follow}
                onCheckedChange={(v) => {
                  action.clearError();
                  setFollow(v === true);
                  setReadback(undefined);
                  setLast(undefined);
                  setConfirmed(undefined);
                }}
              />
              {t("workbench.instrument.follow")}
            </label>
          )}
          {watchingPeer && (
            <p className="text-muted-foreground">
              {t(
                shared
                  ? "workbench.instrument.shared"
                  : peer
                    ? "workbench.instrument.unverified"
                    : "workbench.instrument.wait",
              )}
            </p>
          )}
          {!canWrite && (
            <label className="grid gap-1">
              {t("workbench.instrument.address")}
              <NumericDraftInput
                min={range.address + range.base}
                max={range.address + range.base + range.quantity - range.width}
                step={range.width}
                value={targetAddress}
                aria-invalid={invalidAddress || undefined}
                aria-describedby={
                  invalidAddress ? id + "-address-error" : undefined
                }
                onValueChange={selectAddress}
              />
            </label>
          )}
          {index !== undefined ? (
            <RegisterInstrument
              draft={draft}
              address={targetAddress}
              reading={reading}
              current={current}
              limits={limits}
              onLimitsChange={setLimits}
            />
          ) : canWrite ? null : (
            <p className="text-destructive" id={id + "-address-error"}>
              {t("workbench.registers.invalidAddress")}
            </p>
          )}
        </>
      )}
      {canWrite ? (
        <fieldset
          disabled={action.busy}
          ref={writeGroup}
          tabIndex={-1}
          className="min-w-0 space-y-2 focus-visible:outline-2 focus-visible:outline-ring"
        >
          <legend className="max-w-full pr-2 font-medium wrap-anywhere">
            <ModbusWriteDestination
              access={access}
              transport={draft.transport}
              unit={fields.unit.value}
            />
          </legend>
          <div key={action.identity} className="grid grid-cols-2 gap-2">
            <label className="grid gap-1">
              {t("workbench.registers.writeAddress")}
              <NumericDraftInput
                step={range?.width ?? 1}
                min={range ? range.address + range.base : fields.address.min}
                max={
                  range
                    ? range.address + range.base + range.quantity - range.width
                    : fields.address.max
                }
                {...addressInput}
                aria-invalid={invalidAddress || undefined}
                aria-describedby={
                  invalidAddress ? id + "-address-error" : undefined
                }
              />
            </label>
            <label className="grid gap-1">
              {t("workbench.registers.writeValue")}
              <SingleTokenInput
                ref={writeValueInput}
                {...valueInput}
                aria-invalid={invalidValue || undefined}
                aria-describedby={
                  invalidValue ? id + "-value-error" : undefined
                }
              />
            </label>
          </div>
          {scale && (
            <div className="grid gap-1">
              <label className="grid gap-1">
                {t("workbench.instrument.adjust")}
                <input
                  type="range"
                  className="w-full accent-primary"
                  min={scale[0]}
                  max={scale[1]}
                  step={draft.format === "f32" ? "any" : 1}
                  value={
                    pending ??
                    (reading !== undefined && Number.isFinite(reading)
                      ? reading
                      : scale[0])
                  }
                  onChange={(e) => setWriteValue(e.currentTarget.value)}
                />
              </label>
              <p
                className={
                  outsideDraft ? "text-destructive" : "text-muted-foreground"
                }
              >
                {t(
                  outsideDraft
                    ? "workbench.instrument.outsideDraft"
                    : "workbench.instrument.hint",
                )}
              </p>
            </div>
          )}
          {write && range ? (
            <p className={composing ? "invisible" : "text-muted-foreground"}>
              {t("workbench.registers.writeWords", {
                address: registerWriteAddress(range, write),
              })}{" "}
              <code>{wireWords}</code>
            </p>
          ) : invalidAddress ? (
            <p
              role="status"
              className="text-destructive"
              id={id + "-address-error"}
            >
              {t("workbench.registers.invalidAddress")}
            </p>
          ) : invalidValue ? (
            <p
              role="status"
              id={id + "-value-error"}
              className="text-destructive"
            >
              {t("workbench.registers.invalidWrite")}
            </p>
          ) : null}
          <Button
            type="button"
            variant="outline"
            ref={reviewTrigger}
            {...(composing && keepComposition)}
            disabled={composing || !write}
            aria-haspopup="dialog"
            onKeyDown={guardControlActivation}
            onClick={() => setReviewing(true)}
          >
            {t("workbench.registers.write", { code: writeCode })}
          </Button>
          {reviewing &&
            write &&
            range &&
            pending !== undefined &&
            wireWords &&
            !action.busy && (
              <ModbusRegisterReview
                access={access}
                draft={draft}
                unit={range.unitId}
                address={registerWriteAddress(range, write)}
                words={wireWords}
                code={writeCode}
                input={writeValue}
                value={valueText(pending)}
                trigger={reviewReturn}
                cancel={() => setReviewing(false)}
                confirm={() => {
                  setReviewing(false);
                  run(false, write);
                }}
              />
            )}
        </fieldset>
      ) : null}
    </div>
  );
  const invalidSettings = (
    <>
      {!range && (
        <p id={id + "-read-error"} role="status" className="text-destructive">
          {t("workbench.registers.invalid")}
        </p>
      )}
      {range && range.interval === undefined ? (
        <p id={id + "-interval-error"} className="text-destructive">
          {t("workbench.registers.invalidInterval")}
        </p>
      ) : null}
    </>
  );
  const code = draft.table === "holding" ? "03" : "04";
  const readTarget = range
    ? t("workbench.registers.target", {
        transport: draft.transport.toUpperCase(),
        unit: range.unitId,
        code,
        address: range.address + range.base,
        count: range.count,
      })
    : draft.transport.toUpperCase();
  const readLabel = t("workbench.registers.read", { code });
  const watchLabel = t(
    mode === "stopping"
      ? "workbench.registers.stopPending"
      : monitoring
        ? "workbench.registers.stop"
        : "workbench.registers.watch",
  );
  const protocolRange =
    range &&
    t("workbench.registers.range", {
      address: range.address,
      count: range.quantity,
    });
  function preview(label: string) {
    if (!range) return label;
    return (
      <span className="grid gap-0.5">
        <strong>
          {label} ·{" "}
          {t(
            range.base === 1
              ? "workbench.registers.one"
              : "workbench.registers.zero",
          )}
        </strong>
        <span>{readTarget}</span>
        <span>{protocolRange}</span>
      </span>
    );
  }
  return (
    <ModbusPanel
      tool="registers"
      composing={composing}
      title={t("workbench.registers.title")}
      initiallyExpanded={initiallyExpanded}
      collapse={() => {
        stopWatching();
        setReviewing(false);
        setPopup(undefined);
        setFollow(false);
      }}
      controls={
        available && (
          <>
            <ModbusPopup
              label={t("workbench.registers.settings")}
              icon={<SlidersHorizontal aria-hidden="true" />}
              open={settings}
              composing={editingSettings}
              keepTarget={editingSettings}
              onOpenChange={toggle("settings")}
              align="start"
            >
              <fieldset disabled={action.busy} className="modbus-options">
                <label className="grid gap-1">
                  {t("workbench.modbus.transport")}
                  <OptionsSelect
                    label={t("workbench.modbus.transport")}
                    value={draft.transport}
                    options={transports.map((value) => ({
                      value,
                      label: value.toUpperCase(),
                    }))}
                    onValueChange={(transport) => change({ transport })}
                  />
                </label>
                {numberField("unit")}
                {draft.transport === "tcp" ? (
                  <label className="modbus-wide grid gap-1">
                    {t("workbench.modbus.routing")}
                    <OptionsSelect
                      label={t("workbench.modbus.routing")}
                      value={draft.routing}
                      options={[
                        {
                          value: "gateway",
                          label: t("workbench.modbus.gateway"),
                        },
                        {
                          value: "direct",
                          label: t("workbench.modbus.direct"),
                        },
                      ]}
                      onValueChange={(routing) => change({ routing })}
                    />
                  </label>
                ) : null}
                <label className="modbus-wide grid gap-1">
                  {t("workbench.registers.table")}
                  <OptionsSelect
                    label={t("workbench.registers.table")}
                    value={draft.table}
                    options={[
                      {
                        value: "holding",
                        label: t("workbench.registers.holding"),
                      },
                      { value: "input", label: t("workbench.registers.input") },
                    ]}
                    onValueChange={(table) => change({ table })}
                  />
                </label>
                {numberField("address")}
                {numberField("count")}
                <label className="grid gap-1">
                  {t("workbench.registers.base")}
                  <OptionsSelect
                    label={t("workbench.registers.base")}
                    value={draft.base}
                    options={[
                      { value: "0", label: t("workbench.registers.zero") },
                      { value: "1", label: t("workbench.registers.one") },
                    ]}
                    onValueChange={(base) =>
                      change({
                        base,
                        address: rebaseRegisterAddress(draft, base),
                      })
                    }
                  />
                </label>

                <label className="grid gap-1">
                  {t("workbench.registers.format")}
                  <OptionsSelect
                    label={t("workbench.registers.format")}
                    value={draft.format}
                    options={registerFormats.map((value) => ({
                      value,
                      label: t(`workbench.registers.format.${value}`),
                    }))}
                    onValueChange={(format) =>
                      change({ format, order: registerOrders(format)[0] })
                    }
                  />
                </label>
                <label className="modbus-wide grid gap-1">
                  {t("workbench.registers.order")}
                  <OptionsSelect
                    label={t("workbench.registers.order")}
                    value={draft.order}
                    options={orders.map((value) => ({ value, label: value }))}
                    onValueChange={(order) => change({ order })}
                  />
                </label>
                {numberField("timeout")}
                {numberField("interval")}
              </fieldset>
              {range && (range.base !== 0 || range.width > 1) && (
                <p className="text-muted-foreground">{protocolRange}</p>
              )}
              {editingSettings && (
                <p role="status" className="text-xs text-muted-foreground">
                  {t("workbench.finishComposition")}
                </p>
              )}
              {invalidSettings}
              {received && !response?.late && (
                <p className="text-xs text-muted-foreground">RX {received}</p>
              )}
            </ModbusPopup>
            <span className="modbus-target" title={readTarget}>
              {range ? (
                <>
                  <span className="modbus-target-full">{readTarget}</span>
                  <span className="modbus-target-compact">
                    #{range.unitId} · FC{code}
                    <span>
                      {" "}
                      · {range.address + range.base} × {range.count}
                    </span>
                  </span>
                </>
              ) : (
                readTarget
              )}
            </span>
          </>
        )
      }
      actions={
        available && (
          <>
            <WorkbenchIconButton
              data-modbus-read=""
              label={readLabel}
              tooltip={preview(t("workbench.registers.readOnce"))}
              {...protect}
              disabled={
                editingSettings ||
                !access.available ||
                !range ||
                action.busy ||
                watchingPeer
              }
              onKeyDown={guardActionEnter}
              onClick={() => run(false)}
            >
              <ArrowDownToLine aria-hidden="true" />
            </WorkbenchIconButton>
            <WorkbenchIconButton
              data-modbus-read=""
              label={watchLabel}
              tooltip={monitoring ? watchLabel : preview(watchLabel)}
              aria-pressed={monitoring}
              {...protect}
              disabled={
                !monitoring &&
                (editingSettings ||
                  !range ||
                  !access.available ||
                  range.interval === undefined ||
                  action.busy ||
                  watchingPeer)
              }
              aria-disabled={mode === "stopping" || undefined}
              onKeyDown={guardControlActivation}
              onClick={() => (monitoring ? stopWatching() : run(true))}
            >
              {monitoring ? (
                <Square aria-hidden="true" />
              ) : (
                <RefreshCw aria-hidden="true" />
              )}
            </WorkbenchIconButton>
            {canWrite && (
              <ModbusPopup
                label={t("workbench.registers.edit")}
                icon={<Pencil aria-hidden="true" />}
                open={popup === "write"}
                composing={composing}
                onOpenChange={toggle("write")}
                keepTarget
                returnCell={returnCell}
                onOpen={() => writeValueInput.current?.focus()}
              >
                {editor}
              </ModbusPopup>
            )}
            <ModbusPopup
              label={t("workbench.instrument.enable")}
              icon={<Gauge aria-hidden="true" />}
              open={panel}
              composing={composing}
              onOpenChange={toggle("meter")}
              meter
              keepTarget
            >
              {range ? editor : t("workbench.registers.invalid")}
            </ModbusPopup>
          </>
        )
      }
    >
      {!available ? (
        <p className="mt-2 text-sm">{t("workbench.registers.unavailable")}</p>
      ) : (
        <div className="modbus-registers text-sm">
          <div className="modbus-read-controls">
            {range && (
              <span className="modbus-state" data-current={current}>
                {t(
                  !confirmed
                    ? "workbench.registers.unread"
                    : current
                      ? "workbench.fieldTable.confirmed"
                      : "workbench.fieldTable.previous",
                )}
              </span>
            )}
            {range && (
              <p>
                {t(`workbench.registers.format.${draft.format}`)}
                {range.base === 1 && <> · {t("workbench.registers.one")}</>}
                {monitoring && <> · {draft.interval} ms</>}
              </p>
            )}
            {!settings && invalidSettings}
          </div>
          {mode && (
            <p role="status" className="text-muted-foreground">
              {t(
                mode === "watch"
                  ? "workbench.registers.watching"
                  : `workbench.registers.${mode}`,
              )}
            </p>
          )}
          {action.error && !watchingPeer && (
            <p role="alert" className="text-destructive">
              {action.error}
            </p>
          )}
          {!last?.write &&
            (!current ||
              !!last?.result.attempt.ignoredFrames ||
              last?.result.attempt.response?.late) &&
            outcome}
          {followOnly && !panel && (
            <p className="text-muted-foreground">
              {t("workbench.instrument.followHint")}
            </p>
          )}
          <div className="modbus-register-body">
            {range && (
              <div className="modbus-grid">
                <ModbusValues
                  caption={t(
                    confirmed
                      ? "workbench.registers.lastRead"
                      : "workbench.registers.preview",
                  )}
                  selected={editing ? targetAddress : undefined}
                  disabled={action.busy}
                  onEdit={(address, cell) => {
                    if (!panel) returnCell.current = cell;
                    selectAddress(address);
                    if (editing) writeValueInput.current?.focus();
                    else setPopup("write");
                  }}
                  readings={Array.from({ length: range.count }, (_, index) => {
                    const offset = index * range.width;
                    const words = confirmed?.slice(
                      offset,
                      offset + range.width,
                    );
                    const address = String(range.address + range.base + offset);
                    return {
                      address,
                      value: words
                        ? valueText(decodeRegisterValue(words, draft))
                        : "—",
                      hex: words ? words.map(wordText).join(" ") : "—",
                      editLabel: canWrite
                        ? t("workbench.fieldTable.writeRegister", { address })
                        : undefined,
                    };
                  })}
                />
              </div>
            )}
            <div className="modbus-register-actions space-y-2">
              {readback && !watchingPeer && (
                <div
                  role="group"
                  aria-label={t("workbench.registers.readback")}
                  className="space-y-1 rounded-md border p-2 text-sm tabular-nums wrap-anywhere"
                >
                  <p>
                    {t("workbench.instrument.submitted", readback.submitted)}
                  </p>
                  <p className="flex flex-wrap gap-x-3">
                    <span>
                      {t("workbench.registers.expectedWords")}{" "}
                      <code>
                        {readback.write.words.map(wordText).join(" ")}
                      </code>
                    </span>
                    {readback.first && (
                      <span>
                        {t("workbench.registers.actualWords")}{" "}
                        <code>
                          {readback.first.actual.map(wordText).join(" ")}
                        </code>
                      </span>
                    )}
                  </p>
                  <p
                    aria-live="polite"
                    className={
                      readback.first?.matches === false
                        ? "text-destructive"
                        : undefined
                    }
                  >
                    {t(
                      !readback.first
                        ? "workbench.registers.awaitRead"
                        : readback.first.matches
                          ? "workbench.registers.readMatch"
                          : "workbench.registers.readDiff",
                    )}
                  </p>
                </div>
              )}
              {last?.write && !readback && (
                <p className="wrap-anywhere tabular-nums">
                  {t("workbench.instrument.submitted", last.write)}
                </p>
              )}
              {last?.write && outcome}
            </div>
          </div>
        </div>
      )}
    </ModbusPanel>
  );
}
