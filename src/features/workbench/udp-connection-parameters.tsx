import { useId, useState } from "react";
import type { OpenParams } from "@serial-workbench/contracts";
import type { NodeRuntimePlatform } from "@/lib/generated/bindings";
import { OptionsSelect } from "@/components/options-select";
import { ConnectionForm, ConnectionActions } from "./connection-form";
import { formatSocketAddress } from "./socket-address";
import { Input } from "@/components/ui/input";
import { useI18n } from "@/providers/i18n";
import { useUnsavedWork } from "@/providers/unsaved-work";
import {
  udpEndpoint,
  type UdpFamily,
  type UdpMode,
} from "../../../packages/plugin-sdk/examples/reference-udp/endpoint";

const initial = { family: "ipv4", mode: "unicast" } satisfies {
  family: UdpFamily;
  mode: UdpMode;
};
const defaults = {
  host: "",
  port: "",
  localAddress: "",
  localPort: "",
  multicastInterface: "",
};
const endpointRow =
  "workbench-connection-fields grid min-w-0 items-start gap-3 @sm/workbench-tool:grid-cols-[minmax(0,1fr)_9rem]";

function numericPort(value: string) {
  return /^\d{1,5}$/.test(value) ? Number(value) : Number.NaN;
}

function reviewEndpoint(params: Parameters<typeof udpEndpoint>[0]) {
  const endpoint = udpEndpoint(params);
  // 0.1.1 仅检查规范化地址的前两个字符。ff::1 的首段实际为 00ff。
  if (
    !("error" in endpoint) &&
    endpoint.family === "ipv6" &&
    endpoint.mode === "multicast" &&
    !/^ff[0-9a-f]{2}:/.test(endpoint.host)
  )
    return { error: "host" } as const;
  return endpoint;
}

