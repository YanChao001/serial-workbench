import { useRef, useState } from "react";
import { DownloadIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { isTauri, saveTextExport } from "@/lib/tauri";
import { useI18n } from "@/providers/i18n";

type Props = {
  label: string;
  name: string;
  getContent: () => string;
};

export function LicenseExportButton({ label, name, getContent }: Props) {
  const { t } = useI18n();
  const [notice, setNotice] = useState<
    | "licenses.saving"
    | "licenses.cancelled"
    | "licenses.download"
    | "licenses.saved"
    | "licenses.exportFailed"
    | null
  >(null);
  const saving = useRef(false);
  async function save() {
    if (saving.current) return;
    saving.current = true;
    setNotice("licenses.saving");
    try {
      const file = await saveTextExport(name, getContent());
      setNotice(
        !file
          ? "licenses.cancelled"
          : isTauri()
            ? "licenses.saved"
            : "licenses.download",
      );
    } catch {
      setNotice("licenses.exportFailed");
    } finally {
      saving.current = false;
    }
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        type="button"
        variant="outline"
        size="sm"
        aria-disabled={notice === "licenses.saving"}
        onClick={() => void save()}
      >
        <DownloadIcon aria-hidden />
        {label}
      </Button>
      <span aria-live="polite">{notice && t(notice)}</span>
    </div>
  );
}
