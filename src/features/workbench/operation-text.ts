import type {
  OperationState,
  Progress,
  Operation,
} from "@serial-workbench/contracts";
import type { Translate } from "../../i18n/translate";
import { formatByteSize } from "./metric-format";

export type TransferProgressLabels = Record<
  | "bar"
  | "requestedBytes"
  | "readBytes"
  | "readFailed"
  | "acceptedBytes"
  | "unknownBytes"
  | "unknownHint"
  | "sourceRange"
  | "peerConfirmed"
  | "peerUnconfirmed"
  | "rate"
  | "eta",
  string
>;

export type OperationText = {
  actions: Record<string, string>;
  states: Record<OperationState, string>;
  receiptPage: (
    page: number,
    first: string,
    last: string,
    total: string,
  ) => string;
  receiptsSealed: string;
  receiptsLive: string;
  filterTasks: string;
  searchTasks: string;
  allStates: string;
  activeTasks: string;
  finishedTasks: string;
  noMatchingTasks: string;
  taskCount: (total: number, active: number) => string;
  taskTarget: (target: Operation["target"], device?: string) => string;
  otherAction: string;
  thisClient: string;
  otherClient: string;
  details: string;
  hostDetails: string;
  operationId: string;
  detailFields: Record<
    | "status"
    | "liveWorkers"
    | "peakWorkers"
    | "heapSample"
    | "measuredWorkers"
    | "sampledAt"
    | "unsampled"
    | "progress"
    | "accepted"
    | "started"
    | "finished",
    string
  >;
  background: string;
  records: string;
  frames: string;
  transfer: TransferProgressLabels;
  queue: {
    local: string;
    host: string;
    full: string;
    closed: string;
    bytes: (requested: string, available: string) => string;
  };
  failure: (code: string | undefined) => string;
};
export function operationStateText(t: Translate): OperationText["states"] {
  return {
    queued: t("workbench.operation.queued"),
    running: t("workbench.operation.running"),
    cancel_requested: t("workbench.operation.cancelRequested"),
    succeeded: t("workbench.operation.succeeded"),
    failed: t("workbench.operation.failed"),
    cancelled: t("workbench.operation.cancelled"),
    interrupted: t("workbench.operation.interrupted"),
    unknown: t("workbench.operation.unknown"),
  };
}

