import { useLayoutEffect, useRef, useState, type Ref } from "react";
import type {
  DashboardPage,
  DashboardWidget,
  WorkspaceChartBinding,
} from "@serial-workbench/contracts";
import { guardActionEnter } from "@/commands/guard-action-enter";
import { matchesShortcut } from "@/commands/shortcuts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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
  const nameInput = useRef<HTMLInputElement>(null);
  const activePage = useRef<HTMLButtonElement>(null);
  const addPage = useRef<HTMLButtonElement>(null);
  const focusAfterEdit = useRef<"name" | "page" | undefined>(undefined);
  useLayoutEffect(() => {
    const target = focusAfterEdit.current;
    focusAfterEdit.current = undefined;
    if (target === "name") {
      nameInput.current?.focus();
      nameInput.current?.select();
    } else if (target === "page") {
      (activePage.current ?? addPage.current)?.focus();
    }
  }, [page]);
  function update(
    next: DashboardPage[],
    selected: number,
    focus?: "name" | "page",
  ) {
    if (disabled) return;
    const binding = { ...chart };
    if (next.length) binding.pages = next;
    else delete binding.pages;
    focusAfterEdit.current = focus;
    onChange(binding);
    setActive(Math.max(selected, 0));
  }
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
          onClick={() =>
            update(
              [
                ...pages,
                {
                  name: t("workbench.dashboardEditor.page", {
                    n: pages.length + 1,
                  }),
                  widgets: [],
                },
              ],
              pages.length,
              "name",
            )
          }
        >
          {t("workbench.dashboardEditor.addPage")}
        </Button>
      </div>
      {page && (
        <PageEditor
          key={JSON.stringify([index, pages.length, page.name])}
          nameRef={nameInput}
          page={page}
          fields={chart.fields}
          disabled={disabled}
          change={(value) =>
            update(
              pages.map((entry, i) => (i === index ? value : entry)),
              index,
              value.name !== page.name ? "page" : undefined,
            )
          }
          remove={() =>
            update(
              pages.filter((_, i) => index !== i),
              Math.min(index, pages.length - 2),
              "page",
            )
          }
        />
      )}
    </fieldset>
  );
}

