import {
  useEffect,
  useLayoutEffect,
  useId,
  useRef,
  useState,
  type RefObject,
} from "react";
import type { SessionAnnotation, Target } from "@serial-workbench/contracts";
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
import type { HostContextValue } from "@/providers/host-context";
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
  const [items, setItems] = useState<SessionAnnotation[]>([]);
  const [reading, setReading] = useState(true);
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
  const [revision, setRevision] = useState(0);
  const [issue, setIssue] = useState<
    | "annotationDenied"
    | "annotationFailed"
    | "annotationSaveFailed"
    | "annotationExpired"
    | "locationUnavailable"
  >();
  const [shared, setShared] = useState(false);
  const dirty = !!draft.trim();
  const bytes = new TextEncoder().encode(draft).byteLength;
  const busy = reading || saving;
  const active = useRef(false);
  useUnsavedWork({
    id,
    label,
    dirty,
    discard: () => setDraft(""),
    retainAfterUnmount: false,
  });

  useEffect(() => {
    const controller = new AbortController();
    active.current = true;
    const { signal } = controller;
    void read(target, signal).then(
      (notes) => {
        if (signal.aborted) return;
        setItems(notes);
        setReading(false);
      },
      (error) => {
        if (signal.aborted) return;
        setItems([]);
        setReading(false);
        setIssue(
          nativeErrorCode(error) === "PERMISSION_DENIED"
            ? "annotationDenied"
            : "annotationFailed",
        );
      },
    );
    return () => {
      active.current = false;
      controller.abort();
    };
  }, [read, target, revision]);

  function refresh(afterShare = false) {
    setShared(afterShare);
    setReading(true);
    setIssue(undefined);
    setRevision((n) => n + 1);
  }
  function close() {
    if (saving) return;
    if (discard) setDiscard(false);
    else if (dirty) setDiscard(true);
    else onClose();
  }

  async function share() {
    if (!add || busy || !dirty || bytes > 512) return;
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
      if (code === "PERMISSION_DENIED") setItems([]);
      setIssue(
        code === "PERMISSION_DENIED"
          ? "annotationDenied"
          : code === "CURSOR_EXPIRED"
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
        className="min-w-0 sm:max-w-lg"
        onKeyDownCapture={guardControlActivation}
        onEscapeKeyDown={(event) => {
          if (!isInitialShortcutPress(event)) event.preventDefault();
        }}
        initialFocusRef={add ? input : undefined}
        returnFocusRef={returnFocusRef}
      >
        <DialogHeader>
          <DialogTitle>{label}</DialogTitle>
          <DialogDescription>{t("workbench.annotationHint")}</DialogDescription>
        </DialogHeader>
        <SessionIdentity target={target} />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-mono text-xs">
            {t("workbench.locationEvent")} {anchor.event}
          </span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy || discard}
            onClick={() => refresh()}
          >
            {t("workbench.annotationRefresh")}
          </Button>
        </div>
        {items.length > 0 && (
          <ul
            className="grid min-w-0 max-h-[min(14rem,30dvh)] gap-1 overflow-y-auto"
            aria-label={label}
          >
            {items.map(({ actorId, eventSeq, text }, index) => (
              <li key={index} className="min-w-0">
                <Button
                  type="button"
                  variant="outline"
                  className="grid h-auto w-full min-w-0 justify-items-start gap-1 py-2 text-left whitespace-pre-wrap wrap-anywhere"
                  disabled={busy || dirty}
                  onClick={() => {
                    if (onLocate(eventSeq)) onClose();
                    else setIssue("locationUnavailable");
                  }}
                >
                  <span className="text-muted-foreground font-mono text-xs">
                    {t("workbench.locationEvent")} {eventSeq} ·{" "}
                    <bdi>{actorId}</bdi>
                  </span>
                  <AnnotationText text={text} />
                </Button>
              </li>
            ))}
          </ul>
        )}
        <div
          role="status"
          className="text-xs text-muted-foreground empty:hidden"
        >
          {saving
            ? t("workbench.annotationSharing")
            : reading
              ? t("common.loading")
              : issue
                ? t(`workbench.${issue}`)
                : shared
                  ? t("workbench.annotationShared")
                  : !items.length
                    ? t("workbench.annotationEmpty")
                    : null}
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
        {discard ? (
          <>
            <p role="alert" id={`${id}-discard`}>
              {t("workbench.annotationUnsaved")}
            </p>
            <DialogFooter>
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
          </>
        ) : (
          <DialogFooter>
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
                disabled={
                  busy ||
                  !dirty ||
                  bytes > 512 ||
                  (issue !== undefined && issue !== "locationUnavailable")
                }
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
