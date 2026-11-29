import {
  useEffect,
  useEffectEvent,
  useId,
  useState,
  type ReactNode,
} from "react";
import {
  XMODEM_FILE_MAX_BYTES,
  type Operation,
  type Target,
} from "@serial-workbench/contracts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { Translate } from "@/i18n/translate";
import type { HostContextValue } from "@/providers/host-context";
import { readVerifiedFile } from "@/lib/host-reader";
import { nativeErrorCode } from "@/lib/native-error";
import { isRecord } from "@/lib/settings-model";
import type { SelectedFileResource } from "@/lib/tauri";
import { parseU64 } from "@/lib/u64";
import { formatByteSize } from "./metric-format";
import { OperationActions } from "./operation-actions";
import type { OperationText } from "./operation-text";
import { useToolAction } from "./transfer-capture-actions";
import { isTransferActive } from "./transfer-progress";

export const xmodemSend = "swb.builtin.file-protocol.xmodem-send";
export const xmodemReceive = "swb.builtin.file-protocol.xmodem-receive";

type Props = {
  t: Translate;
  host: Pick<
    HostContextValue,
    "pickFile" | "invoke" | "readFile" | "waitForOperation" | "watchActions"
  >;
  operations: readonly Operation[];
  target?: Target;
  disabled: boolean;
  revision?: string;
  operationText: OperationText;
  readCursor: (signal: AbortSignal) => Promise<string>;
  cancel?: (operation: Operation, signal?: AbortSignal) => Promise<void>;
};

export function FileTransferModes({
  t,
  protocol,
  children,
}: {
  t: Translate;
  protocol?: ReactNode;
  children: ReactNode;
}) {
  if (!protocol) return children;
  return (
    <Tabs defaultValue="raw">
      <TabsList aria-label={t("workbench.tools.transferOptions")}>
        <TabsTrigger value="raw">{t("workbench.xmodem.raw")}</TabsTrigger>
        <TabsTrigger value="xmodem">XMODEM</TabsTrigger>
      </TabsList>
      <TabsContent
        value="raw"
        forceMount
        className="data-[state=inactive]:hidden"
      >
        {children}
      </TabsContent>
      <TabsContent
        value="xmodem"
        forceMount
        className="data-[state=inactive]:hidden"
      >
        {protocol}
      </TabsContent>
    </Tabs>
  );
}

function sameTransferSession(operation: Operation, target: Target | undefined) {
  return (
    target !== undefined &&
    (operation.actionId === xmodemSend ||
      operation.actionId === xmodemReceive) &&
    operation.target.hostId === target.hostId &&
    operation.target.sessionId === target.sessionId &&
    operation.target.sessionEpoch === target.sessionEpoch
  );
}

