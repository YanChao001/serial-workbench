import { useEffect, useRef, useState, type RefObject } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { Translate } from "@/i18n/translate";
import { nativeErrorCode } from "@/lib/native-error";
import { chooseFileResource, type SelectedFileResource } from "@/lib/tauri";

export function formatFlashAddress(value: number, digits = 1) {
  return "0x" + value.toString(16).toUpperCase().padStart(digits, "0");
}

export function readFlashAddress(value: string) {
  return /^(?:0[xX][0-9a-fA-F]{1,8}|[0-9]{1,10})$/.test(value)
    ? Number(value)
    : Number.NaN;
}

export function useFirmwareFile(generation: string, hostId: string) {
  const open = useRef(false);
  const picker = useRef(false);
  const [file, setFile] = useState<SelectedFileResource>();
  const [pickError, setPickError] = useState<string>();
  const [picking, setPicking] = useState(false);

  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);

  async function pick() {
    if (picker.current) return;
    picker.current = true;
    setPicking(true);
    setPickError(undefined);
    try {
      const selected = await chooseFileResource("source", generation);
      if (open.current && selected && selected.reference.hostId === hostId)
        setFile(selected);
    } catch (error: unknown) {
      if (open.current) setPickError(nativeErrorCode(error) ?? "INTERNAL");
    } finally {
      picker.current = false;
      if (open.current) setPicking(false);
    }
  }

  return { file, picking, pickError, pick };
}

export function FirmwareFilePicker({
  t,
  file,
  picking,
  pickError,
  pick,
}: ReturnType<typeof useFirmwareFile> & { t: Translate }) {
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={picking}
        onClick={() => void pick()}
      >
        {t("workbench.firmware.file")}
      </Button>
      {file && <span className="min-w-0 wrap-anywhere">{file.name}</span>}
      {pickError && (
        <p role="alert">
          {t("workbench.firmware.fileFailed")} <code>{pickError}</code>
        </p>
      )}
    </div>
  );
}

export function FirmwareConfirmation({
  t,
  description,
  fileLabel,
  range,
  trigger,
  close,
  start,
}: {
  t: Translate;
  description: string;
  fileLabel: string;
  range: string;
  trigger: RefObject<HTMLButtonElement | null>;
  close: () => void;
  start: () => void;
}) {
  const cancelButton = useRef<HTMLButtonElement>(null);
  return (
    <Dialog
      open
      onOpenChange={(value) => {
        if (!value) close();
      }}
    >
      <DialogContent
        showCloseButton={false}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          cancelButton.current?.focus();
        }}
        onCloseAutoFocus={(event) => {
          if (trigger.current) {
            event.preventDefault();
            trigger.current.focus();
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>{t("workbench.firmware.review")}</DialogTitle>
          <DialogDescription className="wrap-anywhere">
            {description}
          </DialogDescription>
        </DialogHeader>
        <div className="grid min-w-0 gap-1 wrap-anywhere">
          <p>{fileLabel}</p>
          <p>
            <code>{range}</code>
          </p>
        </div>
        <DialogFooter>
          <DialogClose asChild>
            <Button ref={cancelButton} type="button" variant="outline">
              {t("workbench.cancel")}
            </Button>
          </DialogClose>
          <Button type="button" variant="destructive" onClick={start}>
            {t("workbench.firmware.start")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
