import { gapReasonLabels } from "./gap-reasons";
import type { Translate } from "../../i18n/translate";

export function captureProvenanceLabels(t: Translate) {
  return {
    title: t("workbench.captureSource"),
    record: t("workbench.captureProvenance.record"),
    details: t("workbench.captureProvenance.details"),
    load: t("workbench.captureProvenance.load"),
    device: t("workbench.captureProvenance.device"),
    host: t("workbench.captureProvenance.host"),
    storageHost: t("workbench.captureProvenance.storageHost"),
    recordingId: t("workbench.captureProvenance.recordingId"),
    fileId: t("workbench.captureProvenance.fileId"),
    version: (version: string) => t("lanRecording.version", { version }),
    unpinned: t("workbench.captureProvenance.unpinned"),
    readFailed: t("workbench.captureProvenance.readFailed"),
    invalidReply: t("workbench.captureProvenance.invalidReply"),
    session: t("workbench.captureProvenance.session"),
    unknown: t("workbench.captureProvenance.unknown"),
    gapReason: t("workbench.captureProvenance.gapReason"),
    readerGap: t("workbench.captureProvenance.readerGap"),
    direction: t("workbench.captureProvenance.direction"),
    sequence: t("workbench.captureProvenance.sequence"),
    configuration: t("workbench.captureProvenance.configuration"),
    configurationChanged: t("workbench.captureProvenance.configurationChanged"),
    disconnect: t("workbench.captureProvenance.disconnect"),
    closed: t("workbench.captureProvenance.closed"),
    lifecycle: t("workbench.captureProvenance.lifecycle"),
    control: t("workbench.captureProvenance.control"),
    gapReasons: gapReasonLabels(t),
    gap: t("workbench.captureProvenance.gap"),
    missingEvents: t("workbench.captureProvenance.missingEvents"),
    bytes: t("workbench.captureProvenance.bytes"),
    read: t("workbench.captureProvenance.read"),
    write: t("workbench.captureProvenance.write"),
    settlement: t("workbench.captureProvenance.settlement"),
    redacted: t("workbench.captureProvenance.redacted"),
    clock: t("workbench.captureProvenance.clock"),
    clockId: t("workbench.captureProvenance.clockId"),
    received: t("workbench.captureProvenance.received"),
    sourceWall: t("workbench.captureProvenance.sourceWall"),
    monotonic: t("workbench.captureProvenance.monotonic"),
    precision: t("workbench.captureProvenance.precision"),
    sync: t("workbench.captureProvenance.sync"),
    unsynced: t("timeline.unsynced"),
    offset: t("workbench.captureProvenance.offset"),
    uncertainty: t("workbench.captureProvenance.uncertainty"),
    roundTrip: t("workbench.captureProvenance.roundTrip"),
    unread: t("workbench.captureProvenance.unread"),
    timeSources: {
      host_read: t("workbench.captureProvenance.hostRead"),
      device: t("workbench.captureProvenance.deviceClock"),
      line_capture: t("workbench.captureProvenance.lineCapture"),
      sample_clock: t("workbench.captureProvenance.sampleClock"),
    },
  };
}

export type CaptureProvenanceLabels = ReturnType<
  typeof captureProvenanceLabels
>;