export function XmodemTransfer({
  t,
  host,
  operations,
  target,
  disabled,
  revision,
  operationText,
  readCursor,
  cancel,
}: Props) {
  const id = useId();
  const [direction, setDirection] = useState<"send" | "receive">("send");
  const [blockBytes, setBlockBytes] = useState<"128" | "1024">("1024");
  const [expected, setExpected] = useState("");
  const [file, setFile] = useState<SelectedFileResource>();
  const [submitted, setSubmitted] = useState<Operation>();
  const [outcome, setOutcome] = useState<{ id: string; text: string }>();
  const work = useToolAction((error) =>
    operationText.failure(nativeErrorCode(error)),
  );
  const sending = direction === "send";
  const maxBytes = BigInt(XMODEM_FILE_MAX_BYTES);
  const length = parseU64(expected);
  const invalidLength =
    !sending && expected !== "" && (length === undefined || length > maxBytes);
  const tooLarge =
    sending && file && (parseU64(file.length) ?? maxBytes + 1n) > maxBytes;
  const recent = operations.filter((entry) =>
    sameTransferSession(entry, target),
  );
  const projected = submitted
    ? recent.find((entry) => entry.operationId === submitted.operationId)
    : recent.at(-1);
  const operation =
    projected &&
    (!submitted || BigInt(projected.revision) >= BigInt(submitted.revision))
      ? projected
      : submitted;
  const operationId = operation?.operationId;
  const active = operation && isTransferActive(operation.state);
  const busy =
    disabled ||
    work.busy ||
    recent.some(
      (entry) =>
        entry.operationId !== operationId && isTransferActive(entry.state),
    ) ||
    active;
  const startLabel = t(
    sending ? "workbench.xmodem.startSend" : "workbench.xmodem.startReceive",
  );

  const observe = useEffectEvent(async (key: string, signal: AbortSignal) => {
    if (!operation || operation.operationId !== key) return;
    const current = operation;
    try {
      const settled = await host.waitForOperation(current, signal);
      const reference =
        settled.result?.kind === "reference"
          ? settled.result.value.resultRef
          : undefined;
      if (!sameTransferSession(settled, target) || settled.operationId !== key)
        return;
      if (!signal.aborted) {
        setSubmitted((previous) =>
          previous && previous.operationId !== key ? previous : settled,
        );
      }
      if (settled.state !== "succeeded") {
        if (!signal.aborted)
          setOutcome({ id: key, text: operationText.states[settled.state] });
        return;
      }
      if (
        reference?.kind !== "plugin_result" ||
        reference.id !== key ||
        reference.hostId !== target?.hostId
      ) {
        throw new Error("Invalid XMODEM result reference");
      }
      const bytes = await readVerifiedFile(reference, host.readFile, signal);
      const value: unknown = JSON.parse(
        new TextDecoder("utf-8", { fatal: true }).decode(bytes),
      );
      if (!isRecord(value)) throw new Error("Invalid XMODEM receipt");
      const text =
        value.outcome === "failed" && typeof value.errorCode === "string"
          ? operationText.failure(value.errorCode)
          : value.outcome === "completed" &&
              typeof value.dataBytes === "string" &&
              parseU64(value.dataBytes) !== undefined
            ? t("workbench.xmodem.completed", {
                bytes: formatByteSize(value.dataBytes),
              })
            : t("workbench.xmodem.receiptUnavailable");
      if (!signal.aborted) setOutcome({ id: key, text });
    } catch {
      if (!signal.aborted && current.state !== "cancelled") {
        setOutcome({ id: key, text: t("workbench.xmodem.receiptUnavailable") });
      }
    }
  });
  useEffect(() => {
    if (!operationId) return;
    const controller = new AbortController();
    void observe(operationId, controller.signal);
    return () => controller.abort();
  }, [operationId]);

  function choose() {
    void work.run(async (signal) => {
      const picked = await host.pickFile(
        sending ? "source" : "protocolTarget",
        signal,
      );
      signal.throwIfAborted();
      if (picked) setFile(picked);
    });
  }

  function start() {
    if (!target || !file || busy || invalidLength || tooLarge) return;
    void work.run(async (signal) => {
      const startEventSeq = await readCursor(signal);
      signal.throwIfAborted();
      const accepted = await host.invoke(
        {
          actionId: sending ? xmodemSend : xmodemReceive,
          target,
          expectedRevision: revision,
          executionMode: "independent",
          params: sending
            ? { sourceRef: file.reference, blockBytes, startEventSeq }
            : {
                targetRef: file.reference,
                startEventSeq,
                maximumBytes: String(XMODEM_FILE_MAX_BYTES),
                ...(length === undefined
                  ? {}
                  : { expectedBytes: String(length) }),
              },
        },
        signal,
      );
      signal.throwIfAborted();
      if (sameTransferSession(accepted, target)) setSubmitted(accepted);
    });
  }

  return (
    <div className="grid min-w-0 gap-3">
      {disabled && <p role="status">{t("workbench.xmodem.unavailable")}</p>}
      <div className="grid gap-1">
        <span id={id + "-direction"}>{t("workbench.xmodem.direction")}</span>
        <ToggleGroup
          type="single"
          aria-labelledby={id + "-direction"}
          variant="outline"
          spacing={0}
          value={direction}
          disabled={busy}
          onValueChange={(value) => {
            if (value === "send" || value === "receive") {
              setDirection(value);
              setFile(undefined);
            }
          }}
        >
          <ToggleGroupItem value="send">
            {t("workbench.xmodem.send")}
          </ToggleGroupItem>
          <ToggleGroupItem value="receive">
            {t("workbench.xmodem.receive")}
          </ToggleGroupItem>
        </ToggleGroup>
      </div>
      <div className="grid gap-1">
        <span>
          {t(
            sending ? "workbench.tools.source" : "workbench.xmodem.destination",
          )}
        </span>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {file && (
            <span className="min-w-0 break-all" title={file.name}>
              {file.name}
            </span>
          )}
          <Button
            type="button"
            variant="outline"
            onClick={choose}
            disabled={busy}
          >
            {t(
              sending
                ? "workbench.tools.selectSource"
                : "workbench.xmodem.pickDestination",
            )}
          </Button>
        </div>
        {tooLarge && <p role="status">{t("workbench.xmodem.fileTooLarge")}</p>}
      </div>
      {sending ? (
        <div className="grid gap-1">
          <span id={id + "-block"}>{t("workbench.xmodem.blockBytes")}</span>
          <ToggleGroup
            type="single"
            aria-labelledby={id + "-block"}
            variant="outline"
            spacing={0}
            value={blockBytes}
            disabled={busy}
            onValueChange={(value) => {
              if (value === "128" || value === "1024") setBlockBytes(value);
            }}
          >
            <ToggleGroupItem value="128">
              {t("workbench.xmodem.block128")}
            </ToggleGroupItem>
            <ToggleGroupItem value="1024">
              {t("workbench.xmodem.block1024")}
            </ToggleGroupItem>
          </ToggleGroup>
        </div>
      ) : (
        <div className="grid gap-1">
          <label htmlFor={id + "-length"}>
            {t("workbench.xmodem.expectedBytes")}
          </label>
          <Input
            id={id + "-length"}
            inputMode="numeric"
            maxLength={8}
            value={expected}
            disabled={busy}
            aria-invalid={invalidLength}
            aria-describedby={id + "-hint"}
            onChange={(event) => setExpected(event.target.value)}
          />
          <p id={id + "-hint"}>
            {t(
              invalidLength
                ? "workbench.xmodem.invalidLength"
                : "workbench.xmodem.padding",
            )}
          </p>
        </div>
      )}
      {work.error && <p role="alert">{work.error}</p>}
      {operation && (
        <div role="status">
          {outcome?.id === operation.operationId
            ? outcome.text
            : operationText.states[operation.state]}
          {active && operation.progress && (
            <span className="ml-2 tabular-nums">
              {formatByteSize(operation.progress.completed)}
            </span>
          )}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          onClick={start}
          disabled={busy || !file || invalidLength || tooLarge}
        >
          {startLabel}
        </Button>
        {operation && active && (
          <OperationActions
            operation={operation}
            watchActions={host.watchActions}
            labels={{
              operation: startLabel,
              cancel: t("workbench.cancel"),
              cancelRequested: operationText.states.cancel_requested,
            }}
            formatError={operationText.failure}
            onCancel={
              cancel ? (_, signal) => cancel(operation, signal) : undefined
            }
          />
        )}
      </div>
    </div>
  );
}
