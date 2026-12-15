import { useState } from "react";
import type { Translate } from "@/i18n/translate";

export type FramingSummary = {
  scriptFrame?: import("./framing-model").FramingFrame;
  frames: number;
  bytes: number;
  start: string;
  end: string;
  byte?: string;
};

export type SlaveSummary = {
  discarded: number;
  checksumFailures: number;
  pendingFrame: boolean;
};

export function framingRequestText(
  t: Translate,
  { start, end, byte }: Pick<FramingSummary, "start" | "end" | "byte">,
) {
  return byte === undefined
    ? t("workbench.framing.request", { start, end })
    : t("workbench.framing.resume", { start, end, byte });
}

export function slaveDiscardText(t: Translate, summary: SlaveSummary) {
  const counts = t("workbench.modbusServer.live.discards", {
    count: String(summary.discarded),
    errors: String(summary.checksumFailures),
  });
  return summary.pendingFrame
    ? counts + " · " + t("workbench.modbusServer.live.partial")
    : counts;
}

// 只保留本次订阅内最近的已核验摘要。撤权后即使同名来源恢复，也不能接纳旧回调。
export function useParserSummary<T>(owner: string | undefined) {
  const [slot, setSlot] = useState<{
    scope: { owner: string | undefined };
    value?: T;
  }>(() => ({ scope: { owner } }));
  if (slot.scope.owner !== owner) {
    setSlot({ scope: { owner } });
    return;
  }
  if (owner === undefined) return;
  const { scope, value } = slot;
  return {
    value,
    publish: (next: T) =>
      setSlot((current) =>
        current.scope === scope ? { scope, value: next } : current,
      ),
  };
}
