import {
  useEffect,
  useLayoutEffect,
  useId,
  useRef,
  useState,
  type RefObject,
} from "react";
import type { Target } from "@serial-workbench/contracts";
import { guardControlActivation } from "@/commands/guard-action-enter";
import { isInitialShortcutPress } from "@/commands/shortcuts";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { nativeErrorCode } from "@/lib/native-error";
import { trackOverflowTabStop } from "@/lib/overflow-tab-stop";
import type { HostContextValue } from "@/providers/host-context";
import { useSessionAnnotations } from "./use-session-annotations";
import { SessionIdentity } from "./session-identity";
import { AnnotationText } from "./log-diagnoses";
import { useI18n } from "@/providers/i18n";
import { useUnsavedWork } from "@/providers/unsaved-work";
import type { StreamBookmark } from "./stream-location";

export type AnnotationSource = {
  label: string;
  target: Target;
  instanceEpoch: string;
  read: HostContextValue["sessionAnnotations"];
  add?: HostContextValue["annotateSession"];
};

export function SessionAnnotationDialog({
  source: { label, target, read, add },
  anchor,
  onClose,
  onLocate,
  returnFocusRef,
}: {
  source: AnnotationSource;
  anchor: StreamBookmark;
  onClose: () => void;
  onLocate: (eventSeq: string) => boolean;
  returnFocusRef: RefObject<HTMLDivElement | null>;
}) {
  const { t } = useI18n();
  const id = useId();
  const input = useRef<HTMLTextAreaElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const [draft, setDraft] = useState("");
  const [discard, setDiscard] = useState(false);
  const {
    reading,
    refresh: reload,
    result,
    deny,
  } = useSessionAnnotations(read, target, "onOpen");
  const items = result?.items;
  const [saving, setSaving] = useState(false);
  const previous = useRef({ discard, saving });
  useLayoutEffect(() => {
    const prior = previous.current;
    previous.current = { discard, saving };
    if (discard) cancel.current?.focus();
    else if (
      prior.discard ||
      (prior.saving && !saving && document.activeElement === document.body)
    )
      input.current?.focus();
  }, [discard, saving]);
  const [actionIssue, setIssue] = useState<
    "annotationSaveFailed" | "annotationExpired" | "locationUnavailable"
  >();
  const issue = result?.issue ?? actionIssue;
  const [shared, setShared] = useState(false);
  const [reserveList, setReserveList] = useState(false);
  const dirty = !!draft.trim();
  const bytes = new TextEncoder().encode(draft).byteLength;
  const busy = reading || saving;
  const canShare =
    !busy &&
    dirty &&
    bytes <= 512 &&
    (!issue || issue === "locationUnavailable");
  const active = useRef(false);
  useUnsavedWork({
    id,
    label,
    dirty,
    discard: () => setDraft(""),
    retainAfterUnmount: false,
  });

  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);

  function refresh(afterShare = false) {
    if (reading) return;
    setReserveList(!!items?.length);
    setShared(afterShare);
    setIssue(undefined);
    reload();
  }
  function close() {
    if (saving) return;
    if (discard) setDiscard(false);
    else if (dirty) setDiscard(true);
    else onClose();
  }

  async function share() {
    if (!add || !canShare || discard) return;
    setSaving(true);
    setIssue(undefined);
    setShared(false);
    try {
      await add(target, anchor.event, draft);
      if (!active.current) return;
      setDraft("");
      refresh(true);
    } catch (error) {
      if (!active.current) return;
      const code = nativeErrorCode(error);
      if (code === "PERMISSION_DENIED") {
        deny();
        return;
      }
      setIssue(
        code === "CURSOR_EXPIRED"
          ? "annotationExpired"
          : "annotationSaveFailed",
      );
    } finally {
      if (active.current) setSaving(false);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent
        className="min-w-0 grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)_auto] gap-2 overflow-hidden sm:max-w-lg"
        onKeyDownCapture={guardControlActivation}
        onEscapeKeyDown={(event) => {
          if (!isInitialShortcutPress(event)) event.preventDefault();
        }}
        initialFocusRef={add ? input : undefined}
        returnFocusRef={returnFocusRef}
      >
        <DialogHeader
          ref={trackOverflowTabStop}
          className="max-h-[32dvh] overflow-y-auto"
        >
          <DialogTitle>{label}</DialogTitle>
          <SessionIdentity target={target} />
          <DialogDescription className="text-xs">
            {t("workbench.annotationHint")}
          </DialogDescription>
        </DialogHeader>
        <div
          ref={trackOverflowTabStop}
          className="app-scroll-dialog-body px-0.5 py-0.5"
        >
          <div className="grid min-w-0 gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-mono text-xs">
                {t("workbench.locationEvent")} {anchor.event}
              </span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={saving || discard}
                aria-disabled={reading || undefined}
                aria-busy={reading}
                className="aria-busy:cursor-wait aria-busy:opacity-100"
                onClick={() => refresh()}
              >
                {t("workbench.annotationRefresh")}
              </Button>
            </div>
            <div
              className={
                items?.length || (reading && reserveList)
                  ? "grid min-w-0 h-[min(11rem,28dvh)] grid-rows-[auto_minmax(0,1fr)] gap-1"
                  : "min-w-0"
              }
            >
              <div
                role="status"
                className="text-xs text-muted-foreground wrap-anywhere"
              >
                {!!items?.length && (
                  <span>
                    {t("workbench.annotationCount", { count: items.length })}{" "}
                    ·{" "}
                  </span>
                )}
                {shared && <span>{t("workbench.annotationShared")} </span>}
                {saving
                  ? t("workbench.annotationSharing")
                  : reading
                    ? t("common.loading")
                    : issue
                      ? t(`workbench.${issue}`)
                      : !items?.length
                        ? t("workbench.annotationEmpty")
                        : shared
                          ? null
                          : t(
                              dirty
                                ? "workbench.annotationFinishDraft"
                                : "workbench.annotationLocate",
                            )}
              </div>
              {items && items.length > 0 && (
                <ul
                  ref={trackOverflowTabStop}
                  className="grid min-w-0 content-start gap-1 overflow-y-auto"
                  aria-label={label}
                >
                  {items.map(({ actorId, eventSeq, text }, index) => (
                    <li key={index} className="min-w-0">
                      <Button
                        type="button"
                        variant="outline"
                        className="grid h-auto w-full min-w-0 grid-cols-[minmax(0,1fr)] justify-items-start gap-1 py-2 text-left whitespace-pre-wrap wrap-anywhere disabled:opacity-100"
                        aria-description={t(
                          dirty
                            ? "workbench.annotationFinishDraft"
                            : "workbench.annotationLocate",
                        )}
                        disabled={busy || dirty}
                        onClick={() => {
                          if (onLocate(eventSeq)) onClose();
                          else setIssue("locationUnavailable");
                        }}
                      >
                        <span className="min-w-0 text-muted-foreground font-mono text-xs">
                          {t("workbench.locationEvent")} {eventSeq} ·{" "}
                          <bdi>{actorId}</bdi>
                        </span>
                        <AnnotationText text={text} />
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            {add && (
              <label className="grid gap-1">
                <span className="flex justify-between gap-2">
                  {t("workbench.annotationText")}
                  <span
                    id={id}
                    className={
                      bytes > 512
                        ? "font-mono text-xs text-destructive"
                        : "font-mono text-xs text-muted-foreground"
                    }
                  >
                    {bytes}/512 B
                  </span>
                </span>
                <Textarea
                  ref={input}
                  rows={3}
                  value={draft}
                  aria-label={t("workbench.annotationText")}
                  aria-describedby={id}
                  aria-invalid={bytes > 512}
                  disabled={saving || discard}
                  onChange={(event) => {
                    setDraft(event.target.value);
                    setShared(false);
                  }}
                />
              </label>
            )}
          </div>
        </div>
        {discard ? (
          <DialogFooter className="flex-row flex-wrap justify-end items-center">
            <p role="alert" className="me-auto text-sm" id={`${id}-discard`}>
              {t("workbench.annotationUnsaved")}
            </p>
            <Button
              type="button"
              variant="outline"
              ref={cancel}
              aria-describedby={`${id}-discard`}
              onClick={() => setDiscard(false)}
            >
              {t("common.cancel")}
            </Button>
            <Button type="button" variant="destructive" onClick={onClose}>
              {t("workbench.annotationDiscard")}
            </Button>
          </DialogFooter>
        ) : (
          <DialogFooter className="flex-row flex-wrap justify-end">
            <Button
              type="button"
              variant="outline"
              disabled={saving}
              onClick={close}
            >
              {t("common.close")}
            </Button>
            {add && (
              <Button
                type="button"
                disabled={!canShare}
                onClick={() => void share()}
              >
                {t("workbench.annotationShare")}
              </Button>
            )}
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}
