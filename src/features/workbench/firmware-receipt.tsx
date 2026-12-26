import type { Operation } from "@serial-workbench/contracts";
import type { Translate } from "@/i18n/translate";
import { firmwarePortReturn } from "./firmware-outcome";
import { formatFlashRange } from "./firmware-fields";
import { dfuTargetLabel, toolIdentity } from "./firmware-selection";

function receiptFields({ result }: Operation) {
  if (result?.kind === "tool_handoff") {
    const { recipe, esptool, exitCode } = result.value;
    const image = recipe ?? esptool;
    return {
      tool: recipe && recipe.toolId + " " + recipe.toolVersion,
      profile: recipe && toolIdentity(recipe.packageId, recipe.recipeId),
      length: image?.byteLength,
      range: image && formatFlashRange(image.eraseStart, image.eraseEnd),
      firmwareSha256: image?.firmwareSha256,
      writeExitCode: exitCode,
    };
  }
  if (result?.kind === "usb_dfu_flash" || result?.kind === "open_ocd_flash") {
    const {
      selection,
      firmwareSha256,
      readbackSha256,
      writeExitCode,
      readbackExitCode,
    } = result.value;
    const probe =
      "probe" in selection ? selection.probe : selection.target.probe;
    return {
      tool: probe.toolId,
      profile: toolIdentity(probe.packageId, probe.probeId),
      usbTarget:
        "probe" in selection ? dfuTargetLabel(selection.target) : undefined,
      siliconUid: "siliconUid" in selection ? selection.siliconUid : undefined,
      length: selection.confirmedByteLength,
      range: formatFlashRange(
        selection.address,
        selection.confirmedEraseEnd,
        8,
      ),
      firmwareSha256,
      readbackSha256,
      writeExitCode,
      readbackExitCode,
    };
  }
}

// 回执只取本次操作的终态，不能从下一次烧录表单补值。
export function FirmwareReceipt({
  operation,
  t,
}: {
  operation: Operation;
  t: Translate;
}) {
  const fields = receiptFields(operation);
  const port = firmwarePortReturn(operation);
  const mismatch =
    fields?.readbackSha256 !== undefined &&
    fields.readbackSha256 !== fields.firmwareSha256;
  const rows = [
    [t("workbench.firmware.operationId"), operation.operationId],
    [t("workbench.firmware.tool"), fields?.tool],
    [t("workbench.firmware.profile"), fields?.profile],
    [t("workbench.firmware.confirmedUid"), fields?.siliconUid],
    [t("workbench.firmware.confirmedUsbTarget"), fields?.usbTarget],
    [t("workbench.tools.length"), fields?.length],
    [t("workbench.firmware.confirmedRange"), fields?.range],
    [t("workbench.firmware.digest"), fields?.firmwareSha256],
    [t("workbench.firmware.readbackDigest"), fields?.readbackSha256],
    [t("workbench.firmware.writeExit"), fields?.writeExitCode],
    [t("workbench.firmware.readbackExit"), fields?.readbackExitCode],
    [t("workbench.firmware.reopenedSession"), port?.reopened?.sessionId],
    [t("workbench.firmware.reopenedEpoch"), port?.reopened?.sessionEpoch],
    [t("workbench.firmware.returnError"), port?.error],
  ] as const;
  return (
    <>
      {mismatch && (
        <p className="text-destructive">{t("workbench.firmware.mismatch")}</p>
      )}
      <details className="min-w-0 text-xs">
        <summary className="cursor-pointer font-medium">
          {t("workbench.firmware.receipt")}
        </summary>
        <dl className="mt-2 grid min-w-0 gap-1.5">
          {rows.map(
            ([label, value]) =>
              value !== undefined && (
                <div
                  key={label}
                  className="grid min-w-0 gap-x-2 @md:grid-cols-[10rem_minmax(0,1fr)]"
                >
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd className="font-mono select-text wrap-anywhere">
                    {value}
                  </dd>
                </div>
              ),
          )}
        </dl>
      </details>
    </>
  );
}
