import { useId, useRef, useState } from "react";
import type { OpenParams } from "@serial-workbench/contracts";
import { OptionsSelect } from "@/components/options-select";
import { ConnectionForm } from "./connection-form";
import { Button } from "@/components/ui/button";
import { DialogCancel } from "@/components/ui/dialog";
import { guardControlActivation } from "@/commands/guard-action-enter";
import { Input } from "@/components/ui/input";
import { useI18n } from "@/providers/i18n";
import { useUnsavedWork } from "@/providers/unsaved-work";
import {
  defaultTcpHost,
  type TcpRole,
} from "../../../packages/plugin-sdk/examples/reference-transport/tcp-endpoint";
import { parseTcpPort, validTcpHost, formatTcpAddress } from "./tcp-port";

// 仅预览溢出时加入 Tab 顺序；同时观察换行后的内容和受限高度的容器。
function trackPreviewOverflow(element: HTMLElement | null) {
  if (!element) return;
  const measure = () => {
    if (element.scrollHeight > element.clientHeight) element.tabIndex = 0;
    else element.removeAttribute("tabindex");
  };
  measure();
  if (typeof ResizeObserver === "undefined") return;
  const observer = new ResizeObserver(measure);
  observer.observe(element);
  if (element.firstElementChild) observer.observe(element.firstElementChild);
  return () => observer.disconnect();
}

