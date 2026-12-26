import type { FieldReading } from "../../../packages/plugin-sdk/examples/reference-framing/protocol-fields";
import { useI18n } from "@/providers/i18n";
export function ProtocolReadingValue({ reading }: { reading: FieldReading }) {
  const { t } = useI18n();
  return (
    <>
      {reading.calibration?.status === "unmapped" ? (
        <span className="font-medium text-destructive">
          {t("workbench.fields.calibrationUnmapped")}
        </span>
      ) : (
        <span>
          {reading.value}
          {reading.unit ? " " + reading.unit : ""}
        </span>
      )}
      {reading.calibration && reading.rawValue !== undefined ? (
        <div className="text-muted-foreground">
          {t("workbench.fields.calibrationOrigin", {
            revision: reading.calibration.revision,
            raw: reading.rawValue,
          })}
        </div>
      ) : null}
      {reading.label ? <div>{reading.label}</div> : null}
      {reading.checksum ? (
        <div
          className={
            reading.checksum.valid ? undefined : "font-medium text-destructive"
          }
        >
          {reading.checksum.valid
            ? t("workbench.fields.checksumValid")
            : t("workbench.fields.checksumExpected", {
                hex: reading.checksum.expectedHex,
              })}
        </div>
      ) : null}
    </>
  );
}
