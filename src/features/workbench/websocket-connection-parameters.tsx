import { useEffect, useId, useRef, useState } from "react";
import type { OpenParams } from "@serial-workbench/contracts";
import { OptionsSelect } from "@/components/options-select";
import { ConnectionActions, ConnectionForm } from "./connection-form";
import { formatSocketAddress } from "./socket-address";
import { Button } from "@/components/ui/button";
import { WorkbenchFileField } from "./workbench-file-field";
import { Input } from "@/components/ui/input";
import type { SelectedFileResource } from "@/lib/tauri";
import { useI18n } from "@/providers/i18n";
import { useUnsavedWork } from "@/providers/unsaved-work";
import {
  websocketEndpoint,
  type WebsocketRole,
  type WebsocketSendType,
} from "../../../packages/plugin-sdk/examples/reference-websocket/endpoint";

const initial = {
  role: "client" as WebsocketRole,
  clientSendType: "binary" as WebsocketSendType,
  serverSendType: "binary" as WebsocketSendType,
  url: "",
  peerCertificateSha256: "",
  clientCertificateSha256: "",
  bindAddress: "127.0.0.1",
  port: "",
  path: "/device",
  browserOrigin: "",
};
type Field = Exclude<
  keyof typeof initial,
  "role" | "clientSendType" | "serverSendType"
>;
const clientIdentityText = {
  windows: {
    label: "websocketConnection.clientCertificateSha256",
    help: "websocketConnection.clientCertificateHelp",
  },
  macos: {
    label: "websocketConnection.macClientCertificateSha256",
    help: "websocketConnection.macClientCertificateHelp",
  },
  linux: {
    label: "websocketConnection.linuxClientCertificateSha256",
    help: "websocketConnection.linuxClientCertificateHelp",
  },
} as const;

