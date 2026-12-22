import { useI18n } from "@/providers/i18n";

export function LicenseDigests({
  expected,
  actual,
}: {
  expected: string;
  actual?: string | null;
}) {
  const { t } = useI18n();
  return (
    <>
      <div>
        {t("licenses.expected")}{" "}
        <code className="select-all break-all">{expected}</code>
      </div>
      {actual && (
        <div>
          {t("licenses.actual")}{" "}
          <code className="select-all break-all">{actual}</code>
        </div>
      )}
    </>
  );
}
