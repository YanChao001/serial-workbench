import {
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject,
} from "react";
import { Check } from "lucide-react";
import { confirmationKeys } from "@/commands/confirmation-keys";
import { guardActionEnter } from "@/commands/guard-action-enter";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogCancel,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import {
  CLIENT_DRAFT_MAX_COUNT,
  clientDraftIssue,
} from "@/lib/client-settings";
import { useI18n } from "@/providers/i18n";
import type { DraftStore } from "./draft-store";
import type { SendPanelProps } from "./send-panel";
import { WorkbenchDialog } from "./workbench-dialog";

type ReviewProps = {
  drafts: DraftStore;
  draftKey: string;
  labels: SendPanelProps["labels"];
};

export function DraftReview({
  issue,
  descriptionId,
  returnFocus,
  ...props
}: ReviewProps & {
  issue?: string;
  descriptionId: string;
  returnFocus: RefObject<HTMLTextAreaElement | null>;
}) {
  const { drafts, labels } = props;
  const [open, setOpen] = useState<boolean>();
  const capacity = useSyncExternalStore(
    drafts.subscribe,
    drafts.capacityFailure,
    drafts.capacityFailure,
  );
  const message = issue ?? (capacity ? labels.draftSaveCapacity : undefined);
  if (!message && open === undefined) return null;
  return (
    <>
      {message && (
        <div className="flex flex-wrap items-center gap-x-2 px-1 pb-1 text-xs">
          <p id={descriptionId} role="status">
            {message}
          </p>
          <Button
            variant="outline"
            size="sm"
            onKeyDown={guardActionEnter}
            onClick={() => setOpen(true)}
          >
            {labels.draftReview}
          </Button>
        </div>
      )}
      <WorkbenchDialog
        open={!!open}
        scopeKey="draft-review"
        title={labels.draftReview}
        closeLabel={labels.closeView}
        returnFocus={returnFocus}
        onRequestClose={() => setOpen(false)}
      >
        {open && <ReviewEditor {...props} />}
      </WorkbenchDialog>
    </>
  );
}

// 按打开时的顺序排列。输入时不移动选中行，也不向活动视图装载其他草稿。
function orderedKeys(drafts: DraftStore) {
  const encoder = new TextEncoder();
  return Object.entries(drafts.snapshot())
    .map(([key, text]) => ({
      key,
      invalid: !!clientDraftIssue(text),
      size: encoder.encode(text).length,
    }))
    .sort((a, b) => Number(b.invalid) - Number(a.invalid) || b.size - a.size)
    .map((entry) => entry.key);
}