export function WebsocketConnectionParameters({
  opening,
  error,
  pickCaCertificate,
  clientIdentityPlatform,
  onSubmit,
}: {
  opening: boolean;
  error?: string;
  clientIdentityPlatform?: keyof typeof clientIdentityText;
  pickCaCertificate?: (
    signal: AbortSignal,
  ) => Promise<SelectedFileResource | null>;
  onSubmit: (params: NonNullable<OpenParams["transportParams"]>) => void;
}) {
  const { t } = useI18n();
  const id = useId();
  const [fields, setFields] = useState(initial);
  const [attempted, setAttempted] = useState<"invalid" | "submitted">();
  const [certificate, setCertificate] = useState<SelectedFileResource>();
  const [choosingCertificate, setChoosingCertificate] = useState(false);
  const [certificatePickFailed, setCertificatePickFailed] = useState(false);
  const certificateRequest = useRef<AbortController | undefined>(undefined);
  const certificateButton = useRef<HTMLButtonElement>(null);
  useEffect(() => () => certificateRequest.current?.abort(), []);
  const { role } = fields;
  const listening = role === "server";
  const typeKey = listening ? "serverSendType" : "clientSendType";
  const sendType = fields[typeKey];
  const common = { role, sendType };
  const browserOrigin = fields.browserOrigin.trim();
  const url = fields.url.trim();
  const fingerprints = fields.peerCertificateSha256.trim();
  const secureUrl = /^wss:\/\//i.test(url);
  const identityText = clientIdentityPlatform
    ? clientIdentityText[clientIdentityPlatform]
    : undefined;
  const identity =
    !listening && identityText ? fields.clientCertificateSha256.trim() : "";
  const clientCertificateSha256 =
    /^(?:[0-9a-f]{64}|(?:[0-9a-f]{2}:){31}[0-9a-f]{2})$/i.test(identity)
      ? identity.replaceAll(":", "").toLowerCase()
      : undefined;
  const caCertificateRef = listening ? undefined : certificate?.reference;
  const certificateNeedsWss = caCertificateRef !== undefined && !secureUrl;
  const busy = opening || choosingCertificate;
  const endpoint = websocketEndpoint(
    listening
      ? {
          ...common,
          bindAddress: fields.bindAddress.trim(),
          port: /^\d{1,5}$/.test(fields.port.trim())
            ? Number(fields.port)
            : Number.NaN,
          path: fields.path.trim(),
          ...(browserOrigin ? { browserOrigin } : {}),
        }
      : {
          ...common,
          url,
          ...(fingerprints && {
            peerCertificateSha256: fingerprints
              .split(",")
              .map((item) => item.trim()),
          }),
        },
  );
  const invalid =
    "error" in endpoint
      ? endpoint.error
      : identity && (!secureUrl || !clientCertificateSha256)
        ? "clientCertificateSha256"
        : undefined;
  // 预览规范化后的端点，查询参数只保留在原输入和实际请求中。
  const target =
    invalid || certificateNeedsWss || !endpoint.role
      ? undefined
      : endpoint.role === "server"
        ? "ws://" +
          formatSocketAddress(endpoint.bindAddress, endpoint.port) +
          endpoint.path
        : endpoint.url.replace(/\?.*$/, "?…");
  const preview =
    target &&
    target +
      " · " +
      t(
        sendType === "binary"
          ? "websocketConnection.binary"
          : "websocketConnection.text",
      );
  const button = listening
    ? t(opening ? "tcpConnection.starting" : "tcpConnection.listen")
    : t(opening ? "tcpConnection.connecting" : "tcpConnection.connect");

  function edited() {
    if (attempted === "submitted") setAttempted(undefined);
  }

  useUnsavedWork({
    id,
    label: t("websocketConnection.title"),
    dirty:
      certificate !== undefined ||
      Object.keys(initial).some((name) => {
        const field = name as keyof typeof initial;
        return fields[field] !== initial[field];
      }),
    retainAfterUnmount: false,
    discard: () => {
      setFields(initial);
      setAttempted(undefined);
      certificateRequest.current?.abort();
      certificateRequest.current = undefined;
      setCertificate(undefined);
      setChoosingCertificate(false);
      setCertificatePickFailed(false);
    },
  });

  function submit(form: HTMLFormElement) {
    if (certificateRequest.current) return;
    setAttempted(invalid || certificateNeedsWss ? "invalid" : "submitted");
    if (!endpoint.role || invalid) {
      const input = form.elements.namedItem(invalid ?? "");
      if (input instanceof HTMLInputElement) input.focus();
      return;
    }
    if (certificateNeedsWss) {
      certificateButton.current?.focus();
      return;
    }
    if (endpoint.role === "server") {
      const { role, sendType, bindAddress, port, path, browserOrigin } =
        endpoint;
      onSubmit({
        role,
        sendType,
        bindAddress,
        port,
        path,
        ...(browserOrigin ? { browserOrigin } : {}),
      });
    } else {
      onSubmit({
        role: endpoint.role,
        sendType: endpoint.sendType,
        url: endpoint.url,
        ...(caCertificateRef && { caCertificateRef }),
        ...(clientCertificateSha256 && { clientCertificateSha256 }),
        ...(endpoint.peerCertificateSha256 && {
          peerCertificateSha256: endpoint.peerCertificateSha256,
        }),
      });
    }
  }

  async function chooseCertificate() {
    if (!pickCaCertificate || opening || certificateRequest.current) return;
    const request = new AbortController();
    certificateRequest.current = request;
    setChoosingCertificate(true);
    setCertificatePickFailed(false);
    try {
      const picked = await pickCaCertificate(request.signal);
      if (picked && !request.signal.aborted) {
        edited();
        setCertificate(picked);
      }
    } catch {
      if (!request.signal.aborted) setCertificatePickFailed(true);
    } finally {
      if (certificateRequest.current === request) {
        certificateRequest.current = undefined;
        if (!request.signal.aborted) setChoosingCertificate(false);
      }
    }
  }

  function field(
    name: Field,
    label: string,
    validation: string,
    hint?: string,
    placeholder?: string,
  ) {
    const inputId = id + "-" + name;
    const failed = attempted === "invalid" && invalid === name;
    const messageId = inputId + "-message";
    return (
      <div className="workbench-form-row min-w-0">
        <label htmlFor={inputId}>{label}</label>
        <Input
          id={inputId}
          name={name}
          className="w-full font-mono tabular-nums"
          autoComplete="off"
          spellCheck={false}
          inputMode={name === "port" ? "numeric" : undefined}
          placeholder={placeholder}
          value={fields[name]}
          readOnly={busy}
          aria-invalid={failed || undefined}
          aria-describedby={failed || hint ? messageId : undefined}
          onChange={(event) => {
            const value = event.currentTarget.value;
            edited();
            setFields((current) => ({ ...current, [name]: value }));
          }}
        />
        {failed ? (
          <p
            id={messageId}
            role="alert"
            className="workbench-form-hint text-sm text-destructive wrap-anywhere"
          >
            {validation}
          </p>
        ) : hint ? (
          <p
            id={messageId}
            className="workbench-form-hint text-sm text-muted-foreground"
          >
            {hint}
          </p>
        ) : null}
      </div>
    );
  }

  return (
    <ConnectionForm
      className="workbench-network-connection workbench-websocket-connection"
      busy={busy}
      onSubmit={submit}
    >
      <div className="workbench-network-fields grid content-start gap-3">
        <div className="workbench-form-fields">
          <div className="workbench-form-row">
            <label htmlFor={id + "-role"}>{t("tcpConnection.role")}</label>
            <OptionsSelect<WebsocketRole>
              id={id + "-role"}
              className="w-full"
              value={role}
              disabled={busy}
              options={[
                { value: "client", label: t("websocketConnection.client") },
                { value: "server", label: t("websocketConnection.server") },
              ]}
              onValueChange={(value) => {
                setFields((current) => ({ ...current, role: value }));
                setAttempted(undefined);
              }}
            />
          </div>
          <div className="workbench-form-row">
            <label htmlFor={id + "-send-type"}>
              {t("websocketConnection.sendType")}
            </label>
            <OptionsSelect<WebsocketSendType>
              id={id + "-send-type"}
              className="w-full"
              value={sendType}
              disabled={busy}
              options={[
                { value: "binary", label: t("websocketConnection.binary") },
                { value: "text", label: t("websocketConnection.text") },
              ]}
              onValueChange={(value) => {
                edited();
                setFields((current) => ({ ...current, [typeKey]: value }));
              }}
            />
          </div>
        </div>
        {listening ? (
          <fieldset className="workbench-connection-fields grid min-w-0 gap-3">
            <legend className="sr-only">
              {t("websocketConnection.listenerSettings")}
            </legend>
            {field(
              "bindAddress",
              t("tcpConnection.bindAddress"),
              t("tcpConnection.invalidBindAddress"),
            )}
            {field(
              "port",
              t("tcpConnection.port"),
              t("tcpConnection.invalidPort"),
            )}
            {field(
              "path",
              t("websocketConnection.path"),
              t("websocketConnection.invalidPath"),
            )}
            {field(
              "browserOrigin",
              t("websocketConnection.browserOrigin"),
              t("websocketConnection.invalidOrigin"),
              t("websocketConnection.originHelp"),
              "http://localhost:5173",
            )}
          </fieldset>
        ) : (
          <>
            {field(
              "url",
              t("websocketConnection.url"),
              t("websocketConnection.invalidUrl"),
              undefined,
              "ws://127.0.0.1:8080/device",
            )}
            {(secureUrl || fields.peerCertificateSha256) &&
              field(
                "peerCertificateSha256",
                t("websocketConnection.peerCertificateSha256"),
                t(
                  secureUrl
                    ? "websocketConnection.invalidFingerprints"
                    : "websocketConnection.fingerprintsRequireWss",
                ),
                t("websocketConnection.fingerprintHelp"),
              )}
            {identityText &&
              (secureUrl || fields.clientCertificateSha256) &&
              field(
                "clientCertificateSha256",
                t(identityText.label),
                t(
                  secureUrl
                    ? "websocketConnection.invalidClientCertificate"
                    : "websocketConnection.fingerprintsRequireWss",
                ),
                t(identityText.help),
              )}
            {pickCaCertificate && (secureUrl || certificate) && (
              <div className="grid min-w-0 gap-1.5">
                <WorkbenchFileField
                  label={t("websocketConnection.caCertificate")}
                  actionLabel={t("websocketConnection.chooseCaCertificate")}
                  filename={certificate?.name}
                  buttonRef={certificateButton}
                  disabled={busy}
                  onChoose={() => void chooseCertificate()}
                />
                {certificate && (
                  <Button
                    variant="ghost"
                    type="button"
                    className="justify-self-end"
                    disabled={busy}
                    onClick={() => {
                      edited();
                      setCertificate(undefined);
                      setCertificatePickFailed(false);
                      certificateButton.current?.focus();
                    }}
                  >
                    {t("websocketConnection.clearCaCertificate")}
                  </Button>
                )}
                {attempted === "invalid" && !invalid && certificateNeedsWss ? (
                  <p role="alert" className="text-sm text-destructive">
                    {t("websocketConnection.caRequiresWss")}
                  </p>
                ) : certificatePickFailed ? (
                  <p role="alert" className="text-sm text-destructive">
                    {t("websocketConnection.caPickFailed")}
                  </p>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    {t("websocketConnection.caCertificateHelp")}
                  </p>
                )}
              </div>
            )}
          </>
        )}
      </div>
      <ConnectionActions
        endpoint={preview}
        opening={busy}
        button={button}
        error={attempted === "submitted" ? error : undefined}
      />
    </ConnectionForm>
  );
}
