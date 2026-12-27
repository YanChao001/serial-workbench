import { useId, useLayoutEffect, useRef, useState } from "react";
import { Copy, LocateFixed, X } from "lucide-react";
import {
  guardActionEnter,
  guardControlActivation,
} from "@/commands/guard-action-enter";
import { Button } from "@/components/ui/button";
import { SingleTokenInput } from "./single-token-input";
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { WorkbenchIconButton } from "./workbench-icon-button";
import type { WorkbenchLabels } from "./labels";
import {
  STREAM_LOCATION_KINDS,
  streamLocationReference,
  type findStreamLocation,
  type NumberedStreamRow,
  type StreamLocationKind,
  type StreamBookmark,
} from "./stream-location";

export function StreamRecordNumbers({
  row,
  labels,
  onCopy,
}: {
  row: NumberedStreamRow | undefined;
  labels: WorkbenchLabels;
  onCopy: (reference: string) => void;
}) {
  if (!row) return null;
  const first = row.events[0];
  const firstPacket = row.packets[0];
  const lastPacket = row.packets.at(-1);
  return (
    <div className="workbench-stream-location">
      <span>
        {labels.locationLine} {row.line}
      </span>
      {firstPacket !== undefined && (
        <span>
          {labels.locationPacket} {firstPacket}
          {lastPacket !== undefined && lastPacket !== firstPacket
            ? "–" + lastPacket
            : ""}
        </span>
      )}
      {first && (
        <>
          <span>
            {labels.locationEvent} {first.locator[4]}
            {row.events.length > 1 ? " (+" + (row.events.length - 1) + ")" : ""}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={labels.locationCopy}
            title={
              labels.locationCopy +
              " · " +
              labels.locationEvent +
              " " +
              first.locator[4]
            }
            onKeyDown={guardControlActivation}
            onClick={() => onCopy(streamLocationReference(first.locator))}
          >
            <Copy aria-hidden="true" />
          </Button>
        </>
      )}
    </div>
  );
}