export function operationText(
  t: Translate,
  failure: OperationText["failure"],
): OperationText {
  return {
    actions: {
      "device.open": t("workbench.operation.connect"),
      "session.get": t("workbench.operation.sessionQuery"),
      "session.close": t("workbench.closeSession"),
      "session.reconnect": t("workbench.operation.connect"),
      "session.tx": t("workbench.send"),
      "session.configure": t("workbench.tools.parameters"),
      "session.terminalSize": t("workbench.ansiPtyResize"),
      "session.control": t("workbench.tools.controlLines"),
      "session.break": t("workbench.tools.finiteBreak"),
      "session.purge": t("workbench.tools.purge"),
      "tx.drain": t("workbench.tools.drain"),
      "tx.waitBoundary": t("workbench.tools.waitBoundary"),
      "session.takeover": t("workbench.takeover"),
      "session.annotate": t("workbench.annotationShare"),
      "settings.save": t("workbench.operation.saveSettings"),
      "workspace.save": t("workbench.tools.save"),
      "favorites.save": t("workbench.tools.favorites"),
      "auth.authorize": t("workbench.operation.authorize"),
      "auth.authenticate": t("workbench.operation.authorize"),
      "transfer.file": t("workbench.tools.sendFile"),
      "swb.builtin.file-protocol.ascii-send": t("workbench.ascii.startSend"),
      "swb.builtin.file-protocol.verify-readback": t(
        "workbench.readback.verify",
      ),
      "swb.builtin.file-protocol.verify-readback-retry": t(
        "workbench.readback.verifyRetry",
      ),
      "swb.reference.device-files.micropython.list": t(
        "workbench.deviceFiles.list",
      ),
      "swb.reference.device-files.micropython.read": t(
        "workbench.deviceFiles.read",
      ),
      "swb.reference.device-files.micropython.create": t(
        "workbench.deviceFiles.create",
      ),
      "swb.reference.device-files.micropython.delete": t(
        "workbench.deviceFiles.deleteTitle",
      ),
      "swb.builtin.file-protocol.kermit-send": t("workbench.kermit.startSend"),
      "swb.builtin.file-protocol.kermit-receive": t(
        "workbench.kermit.startReceive",
      ),
      "swb.builtin.file-protocol.xmodem-send": t("workbench.xmodem.startSend"),
      "swb.builtin.file-protocol.xmodem-receive": t(
        "workbench.xmodem.startReceive",
      ),
      "swb.builtin.file-protocol.ymodem-send": t("workbench.ymodem.startSend"),
      "swb.builtin.file-protocol.ymodem-receive": t(
        "workbench.ymodem.startReceive",
      ),
      "swb.builtin.file-protocol.zmodem-send": t("workbench.zmodem.startSend"),
      "swb.builtin.file-protocol.zmodem-receive": t(
        "workbench.zmodem.startReceive",
      ),
      "swb.builtin.file-protocol.zmodem-arm-receive": t(
        "workbench.zmodem.waitForPeer",
      ),
      "transfer.paste": t("workbench.ansiPaste"),
      "capture.start": t("workbench.tools.startCapture"),
      "lan.recording.start": t("workbench.tools.startCapture"),
      "capture.stop": t("workbench.stopCapture"),
      "capture.verify": t("workbench.tools.verify"),
      "capture.recover": t("workbench.tools.recoverPrefix"),
      "capture.export": t("workbench.tools.exportText"),
      "replay.open": t("workbench.openReplay"),
      "replay.peer.open": t("workbench.replayPeer.open"),
      "replay.peer.submit": t("workbench.replayPeer.submit"),
      "replay.peer.close": t("workbench.closeSession"),
      "replay.transmit": t("workbench.replayTransmit.title"),
      "swb.builtin.automation.loopback": t("loopback.title"),
      "swb.builtin.automation.script": t("trustedScript.title"),
      "swb.builtin.automation.connect": t("connectionSequence.title"),
      "operation.cancel": t("workbench.cancel"),
    },
    states: operationStateText(t),
    otherAction: t("workbench.tools.operation"),
    receiptPage: (page, first, last, total) =>
      t("workbench.operation.receiptPage", { page, first, last, total }),
    receiptsSealed: t("workbench.operation.receiptsSealed"),
    receiptsLive: t("workbench.operation.receiptsLive"),
    filterTasks: t("workbench.operation.filterTasks"),
    searchTasks: t("workbench.operation.searchTasks"),
    allStates: t("workbench.operation.allStates"),
    activeTasks: t("workbench.operation.activeTasks"),
    finishedTasks: t("workbench.operation.finishedTasks"),
    noMatchingTasks: t("workbench.operation.noMatchingTasks"),
    taskCount: (total, active) =>
      t("workbench.operation.taskCount", { total, active }),
    taskTarget: (target, device) => {
      const session =
        target.sessionId ?? (target.kind === "session" ? target.id : undefined);
      if (session && target.sessionEpoch)
        return t("workbench.replayTransmit.destination", {
          device: device ?? target.hostId,
          session,
          epoch: target.sessionEpoch,
        });
      return t("workbench.operation.target", {
        host: target.hostId,
        id: session ?? target.id,
      });
    },
    thisClient: t("workbench.operation.thisClient"),
    otherClient: t("workbench.operation.otherClient"),
    details: t("common.details"),
    hostDetails: t("workbench.hostDetails"),
    operationId: t("workbench.operationId"),
    detailFields: {
      status: t("workbench.operation.status"),
      liveWorkers: t("workbench.operation.liveWorkers"),
      peakWorkers: t("workbench.operation.peakWorkers"),
      heapSample: t("workbench.operation.heapSample"),
      measuredWorkers: t("workbench.operation.measuredWorkers"),
      sampledAt: t("workbench.operation.sampledAt"),
      unsampled: t("workbench.operation.unsampled"),
      progress: t("workbench.operation.progress"),
      accepted: t("workbench.operation.acceptedAt"),
      started: t("workbench.operation.startedAt"),
      finished: t("workbench.operation.finishedAt"),
    },
    background: t("workbench.operation.background"),
    records: t("workbench.operation.records"),
    frames: t("workbench.operation.frames"),
    transfer: {
      bar: t("workbench.transferProgress.bar"),
      rate: t("workbench.transferProgress.rate"),
      eta: t("workbench.transferProgress.eta"),
      requestedBytes: t("workbench.requestedBytes"),
      readBytes: t("workbench.transferProgress.readBytes"),
      readFailed: t("workbench.transferProgress.readFailed"),
      acceptedBytes: t("workbench.acceptedBytes"),
      unknownBytes: t("workbench.unknownBytes"),
      unknownHint: t("workbench.transferUnknownHint"),
      sourceRange: t("workbench.transferSourceRange"),
      peerConfirmed: t("workbench.peerConfirmed"),
      peerUnconfirmed: t("workbench.peerUnconfirmed"),
    },
    queue: {
      local: t("workbench.captureQueue.local"),
      host: t("workbench.captureQueue.host"),
      full: t("workbench.captureQueue.full"),
      closed: t("workbench.captureQueue.closed"),
      bytes: (requested, available) =>
        t("workbench.captureQueue.bytes", { requested, available }),
    },
    failure,
  };
}
export function operationName(actionId: string, text: OperationText): string {
  return Object.hasOwn(text.actions, actionId)
    ? (text.actions[actionId] ?? text.otherAction)
    : text.otherAction;
}
export function operationProgress(
  progress: Progress,
  text: OperationText,
): string {
  if (progress.unit === "bytes")
    return `${formatByteSize(progress.completed)}${progress.total === undefined ? "" : ` / ${formatByteSize(progress.total)}`}`;
  const unit =
    progress.unit === "records"
      ? text.records
      : progress.unit === "frames"
        ? text.frames
        : "";
  return `${progress.completed}${progress.total === undefined ? "" : ` / ${progress.total}`}${unit ? ` ${unit}` : ""}`;
}
export function isTransfer(actionId: string) {
  return (
    actionId === "transfer.file" ||
    actionId === "transfer.paste" ||
    actionId === "replay.transmit"
  );
}

export function isBusinessTask(actionId: string): boolean {
  return (
    isTransfer(actionId) ||
    actionId.startsWith("capture.") ||
    actionId === "replay.open" ||
    actionId === "swb.builtin.automation.connect"
  );
}
export function isBackgroundOperation(actionId: string): boolean {
  return (
    actionId.startsWith("auth.") ||
    actionId.startsWith("lease.") ||
    actionId === "settings.save" ||
    actionId === "workspace.save"
  );
}
