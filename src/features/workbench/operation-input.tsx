import type { OperationInput, TxSourceText } from "@serial-workbench/contracts";
import { useEffect, useRef, useState } from "react";
import { formatHex } from "@serial-workbench/host-client";
import { Button } from "@/components/ui/button";
import { getLocale } from "@/i18n/registry";
import type { Translate } from "@/i18n/translate";
import { nativeErrorCode } from "@/lib/native-error";
import { trackOverflowTabStop } from "@/lib/overflow-tab-stop";
import { useI18n } from "@/providers/i18n";
import { CodeDetails } from "./field-definition-details";
import { formatSerialLine } from "./serial-configuration";
import { decodeBytes } from "./stream-model";
import type { WorkbenchLabels } from "./labels";
import { operationLogModule } from "./operation-failure-notices";
import { operationFailureEventKey, WorkbenchNotice } from "./workbench-notice";
export type OperationInputReader = (
  operationId: string,
  signal?: AbortSignal,
) => Promise<OperationInput>;
function MappedSendSource({ source }: { source: TxSourceText }) {
  const { t } = useI18n();
  const original = new TextDecoder("utf-8", { ignoreBOM: true }).decode(
    decodeBytes(source.utf8Base64),
  );
  return (
    <>
      <p>
        {t("characterRemap.originalSend")} · {source.encoding}
      </p>
      <pre
        ref={trackOverflowTabStop}
        className="workbench-input-body"
        aria-label={t("characterRemap.originalSend")}
      >
        {JSON.stringify(original).slice(1, -1)}
      </pre>
      <CodeDetails
        label={t("characterRemap.sendRules")}
        format="json"
        code={() => JSON.stringify(source.mapping, null, 2)}
      />
    </>
  );
}

type VisibleInput = Exclude<OperationInput, { kind: "redacted" }>;

function inputRows(
  input: VisibleInput,
  t: Translate,
): [string, string | number][] {
  switch (input.kind) {
    case "open":
    case "configure":
      return [
        [
          t("workbench.tools.configuration"),
          formatSerialLine(
            input.kind === "open"
              ? input.value.configuration
              : input.value.requested,
          ),
        ],
      ];
    case "break":
      return [["BREAK", `${input.value.durationMs} ms`]];
    case "control":
      return [
        [
          input.value.line.toUpperCase(),
          t(input.value.value ? "workbench.tools.on" : "workbench.tools.off"),
        ],
      ];
    case "terminal_size":
      return [
        [
          "PTY",
          input.value.kind === "resize"
            ? `${input.value.cols} × ${input.value.rows}`
            : t("workbench.inputProbe"),
        ],
      ];
    case "credential_tx":
      return [
        [
          t("workbench.configuration.credentials"),
          input.value.credentialRef.slot,
        ],
      ];
    case "file_transfer":
      return [
        [t("workbench.tools.offset"), input.value.offset],
        [t("workbench.tools.length"), input.value.length],
      ];
    case "capture_start":
      return [[t("workbench.sessions"), input.value.sessionRefs.length]];
    case "workspace_save":
      return [
        [t("workbench.tools.workspaceName"), input.value.value.name],
        [t("workbench.tools.views"), input.value.value.views.length],
      ];
    case "settings_save":
      return [
        [
          t("common.language"),
          getLocale(input.value.value.language).nativeName,
        ],
        [t("settings.theme"), t(`title.${input.value.value.theme}`)],
      ];
    case "protocol_draft":
    case "paste_transfer":
    case "tx":
    case "client":
      return [];
  }
}

