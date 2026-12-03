import { useEffect, useState } from "react";
import {
  ContractValidationError,
  type ObjectRef,
} from "@serial-workbench/contracts";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { HostConnection } from "@/lib/host-client";
import { nativeErrorText } from "@/lib/native-error";
import { useI18n } from "@/providers/i18n";

export function LanRecordingsDialog({
  connection,
  returnFocus,
  onClose,
  onOpen,
  onReplay,
}: {
  connection: HostConnection;
  returnFocus: HTMLButtonElement | null;
  onClose: () => void;
  onOpen: (reference: ObjectRef) => void;
  onReplay?: (reference: ObjectRef) => void;
}) {
  const { t } = useI18n();
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<
    { references: ObjectRef[] } | { error: unknown }
  >();
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const hostId = connection.attachment.hostId;
    void connection.client
      .query(
        connection.buildQuery("lan.recordings", connection.hostTarget),
        signal,
      )
      .then((reply) => {
        if (
          reply.kind !== "lan_recordings" ||
          reply.value.recordings.some(
            (ref) =>
              ref.kind !== "capture" || !ref.revision || ref.hostId !== hostId,
          )
        )
          throw new ContractValidationError();
        if (!signal.aborted) setResult({ references: reply.value.recordings });
      })
      .catch((error: unknown) => {
        if (!signal.aborted) setResult({ error });
      });
    return () => controller.abort();
  }, [attempt, connection]);

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="max-h-[85dvh] overflow-y-auto"
        onCloseAutoFocus={(event) => {
          if (!returnFocus?.isConnected) return;
          event.preventDefault();
          returnFocus.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>{t("lanRecording.title")}</DialogTitle>
          <DialogDescription className="sr-only">
            {t("lanRecording.description")}
          </DialogDescription>
        </DialogHeader>
        {result === undefined ? (
          <p role="status">{t("lanRecording.loading")}</p>
        ) : "error" in result ? (
          <p role="alert" className="text-sm text-destructive">
            {nativeErrorText(result.error, t)}
          </p>
        ) : result.references.length === 0 ? (
          <p role="status">{t("lanRecording.empty")}</p>
        ) : (
          <ul className="grid gap-2">
            {result.references.map((reference, index) => {
              const description = `lan-recording-details-${index}`;
              return (
                <li
                  key={`${reference.id}:${reference.revision}`}
                  className="flex min-w-0 flex-wrap items-center justify-between gap-2 border-b py-2"
                >
                  <div
                    id={description}
                    className="text-sm"
                    title={reference.id}
                  >
                    <p>
                      {t("lanRecording.name", { id: reference.id.slice(-8) })}
                    </p>
                    <p className="text-muted-foreground">
                      {t("lanRecording.version", {
                        version: reference.revision ?? "",
                      })}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      aria-describedby={description}
                      onClick={() => onOpen(reference)}
                    >
                      {t("lanRecording.open")}
                    </Button>
                    {onReplay ? (
                      <Button
                        size="sm"
                        variant="outline"
                        aria-describedby={description}
                        onClick={() => onReplay(reference)}
                      >
                        {t("lanRecording.replay")}
                      </Button>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {result !== undefined ? (
          <Button
            size="sm"
            variant="ghost"
            className="justify-self-start"
            onClick={() => {
              setResult(undefined);
              setAttempt((value) => value + 1);
            }}
          >
            {t("lanAccess.retry")}
          </Button>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