function PageEditor({
  nameRef,
  page,
  fields,
  disabled,
  change,
  remove,
}: {
  nameRef: Ref<HTMLInputElement>;
  page: DashboardPage;
  fields: string[];
  disabled: boolean;
  change: (page: DashboardPage) => void;
  remove: () => void;
}) {
  const { t } = useI18n();
  const [name, setName] = useState(page.name);
  const validName = !!name.trim() && !/\p{Cc}/u.test(name);
  const canRename = validName && name.trim() !== page.name;
  function rename() {
    if (canRename) change({ ...page, name: name.trim() });
  }
  const [slot, setSlot] = useState<number>();
  const [field, setField] = useState(fields[0] ?? "");
  const [kind, setKind] = useState<DashboardWidget["kind"]>("value");
  const drag = useRef<{ pointer: number; widget: DashboardWidget } | null>(
    null,
  );
  const suppress = useRef(false);
  function destinationAt(x: number, y: number) {
    const hit = document.elementFromPoint(x, y);
    return hit
      ? slots.find((index) => buttons.current[index]?.contains(hit))
      : undefined;
  }
  function cancelDrag() {
    if (!drag.current) return;
    suppress.current = true;
    drag.current = null;
    setOver(undefined);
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
  const currentField = fields.includes(field) ? field : (fields[0] ?? "");
  const target =
    slot ?? slots.find((i) => !widgets.some((item) => item.slot === i));
  function choose(i: number, widget?: DashboardWidget) {
    setSlot(i);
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
  const nameLabel = t("workbench.dashboardEditor.name");
  const channelLabel = t("workbench.dashboardEditor.channel");
  const typeLabel = t("workbench.dashboardEditor.type");
  return (
    <>
      <div className="flex min-w-0 flex-wrap items-end gap-1">
        <label className="grid min-w-0 flex-1 basis-28 gap-1">
          {nameLabel}
          <Input
            ref={nameRef}
            value={name}
            onKeyDown={(event) => {
              if (
                !matchesShortcut(event.nativeEvent, {
                  key: "Enter",
                  allowInEditable: true,
                })
              )
                return;
              event.preventDefault();
              rename();
            }}
            maxLength={32}
            aria-invalid={!validName}
            onChange={(e) => setName(e.currentTarget.value)}
          />
        </label>
        <Button
          size="xs"
          variant="outline"
          type="button"
          disabled={!canRename}
          onKeyDown={guardActionEnter}
          onClick={rename}
        >
          {t("workbench.dashboardEditor.rename")}
        </Button>
        <Button
          size="xs"
          variant="outline"
          type="button"
          onKeyDown={guardActionEnter}
          onClick={remove}
        >
          {t("workbench.dashboardEditor.deletePage")}
        </Button>
      </div>
      {!validName && (
        <p role="alert">{t("workbench.dashboardEditor.invalidName")}</p>
      )}
      <p className="text-muted-foreground">
        {t("workbench.dashboardEditor.help")}
      </p>
      <div className="grid min-w-0 grid-cols-4 gap-1">
        {slots.map((i) => {
          const widget = widgets.find((item) => item.slot === i);
          const label = t("workbench.dashboardEditor.cell", { n: i + 1 });
          const detail = widget
            ? widget.field + " · " + kindLabel(widget.kind)
            : "";
          return (
            <Button
              key={i}
              type="button"
              ref={(el) => {
                buttons.current[i] = el;
              }}
              size="xs"
              variant={widget ? "secondary" : "outline"}
              aria-label={detail ? label + " · " + detail : label}
              aria-pressed={i === slot}
              title={detail || label}
              className="h-auto min-h-10 min-w-0 flex-col gap-0 overflow-hidden px-1 aria-pressed:ring-1 aria-pressed:ring-primary data-[drop=true]:bg-primary/25 data-[occupied=true]:cursor-grab data-[occupied=true]:touch-none"
              data-drop={over === i}
              data-occupied={!!widget}
              onClick={(event) => {
                if (!suppress.current || event.detail === 0) choose(i, widget);
              }}
              onKeyDown={(event) => {
                guardActionEnter(event);
                if (!widget || event.altKey || event.metaKey || event.ctrlKey)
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
                drag.current = { pointer: event.pointerId, widget };
                event.currentTarget.setPointerCapture(event.pointerId);
              }}
              onPointerMove={(event) => {
                if (drag.current?.pointer === event.pointerId)
                  setOver(destinationAt(event.clientX, event.clientY));
              }}
              onPointerUp={(event) => {
                const source = drag.current;
                if (source?.pointer !== event.pointerId) return;
                cancelDrag();
                const destination = destinationAt(event.clientX, event.clientY);
                suppress.current = destination !== i;
                if (destination !== undefined) move(source.widget, destination);
              }}
              onLostPointerCapture={cancelDrag}
              onPointerCancel={cancelDrag}
            >
              {widget ? (
                <>
                  <span className="w-full truncate font-mono">
                    {widget.field}
                  </span>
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
      <div className="grid min-w-0 grid-cols-2 gap-2">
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
          disabled={target === undefined || !currentField}
          onClick={() => {
            if (target === undefined) return;
            focusCell.current = target;
            const next = { field: currentField, kind, slot: target };
            change({
              ...page,
              widgets: selected
                ? widgets.map((item) => (item === selected ? next : item))
                : [...widgets, next],
            });
            setSlot(undefined);
          }}
        >
          {t(
            selected
              ? "workbench.dashboardEditor.apply"
              : "workbench.dashboardEditor.add",
          )}
        </Button>
        {selected && (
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
              setSlot(undefined);
            }}
          >
            {t("workbench.dashboardEditor.remove")}
          </Button>
        )}
      </div>
    </>
  );
}
