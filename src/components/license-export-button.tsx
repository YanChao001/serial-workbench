import { useLayoutEffect, useRef, useState } from "react";
import { guardActionEnter } from "@/commands/guard-action-enter";
import { DownloadIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { isTauri, saveTextExport } from "@/lib/tauri";
import { useI18n } from "@/providers/i18n";

type Props = {
  label: string;
  labelClassName?: string;
  name: string;
  getContent: (signal: AbortSignal) => string | Promise<string>;
};

export function LicenseExportButton({
  label,
  labelClassName,
  name,
  getContent,
}: Props) {
  const { t } = useI18n();
  const [notice, setNotice] = useState<
    | "licenses.saving"
    | "licenses.cancelled"
    | "licenses.download"
    | "licenses.saved"
    | "licenses.exportFailed"
    | null
  >(null);
  const saving = useRef<AbortController | null>(null);
  useLayoutEffect(
    () => () => {
      if (saving.current) {
        saving.current.abort();
        saving.current = null;
        setNotice(null);
      }
    },
    [],
  );
  async function save() {
    if (saving.current) return;
    const controller = new AbortController();
    saving.current = controller;
    setNotice("licenses.saving");
    try {
      const result = getContent(controller.signal);
      const content = typeof result === "string" ? result : await result;
      controller.signal.throwIfAborted();
      const file = await saveTextExport(name, content);
      if (controller.signal.aborted) return;
      setNotice(
        !file
          ? "licenses.cancelled"
          : isTauri()
            ? "licenses.saved"
            : "licenses.download",
      );
    } catch {
      if (!controller.signal.aborted) setNotice("licenses.exportFailed");
    } finally {
      if (saving.current === controller) saving.current = null;
    }
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        type="button"
        variant="outline"
        title={labelClassName ? label : undefined}
        size="sm"
        aria-disabled={notice === "licenses.saving"}
        aria-busy={notice === "licenses.saving"}
        onKeyDown={guardActionEnter}
        onClick={() => void save()}
      >
        <DownloadIcon aria-hidden />
        {labelClassName ? (
          <span className={labelClassName}>{label}</span>
        ) : (
          label
        )}
      </Button>
      <span aria-live="polite">{notice && t(notice)}</span>
    </div>
  );
}
