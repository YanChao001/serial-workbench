import { useId, useState } from "react";
import type { DeviceDescriptor, OpenParams } from "@serial-workbench/contracts";
import { guardActionEnter } from "@/commands/guard-action-enter";
import { ConnectionForm } from "./connection-form";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { rpcJsonObject } from "@/lib/rpc-json";
import { useUnsavedWork } from "@/providers/unsaved-work";
import { useHost } from "@/providers/host-context";
import { useI18n } from "@/providers/i18n";
import { BleConnectionParameters } from "./ble-connection-parameters";
import { uartDiscoveryFor, type UartDiscovery } from "./uart-discovery";
import type { WorkbenchLabels } from "./labels";

export function PluginTransportParameters({
  descriptor,
  device,
  labels,
  opening,
  error,
  onSubmit,
}: {
  descriptor: DeviceDescriptor;
  device: string;
  labels: WorkbenchLabels;
  opening: boolean;
  error?: string;
  onSubmit: (params: NonNullable<OpenParams["transportParams"]>) => void;
}) {
  const id = useId();
  const { t } = useI18n();
  const { connection, state } = useHost();
  const discovery = uartDiscoveryFor(
    descriptor,
    state.catalog,
    connection?.hostTarget.hostId,
  );
  const [mode, setMode] = useState<"json" | "withdrawn" | UartDiscovery>(
    "json",
  );
  if (
    typeof mode === "object" &&
    (mode.actionId !== discovery?.actionId ||
      mode.directory !== discovery.directory)
  )
    setMode("withdrawn");
  const [text, setText] = useState("{}");
  const [invalid, setInvalid] = useState(false);
  useUnsavedWork({
    id,
    label: labels.pluginTransportParameters,
    dirty: text !== "{}",
    retainAfterUnmount: false,
    discard: () => setText("{}"),
  });

  function submit() {
    let params: NonNullable<OpenParams["transportParams"]>;
    try {
      const value: unknown = JSON.parse(text, (_key, part: unknown) => {
        if (typeof part === "number" && !Number.isSafeInteger(part))
          throw new RangeError("Expected a safe integer");
        return part;
      });
      if (typeof value !== "object" || value === null || Array.isArray(value))
        throw new TypeError("Expected an object");
      params = rpcJsonObject(value);
    } catch {
      setInvalid(true);
      return;
    }
    onSubmit(params);
  }

  const problem = invalid ? labels.pluginTransportInvalid : error;
  return (
    <>
      {(discovery || mode !== "json") && (
        <div className="mb-3 grid min-w-0 gap-2">
          <Button
            type="button"
            variant="outline"
            className="justify-self-start"
            aria-disabled={opening}
            onKeyDown={guardActionEnter}
            onClick={() => {
              if (!opening)
                setMode(mode === "json" && discovery ? discovery : "json");
            }}
          >
            {t(mode === "json" ? "bleSim.discover" : "bleSim.manual")}
          </Button>
          <p className="text-sm text-muted-foreground wrap-anywhere">
            {mode === "json" && discovery
              ? t("bleSim.query", { action: discovery.actionId })
              : device}
          </p>
        </div>
      )}
      {mode === "withdrawn" ? (
        <p role="alert">{t("bleSim.discoveryFailed")}</p>
      ) : mode !== "json" ? (
        <BleConnectionParameters
          discovery={mode}
          opening={opening}
          error={error}
          onSubmit={onSubmit}
        />
      ) : (
        <ConnectionForm
          className="flex flex-col gap-3"
          busy={opening}
          onSubmit={submit}
        >
          <label className="text-sm font-medium wrap-anywhere" htmlFor={id}>
            {device}
          </label>
          <p id={id + "-hint"} className="text-sm text-muted-foreground">
            {labels.pluginTransportHint}
          </p>
          <Textarea
            id={id}
            className="font-mono"
            rows={6}
            spellCheck={false}
            value={text}
            readOnly={opening}
            aria-invalid={invalid || undefined}
            aria-describedby={
              id + "-hint" + (problem ? " " + id + "-error" : "")
            }
            onChange={(event) => {
              setText(event.currentTarget.value);
              setInvalid(false);
            }}
          />
          {problem && (
            <p
              id={id + "-error"}
              role="alert"
              className="text-sm text-destructive"
            >
              {problem}
            </p>
          )}
          <Button type="submit" aria-disabled={opening} className="self-end">
            {opening ? labels.opening : labels.open}
          </Button>
        </ConnectionForm>
      )}
    </>
  );
}