export function StreamLocationPopover({
  labels,
  showNumbers,
  frozen,
  onShowNumbers,
  onOpenChange,
  onLocate,
  onCopy,
  bookmarks,
  onRemoveBookmark,
}: {
  labels: WorkbenchLabels;
  showNumbers: boolean;
  frozen: boolean;
  onShowNumbers: (show: boolean) => void;
  onOpenChange: (open: boolean) => void;
  onLocate: (
    kind: StreamLocationKind,
    input: string,
  ) => ReturnType<typeof findStreamLocation>;
  onCopy: (reference: string) => void;
  bookmarks: readonly StreamBookmark[];
  onRemoveBookmark: (reference: string) => void;
}) {
  const [kind, setKind] = useState<StreamLocationKind>("reference");
  const [input, setInput] = useState("");
  const id = useId();
  const field = useRef<HTMLInputElement>(null);
  const feedback = useRef<HTMLDivElement>(null);
  const [selection, setSelection] = useState<{
    result: ReturnType<typeof findStreamLocation>;
    bookmark?: string;
  }>();
  const result = selection?.result;
  const bookmark = selection?.bookmark;
  const invalid = result?.kind === "invalid" && !bookmark;
  useLayoutEffect(() => {
    if (selection) feedback.current?.scrollIntoView?.({ block: "nearest" });
  }, [selection]);
  const choices = {
    reference: labels.locationReference,
    event: labels.locationEvent,
    packet: labels.locationPacket,
    line: labels.locationLine,
  };
  const event = result?.kind === "found" ? result.event : undefined;
  const details = result && (
    <div className="grid min-w-0 gap-1" ref={feedback}>
      <p
        role="status"
        id={id + "-status"}
        className={
          result.kind === "found"
            ? "wrap-anywhere text-xs tabular-nums"
            : "wrap-anywhere text-xs text-destructive"
        }
      >
        {result.kind === "found" ? (
          <>
            {labels.locationFound} {result.row.line}
            {event && " · " + labels.locationEvent + " " + event.locator[4]}
            {event?.locator[5] != null &&
              " · " + labels.offset + " " + event.locator[5]}
            {frozen && (
              <span className="block text-muted-foreground">
                {labels.locationFrozen}
              </span>
            )}
          </>
        ) : (
          {
            invalid: labels.locationInvalid,
            unavailable: labels.locationUnavailable,
            ambiguous: labels.locationAmbiguous,
          }[result.kind]
        )}
      </p>
      {event && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="justify-self-start"
          onClick={() => onCopy(streamLocationReference(event.locator))}
        >
          <Copy aria-hidden="true" />
          {labels.locationCopy}
        </Button>
      )}
    </div>
  );

  return (
    <Popover
      onOpenChange={(open) => {
        onOpenChange(open);
        setSelection(undefined);
      }}
    >
      <PopoverTrigger asChild>
        <WorkbenchIconButton label={labels.streamLocation}>
          <LocateFixed aria-hidden="true" />
        </WorkbenchIconButton>
      </PopoverTrigger>
      <PopoverContent
        aria-label={labels.streamLocation}
        className="workbench-display-options w-80 grid-cols-[minmax(0,1fr)]"
        onKeyDownCapture={guardControlActivation}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          field.current?.focus();
          field.current?.select();
        }}
        align="end"
      >
        <PopoverTitle>{labels.streamLocation}</PopoverTitle>
        <label className="flex items-center justify-between gap-2">
          {labels.locationShowNumbers}
          <Switch checked={showNumbers} onCheckedChange={onShowNumbers} />
        </label>
        <form
          className="grid min-w-0 gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (input.trim()) setSelection({ result: onLocate(kind, input) });
          }}
        >
          <label className="flex items-center justify-between gap-2">
            {labels.locationType}
            <Select
              value={kind}
              onValueChange={(value) => {
                const next = STREAM_LOCATION_KINDS.find(
                  (choice) => choice === value,
                );
                if (next) setKind(next);
                setInput("");
                setSelection(undefined);
              }}
            >
              <SelectTrigger aria-label={labels.locationType} size="sm">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {STREAM_LOCATION_KINDS.map((choice) => (
                  <SelectItem key={choice} value={choice}>
                    {choices[choice]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </label>
          <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] gap-2">
            <SingleTokenInput
              ref={field}
              onKeyDown={guardActionEnter}
              aria-invalid={invalid || undefined}
              aria-describedby={
                result && !bookmark ? id + "-status" : undefined
              }
              value={input}
              onValueChange={(nextText) => {
                setInput(nextText);
                setSelection(undefined);
              }}
              aria-label={choices[kind]}
              inputMode={kind === "reference" ? "text" : "numeric"}
              placeholder={choices[kind]}
            />
            <Button type="submit" disabled={!input.trim()}>
              {labels.locationJump}
            </Button>
          </div>
          {!bookmark && details}
        </form>
        {bookmarks.length > 0 && (
          <section
            className="grid min-w-0 gap-2 border-t pt-2"
            aria-label={labels.contextBookmarks}
          >
            <h3 className="text-sm font-medium">
              {labels.contextBookmarks} · {bookmarks.length}
            </h3>
            <ul className="grid max-h-44 gap-1 overflow-y-auto p-1 -m-1">
              {bookmarks.map(({ reference, event, time }, index) => (
                <li
                  key={reference}
                  className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-1"
                >
                  <Button
                    id={id + "-bookmark-" + index}
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-auto min-w-0 justify-start whitespace-normal py-1 aria-[current=location]:bg-accent aria-[current=location]:text-accent-foreground"
                    aria-current={
                      bookmark === reference && result?.kind === "found"
                        ? "location"
                        : undefined
                    }
                    onClick={() =>
                      setSelection({
                        bookmark: reference,
                        result: onLocate("reference", reference),
                      })
                    }
                  >
                    <span className="grid min-w-0 text-left wrap-anywhere">
                      <span>
                        {labels.locationEvent} {event}
                      </span>
                      <time
                        className="font-mono text-xs text-muted-foreground"
                        dateTime={time}
                      >
                        {time}
                      </time>
                    </span>
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    title={labels.contextRemoveBookmark}
                    aria-label={labels.contextRemoveBookmark}
                    aria-describedby={id + "-bookmark-" + index}
                    onClick={(event) => {
                      const row = event.currentTarget.closest("li");
                      const neighbor =
                        row?.nextElementSibling ?? row?.previousElementSibling;
                      (
                        neighbor?.querySelector("button") ?? field.current
                      )?.focus();
                      if (bookmark === reference) setSelection(undefined);
                      onRemoveBookmark(reference);
                    }}
                  >
                    <X aria-hidden="true" />
                  </Button>
                </li>
              ))}
            </ul>
            {bookmark && details}
          </section>
        )}
      </PopoverContent>
    </Popover>
  );
}