function ReviewEditor({ drafts, draftKey, labels }: ReviewProps) {
  const { t } = useI18n();
  const id = useId();
  const cancel = useRef<HTMLButtonElement>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const current = useSyncExternalStore(
    drafts.subscribe,
    drafts.snapshot,
    drafts.snapshot,
  );
  const [order] = useState(() => orderedKeys(drafts));
  const [selected, select] = useState(order[0]);
  const [removing, setRemoving] = useState<typeof current>();
  const keys = order.filter((key) => Object.hasOwn(current, key));
  const key =
    selected !== undefined && Object.hasOwn(current, selected)
      ? selected
      : keys[0];
  if (key === undefined)
    return <p role="status">{t("workbench.draftReviewEmpty")}</p>;
  const text = current[key]!;
  const reason = clientDraftIssue(text);
  const index = keys.indexOf(key);
  const entryName = (entry: string) =>
    entry === draftKey ? t("workbench.draftReviewActive") : drafts.name(entry);
  const remove = () => {
    if (!removing || removing !== drafts.snapshot()) return;
    const next = { ...removing };
    delete next[key];
    drafts.update(next);
    select(keys[index + 1] ?? keys[index - 1]);
    setRemoving(undefined);
  };
  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      <p className="text-xs text-muted-foreground">
        {t("workbench.draftReviewHelp")}
      </p>
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 @sm:grid-cols-[minmax(9rem,34%)_minmax(0,1fr)]">
        <div className="flex min-h-0 min-w-0 flex-col gap-1">
          <strong className="text-sm">
            {t("workbench.draftReviewCount", {
              count: keys.length,
              max: CLIENT_DRAFT_MAX_COUNT,
            })}
          </strong>
          <div className="min-h-20 overflow-auto rounded-md border p-1">
            {keys.map((entry, i) => (
              <Button
                type="button"
                key={entry}
                variant={entry === key ? "secondary" : "ghost"}
                aria-pressed={entry === key}
                tabIndex={entry === key ? 0 : -1}
                className="h-auto w-full justify-start gap-1 px-2 py-1 text-left text-xs"
                onKeyDown={(event) => {
                  const direction =
                    event.key === "ArrowDown"
                      ? 1
                      : event.key === "ArrowUp"
                        ? -1
                        : 0;
                  if (
                    event.altKey ||
                    event.ctrlKey ||
                    event.metaKey ||
                    event.shiftKey ||
                    (!direction && event.key !== "Home" && event.key !== "End")
                  )
                    return;
                  event.preventDefault();
                  const target =
                    event.key === "Home"
                      ? 0
                      : event.key === "End"
                        ? keys.length - 1
                        : i + direction;
                  if (keys[target] === undefined) return;
                  select(keys[target]);
                  const row =
                    event.currentTarget.parentElement?.children[target];
                  if (row instanceof HTMLElement) row.focus();
                }}
                onClick={() => select(entry)}
              >
                <span className="grid min-w-0 flex-1">
                  <span
                    className="truncate font-medium"
                    title={entryName(entry)}
                  >
                    #{i + 1} {entryName(entry)}
                  </span>
                  <span className="truncate font-mono font-normal text-muted-foreground">
                    {current[entry]!.slice(0, 80) || "—"}
                  </span>
                </span>
                {entry === key && <Check aria-hidden="true" />}
              </Button>
            ))}
          </div>
        </div>
        <div className="flex min-h-0 min-w-0 flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-1 text-sm font-medium">
            <label htmlFor={id}>{t("workbench.draftReviewText")}</label>
            <span className="text-xs tabular-nums text-muted-foreground">
              #{index + 1} · {new TextEncoder().encode(text).length} B
            </span>
          </div>
          {entryName(key) && (
            <p
              className="line-clamp-2 text-xs wrap-anywhere text-muted-foreground"
              title={entryName(key)}
            >
              {entryName(key)}
            </p>
          )}
          <Textarea
            key={key}
            id={id}
            ref={editor}
            data-workbench-initial-focus=""
            className="min-h-24 flex-1 resize-none font-mono"
            spellCheck={false}
            value={text}
            aria-invalid={!!reason}
            aria-describedby={reason ? id + "-reason" : undefined}
            onChange={(event) => {
              if (drafts.snapshot() === current)
                drafts.change(key, event.target.value);
            }}
          />
          {reason && (
            <p
              id={id + "-reason"}
              role="status"
              className="text-xs text-destructive"
            >
              {labels[reason]}
            </p>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              variant="outline"
              className="text-destructive"
              onKeyDown={guardActionEnter}
              onClick={() => setRemoving(current)}
            >
              {t("workbench.draftReviewRemove")}
            </Button>
          </div>
        </div>
      </div>
      <Dialog
        open={!!removing && removing === current}
        onOpenChange={(value) => {
          if (!value) setRemoving(undefined);
        }}
      >
        <DialogContent
          showCloseButton={false}
          initialFocusRef={cancel}
          returnFocusRef={editor}
          {...confirmationKeys(false, () => setRemoving(undefined))}
        >
          <DialogHeader>
            <DialogTitle>{t("workbench.draftReviewRemove")}</DialogTitle>
            <DialogDescription>
              {t("workbench.draftReviewConfirm", { number: index + 1 })}
            </DialogDescription>
          </DialogHeader>
          {entryName(key) && (
            <p className="text-xs wrap-anywhere">{entryName(key)}</p>
          )}
          <code className="line-clamp-3 wrap-anywhere">
            {text.slice(0, 160) || "—"}
          </code>
          <DialogFooter>
            <DialogCancel ref={cancel}>{t("common.cancel")}</DialogCancel>
            <Button variant="destructive" onClick={remove}>
              {t("common.delete")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
