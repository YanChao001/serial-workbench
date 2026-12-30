import { useId, useMemo, useRef, useState } from "react";
import { Binary } from "lucide-react";
import type { TextEncoding } from "@serial-workbench/contracts";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogCancel,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { SendDraftEditor } from "./send-draft-editor";
import { keepComposition, useDraftComposition } from "./use-draft-input";
import { CLIENT_DRAFT_MAX_BYTES } from "@/lib/client-settings";
import { useUnsavedWork } from "@/providers/unsaved-work";
import type { WorkbenchLabels } from "./labels";
import { convertMixedSendDraft } from "./mixed-send-draft";
import { SendEscapeError } from "./send-escapes";
import { WorkbenchIconButton } from "./workbench-icon-button";

export function MixedSendInput({
  draftComposing,
  readDraft,
  encoding,
  disabled,
  labels,
  onApply,
}: {
  draftComposing: boolean;
  readDraft: () => string;
  encoding: TextEncoding;
  disabled: boolean;
  labels: WorkbenchLabels;
  onApply: (hex: string) => void;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const editor = useDraftComposition();
  const { composing } = editor;
  const [source, setSource] = useState("");
  const [baseline, setBaseline] = useState("");
  const [draftChanged, setDraftChanged] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  useUnsavedWork({
    id,
    label: labels.mixedSendInput,
    dirty: open && source !== baseline,
    retainAfterUnmount: false,
    discard: () => {
      setSource(baseline);
      setOpen(false);
    },
  });
  const preview = useMemo(() => {
    if (!open || composing) return {};
    if (source.length > CLIENT_DRAFT_MAX_BYTES)
      return {
        message: labels.mixedSendSourceLimit.replace(
          "{max}",
          String(CLIENT_DRAFT_MAX_BYTES),
        ),
        selection: {
          // Keep a surrogate pair intact when the boundary lands in the middle.
          start:
            (source.codePointAt(CLIENT_DRAFT_MAX_BYTES - 1) ?? 0) > 0xffff
              ? CLIENT_DRAFT_MAX_BYTES - 1
              : CLIENT_DRAFT_MAX_BYTES,
          end: source.length,
        },
      };
    try {
      return { hex: convertMixedSendDraft(source, encoding) };
    } catch (error) {
      if (error instanceof SendEscapeError) {
        const message =
          error.kind === "limit"
            ? labels.escapedDraftTooLong
            : labels.mixedSendInvalidAt.replace(
                "{position}",
                String(Array.from(source.slice(0, error.start)).length + 1),
              );
        return { message, selection: error };
      }
      return { message: labels.unrepresentableEncoding };
    }
  }, [composing, encoding, labels, open, source]);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) {
          const draft = readDraft();
          setBaseline(draft);
          setSource(draft);
          setDraftChanged(false);
        }
        setOpen(next);
      }}
    >
      <DialogTrigger asChild>
        <WorkbenchIconButton
          label={labels.mixedSendInput}
          {...(draftComposing && keepComposition)}
          tooltip={draftComposing ? labels.finishComposition : undefined}
          disabled={disabled || draftComposing}
        >
          <Binary aria-hidden="true" />
        </WorkbenchIconButton>
      </DialogTrigger>
      <DialogContent onInteractOutside={(event) => event.preventDefault()}>
        <DialogHeader>
          <DialogTitle>{labels.mixedSendInput}</DialogTitle>
          <DialogDescription>{labels.mixedSendSyntax}</DialogDescription>
        </DialogHeader>
        <SendDraftEditor
          {...editor}
          ref={input}
          grammar="mixed"
          editLabels={{
            indent: labels.draftIndent,
            outdent: labels.draftOutdent,
            comment: labels.draftBlockComment,
            invalidComment: labels.draftCommentRange,
          }}
          aria-label={labels.mixedSendInput}
          aria-invalid={!!preview.message}
          aria-describedby={preview.message ? `${id}-error` : undefined}
          value={source}
          spellCheck={false}
          onValueChange={setSource}
        />
        <div>
          {composing && (
            <p role="status" className="text-sm text-muted-foreground">
              {labels.finishComposition}
            </p>
          )}
          {preview.hex && (
            <>
              <p id={id + "-preview"} className="text-sm">
                {labels.mixedSendPreview}
              </p>
              <p
                role="note"
                aria-labelledby={id + "-preview"}
                className="max-h-40 overflow-auto break-all font-mono text-sm"
              >
                {preview.hex}
              </p>
            </>
          )}
          {preview.message && (
            <div
              id={`${id}-error`}
              role="status"
              className="text-sm text-destructive"
            >
              {preview.selection ? (
                <Button
                  variant="link"
                  className="h-auto max-w-full whitespace-normal text-start text-destructive"
                  size="sm"
                  onClick={() => {
                    const selection = preview.selection;
                    if (!selection) return;
                    input.current?.focus();
                    input.current?.setSelectionRange(
                      selection.start,
                      selection.end,
                    );
                  }}
                >
                  {preview.message}
                </Button>
              ) : (
                preview.message
              )}
            </div>
          )}
        </div>
        {draftChanged && (
          <p role="status" className="text-sm">
            {labels.mixedSendDraftChanged}
          </p>
        )}
        <DialogFooter>
          <DialogCancel>{labels.cancel}</DialogCancel>
          <Button
            {...(composing && keepComposition)}
            disabled={disabled || !preview.hex || draftChanged}
            onClick={() => {
              if (disabled || !preview.hex) return;
              if (readDraft() !== baseline) {
                setDraftChanged(true);
                return;
              }
              onApply(preview.hex);
              setOpen(false);
            }}
          >
            {labels.mixedSendUseHex}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
