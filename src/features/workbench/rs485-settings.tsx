import { useId, useRef, useState } from "react";
import type { DriverRs485, SessionSnapshot } from "@serial-workbench/contracts";
import { ArrowLeftRight } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { SingleTokenInput } from "./single-token-input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { useI18n } from "@/providers/i18n";
import type { SendTurnaround } from "@/providers/host-context";
import { WorkbenchIconButton } from "./workbench-icon-button";
import { canWriteSession } from "./session-write";

const defaults: SendTurnaround = { txRts: true, beforeMs: "0", afterMs: "0" };
const delayKeys = ["beforeMs", "afterMs"] as const;
const delay = /^(?:0|[1-9][0-9]{0,2}|1000)$/;

function DriverDirection({ settings }: { settings: DriverRs485 }) {
  const { t } = useI18n();
  const title = t("rs485.driver", {
    mode: settings.rs422 ? "RS-422" : "RS-485",
  });
  const level = (high: boolean) =>
    t(high ? "rs485.driverHigh" : "rs485.driverLow");
  return (
    <Popover>
      <PopoverTrigger asChild>
        <WorkbenchIconButton label={title} variant="secondary">
          <ArrowLeftRight aria-hidden="true" />
        </WorkbenchIconButton>
      </PopoverTrigger>
      <PopoverContent
        aria-label={title}
        className="workbench-detail-popover workbench-form-popover grid gap-2 text-sm"
        side="top"
        align="end"
      >
        <strong>{title}</strong>
        {!settings.rs422 && (
          <>
            <p>
              {t("rs485.driverLevels", {
                tx: level(settings.txRts),
                after: level(settings.afterRts),
              })}
            </p>
            <p className="tabular-nums">
              {t("rs485.driverDelays", {
                before: settings.beforeMs,
                after: settings.afterMs,
              })}
            </p>
            <p>
              {t(
                settings.rxDuringTx ? "rs485.rxDuringTx" : "rs485.noRxDuringTx",
              )}
            </p>
          </>
        )}
        <p className="text-xs text-muted-foreground">{t("rs485.driverHint")}</p>
      </PopoverContent>
    </Popover>
  );
}

export function useRs485(
  session: SessionSnapshot | undefined,
  owner: string | undefined,
  writable: boolean,
) {
  const { t } = useI18n();
  const echoHint = useId();
  const issueId = useId();
  const firstInvalid = useRef<HTMLInputElement>(null);
  const scope = JSON.stringify([
    owner,
    session?.sessionId,
    session?.sessionEpoch,
    session?.deviceId,
  ]);
  const initial = {
    scope,
    enabled: false,
    params: defaults,
    collapseEcho: false,
  };
  const [draft, setDraft] = useState(initial);
  if (draft.scope !== scope) setDraft(initial);
  const { enabled, params } = draft;
  const driver = session?.capabilities.driverRs485;
  const available =
    !driver &&
    writable &&
    session &&
    canWriteSession(session) &&
    session.capabilities.rts &&
    session.capabilities.drain &&
    session.configuration.flowControl !== "rtsCts";
  const invalidKey = delayKeys.find((key) => !delay.test(params[key]));
  const valid = invalidKey === undefined;
  function focusInvalidDelay() {
    const input = firstInvalid.current;
    if (!available || !input?.isConnected) return false;
    input.focus();
    input.select();
    return true;
  }
  const issue = !enabled
    ? undefined
    : !available
      ? t("rs485.unavailable")
      : !valid
        ? t("rs485.invalid")
        : undefined;
  const problem = issue && (
    <p id={issueId} role="alert" className="text-xs text-destructive">
      {issue}
    </p>
  );
  const trigger =
    driver && !enabled ? (
      <DriverDirection key={scope} settings={driver} />
    ) : (
      (available || enabled) && (
        <Popover
          key={scope}
          onOpenChange={(open) => {
            // 退出动画尚未结束时重新展开会复用原面板，不会再次触发挂载回焦。
            if (open) focusInvalidDelay();
          }}
        >
          <PopoverTrigger asChild>
            <WorkbenchIconButton
              label="RS-485"
              tooltip={issue ?? "RS-485"}
              variant={issue ? "destructive" : enabled ? "secondary" : "ghost"}
              aria-pressed={enabled}
            >
              <ArrowLeftRight aria-hidden="true" />
            </WorkbenchIconButton>
          </PopoverTrigger>
          <PopoverContent
            aria-label="RS-485"
            className="workbench-detail-popover workbench-form-popover grid gap-2 text-sm"
            onOpenAutoFocus={(event) => {
              if (focusInvalidDelay()) event.preventDefault();
            }}
            onCloseAutoFocus={(event) => {
              // 上次关闭的延迟回焦不得覆盖新面板。
              if (firstInvalid.current?.isConnected) event.preventDefault();
            }}
            side="top"
            align="end"
          >
            <div className="grid gap-1">
              <label className="flex items-center gap-2">
                <Checkbox
                  checked={enabled}
                  aria-describedby={enabled && !available ? issueId : undefined}
                  onCheckedChange={(value) =>
                    setDraft({
                      ...draft,
                      enabled: value === true,
                      collapseEcho: false,
                    })
                  }
                />
                {t("rs485.enable")}
              </label>
              {!available && problem}
              <p className="text-xs text-muted-foreground">{t("rs485.hint")}</p>
            </div>
            {enabled && (
              <>
                <label className="flex items-center gap-2">
                  <Checkbox
                    checked={params.txRts}
                    onCheckedChange={(value) =>
                      setDraft({
                        ...draft,
                        params: { ...params, txRts: value === true },
                      })
                    }
                  />
                  {t("rs485.high")}
                </label>
                <div className="grid gap-1">
                  <div className="grid grid-cols-2 gap-2">
                    {delayKeys.map((key) => (
                      <label key={key} className="grid min-w-0 gap-1 text-xs">
                        {key === "beforeMs"
                          ? t("rs485.before")
                          : t("rs485.after")}
                        <SingleTokenInput
                          ref={key === invalidKey ? firstInvalid : undefined}
                          inputMode="numeric"
                          className="tabular-nums"
                          aria-describedby={
                            available && !delay.test(params[key])
                              ? issueId
                              : undefined
                          }
                          value={params[key]}
                          aria-invalid={!delay.test(params[key])}
                          onValueChange={(value) =>
                            setDraft({
                              ...draft,
                              params: { ...params, [key]: value },
                            })
                          }
                        />
                      </label>
                    ))}
                  </div>
                  {available && problem}
                </div>
                <div className="grid gap-1">
                  <label className="flex items-center gap-2">
                    <Checkbox
                      checked={draft.collapseEcho}
                      aria-describedby={echoHint}
                      onCheckedChange={(value) =>
                        setDraft({ ...draft, collapseEcho: value === true })
                      }
                    />
                    {t("rs485.echo")}
                  </label>
                  <p id={echoHint} className="text-xs text-muted-foreground">
                    {t("rs485.echoHint")}
                  </p>
                </div>
              </>
            )}
          </PopoverContent>
        </Popover>
      )
    );
  return {
    trigger,
    enabled,
    collapseEcho: enabled && draft.collapseEcho,
    issue,
    // Keep the same permission probe when this request is denied.
    params: enabled && valid ? params : undefined,
  };
}
