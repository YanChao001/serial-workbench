import { useMemo, useState } from "react";
import {
  ContractValidationError,
  type Target,
  type StreamItem,
} from "@serial-workbench/contracts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { sameSessionIdentity } from "@/lib/host-target";
import { nativeErrorText } from "@/lib/native-error";
import { isRecord } from "@/lib/settings-model";
import { parseU64 } from "@/lib/u64";
import type {
  HostContextValue,
  HostActionCheckInput,
} from "@/providers/host-context";
import { useI18n } from "@/providers/i18n";
import { DeviceFacts } from "./device-identity";
import { readPluginResult } from "./plugin-result";
import { useToolAction } from "./transfer-capture-actions";
import { useObservedActions } from "./use-tool-action-availability";

import { AtStateReplay, readAtSteps } from "./at-state-replay";
export const atStateAction = "swb.market.at-state.inspect";
export const scpiIdentityAction = "swb.market.scpi-identity.inspect";
type Access = Pick<
  HostContextValue,
  "invoke" | "waitForOperation" | "readFile" | "watchActions"
>;

function field(value: unknown) {
  if (
    typeof value !== "string" ||
    !/^[\x20-\x7e]{1,128}$/.test(value) ||
    !value.trim()
  )
    throw new ContractValidationError();
  return value;
}
function identity(value: unknown, start: string) {
  if (!isRecord(value)) throw new ContractValidationError();
  if (value.outcome === "unavailable") return null;
  const first = parseU64(value.firstRxSeq),
    last = parseU64(value.lastRxSeq);
  if (
    value.outcome !== "identified" ||
    first !== BigInt(start) + 1n ||
    last === undefined ||
    last < first ||
    last - first > 30n
  )
    throw new ContractValidationError();
  return {
    manufacturer: field(value.manufacturer),
    model: field(value.model),
    serial: field(value.serialNumber),
    firmware: field(value.firmware),
    first: String(first),
    last: String(last),
  };
}

export function RecordedReply({
  actionId,
  target,
  configurationRevision,
  instanceEpoch,
  items,
  access,
}: {
  actionId: typeof scpiIdentityAction | typeof atStateAction;
  target: Target;
  configurationRevision: string;
  instanceEpoch: string;
  items: readonly StreamItem[];
  access: Access;
}) {
  const { t } = useI18n();
  const at = actionId === atStateAction;
  const [start, setStart] = useState("");
  const [open, setOpen] = useState(false);
  const inputs = useMemo(
    () =>
      open && parseU64(start)
        ? [
            {
              actionId,
              target,
              params: { startEventSeq: start, configurationRevision },
            },
          ]
        : [],
    [open, start, target, configurationRevision, actionId],
  );
  const [check] = useObservedActions(inputs, access.watchActions);
  const allowed = check?.result?.allowed === true && !check.error;
  const [missing, setMissing] = useState(false);
  function latest() {
    for (let i = items.length - 1; i >= 0; i--) {
      const item = items[i];
      if (
        item?.kind === "source" &&
        item.event.kind === "tx" &&
        item.event.payload.outcome === "accepted" &&
        sameSessionIdentity(item.event, target) &&
        item.event.instanceEpoch === instanceEpoch &&
        item.event.configurationRevision === configurationRevision
      ) {
        setMissing(false);
        setStart(item.event.eventSeq);
        return;
      }
    }
    setMissing(true);
  }
  return (
    <details
      className="min-w-0 space-y-2 text-sm"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="cursor-pointer">
        {t(at ? "workbench.atTrace.summary" : "workbench.scpi.title")}
      </summary>
      <p className="text-muted-foreground">
        {t(at ? "workbench.atTrace.help" : "workbench.scpi.help")}
      </p>
      <div className="flex flex-wrap items-end gap-2">
        <label className="grid min-w-0 flex-1 gap-1">
          {t("workbench.scpi.start")}
          <Input
            value={start}
            inputMode="numeric"
            maxLength={20}
            onChange={(event) => {
              setMissing(false);
              setStart(event.target.value);
            }}
            aria-invalid={!!start && !parseU64(start)}
          />
        </label>
        <Button type="button" variant="outline" size="sm" onClick={latest}>
          {t("workbench.scpi.latest")}
        </Button>
      </div>
      {missing && <p role="status">{t("workbench.scpi.missing")}</p>}
      {inputs[0] && (allowed || check?.renewing) ? (
        <Reply
          key={start}
          input={inputs[0]}
          access={access}
          allowed={allowed}
        />
      ) : (
        <>
          <Button type="button" disabled>
            {t("workbench.scpi.read")}
          </Button>
          {inputs[0] && check && (
            <p role="status">{t("workbench.scpi.denied")}</p>
          )}
        </>
      )}
    </details>
  );
}

function Reply({
  input,
  access,
  allowed,
}: {
  input: HostActionCheckInput;
  access: Access;
  allowed: boolean;
}) {
  const { t } = useI18n();
  const action = useToolAction((error) => nativeErrorText(error, t));
  const [result, setResult] = useState<
    ReturnType<typeof identity> | ReturnType<typeof readAtSteps>
  >();
  function inspect() {
    if (!allowed || action.busy) return;
    void action.run(async (signal) => {
      setResult(undefined);
      const op = await access.invoke(
        { ...input, executionMode: "independent" },
        signal,
      );
      const reply = await readPluginResult(
        access,
        op,
        input.target,
        input.actionId,
        signal,
      );
      signal.throwIfAborted();
      const read = input.actionId === atStateAction ? readAtSteps : identity;
      setResult(read(reply, String(input.params.startEventSeq)));
    });
  }
  return (
    <>
      <Button
        type="button"
        aria-disabled={!allowed || action.busy}
        onClick={inspect}
      >
        {action.busy ? t("common.loading") : t("workbench.scpi.read")}
      </Button>
      {action.error && <p role="alert">{action.error}</p>}
      {allowed && result === null && (
        <p role="status">
          {t(
            input.actionId === atStateAction
              ? "workbench.atTrace.unavailable"
              : "workbench.scpi.unavailable",
          )}
        </p>
      )}
      {allowed &&
        result &&
        (Array.isArray(result) ? (
          <AtStateReplay steps={result} />
        ) : (
          <div className="space-y-2">
            <p role="status">
              {t("workbench.scpi.source", {
                first: result.first,
                last: result.last,
              })}
            </p>
            <DeviceFacts
              rows={[
                [t("workbench.tools.manufacturer"), result.manufacturer],
                [t("workbench.scpi.model"), result.model],
                [t("workbench.scpi.serial"), result.serial],
                [t("workbench.scpi.firmware"), result.firmware],
              ]}
            />
          </div>
        ))}
    </>
  );
}