export function TcpConnectionParameters({
  initialPort,
  initialClient,
  opening,
  error,
  onSubmit,
}: {
  initialPort?: number;
  initialClient?: { host: string; port: number };
  opening: boolean;
  error?: string;
  onSubmit: (params: NonNullable<OpenParams["transportParams"]>) => void;
}) {
  const { t } = useI18n();
  const id = useId();
  const addressInput = useRef<HTMLInputElement>(null);
  const portInput = useRef<HTMLInputElement>(null);
  const initial = {
    host: initialClient?.host ?? defaultTcpHost,
    port: String(initialClient?.port ?? initialPort ?? ""),
  };
  const initialListener = initialClient
    ? { host: defaultTcpHost, port: "" }
    : initial;
  const [role, setRole] = useState<TcpRole>("client");
  const [client, setClient] = useState(initial);
  const [listener, setListener] = useState<typeof initial>();
  const [attempted, setAttempted] = useState<"invalid" | "submitted">();
  const listening = role === "server";
  const fields = listening ? (listener ?? initialListener) : client;
  function edit(field: keyof typeof initial, value: string) {
    const next = { ...fields, [field]: value };
    if (listening) setListener(next);
    else setClient(next);
    if (attempted === "submitted") setAttempted(undefined);
  }
  const host = fields.host.trim();
  const port = parseTcpPort(fields.port);
  const hostValid = validTcpHost(host, role);
  const endpoint =
    hostValid && port !== undefined ? formatTcpAddress(host, port) : undefined;
  const reviewing =
    initialClient &&
    !listening &&
    host === initialClient.host &&
    port === initialClient.port;
  const reviewHint = reviewing ? id + "-reopen" : undefined;
  const hostInvalid = attempted && !hostValid;
  const portInvalid = attempted && port === undefined;
  const button = listening
    ? opening
      ? t("tcpConnection.starting")
      : t("tcpConnection.listen")
    : opening
      ? t("tcpConnection.connecting")
      : t("tcpConnection.connect");

  useUnsavedWork({
    id,
    label: t("tcpConnection.title"),
    dirty:
      listening ||
      client.host !== initial.host ||
      client.port !== initial.port ||
      (listener !== undefined &&
        (listener.host !== initialListener.host ||
          listener.port !== initialListener.port)),
    retainAfterUnmount: false,
    discard: () => {
      setRole("client");
      setClient(initial);
      setListener(undefined);
      setAttempted(undefined);
    },
  });

  function submit() {
    setAttempted(hostValid && port !== undefined ? "submitted" : "invalid");
    if (!hostValid) addressInput.current?.focus();
    else if (port === undefined) portInput.current?.focus();
    else onSubmit({ role, host, port });
  }

  return (
    <ConnectionForm
      className="workbench-network-connection workbench-tcp-connection"
      busy={opening}
      onSubmit={submit}
    >
      <div
        className="workbench-network-fields grid content-start gap-3"
        onKeyDownCapture={guardControlActivation}
      >
        <div className="grid min-w-0 gap-1.5">
          <label className="text-sm" htmlFor={id + "-role"}>
            {t("tcpConnection.role")}
          </label>
          <OptionsSelect<TcpRole>
            id={id + "-role"}
            value={role}
            className="w-full"
            options={[
              { value: "client", label: t("tcpConnection.client") },
              { value: "server", label: t("tcpConnection.server") },
            ]}
            disabled={opening}
            onValueChange={(next) => {
              // 仅新建时首次切到服务端可带入手填值，断线重开不能把远端当作监听地址。
              if (next === "server" && !listener)
                setListener(initialClient ? initialListener : client);
              setRole(next);
              setAttempted(undefined);
            }}
          />
        </div>
        <div className="grid min-w-0 items-start gap-3 @sm/workbench-tool:grid-cols-[minmax(0,1fr)_9rem]">
          <div className="grid min-w-0 gap-1.5">
            <label className="text-sm" htmlFor={id + "-host"}>
              {t(
                listening
                  ? "tcpConnection.bindAddress"
                  : "tcpConnection.remoteAddress",
              )}
            </label>
            <Input
              id={id + "-host"}
              ref={addressInput}
              className="w-full font-mono"
              autoComplete="off"
              spellCheck={false}
              value={fields.host}
              readOnly={opening}
              aria-invalid={hostInvalid || undefined}
              aria-describedby={hostInvalid ? id + "-host-error" : reviewHint}
              onChange={(event) => edit("host", event.currentTarget.value)}
            />
            {hostInvalid ? (
              <p
                id={id + "-host-error"}
                role="alert"
                className="text-sm text-destructive"
              >
                {t(
                  listening
                    ? "tcpConnection.invalidBindAddress"
                    : "tcpConnection.invalidRemoteAddress",
                )}
              </p>
            ) : null}
          </div>
          <div className="grid min-w-0 gap-1.5">
            <label className="text-sm" htmlFor={id + "-port"}>
              {t("tcpConnection.port")}
            </label>
            <Input
              id={id + "-port"}
              ref={portInput}
              className="w-full font-mono tabular-nums"
              inputMode="numeric"
              autoComplete="off"
              value={fields.port}
              readOnly={opening}
              aria-invalid={portInvalid || undefined}
              aria-describedby={portInvalid ? id + "-port-error" : reviewHint}
              onChange={(event) => edit("port", event.currentTarget.value)}
            />
            {portInvalid ? (
              <p
                id={id + "-port-error"}
                role="alert"
                className="text-sm text-destructive"
              >
                {t("tcpConnection.invalidPort")}
              </p>
            ) : null}
          </div>
        </div>
        {reviewing && (
          <p id={reviewHint} className="text-sm text-muted-foreground">
            {t("tcpConnection.reopen")}
          </p>
        )}
        {listening ? (
          <p className="text-sm text-muted-foreground">
            {t("tcpConnection.listenerHelp")}
          </p>
        ) : null}
      </div>
      <div className="grid min-w-0 gap-2">
        {attempted === "submitted" && error ? (
          <p role="alert" className="text-sm text-destructive wrap-anywhere">
            {error}
          </p>
        ) : null}
        <div className="workbench-tool-footer">
          {endpoint && (
            <code
              ref={trackPreviewOverflow}
              id={id + "-target"}
              className="min-w-0 flex-1 max-h-[4.5em] overflow-auto text-xs wrap-anywhere"
              dir="ltr"
            >
              <span className="block">{endpoint}</span>
            </code>
          )}
          <DialogCancel disabled={opening}>{t("common.cancel")}</DialogCancel>
          <Button
            type="submit"
            aria-disabled={opening}
            aria-describedby={
              [endpoint && id + "-target", reviewHint]
                .filter(Boolean)
                .join(" ") || undefined
            }
          >
            {button}
          </Button>
        </div>
      </div>
    </ConnectionForm>
  );
}
