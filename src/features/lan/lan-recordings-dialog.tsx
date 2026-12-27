import { useEffect, useRef, useState } from "react";
import {
  ContractValidationError,
  type ObjectRef,
} from "@serial-workbench/contracts";
import { confirmationKeys } from "@/commands/confirmation-keys";
import { guardControlActivation } from "@/commands/guard-action-enter";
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
import { LanPeerIdentity } from "./lan-connection-fields";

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
  const title = useRef<HTMLHeadingElement>(null);
  const origin = useRef(returnFocus);
  const panel = useRef<HTMLDivElement>(null);
  const [reload, setReload] = useState<{ height: number | undefined }>();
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
  }, [reload, connection]);

  const loading = result === undefined;
  function refresh() {
    if (loading) return;
    // 刷新时立即移除可操作的旧版本，保持窗口高度，避免按钮在指针下跳动。
    setReload({ height: panel.current?.offsetHeight });
    setResult(undefined);
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        ref={panel}
        {...confirmationKeys(false, onClose)}
        onKeyDownCapture={guardControlActivation}
        initialFocusRef={title}
        returnFocusRef={origin}
        style={{ height: loading ? reload?.height : undefined }}
        className="max-h-[85dvh] grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(3rem,1fr)] overflow-y-auto sm:max-w-xl"
      >
        <DialogHeader className="gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2 pe-2">
            <DialogTitle
              ref={title}
              tabIndex={-1}
              className="rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {t("lanRecording.title")}
            </DialogTitle>
            <Button
              size="sm"
              variant="outline"
              aria-busy={loading}
              aria-disabled={loading || undefined}
              className="aria-busy:cursor-wait aria-busy:opacity-100"
              onClick={refresh}
            >
              {t("lanAccess.retry")}
            </Button>
          </div>
          <DialogDescription className="sr-only">
            {t("lanRecording.description")}
          </DialogDescription>
          <LanPeerIdentity
            hostId={connection.attachment.hostId}
            address={connection.lanRoute?.address}
          />
        </DialogHeader>
        <div className="min-h-0 min-w-0 overflow-y-auto border-t">
          {result === undefined ? (
            <p className="py-2 text-muted-foreground" role="status">
              {t("lanRecording.loading")}
            </p>
          ) : "error" in result ? (
            <p
              role="alert"
              className="py-2 text-sm text-destructive wrap-anywhere"
            >
              {nativeErrorText(result.error, t)}
            </p>
          ) : result.references.length === 0 ? (
            <p className="py-2 text-muted-foreground" role="status">
              {t("lanRecording.empty")}
            </p>
          ) : (
            <ul className="divide-y">
              {result.references.map((reference, index) => {
                const description = `lan-recording-details-${index}`;
                return (
                  <li
                    key={`${reference.id}:${reference.revision}`}
                    className="flex min-w-0 flex-wrap items-center justify-between gap-2 py-2"
                    onFocus={({ currentTarget, target }) => {
                      // 反向 Tab 时按钮可能已露出，名称仍在列表上方。鼠标点击不移动目标。
                      if (target.matches(":focus-visible"))
                        currentTarget.scrollIntoView({ block: "nearest" });
                    }}
                  >
                    <div
                      id={description}
                      className="min-w-0 flex-[1_1_14rem] text-sm break-all"
                    >
                      <p className="font-mono">
                        {t("lanRecording.name", { id: reference.id })}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {t("lanRecording.version", {
                          version: reference.revision ?? "",
                        })}
                      </p>
                    </div>
                    <div className="ms-auto flex flex-wrap gap-2">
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
        </div>
      </DialogContent>
    </Dialog>
  );
}
