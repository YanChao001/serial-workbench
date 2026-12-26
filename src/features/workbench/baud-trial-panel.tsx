import { guardControlActivation } from "@/commands/guard-action-enter";
import { useId, useLayoutEffect, useRef, useState } from "react";
import type { SessionSnapshot, Target } from "@serial-workbench/contracts";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { nativeErrorCode, nativeErrorText } from "@/lib/native-error";
import { useI18n } from "@/providers/i18n";
import { runBaudTrial, type BaudTrialAccess } from "./baud-trial";
import { validTrialRates } from "./baud-trial-rates";

type Props = {
  access: BaudTrialAccess;
  session: SessionSnapshot;
  target: Target;
  disabled: boolean;
  dirty: boolean;
  onBusy: (busy: boolean) => void;
  onApply: (baud: string) => void;
};

type TrialResult = Awaited<ReturnType<typeof runBaudTrial>>;

export function BaudTrialPanel({
  access,
  session,
  target,
  disabled,
  dirty,
  onBusy,
  onApply,
}: Props) {
  const { t } = useI18n();
  const errorId = useId();
  const ratesInput = useRef<HTMLInputElement>(null);
  const stopButton = useRef<HTMLButtonElement>(null);
  const wasRunning = useRef(false);
  const [text, setText] = useState("9600, 19200, 38400, 57600, 115200");
  const [confirmed, setConfirmed] = useState<string>();
  const [running, setRunning] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [rate, setRate] = useState("");
  const [result, setResult] = useState<TrialResult>();
  const [failure, setFailure] = useState<{ error: unknown }>();
  const active = useRef<AbortController | null>(null);
  const busyChanged = useRef(onBusy);
  useLayoutEffect(() => {
    busyChanged.current = onBusy;
  }, [onBusy]);
  useLayoutEffect(
    () => () => {
      const task = active.current;
      if (task) {
        active.current = null;
        task.abort();
        busyChanged.current(false);
      }
    },
    [],
  );

  const rates = text.trim().split(/\s*[,，]\s*|\s+/);
  const valid = validTrialRates(rates);
  const { dataBits, parity, stopBits } = session.configuration;
  const compatible =
    dataBits === "8" && parity === "none" && stopBits === "one";
  const blocked = disabled || dirty;
  const ready = !blocked && compatible && valid && !running;
  const authorized = ready && confirmed === session.configurationRevision;
  // 只读、未应用草稿或其他操作暂时占用会话时，旧确认不能在恢复后重新生效。
  if (confirmed !== undefined && !authorized) setConfirmed(undefined);
  useLayoutEffect(() => {
    if (running === wasRunning.current) return;
    wasRunning.current = running;
    const input = ratesInput.current;
    if (!input) return;
    const doc = input.ownerDocument;
    const active = doc.activeElement;
    if (
      active === doc.body ||
      active === input.closest('[role="dialog"]') ||
      active === stopButton.current ||
      (active instanceof HTMLButtonElement &&
        active.disabled &&
        input.closest("fieldset")?.contains(active))
    )
      (running ? stopButton.current : input)?.focus();
  }, [running]);
  const detected = result?.status === "detected" ? result.baud : undefined;
  const current =
    result?.configurationRevision === session.configurationRevision;

  function status() {
    if (stopping) return t("baudTrial.stopping");
    if (running)
      return rate
        ? t("baudTrial.listening", { rate })
        : t("baudTrial.starting");
    if (detected)
      return current
        ? t("baudTrial.detected", { rate: detected })
        : t("baudTrial.stale");
    if (result && result.status !== "detected")
      return t(`baudTrial.${result.status}`);
    return null;
  }

  async function start() {
    if (!authorized || active.current) return;
    const task = new AbortController();
    active.current = task;
    setConfirmed(undefined);
    setFailure(undefined);
    setResult(undefined);
    setRate("");
    setRunning(true);
    onBusy(true);
    try {
      const outcome = await runBaudTrial(
        access,
        session,
        target,
        rates,
        task.signal,
        (value) => {
          if (active.current === task && !task.signal.aborted) setRate(value);
        },
      );
      if (active.current === task)
        setResult(
          task.signal.aborted ? { ...outcome, status: "stopped" } : outcome,
        );
    } catch (error) {
      if (active.current === task) setFailure({ error });
    } finally {
      if (active.current === task) {
        active.current = null;
        setRunning(false);
        setStopping(false);
        busyChanged.current(false);
      }
    }
  }

  return (
    <fieldset
      className="grid gap-2 text-xs"
      onKeyDownCapture={guardControlActivation}
    >
      <legend className="mb-1 font-medium">{t("baudTrial.title")}</legend>
      <p className="text-muted-foreground">{t("baudTrial.hint")}</p>
      <label className="workbench-form-row">
        <span>{t("baudTrial.rates")}</span>
        <Input
          ref={ratesInput}
          value={text}
          disabled={blocked || running}
          aria-describedby={!valid ? errorId : undefined}
          aria-invalid={!valid}
          onChange={(event) => {
            setText(event.target.value);
            setConfirmed(undefined);
            setResult(undefined);
          }}
        />
      </label>
      {!valid && (
        <p id={errorId} className="text-destructive" role="status">
          {t("baudTrial.invalid")}
        </p>
      )}
      {!running &&
        (dirty ? (
          <p role="status">{t("baudTrial.draft")}</p>
        ) : (
          !compatible && <p role="status">{t("baudTrial.format")}</p>
        ))}
      {!running && (
        <label className="flex items-start gap-2">
          <Checkbox
            checked={authorized}
            disabled={!ready}
            onCheckedChange={(value) =>
              setConfirmed(
                value === true ? session.configurationRevision : undefined,
              )
            }
          />
          <span>{t("baudTrial.confirm")}</span>
        </label>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {running ? (
          <Button
            size="sm"
            variant="outline"
            type="button"
            ref={stopButton}
            disabled={stopping}
            onClick={() => {
              setStopping(true);
              active.current?.abort();
            }}
          >
            {t("baudTrial.stop")}
          </Button>
        ) : (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!authorized}
            onClick={() => void start()}
          >
            {t("baudTrial.start")}
          </Button>
        )}
        <span role="status" className="tabular-nums">
          {status()}
        </span>
        {detected && current && (
          <Button
            type="button"
            size="sm"
            disabled={blocked}
            onClick={() => onApply(detected)}
          >
            {t("baudTrial.apply")}
          </Button>
        )}
      </div>
      {failure && (
        <p role="alert" className="text-destructive">
          {nativeErrorCode(failure.error) === "BAUD_TRIAL_RESTORE_FAILED"
            ? t("baudTrial.restoreFailed")
            : nativeErrorText(failure.error, t)}
        </p>
      )}
    </fieldset>
  );
}
