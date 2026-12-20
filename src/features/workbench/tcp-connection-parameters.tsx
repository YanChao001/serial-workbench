import { useId, useRef, useState } from "react";
import type { OpenParams } from "@serial-workbench/contracts";
import { OptionsSelect } from "@/components/options-select";
import { ConnectionForm } from "./connection-form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useI18n } from "@/providers/i18n";
import { useUnsavedWork } from "@/providers/unsaved-work";
import {
  defaultTcpHost,
  tcpHostPattern,
  type TcpRole,
} from "../../../packages/plugin-sdk/examples/reference-transport/tcp-endpoint";
import { parseTcpPort } from "./tcp-port";

function isListeningAddress(host: string) {
  if (!host.includes(":")) {
    const parts = host.split(".");
    return (
      parts.length === 4 &&
      parts.every(
        (part) => /^(?:0|[1-9]\d{0,2})$/.test(part) && Number(part) <= 255,
      )
    );
  }

  const [ip, scope, ...extra] = host.split("%");
  if (scope === "" || extra.length > 0) return false;
  try {
    new URL("http://[" + ip + "]/");
    return true;
  } catch {
    return false;
  }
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
  const initialListener = { host: defaultTcpHost, port: "" };
  const [role, setRole] = useState<TcpRole>("client");
  const [client, setClient] = useState(initial);
  const [listener, setListener] = useState(initialListener);
  const [attempted, setAttempted] = useState<"invalid" | "submitted">();
  const listening = role === "server";
  // 新连接沿用用户手填值，重开时保存的远端不能成为本机监听地址。
  const separate = listening && initialClient;
  const fields = separate ? listener : client;
  const setFields = separate ? setListener : setClient;
  const host = fields.host.trim();
  const port = parseTcpPort(fields.port);
  const hostValid =
    tcpHostPattern.test(host) && (!listening || isListeningAddress(host));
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
      listener.host !== initialListener.host ||
      listener.port !== initialListener.port,
    retainAfterUnmount: false,
    discard: () => {
      setRole("client");
      setClient(initial);
      setListener(initialListener);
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
      className="grid min-w-0 gap-3"
      busy={opening}
      onSubmit={submit}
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
            onChange={(event) => {
              const host = event.currentTarget.value;
              setFields((current) => ({ ...current, host }));
            }}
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
            onChange={(event) => {
              const port = event.currentTarget.value;
              setFields((current) => ({ ...current, port }));
            }}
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
      {attempted === "submitted" && error ? (
        <p role="alert" className="text-sm text-destructive wrap-anywhere">
          {error}
        </p>
      ) : null}
      <Button
        type="submit"
        aria-disabled={opening}
        aria-describedby={reviewHint}
        className="justify-self-end"
      >
        {button}
      </Button>
    </ConnectionForm>
  );
}
