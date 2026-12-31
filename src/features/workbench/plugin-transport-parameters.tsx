import { useId, useState } from "react";
import { flushSync } from "react-dom";
import type { DeviceDescriptor, OpenParams } from "@serial-workbench/contracts";
import { guardActionEnter } from "@/commands/guard-action-enter";
import { ConnectionForm } from "./connection-form";
import { GuardedActionButton } from "./guarded-action-button";
import { Button } from "@/components/ui/button";
import { JsonTextarea } from "./json-textarea";
import {
  keepComposition,
  useDraftInput,
  useDraftPreedit,
} from "./use-draft-input";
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
  const editor = useDraftInput(mode === "json");
  const [text, setText] = useState("{}");
  const [invalid, setInvalid] = useState(false);
  const [jsonSubmitted, setJsonSubmitted] = useState(false);
  const { input, composing } = useDraftPreedit(text, (next) => {
    setText(next);
    setInvalid(false);
    setJsonSubmitted(false);
  });
  const protect = composing && keepComposition;
  useUnsavedWork({
    id,
    label: labels.pluginTransportParameters,
    dirty: text !== "{}",
    retainAfterUnmount: false,
    discard: () => setText("{}"),
  });

  function submit() {
    if (composing) return;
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
      // 错误换行会压缩编辑区。先提交布局再聚焦，让光标和错误说明一起可见。
      flushSync(() => setInvalid(true));
      editor.current?.focus();
      return;
    }
    setJsonSubmitted(true);
    onSubmit(params);
  }

  const problem = invalid
    ? labels.pluginTransportInvalid
    : jsonSubmitted && !opening
      ? error
      : undefined;
  return (
    <>
      {(discovery || mode !== "json") && (
        <div className="mb-3 grid min-w-0 gap-2">
          <Button
            type="button"
            variant="outline"
            className="justify-self-start"
            disabled={composing}
            aria-disabled={opening || composing}
            {...protect}
            onKeyDown={guardActionEnter}
            onClick={() => {
              if (opening || composing) return;
              setJsonSubmitted(false);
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
          className="workbench-plugin-json flex flex-auto flex-col gap-2"
          busy={opening}
          onSubmit={submit}
        >
          <label className="text-sm font-medium wrap-anywhere" htmlFor={id}>
            {device}
          </label>
          <p id={id + "-hint"} className="text-sm text-muted-foreground">
            {labels.pluginTransportHint}
          </p>
          <JsonTextarea
            id={id}
            ref={editor}
            className="flex-auto"
            rows={6}
            {...input}
            readOnly={opening}
            aria-invalid={invalid || undefined}
            aria-describedby={
              id + "-hint" + (problem ? " " + id + "-error" : "")
            }
          />
          <div className="workbench-tool-footer">
            {problem && (
              <p
                id={id + "-error"}
                role="alert"
                className="min-w-0 flex-1 text-sm wrap-anywhere text-destructive"
              >
                {problem}
              </p>
            )}
            <GuardedActionButton
              scope={
                composing ? "composing" : opening ? "opening" : "draft:" + text
              }
              type="submit"
              disabled={composing}
              aria-disabled={opening || composing}
              {...protect}
            >
              {opening ? labels.opening : labels.open}
            </GuardedActionButton>
          </div>
        </ConnectionForm>
      )}
    </>
  );
}
