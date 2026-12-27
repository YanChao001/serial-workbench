import { useEffect, useId, useState } from "react";
import type { OpenParams } from "@serial-workbench/contracts";
import { OptionsSelect } from "@/components/options-select";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { trackOverflowTabStop } from "@/lib/overflow-tab-stop";
import { ConnectionActions, ConnectionForm } from "./connection-form";
import { Button } from "@/components/ui/button";
import { useHost } from "@/providers/host-context";
import { useI18n } from "@/providers/i18n";
import { useUnsavedWork } from "@/providers/unsaved-work";
import {
  bleDiscoverId,
  simulatedCatalog,
  resolveBinding,
} from "../../../packages/plugin-sdk/examples/reference-ble-simulator/catalog";
import type { BleBinding } from "./connection-transport";
import { sameJsonValue } from "./workspace-model";
import { readUartDirectory, type UartDiscovery } from "./uart-discovery";

const referenceCatalog = simulatedCatalog();
type Selection = Partial<BleBinding> & { peripheralId?: string };
function byUuid({ uuid }: { uuid: string }) {
  return { value: uuid, label: uuid };
}

export function BleConnectionParameters({
  discovery,
  initialBinding,
  requireServiceSelection,
  opening,
  error,
  onSubmit,
}: {
  discovery?: UartDiscovery;
  initialBinding?: BleBinding;
  requireServiceSelection?: boolean;
  opening: boolean;
  error?: string;
  onSubmit: (params: NonNullable<OpenParams["transportParams"]>) => void;
}) {
  const { t } = useI18n();
  const { connection } = useHost();
  const id = useId();
  const [attempt, refresh] = useState(0);
  const [result, setResult] = useState<{
    connection: typeof connection;
    attempt: number;
    discovery?: UartDiscovery;
    directory: ReturnType<typeof readUartDirectory>;
  }>();
  const [edits, setEdits] = useState<Selection>();
  const draft: Selection = edits ?? initialBinding ?? {};
  const [submitted, setSubmitted] = useState(false);
  useEffect(() => {
    if (!connection) return;
    const controller = new AbortController();
    function finish(value: unknown) {
      if (controller.signal.aborted) return;
      const directory = discovery
        ? readUartDirectory(discovery.directory, value)
        : sameJsonValue(referenceCatalog, value)
          ? { catalog: referenceCatalog }
          : undefined;
      if (discovery) {
        setEdits(undefined);
        setSubmitted(false);
      }
      setResult({ connection, attempt, discovery, directory });
    }
    void connection.client
      .query(
        connection.buildQuery(
          discovery?.actionId ?? bleDiscoverId,
          connection.hostTarget,
        ),
        controller.signal,
      )
      .then(
        (reply) => finish(reply.kind === "extension" ? reply.value : undefined),
        () => finish(undefined),
      );
    return () => controller.abort();
  }, [connection, attempt, discovery]);
  const pending =
    !!connection &&
    (result?.connection !== connection ||
      result.attempt !== attempt ||
      result.discovery !== discovery);
  const directory = connection && !pending ? result?.directory : undefined;
  const ready = !!directory;
  const peripherals = directory?.peripherals;
  const peripheral = peripherals?.find((p) => p.id === draft.peripheralId);
  const catalog = discovery
    ? (peripheral ?? directory?.catalog)
    : referenceCatalog;
  function edit(next?: Selection) {
    setEdits(next);
    setSubmitted(false);
  }
  useUnsavedWork({
    id,
    label: discovery?.actionId ?? t("bleSim.title"),
    dirty: edits !== undefined,
    retainAfterUnmount: false,
    discard: () => edit(),
  });
  const service = draft.service
    ? catalog?.services.find((s) => s.uuid === draft.service)
    : !discovery && !requireServiceSelection
      ? catalog?.services[0]
      : undefined;
  const notifications = service?.characteristics.filter((c) => c.notify) ?? [];
  const writes =
    service?.characteristics.filter((c) => c.request || c.command) ?? [];
  const write = writes.find((c) => c.uuid === draft.write) ?? writes[0];
  const modes = (["request", "command"] as const).filter((m) => write?.[m]);
  const params = {
    revision: catalog?.revision ?? "",
    service: service?.uuid ?? "",
    notify: draft.notify ?? notifications[0]?.uuid ?? "",
    write: write?.uuid ?? "",
    mode: draft.mode ?? modes[0] ?? "",
  };
  const restored = initialBinding && !edits && ready;
  const valid = ready && catalog && service && resolveBinding(catalog, params);
  const services =
    catalog?.services.map((item) => ({
      value: item.uuid,
      label: catalog.services.some(
        (other) => other !== item && other.name === item.name,
      )
        ? item.name + " · " + item.uuid
        : item.name,
    })) ?? [];
  const preview = valid
    ? [
        peripheral?.id,
        services.find((item) => item.value === params.service)?.label,
        t(valid.mode === "command" ? "bleSim.command" : "bleSim.request"),
      ]
        .filter(Boolean)
        .join(" · ")
    : undefined;
  const issue = pending
    ? undefined
    : !ready
      ? t(discovery ? "bleSim.discoveryFailed" : "bleSim.failed")
      : submitted && !opening
        ? error
        : undefined;
  function field(
    key: "service" | "notify" | "write" | "mode",
    label: string,
    options: { value: string; label: string }[],
  ) {
    return (
      <label className="grid min-w-0 gap-1 text-sm">
        {label}
        <OptionsSelect
          label={label}
          aria-describedby={restored ? id : undefined}
          className="w-full min-w-0"
          disabled={opening || !ready}
          value={params[key]}
          placeholder={
            !service
              ? t(discovery ? "bleSim.select" : "bleSim.chooseService")
              : undefined
          }
          options={options}
          onValueChange={(value) => {
            if (key === "service")
              edit({ peripheralId: peripheral?.id, service: value });
            else if (key === "write")
              edit({
                peripheralId: peripheral?.id,
                service: params.service,
                notify: params.notify,
                write: value,
              });
            else edit({ ...draft, [key]: value });
          }}
        />
      </label>
    );
  }
  return (
    <ConnectionForm
      className="workbench-network-connection workbench-ble-connection"
      busy={pending || opening}
      onSubmit={() => {
        if (!valid) return;
        setSubmitted(true);
        onSubmit(
          peripheral ? { ...params, peripheralId: peripheral.id } : params,
        );
      }}
    >
      <div
        className="workbench-network-fields grid content-start gap-2"
        ref={
          !ready || opening || peripherals?.length === 0
            ? trackOverflowTabStop
            : undefined
        }
        onFocus={(event) => {
          if (
            event.currentTarget.contains(event.target) &&
            event.target !== event.currentTarget
          )
            event.target.scrollIntoView?.({ block: "nearest" });
        }}
      >
        {peripherals &&
          (peripherals.length === 0 ? (
            <p role="status" className="text-sm text-muted-foreground">
              {t("bleSim.noPeripherals")}
            </p>
          ) : (
            <label className="grid min-w-0 gap-1 text-sm">
              {t("bleSim.peripheral")}
              <Select
                value={peripheral?.id ?? ""}
                disabled={opening}
                onValueChange={(peripheralId) => edit({ peripheralId })}
              >
                <SelectTrigger
                  className="w-full min-w-0"
                  aria-label={t("bleSim.peripheral")}
                  aria-describedby={peripheral ? id : undefined}
                >
                  <SelectValue placeholder={t("bleSim.selectPeripheral")}>
                    {peripheral && (
                      <span className="truncate">{peripheral.name}</span>
                    )}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent className="w-(--radix-select-trigger-width)">
                  {peripherals.map(({ id, name }) => (
                    <SelectItem
                      key={id}
                      value={id}
                      className="whitespace-normal wrap-anywhere"
                    >
                      <span className="block min-w-0">
                        <bdi>{name}</bdi> ·{" "}
                        <bdi className="font-mono text-xs">{id}</bdi>
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {peripheral && (
                <bdi id={id} className="font-mono text-xs wrap-anywhere">
                  {peripheral.id}
                </bdi>
              )}
            </label>
          ))}
        {catalog && (
          <>
            {service && (
              <p className="text-sm text-muted-foreground" role="status">
                {t(
                  peripheral
                    ? "bleSim.writePayload"
                    : discovery
                      ? "bleSim.payload"
                      : "bleSim.hint",
                  {
                    count: service.payloadBytes,
                  },
                )}
                {restored && (
                  <>
                    {" "}
                    <span id={id}>{t("bleSim.reopen")}</span>
                  </>
                )}
              </p>
            )}
            {field("service", t("bleSim.service"), services)}
            {service && (
              <>
                {field("notify", t("bleSim.notify"), notifications.map(byUuid))}
                {field("write", t("bleSim.write"), writes.map(byUuid))}
                {field(
                  "mode",
                  t("bleSim.mode"),
                  modes.map((m) => ({ value: m, label: t(`bleSim.${m}`) })),
                )}
              </>
            )}
          </>
        )}
        {pending && <p role="status">{t("common.loading")}</p>}
      </div>
      <ConnectionActions
        opening={opening}
        disabled={!valid}
        error={issue}
        endpoint={preview}
        reviewHint={restored ? id : undefined}
        button={t(opening ? "workbench.opening" : "workbench.open")}
        secondary={
          <Button
            type="button"
            variant="outline"
            disabled={!connection}
            aria-disabled={pending || opening}
            onClick={() => {
              if (pending || opening || !connection) return;
              setSubmitted(false);
              refresh((n) => n + 1);
            }}
          >
            {t("bleSim.refresh")}
          </Button>
        }
      />
    </ConnectionForm>
  );
}
