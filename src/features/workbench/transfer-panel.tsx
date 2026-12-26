import { readNextEventSeq } from "@/lib/host-stream-cursor";
import { lazy, Suspense, useMemo } from "react";
import { defaults, type Operation } from "@serial-workbench/contracts";
import type { HostContextValue } from "@/providers/host-context";
import { useI18n } from "@/providers/i18n";
import type { Translate } from "@/i18n/translate";
import { nativeErrorCode, nativeErrorText } from "@/lib/native-error";
import { isTauri } from "@/lib/tauri";
import type { WorkbenchToolContext } from "./workspace-layout";
import { useWorkbenchToolAccess } from "./use-workbench-tool-access";
import { operationText } from "./operation-text";
import { deviceNames } from "./device-names";
import { canWriteSession } from "./session-write";
import { sendWaitMs } from "./send-wait";
import {
  TransferOptions,
  type TransferOptionsLabels,
} from "./transfer-options";
import {
  asciiSend,
  kermitReceive,
  kermitSend,
  verifyReadback,
  verifyReadbackRetry,
  type FileProtocolProps,
  xmodemReceive,
  xmodemSend,
  ymodemReceive,
  ymodemSend,
  zmodemReceive,
  zmodemSend,
  zmodemArmReceive,
} from "./file-protocol-actions";
import { AsciiTransfer } from "./ascii-transfer";
import { TransferReadback } from "./transfer-readback";
import { DeviceFilesTool } from "./device-files-tool";
import type { FirmwareTask } from "./use-firmware-task";
import {
  deviceFileActions,
  deviceFilesCreate,
  deviceFilesDelete,
  deviceFilesList,
  deviceFilesRead,
} from "./device-files-model";
import { FileTransferModes, XmodemTransfer } from "./xmodem-transfer";
import { YmodemTransfer } from "./ymodem-transfer";
import { KermitTransfer, ZmodemTransfer } from "./zmodem-transfer";

const FirmwareTool = lazy(async () => ({
  default: (await import("./firmware-tool")).FirmwareTool,
}));

function transferLabels(t: Translate): TransferOptionsLabels {
  return {
    cancel: t("workbench.cancel"),
    cancelRequested: t("workbench.cancelRequested"),
    operationText: operationText(t, (code) => nativeErrorText({ code }, t)),
    basic: t("workbench.tools.basic"),
    advanced: t("workbench.tools.advanced"),
    fileSize: t("workbench.tools.fileSize"),
    writeRestricted: t("workbench.writeRestricted"),
    transferOptions: t("workbench.tools.transferOptions"),
    selectSource: t("workbench.tools.selectSource"),
    dropSource: t("workbench.tools.dropSource"),
    source: t("workbench.tools.source"),
    offset: t("workbench.tools.offset"),
    length: t("workbench.tools.length"),
    chunkBytes: t("workbench.tools.chunkBytes"),
    bytesPerSecond: t("workbench.tools.bytesPerSecond"),
    interChunkMs: t("workbench.tools.interChunkMs"),
    writeWaitMs: t("workbench.tools.writeWaitMs"),
    preview: t("workbench.tools.preview"),
    sendFile: t("workbench.tools.sendFile"),
    invalidRange: t("workbench.tools.invalidRange"),
    pacing: (chunks, delayMs) =>
      t("workbench.tools.pacing", { chunks, delayMs }),
    invalidTransferOptions: t("workbench.tools.invalidTransferOptions"),
    browserFile: {
      unavailable: t("workbench.tools.browserFile.unavailable"),
      invalidFile: t("workbench.tools.browserFile.invalidFile"),
      sample: t("workbench.tools.browserFile.sample"),
      samplePending: t("workbench.tools.browserFile.samplePending"),
      sampleUnavailable: t("workbench.tools.browserFile.sampleUnavailable"),
      upload: t("workbench.tools.browserFile.upload"),
      submitting: t("workbench.tools.browserFile.submitting"),
      cancelUpload: t("workbench.tools.browserFile.cancelUpload"),
      uploadCancelled: t("workbench.tools.browserFile.uploadCancelled"),
      stopSending: t("workbench.tools.browserFile.stopSending"),
      receiptPending: t("workbench.tools.browserFile.receiptPending"),
      checkReceipt: t("workbench.tools.browserFile.checkReceipt"),
      noReceipt: t("workbench.tools.browserFile.noReceipt"),
    },
    transferEvidence: t("workbench.tools.transferEvidence"),
    unavailable: t("workbench.tools.unavailable"),
    draft: t("workbench.tools.draft"),
    saveUnavailable: t("workbench.tools.saveUnavailable"),
  };
}

