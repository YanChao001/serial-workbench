import { useLayoutEffect, useRef, useState } from "react";
import type {
  DashboardPage,
  DashboardWidget,
  WorkspaceChartBinding,
} from "@serial-workbench/contracts";
import { guardActionEnter, guardDragKey } from "@/commands/guard-action-enter";
import { ChartConfirmation, ChartEditDialog } from "./chart-edit-dialog";
import { Button } from "@/components/ui/button";

import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";
import { useI18n } from "@/providers/i18n";

const slots = Array.from({ length: 16 }, (_, index) => index);
function neighbor(slot: number, key: string) {
  switch (key) {
    case "ArrowUp":
      return slot >= 4 ? slot - 4 : slot;
    case "ArrowDown":
      return slot < 12 ? slot + 4 : slot;
    case "ArrowLeft":
      return slot % 4 ? slot - 1 : slot;
    case "ArrowRight":
      return slot % 4 === 3 ? slot : slot + 1;
  }
}

export function DashboardEditor({
  chart,
  disabled,
  onChange,
}: {
  chart: WorkspaceChartBinding;
  disabled: boolean;
  onChange: (chart: WorkspaceChartBinding) => void;
}) {
  const { t } = useI18n();
  const pages = chart.pages ?? [];
  const [active, setActive] = useState(0);
  const index = Math.min(active, pages.length - 1);
  const page = pages[index];
  const activePage = useRef<HTMLButtonElement>(null);
  const addPage = useRef<HTMLButtonElement>(null);
  const [action, setAction] = useState<"add" | "rename" | "delete">();
  function update(next: DashboardPage[], selected: number) {
    if (disabled) return;
    const binding = { ...chart };
    if (next.length) binding.pages = next;
    else delete binding.pages;
    onChange(binding);
    setActive(Math.max(selected, 0));
  }
  function remove() {
    update(
      pages.filter((_, i) => index !== i),
      Math.min(index, pages.length - 2),
    );
  }
  const adding = action === "add";
  const pageAction = t(
    adding
      ? "workbench.dashboardEditor.addPage"
      : "workbench.dashboardEditor.rename",
  );
  const deletePage = t("workbench.dashboardEditor.deletePage");
  const close = () => setAction(undefined);
  return (
    <fieldset className="grid min-w-0 gap-2" disabled={disabled}>
      <legend className="mb-1">{t("workbench.dashboardEditor.pages")}</legend>
      <div className="flex min-w-0 flex-wrap gap-1">
        {pages.map((entry, i) => (
          <Button
            key={i}
            ref={index === i ? activePage : undefined}
            type="button"
            size="xs"
            variant={index === i ? "secondary" : "outline"}
            aria-pressed={index === i}
            className="min-w-0 max-w-full"
            onClick={() => setActive(i)}
          >
            <span className="truncate">
              {i + 1} · {entry.name}
            </span>
          </Button>
        ))}
        <Button
          type="button"
          size="xs"
          variant="outline"
          ref={addPage}
          onKeyDown={guardActionEnter}
          disabled={disabled || pages.length >= 8}
          onClick={() => setAction("add")}
        >
          {t("workbench.dashboardEditor.addPage")}
        </Button>
        {page && (
          <>
            <Button
              size="xs"
              type="button"
              variant="ghost"
              onClick={() => setAction("rename")}
            >
              {t("workbench.dashboardEditor.rename")}
            </Button>
            <Button
              size="xs"
              type="button"
              variant="ghost"
              onClick={() => setAction("delete")}
            >
              {deletePage}
            </Button>
          </>
        )}
      </div>
      {(adding || action === "rename") && (
        <ChartEditDialog
          title={pageAction}
          description={t("workbench.dashboardEditor.nameHint")}
          action={pageAction}
          initial={
            adding
              ? t("workbench.dashboardEditor.page", { n: pages.length + 1 })
              : (page?.name ?? "")
          }
          label={t("workbench.dashboardEditor.name")}
          chart={chart}
          disabled={disabled}
          close={close}
          afterApply={activePage}
          prepare={(value) => {
            if (!value.trim() || value.length > 32 || /\p{Cc}/u.test(value))
              return t("workbench.dashboardEditor.invalidName");
            return () => {
              const name = value.trim();
              if (adding)
                update([...pages, { name, widgets: [] }], pages.length);
              else
                update(
                  pages.map((entry, i) =>
                    index === i ? { ...entry, name } : entry,
                  ),
                  index,
                );
            };
          }}
        />
      )}
      {action === "delete" && page && (
        <ChartConfirmation
          chart={chart}
          title={deletePage}
          description={t("workbench.dashboardEditor.deleteBody", {
            name: index + 1 + " · " + page.name,
            count: page.widgets.length,
          })}
          disabled={disabled}
          action={deletePage}
          close={close}
          apply={remove}
          afterApply={pages.length > 1 ? activePage : addPage}
        />
      )}
      {page && (
        <PageEditor
          key={JSON.stringify([index, pages.length, page.name])}
          page={page}
          fields={chart.fields}
          disabled={disabled}
          change={(value) =>
            update(
              pages.map((entry, i) => (i === index ? value : entry)),
              index,
            )
          }
        />
      )}
    </fieldset>
  );
}

