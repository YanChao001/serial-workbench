import type {
  ReaderGapReason,
  SourceGapReason,
} from "@serial-workbench/contracts";
import type { Translate } from "../../i18n/translate";

export function gapReasonLabels(t: Translate) {
  return {
    reader_overflow: t("workbench.guide.readerOverflow"),
    capture_overflow: t("workbench.guide.captureOverflow"),
    capture_paused: t("workbench.guide.capturePaused"),
    backend_loss: t("workbench.guide.backendLoss"),
    network_loss: t("workbench.guide.networkLoss"),
    redacted: t("workbench.guide.redactedGap"),
    purge: t("workbench.guide.purgedGap"),
    source_unknown: t("workbench.guide.unknownLoss"),
  } satisfies Record<ReaderGapReason | SourceGapReason, string>;
}