export function UdpConnectionParameters({
  opening,
  localHostPlatform,
  error,
  onSubmit,
}: {
  opening: boolean;
  localHostPlatform?: NodeRuntimePlatform;
  error?: string;
  onSubmit: (params: NonNullable<OpenParams["transportParams"]>) => void;
}) {
  const { t } = useI18n();
  const id = useId();
  const [family, setFamily] = useState<UdpFamily>(initial.family);
  const [mode, setMode] = useState<UdpMode>(initial.mode);
  const [drafts, setDrafts] = useState<Record<string, typeof defaults>>({});
  const [attempted, setAttempted] = useState<"invalid" | "submitted">();
  const draftKey = family + "/" + mode;
  const fields = drafts[draftKey] ?? defaults;
  const params = {
    family,
    mode,
    host: fields.host.trim(),
    port: numericPort(fields.port.trim()),
    ...(fields.localAddress.trim()
      ? { localAddress: fields.localAddress.trim() }
      : {}),
    ...(fields.localPort.trim()
      ? { localPort: numericPort(fields.localPort.trim()) }
      : {}),
    ...(mode === "multicast"
      ? { multicastInterface: fields.multicastInterface.trim() }
      : {}),
  };
  const endpoint = reviewEndpoint(params);
  const invalid = "error" in endpoint ? endpoint.error : undefined;
  const multicast = mode === "multicast";
  const directed =
    mode === "broadcast" &&
    params.host !== "" &&
    params.host !== "255.255.255.255";
  const preview =
    "error" in endpoint
      ? undefined
      : t("udpConnection.preview", {
          local: formatSocketAddress(
            endpoint.localAddress,
            endpoint.localPort || t("udpConnection.auto"),
          ),
          destination: formatSocketAddress(endpoint.host, endpoint.port),
        }) +
        (multicast
          ? " · " +
            t("udpConnection.multicastInterface") +
            " " +
            fields.multicastInterface.trim()
          : "");
  const networkHint =
    localHostPlatform === "darwin" ? id + "-network" : undefined;

  useUnsavedWork({
    id,
    label: t("udpConnection.title"),
    dirty:
      family !== initial.family ||
      mode !== initial.mode ||
      Object.values(drafts).some((draft) => Object.values(draft).some(Boolean)),
    retainAfterUnmount: false,
    discard: () => {
      setFamily(initial.family);
      setMode(initial.mode);
      setDrafts({});
      setAttempted(undefined);
    },
  });

  function submit(form: HTMLFormElement) {
    setAttempted(invalid ? "invalid" : "submitted");
    if (invalid) {
      const input = form.elements.namedItem(invalid);
      if (input instanceof HTMLInputElement) input.focus();
      return;
    }
    onSubmit(params);
  }

  function field(
    name: keyof typeof defaults,
    label: string,
    validation: string,
    options?: { placeholder?: string; hint?: string; numeric?: boolean },
  ) {
    const inputId = id + "-" + name;
    const failed = attempted === "invalid" && invalid === name;
    return (
      <div className="grid min-w-0 gap-1.5">
        <label className="text-sm" htmlFor={inputId}>
          {label}
        </label>
        <Input
          id={inputId}
          name={name}
          className="w-full font-mono tabular-nums"
          autoComplete="off"
          spellCheck={false}
          inputMode={options?.numeric ? "numeric" : undefined}
          value={fields[name]}
          placeholder={options?.placeholder}
          readOnly={opening}
          aria-invalid={failed || undefined}
          aria-describedby={
            failed
              ? inputId + "-error"
              : options?.hint
                ? inputId + "-hint"
                : undefined
          }
          onChange={(event) => {
            const value = event.currentTarget.value;
            if (attempted === "submitted") setAttempted(undefined);
            setDrafts((current) => ({
              ...current,
              [draftKey]: { ...(current[draftKey] ?? defaults), [name]: value },
            }));
          }}
        />
        {failed ? (
          <p
            id={inputId + "-error"}
            role="alert"
            className="text-sm text-destructive wrap-anywhere"
          >
            {validation}
          </p>
        ) : options?.hint ? (
          <p id={inputId + "-hint"} className="text-sm text-muted-foreground">
            {options.hint}
          </p>
        ) : null}
      </div>
    );
  }

  return (
    <ConnectionForm
      className="workbench-network-connection workbench-udp-connection"
      busy={opening}
      onSubmit={submit}
    >
      <div className="workbench-network-fields grid content-start gap-3">
        <div className="grid min-w-0 items-start gap-3 @sm/workbench-tool:grid-cols-2">
          <div className="grid min-w-0 gap-1.5">
            <label className="text-sm" htmlFor={id + "-family"}>
              {t("udpConnection.family")}
            </label>
            <OptionsSelect<UdpFamily>
              id={id + "-family"}
              value={family}
              className="w-full"
              options={[
                { value: "ipv4", label: "IPv4" },
                { value: "ipv6", label: "IPv6" },
              ]}
              disabled={opening}
              onValueChange={(next) => {
                setFamily(next);
                if (next === "ipv6" && mode === "broadcast") setMode("unicast");
                setAttempted(undefined);
              }}
            />
          </div>
          <div className="grid min-w-0 gap-1.5">
            <label className="text-sm" htmlFor={id + "-mode"}>
              {t("udpConnection.mode")}
            </label>
            <OptionsSelect<UdpMode>
              id={id + "-mode"}
              value={mode}
              className="w-full"
              options={[
                { value: "unicast", label: t("udpConnection.unicast") },
                ...(family === "ipv4"
                  ? [
                      {
                        value: "broadcast" as const,
                        label: t("udpConnection.broadcast"),
                      },
                    ]
                  : []),
                { value: "multicast", label: t("udpConnection.multicast") },
              ]}
              disabled={opening}
              onValueChange={(next) => {
                setMode(next);
                setAttempted(undefined);
              }}
            />
          </div>
        </div>
        <fieldset className={endpointRow}>
          <legend className="sr-only">{t("udpConnection.destination")}</legend>
          {field(
            "host",
            t(
              mode === "multicast"
                ? "udpConnection.groupAddress"
                : mode === "broadcast"
                  ? "udpConnection.broadcastAddress"
                  : "udpConnection.host",
            ),
            t("udpConnection.invalidHost"),
            mode === "broadcast"
              ? { placeholder: "255.255.255.255" }
              : undefined,
          )}
          {field(
            "port",
            t("udpConnection.port"),
            t("tcpConnection.invalidPort"),
            { numeric: true },
          )}
        </fieldset>
        <fieldset className={endpointRow}>
          <legend className="sr-only">{t("udpConnection.binding")}</legend>
          {multicast
            ? field(
                "multicastInterface",
                t("udpConnection.multicastInterface"),
                t(
                  family === "ipv6"
                    ? "udpConnection.interfaceIndex"
                    : "udpConnection.interfaceAddress",
                ),
                {
                  hint: t(
                    family === "ipv6"
                      ? "udpConnection.interfaceIndex"
                      : "udpConnection.interfaceAddress",
                  ),
                  numeric: family === "ipv6",
                },
              )
            : field(
                "localAddress",
                t("tcpConnection.bindAddress"),
                t(
                  directed
                    ? "udpConnection.directedInterface"
                    : "udpConnection.invalidLocalAddress",
                ),
                {
                  hint: t(
                    directed
                      ? "udpConnection.directedInterface"
                      : "udpConnection.anyAddress",
                  ),
                },
              )}
          {field(
            "localPort",
            t("udpConnection.localPort"),
            t(
              multicast
                ? "tcpConnection.invalidPort"
                : "udpConnection.invalidLocalPort",
            ),
            {
              numeric: true,
              hint: t(
                multicast
                  ? "udpConnection.destinationPortDefault"
                  : "udpConnection.automaticPort",
              ),
            },
          )}
        </fieldset>
        {networkHint && (
          <p
            id={networkHint}
            className="text-sm text-muted-foreground wrap-anywhere"
          >
            {t("udpConnection.macNetwork")}
          </p>
        )}
      </div>
      <ConnectionActions
        opening={opening}
        endpoint={preview}
        error={attempted === "submitted" ? error : undefined}
        reviewHint={networkHint}
        button={t(opening ? "udpConnection.opening" : "udpConnection.open")}
      />
    </ConnectionForm>
  );
}