function PageEditor({
  page,
  fields,
  disabled,
  change,
}: {
  page: DashboardPage;
  fields: string[];
  disabled: boolean;
  change: (page: DashboardPage) => void;
}) {
  const { t } = useI18n();
  const [selection, setSelection] = useState<{
    slot: number;
    field?: string;
    kind?: DashboardWidget["kind"];
  }>();
  const slot = selection?.slot;
  const [field, setField] = useState(fields[0] ?? "");
  const [kind, setKind] = useState<DashboardWidget["kind"]>("value");
  const drag = useRef<{
    pointer: number;
    widget: DashboardWidget;
    button: HTMLButtonElement;
  } | null>(null);
  const suppress = useRef(false);
  function destinationAt(x: number, y: number) {
    const hit = document.elementFromPoint(x, y);
    return hit
      ? slots.find((index) => buttons.current[index]?.contains(hit))
      : undefined;
  }
  function cancelDrag() {
    const source = drag.current;
    if (!source) return;
    suppress.current = true;
    drag.current = null;
    if (source.button.hasPointerCapture(source.pointer))
      source.button.releasePointerCapture(source.pointer);
    setOver(undefined);
  }
  function cancelPointer(event: React.PointerEvent<HTMLButtonElement>) {
    if (event.pointerId === drag.current?.pointer) cancelDrag();
  }
  const [over, setOver] = useState<number>();
  useLayoutEffect(() => {
    function escape(event: KeyboardEvent) {
      if (!drag.current || event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      cancelDrag();
    }
    window.addEventListener("keydown", escape, true);
    window.addEventListener("blur", cancelDrag);
    return () => {
      window.removeEventListener("keydown", escape, true);
      window.removeEventListener("blur", cancelDrag);
      cancelDrag();
    };
  }, [page, disabled]);
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const { widgets } = page;
  const focusCell = useRef<number | undefined>(undefined);
  useLayoutEffect(() => {
    const cell = focusCell.current;
    focusCell.current = undefined;
    if (cell !== undefined) buttons.current[cell]?.focus();
  }, [widgets]);
  const selected = widgets.find((item) => item.slot === slot);
  const changed =
    selection !== undefined &&
    (selected?.field !== selection.field || selected?.kind !== selection.kind);
  const currentField = fields.includes(field) ? field : (fields[0] ?? "");
  const target =
    slot ?? slots.find((i) => !widgets.some((item) => item.slot === i));
  function choose(i: number, widget?: DashboardWidget) {
    setSelection({ slot: i, field: widget?.field, kind: widget?.kind });
    if (widget) {
      setField(widget.field);
      setKind(widget.kind);
    }
  }
  function move(source: DashboardWidget, destination: number) {
    if (disabled || !widgets.includes(source) || destination === source.slot)
      return;
    change({
      ...page,
      widgets: widgets.map((item) =>
        item === source
          ? { ...item, slot: destination }
          : item.slot === destination
            ? { ...item, slot: source.slot }
            : item,
      ),
    });
    choose(destination, source);
    buttons.current[destination]?.focus();
  }
  const kindLabel = (value: DashboardWidget["kind"]) =>
    t(`workbench.dashboardEditor.${value}`);

  const channelLabel = t("workbench.dashboardEditor.channel");
  const typeLabel = t("workbench.dashboardEditor.type");
  return (
    <div className="@container/dashboard">
      <div className="grid min-w-0 gap-2 @min-[34rem]/dashboard:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <div className="grid min-w-0 grid-cols-4 gap-1">
          {slots.map((i) => {
            const widget = widgets.find((item) => item.slot === i);
            const label = t("workbench.dashboardEditor.cell", { n: i + 1 });
            const accessible = widget
              ? [label, widget.field, kindLabel(widget.kind)].join(" ")
              : label;
            return (
              <Button
                key={i}
                type="button"
                ref={(el) => {
                  buttons.current[i] = el;
                }}
                size="xs"
                variant={widget ? "secondary" : "outline"}
                aria-label={widget ? undefined : label}
                aria-pressed={i === target}
                title={accessible}
                className="workbench-dashboard-cell relative h-auto min-h-10 min-w-0 flex-col gap-0 overflow-hidden px-1 aria-pressed:bg-primary/10 data-[drop=true]:bg-primary/25 data-[occupied=true]:cursor-grab data-[occupied=true]:touch-none"
                data-drop={over === i}
                data-occupied={!!widget}
                onClick={(event) => {
                  if (
                    !drag.current &&
                    (!suppress.current || event.detail === 0)
                  )
                    choose(i, widget);
                }}
                onKeyDown={(event) => {
                  if (
                    drag.current &&
                    guardDragKey(event, neighbor(i, event.key) !== undefined)
                  )
                    return;
                  guardActionEnter(event);
                  if (
                    !widget ||
                    event.altKey ||
                    event.metaKey ||
                    event.ctrlKey ||
                    event.shiftKey ||
                    event.nativeEvent.isComposing ||
                    event.nativeEvent.keyCode === 229
                  )
                    return;
                  const destination = neighbor(i, event.key);
                  if (destination === undefined) return;
                  event.preventDefault();
                  move(widget, destination);
                }}
                onPointerDown={(event) => {
                  if (drag.current) return;
                  suppress.current = false;
                  if (
                    !widget ||
                    disabled ||
                    !event.isPrimary ||
                    event.button !== 0
                  )
                    return;
                  const button = event.currentTarget;
                  button.focus({ preventScroll: true });
                  button.setPointerCapture(event.pointerId);
                  drag.current = { pointer: event.pointerId, widget, button };
                }}
                onPointerMove={(event) => {
                  if (drag.current?.pointer === event.pointerId)
                    setOver(destinationAt(event.clientX, event.clientY));
                }}
                onPointerUp={(event) => {
                  const source = drag.current;
                  if (source?.pointer !== event.pointerId) return;
                  cancelDrag();
                  const destination = destinationAt(
                    event.clientX,
                    event.clientY,
                  );
                  suppress.current = destination !== i;
                  if (destination !== undefined)
                    move(source.widget, destination);
                }}
                onBlur={cancelDrag}
                onLostPointerCapture={cancelPointer}
                onPointerCancel={cancelPointer}
              >
                {widget ? (
                  <>
                    <span className="sr-only">{label}</span>{" "}
                    <span className="w-full truncate font-mono">
                      {widget.field}
                    </span>{" "}
                    <span className="w-full truncate text-muted-foreground">
                      {kindLabel(widget.kind)}
                    </span>
                  </>
                ) : (
                  <span className="text-muted-foreground">{i + 1}</span>
                )}
              </Button>
            );
          })}
        </div>
        <div className="grid min-w-0 content-start gap-2">
          <p className="text-muted-foreground">
            {t("workbench.dashboardEditor.help")}
          </p>
          <div
            className="flex flex-wrap items-baseline gap-1.5 font-medium wrap-anywhere"
            aria-live="polite"
          >
            {changed
              ? t("workbench.dashboardEditor.changed")
              : target === undefined
                ? t("workbench.dashboardEditor.full")
                : t("workbench.dashboardEditor.cell", { n: target + 1 })}
            {!changed &&
              selected &&
              " · " + selected.field + " · " + kindLabel(selected.kind)}
          </div>
          <div className="grid min-w-0 grid-cols-2 gap-2 @min-[34rem]/dashboard:grid-cols-1">
            <div className="grid min-w-0 gap-1">
              {channelLabel}
              <Select
                value={currentField}
                onValueChange={setField}
                disabled={disabled}
              >
                <SelectTrigger size="sm" aria-label={channelLabel}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {fields.map((id) => (
                    <SelectItem key={id} value={id}>
                      {id}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid min-w-0 gap-1">
              {typeLabel}
              <Select
                value={kind}
                onValueChange={(value) => {
                  if (value === "value" || value === "trend") setKind(value);
                }}
                disabled={disabled}
              >
                <SelectTrigger size="sm" aria-label={typeLabel}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(["value", "trend"] as const).map((id) => (
                    <SelectItem key={id} value={id}>
                      {kindLabel(id)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="flex flex-wrap gap-1">
            <Button
              type="button"
              variant="outline"
              size="xs"
              onKeyDown={guardActionEnter}
              disabled={
                changed ||
                target === undefined ||
                !currentField ||
                (selected?.field === currentField && selected.kind === kind)
              }
              onClick={() => {
                if (changed || target === undefined) return;
                focusCell.current = target;
                const next = { field: currentField, kind, slot: target };
                change({
                  ...page,
                  widgets: selected
                    ? widgets.map((item) => (item === selected ? next : item))
                    : [...widgets, next],
                });
                setSelection(undefined);
              }}
            >
              {t(
                selected
                  ? "workbench.dashboardEditor.apply"
                  : "workbench.dashboardEditor.add",
              )}
            </Button>
            {selected && !changed && (
              <Button
                type="button"
                variant="outline"
                size="xs"
                onKeyDown={guardActionEnter}
                onClick={() => {
                  focusCell.current = selected.slot;
                  change({
                    ...page,
                    widgets: widgets.filter((item) => item !== selected),
                  });
                  setSelection(undefined);
                }}
              >
                {t("workbench.dashboardEditor.remove")}
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
