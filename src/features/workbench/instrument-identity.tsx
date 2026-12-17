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
import {
  scpiQuery,
  validDcReading,
} from "../../../packages/plugin-sdk/examples/reference-scpi-identity/reading";
export const scpiMeasurementAction = "swb.market.scpi-identity.measure";
export const atStateAction = "swb.market.at-state.inspect";
export const scpiIdentityAction = "swb.market.scpi-identity.inspect";
const descriptions = {
  [scpiIdentityAction]: {
    title: "workbench.scpi.title",
    help: "workbench.scpi.help",
    unavailable: "workbench.scpi.unavailable",
  },
  [scpiMeasurementAction]: {
    title: "workbench.scpi.dcTitle",
    help: "workbench.scpi.dcHelp",
    unavailable: "workbench.scpi.dcUnavailable",
  },
  [atStateAction]: {
    title: "workbench.atTrace.summary",
    help: "workbench.atTrace.help",
    unavailable: "workbench.atTrace.unavailable",
  },
} as const;
type ReplyAction = keyof typeof descriptions;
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
function parseReply(action: ReplyAction, value: unknown, start: string) {
  if (action === atStateAction) return readAtSteps(value, start);
  if (!isRecord(value)) throw new ContractValidationError();
  if (value.outcome === "unavailable") return null;
  const first = parseU64(value.firstRxSeq),
    last = parseU64(value.lastRxSeq);
  if (
    first !== BigInt(start) + 1n ||
    last === undefined ||
    last < first ||
    last - first > 30n
  )
    throw new ContractValidationError();
  const range = { first: String(first), last: String(last) };
  if (action === scpiMeasurementAction) {
    const { quantity, reading } = value;
    if (
      value.outcome !== "measured" ||
      (quantity !== "voltage" && quantity !== "current") ||
      !validDcReading(reading)
    )
      throw new ContractValidationError();
    return {
      ...range,
      measurement:
        quantity === "voltage"
          ? { label: "workbench.scpi.voltage" as const, value: reading + " V" }
          : { label: "workbench.scpi.current" as const, value: reading + " A" },
    };
  }
  if (value.outcome !== "identified") throw new ContractValidationError();
  return {
    ...range,
    manufacturer: field(value.manufacturer),
    model: field(value.model),
    serial: field(value.serialNumber),
    firmware: field(value.firmware),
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
  actionId: ReplyAction;
  target: Target;
  configurationRevision: string;
  instanceEpoch: string;
  items: readonly StreamItem[];
  access: Access;
}) {
  const { t } = useI18n();
  const description = descriptions[actionId];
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
  const scpi = actionId !== atStateAction;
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
        if (scpi) {
          const encoded = item.event.payload.bytesBase64;
          // The longest supported query fits in 24 bytes. Skip bulk sends without decoding.
          if (
            encoded.length > 32 ||
            item.event.payload.sessionId !== item.event.sessionId ||
            item.event.payload.sessionEpoch !== item.event.sessionEpoch
          )
            continue;
          const query = scpiQuery(atob(encoded));
          if (
            !query ||
            (query === "identity") !== (actionId === scpiIdentityAction)
          )
            continue;
        }
        setMissing(false);
        setStart(item.event.eventSeq);
        return;
      }
    }
    if (scpi) setStart("");
    setMissing(true);
  }
  return (
    <details
      className="min-w-0 space-y-2 text-sm"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="cursor-pointer">{t(description.title)}</summary>
      <p className="text-muted-foreground">{t(description.help)}</p>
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
          {t(scpi ? "workbench.scpi.latestQuery" : "workbench.scpi.latest")}
        </Button>
      </div>
      {missing && (
        <p role="status">
          {t(scpi ? "workbench.scpi.noQuery" : "workbench.scpi.missing")}
        </p>
      )}
      {inputs[0] && (allowed || check?.renewing) ? (
        <Reply
          key={start}
          actionId={actionId}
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
  actionId,
  input,
  access,
  allowed,
}: {
  actionId: ReplyAction;
  input: HostActionCheckInput;
  access: Access;
  allowed: boolean;
}) {
  const { t } = useI18n();
  const action = useToolAction((error) => nativeErrorText(error, t));
  const [result, setResult] = useState<ReturnType<typeof parseReply>>();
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
      setResult(
        parseReply(actionId, reply, String(input.params.startEventSeq)),
      );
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
        <p role="status">{t(descriptions[actionId].unavailable)}</p>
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
              rows={
                "measurement" in result
                  ? [[t(result.measurement.label), result.measurement.value]]
                  : [
                      [t("workbench.tools.manufacturer"), result.manufacturer],
                      [t("workbench.scpi.model"), result.model],
                      [t("workbench.scpi.serial"), result.serial],
                      [t("workbench.scpi.firmware"), result.firmware],
                    ]
              }
            />
          </div>
        ))}
    </>
  );
}