export default function TransferPanel({
  host,
  context,
  onCancelOperation,
  firmwareTask,
}: {
  host: HostContextValue;
  context: WorkbenchToolContext;
  onCancelOperation?: (
    operation: Operation,
    signal?: AbortSignal,
  ) => Promise<void>;
  firmwareTask: FirmwareTask;
}) {
  const { t } = useI18n();
  const labels = useMemo(() => transferLabels(t), [t]);
  const { attachmentKey, invoke, watchActions } = useWorkbenchToolAccess(host);
  const ready = host.state.status === "ready";
  const catalog = host.state.catalog;
  const connection = host.connection;
  const target = context.target;
  const session = context.session;
  const key = `${attachmentKey}:${target?.hostId}:${session?.sessionId}:${session?.sessionEpoch}`;
  const accessLost =
    !!connection?.lanRoute &&
    !!session &&
    nativeErrorCode(host.state.streams.get(session.sessionId)?.error) ===
      "PERMISSION_DENIED";
  const unavailable =
    accessLost ||
    !ready ||
    !target ||
    context.isReplay ||
    session?.state !== "open";
  const writeDisabled = unavailable || !canWriteSession(session);
  const streamDisabled =
    unavailable || session.capabilities.semantics !== "stream";
  const streamWriteDisabled = writeDisabled || streamDisabled;
  const readCursor = (signal: AbortSignal) =>
    connection && target
      ? readNextEventSeq(connection, target, signal)
      : Promise.reject(new Error("SESSION_NOT_OPEN"));
  const availableProtocol = connection && !host.browserFile;
  const available = (actions: readonly string[]) =>
    actions.every((id) => catalog.some((entry) => entry.actionId === id));
  const device =
    session &&
    host.state.devices.find(
      (item) =>
        item.deviceId === session.deviceId && item.hostId === target?.hostId,
    );
  const names = useMemo(
    () => deviceNames(host.state.devices),
    [host.state.devices],
  );
  const deviceName = device ? names.label(device) : (session?.deviceId ?? "");
  const destination =
    target && session
      ? t("workbench.replayTransmit.destination", {
          device: deviceName,
          session: session.sessionId,
          epoch: session.sessionEpoch,
        })
      : undefined;
  const nativeProtocol: FileProtocolProps | undefined = availableProtocol
    ? {
        t,
        host,
        operations: host.state.operations,
        target,
        destination,
        disabled: streamWriteDisabled,
        revision: session?.revision,
        operationText: labels.operationText,
        readCursor,
        cancel: onCancelOperation,
      }
    : undefined;
  const revealedDeviceFile =
    context.revealedOperationId &&
    [...host.state.operations, ...host.state.operationSummaries].find(
      (entry) =>
        entry.operationId === context.revealedOperationId &&
        Object.values(deviceFileActions).some(
          (action) => action === entry.actionId,
        ),
    );
  const revealCreate =
    revealedDeviceFile && revealedDeviceFile.actionId === deviceFilesCreate;
  return (
    <FileTransferModes
      t={t}
      initialMode={
        revealedDeviceFile
          ? "deviceFiles"
          : firmwareTask.job
            ? "firmware"
            : "raw"
      }
      firmware={
        connection?.generation &&
        isTauri() &&
        !connection.browser &&
        !connection.lanRoute ? (
          <Suspense
            fallback={<p role="status">{t("workbench.firmware.loading")}</p>}
          >
            <FirmwareTool
              t={t}
              generation={connection.generation}
              hostId={connection.attachment.hostId}
              ready={ready}
              target={target}
              deviceName={deviceName}
              eligible={
                !writeDisabled && device?.fingerprint.transport === "serial"
              }
              task={firmwareTask}
            />
          </Suspense>
        ) : undefined
      }
      deviceFiles={
        connection && available([deviceFilesList, deviceFilesRead]) ? (
          <DeviceFilesTool
            key={key}
            t={t}
            host={host}
            operations={host.state.operations}
            target={target}
            disabled={streamWriteDisabled}
            deviceName={deviceName}
            destination={destination}
            initialMode={revealCreate ? "create" : undefined}
            deleteAvailable={available([deviceFilesDelete])}
            createSource={
              available([deviceFilesCreate])
                ? host.browserFile
                  ? { kind: "browser" }
                  : { kind: "native", readMetadata: host.fileMetadata }
                : undefined
            }
            revision={session?.revision}
            operationText={labels.operationText}
            readCursor={readCursor}
            cancel={onCancelOperation}
          />
        ) : undefined
      }
      protocol={
        nativeProtocol && available([xmodemSend, xmodemReceive]) ? (
          <XmodemTransfer key={key} {...nativeProtocol} />
        ) : undefined
      }
      batch={
        nativeProtocol && available([ymodemSend, ymodemReceive]) ? (
          <YmodemTransfer key={key} {...nativeProtocol} />
        ) : undefined
      }
      resumable={
        nativeProtocol && available([zmodemSend, zmodemReceive]) ? (
          <ZmodemTransfer
            key={key}
            {...nativeProtocol}
            canArmReceive={available([zmodemArmReceive])}
          />
        ) : undefined
      }
      textFile={
        nativeProtocol && available([asciiSend]) ? (
          <AsciiTransfer key={key} {...nativeProtocol} />
        ) : undefined
      }
      kermit={
        nativeProtocol && available([kermitSend, kermitReceive]) ? (
          <KermitTransfer key={key} {...nativeProtocol} />
        ) : undefined
      }
      readback={
        nativeProtocol && available([verifyReadback]) ? (
          <TransferReadback
            key={key}
            {...nativeProtocol}
            canRetry={
              !nativeProtocol.disabled && available([verifyReadbackRetry])
            }
            disabled={streamDisabled}
          />
        ) : undefined
      }
    >
      <TransferOptions
        operations={host.state.operations}
        onCancel={onCancelOperation}
        readTransferProgress={
          catalog.some((entry) => entry.actionId === "transfer.readProgress")
            ? host.readTransferProgress
            : undefined
        }
        watchActions={watchActions}
        target={target}
        contextKey={key}
        destination={destination}
        labels={labels}
        writeWaitMs={sendWaitMs(
          session?.configuration ?? defaults.serialConfiguration,
          4096,
          context.writeWaitMode,
        )}
        disabled={writeDisabled}
        accessLost={
          accessLost || (!!connection?.lanRoute && !!session?.readOnly)
        }
        writeNotice={
          session?.readOnly
            ? t("workbench.readOnly")
            : session?.txGate === "control_unknown"
              ? t("workbench.controlUnknown")
              : undefined
        }
        browserFile={host.browserFile}
        lanFileTransfer={host.lanFileTransfer}
        observeTransfer={context.observeFileTransfer}
        sessionRevision={session?.revision}
        browserTransferAvailable={catalog.some(
          (entry) =>
            entry.actionId === "transfer.file" &&
            entry.targetKinds.includes("session"),
        )}
        pickSource={
          host.browserFile || host.lanFileTransfer
            ? undefined
            : (signal) => host.pickFile("source", signal)
        }
        pickDroppedSource={host.pickDroppedFile}
        readSource={host.readFile}
        onTransfer={
          target && !host.browserFile && !host.lanFileTransfer
            ? (params, signal, expectedRevision) =>
                invoke(
                  {
                    actionId: "transfer.file",
                    target,
                    params,
                    executionMode: "independent",
                    expectedRevision,
                  },
                  signal,
                )
            : undefined
        }
      />
    </FileTransferModes>
  );
}
