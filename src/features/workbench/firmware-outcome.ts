import type { Operation } from "@serial-workbench/contracts";
import type { Translate } from "@/i18n/translate";

export function firmwarePortReturn(operation?: Operation) {
  const result = operation?.result;
  if (
    result?.kind !== "tool_handoff" ||
    operation?.state === "unknown" ||
    result.value.ownershipUnconfirmed
  )
    return;
  const { recipe, esptool, reopened } = result.value;
  const error = (recipe ?? esptool)?.reopenErrorCode;
  return { error, reopened: error ? undefined : reopened };
}

// 写入校验、工具退出、设备交还是独立事实，取消也可能发生在写入之后。
export function firmwareOutcome(t: Translate, operation?: Operation) {
  const result = operation?.result;
  const serial = result?.kind === "tool_handoff" ? result.value : undefined;
  const image = serial?.recipe ?? serial?.esptool;
  const dfu = result?.kind === "usb_dfu_flash" ? result.value : undefined;
  const probe = result?.kind === "open_ocd_flash" ? result.value : undefined;
  if (serial?.ownershipUnconfirmed)
    return [t("workbench.firmware.portReserved")];
  if (dfu?.ownershipUnconfirmed) return [t("workbench.firmware.usbReserved")];
  if (probe?.ownershipUnconfirmed)
    return [t("workbench.firmware.probeReserved")];
  if (operation?.state === "unknown") return [t("workbench.firmware.unknown")];

  const verified = (image ?? dfu ?? probe)?.writeVerified;
  const cancelled = operation?.state === "cancelled";
  const lines: string[] = [];
  if (cancelled) lines.push(t("workbench.firmware.cancelled"));
  if (verified) lines.push(t("workbench.firmware.verified"));
  else if (!cancelled) lines.push(t("workbench.firmware.failed"));

  if (probe?.writeCompleted && !verified) {
    lines.push(t("workbench.firmware.openOcdReadbackFailed"));
  } else if (
    !verified &&
    (image?.processStarted || dfu?.writeStarted || probe?.writeStarted) &&
    !dfu?.readbackSha256
  ) {
    lines.push(t("workbench.firmware.checkBeforeBoot"));
  }

  const port = firmwarePortReturn(operation);
  if (port?.reopened) lines.push(t("workbench.firmware.returned"));
  if (port?.error) lines.push(t("workbench.firmware.returnFailed"));
  if (dfu?.deviceRevalidated) lines.push(t("workbench.firmware.dfuReturned"));
  else if (dfu?.writeVerified)
    lines.push(t("workbench.firmware.dfuReturnFailed"));
  if (probe?.deviceRevalidated) {
    if (operation?.state === "succeeded" && verified)
      lines.push(t("workbench.firmware.openOcdReturned"));
    else lines.push(t("workbench.firmware.probeRevalidated"));
  } else if (probe?.writeVerified)
    lines.push(t("workbench.firmware.openOcdReturnFailed"));
  return lines;
}