function InputPreview({
  input,
  labels,
}: {
  input: OperationInput;
  labels: WorkbenchLabels;
}) {
  const { t } = useI18n();
  if (input.kind === "redacted")
    return (
      <p className="text-xs text-muted-foreground" role="status">
        {labels.redactedInput} ·{" "}
        {t(`workbench.inputReason.${input.value.reason}`)}
      </p>
    );
  const rows = inputRows(input, t);
  const bytes =
    "bytesBase64" in input.value
      ? decodeBytes(input.value.bytesBase64)
      : undefined;
  const preview = input.kind === "tx" ? bytes : bytes?.subarray(0, 256);
  if (bytes) rows.push([t("workbench.tools.length"), bytes.length]);
  return (
    <div className="grid min-w-0 gap-1 text-xs select-text">
      {rows.length > 0 && (
        <dl className="workbench-capture-values">
          {rows.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {preview && bytes && (
        <>
          {bytes.length > preview.length && (
            <p className="text-muted-foreground">
              {t("workbench.inputPreview", { count: preview.length })}
            </p>
          )}
          {input.kind !== "protocol_draft" && (
            <>
              <p className="text-muted-foreground">{labels.text} · UTF-8</p>
              <pre
                ref={trackOverflowTabStop}
                aria-label={labels.text}
                className="workbench-input-body"
              >
                {new TextDecoder().decode(preview, {
                  stream: preview.length < bytes.length,
                })}
              </pre>
            </>
          )}
          <p className="text-muted-foreground">{labels.hex}</p>
          <pre
            ref={trackOverflowTabStop}
            aria-label={labels.hex}
            className="workbench-input-body"
          >
            {formatHex(preview)}
          </pre>
          {input.kind === "tx" && input.value.sourceText && (
            <MappedSendSource source={input.value.sourceText} />
          )}
        </>
      )}
      <CodeDetails
        label={t("workbench.inputParameters")}
        format="json"
        code={() => JSON.stringify(input.value, null, 2)}
      />
    </div>
  );
}

export function OperationInputView({
  operationId,
  actionId,
  read,
  labels,
}: {
  operationId: string;
  actionId?: string;
  read: OperationInputReader;
  labels: WorkbenchLabels;
}) {
  const [snapshot, setSnapshot] = useState<{
    operationId: string;
    read: OperationInputReader;
    value: OperationInput;
  }>();
  const value =
    snapshot?.operationId === operationId && snapshot.read === read
      ? snapshot.value
      : undefined;
  const [failed, setFailed] = useState<{
    operationId: string;
    read: OperationInputReader;
    code?: string;
    eventKey?: string;
  }>();
  const failure =
    failed?.operationId === operationId && failed.read === read
      ? failed
      : undefined;
  const [busy, setBusy] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => {
    setSnapshot(undefined);
    setFailed(undefined);
    setBusy(false);
    return () => {
      pending.current?.abort();
      pending.current = null;
    };
  }, [read, operationId]);
  async function load() {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setSnapshot(undefined);
    setFailed(undefined);
    try {
      const input = await read(operationId, controller.signal);
      if (!controller.signal.aborted)
        setSnapshot({ operationId, read, value: input });
    } catch (reason) {
      if (!controller.signal.aborted)
        setFailed({
          operationId,
          read,
          code: nativeErrorCode(reason),
          eventKey: operationFailureEventKey(reason),
        });
    } finally {
      if (pending.current === controller) pending.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  const message = failure
    ? labels.operationText.failure(failure.code)
    : undefined;
  return (
    <div aria-busy={busy}>
      <Button
        size="sm"
        variant="ghost"
        aria-label={`${labels.operationInput} ${operationId}`}
        disabled={busy}
        onClick={() => void load()}
      >
        {labels.operationInput}
      </Button>
      <WorkbenchNotice
        noticeKey={JSON.stringify([
          "operation-input",
          operationId,
          failure?.code,
        ])}
        eventKey={failure?.eventKey}
        log={
          message
            ? {
                module: operationLogModule(actionId ?? ""),
                level: "error",
                code: failure?.code,
                context: labels.operationInput,
                message,
              }
            : undefined
        }
      >
        {message ? <span role="alert">{message}</span> : null}
      </WorkbenchNotice>
      {value && <InputPreview input={value} labels={labels} />}
    </div>
  );
}
