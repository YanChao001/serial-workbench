import { useEffect, useId, useState } from "react";
import type { OpenParams } from "@serial-workbench/contracts";
import { OptionsSelect } from "@/components/options-select";
import { ConnectionForm } from "./connection-form";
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

const catalog = simulatedCatalog();
type Selection = Partial<
  Record<"service" | "notify" | "write" | "mode", string>
>;
function byUuid({ uuid }: { uuid: string }) {
  return { value: uuid, label: uuid };
}

export function BleConnectionParameters({
  initialBinding,
  requireServiceSelection,
  opening,
  error,
  onSubmit,
}: {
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
    valid: boolean;
  }>();
  const [edits, setEdits] = useState<Selection>();
  const draft = edits ?? initialBinding ?? {};
  const needsService = requireServiceSelection && !draft.service;
  const [submitted, setSubmitted] = useState(false);
  useEffect(() => {
    if (!connection) return;
    const controller = new AbortController();
    function finish(valid: boolean) {
      if (!controller.signal.aborted) setResult({ connection, attempt, valid });
    }
    void connection.client
      .query(
        connection.buildQuery(bleDiscoverId, connection.hostTarget),
        controller.signal,
      )
      .then(
        (reply) =>
          finish(
            reply.kind === "extension" && sameJsonValue(catalog, reply.value),
          ),
        () => finish(false),
      );
    return () => controller.abort();
  }, [connection, attempt]);
  const pending =
    !!connection &&
    (result?.connection !== connection || result.attempt !== attempt);
  const ready = !!connection && !pending && result?.valid;
  function edit(next?: Selection) {
    setEdits(next);
    setSubmitted(false);
  }
  useUnsavedWork({
    id,
    label: t("bleSim.title"),
    dirty: edits !== undefined,
    retainAfterUnmount: false,
    discard: () => edit(),
  });
  const service =
    catalog.services.find((s) => s.uuid === draft.service) ??
    catalog.services[0]!;
  const notifications = service.characteristics.filter((c) => c.notify);
  const writes = service.characteristics.filter((c) => c.request || c.command);
  const write = writes.find((c) => c.uuid === draft.write) ?? writes[0]!;
  const modes = (["request", "command"] as const).filter((m) => write[m]);
  const params = {
    revision: catalog.revision,
    service: service.uuid,
    notify: draft.notify ?? notifications[0]!.uuid,
    write: write.uuid,
    mode: draft.mode ?? modes[0]!,
  };
  const restored = initialBinding && !edits && ready;
  const valid = ready && !needsService && resolveBinding(catalog, params);
  const issue = pending
    ? undefined
    : !ready
      ? t("bleSim.failed")
      : submitted && !opening
        ? error
        : undefined;
  function field(
    key: keyof Selection,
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
          value={needsService ? "" : params[key]}
          placeholder={needsService ? t("bleSim.chooseService") : undefined}
          options={options}
          onValueChange={(value) => {
            if (key === "service") edit({ service: value });
            else if (key === "write")
              edit({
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
      className="grid min-w-0 gap-2"
      busy={pending || opening}
      onSubmit={() => {
        if (!valid) return;
        setSubmitted(true);
        onSubmit(params);
      }}
    >
      <p className="text-sm text-muted-foreground" role="status">
        {!needsService && t("bleSim.hint", { count: service.payloadBytes })}
        {restored && (
          <>
            {" "}
            <span id={id}>{t("bleSim.reopen")}</span>
          </>
        )}
      </p>
      {field(
        "service",
        t("bleSim.service"),
        catalog.services.map((s) => ({ value: s.uuid, label: s.name })),
      )}
      {!needsService && (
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
      {issue && (
        <p role="alert" className="text-sm text-destructive wrap-anywhere">
          {issue}
        </p>
      )}
      <div className="flex justify-end gap-2">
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
        <Button
          type="submit"
          aria-describedby={restored ? id : undefined}
          disabled={!valid}
          aria-disabled={opening || !valid}
        >
          {t(opening ? "workbench.opening" : "workbench.open")}
        </Button>
      </div>
    </ConnectionForm>
  );
}
