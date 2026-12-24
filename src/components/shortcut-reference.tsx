import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { shortcutAvailable, type AppCommand } from "@/commands/types";
import {
  CONTEXT_MENU_SHORTCUT,
  MIXED_COMMENT_SHORTCUT,
  isEditingShortcut,
  formatShortcut,
  isInitialShortcutPress,
  sameShortcut,
  shortcutFromEvent,
  shortcutSearch,
  SEND_EDITOR_SHORTCUT,
  type Shortcut,
} from "@/commands/shortcuts";
import type { ShortcutBinding } from "@/lib/generated/bindings";
import { notifyMessage } from "@/lib/notifications";
import { nativeErrorCode } from "@/lib/native-error";
import type { CommandsContextValue } from "@/providers/commands-context";
import { useI18n, type DictKey } from "@/providers/i18n";

export default function ShortcutReference({
  context,
}: {
  context: Pick<
    CommandsContextValue,
    "commands" | "changeShortcut" | "globalSend" | "setPaletteOpen"
  >;
}) {
  const { commands, changeShortcut, globalSend } = context;
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<string>();
  const trigger = useRef<HTMLButtonElement | null>(null);
  const available = commands.filter(shortcutAvailable);
  const selected = available.find((command) => command.id === editing);
  const defaultShortcut = selected?.defaultShortcut;
  const editingGlobalSend = editing === "global-send" && globalSend;
  function finishEditing() {
    setEditing(undefined);
  }
  // 等编辑器卸载、原按钮恢复可用后再归还焦点。用户已移到其他控件时保持原位。
  useLayoutEffect(() => {
    const search = searchRef.current;
    const button = trigger.current;
    if (editing || globalSend?.pending || !search || !button) return;
    trigger.current = null;
    const { activeElement, body } = search.ownerDocument;
    if (
      activeElement === body ||
      activeElement === search.closest('[role="dialog"]')
    )
      (button.isConnected ? button : search).focus();
  }, [editing, globalSend?.pending]);
  const bindings = available.flatMap((command) =>
    (command.shortcuts ?? (command.rebindable ? [undefined] : [])).map(
      (shortcut) => ({
        id: command.id,
        label: command.label ?? t(command.labelKey),
        key: shortcut ? formatShortcut(shortcut) : "",
        editable: !!command.rebindable && !!changeShortcut,
      }),
    ),
  );
  const ownersByKey = new Map<string, Set<string>>();
  for (const binding of bindings) {
    if (!binding.key) continue;
    const key = binding.key.toLowerCase();
    const owners = ownersByKey.get(key) ?? new Set<string>();
    owners.add(binding.id);
    ownersByKey.set(key, owners);
  }
  function navigate(
    event: React.KeyboardEvent<HTMLInputElement | HTMLUListElement>,
  ) {
    if (
      event.defaultPrevented ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      !isInitialShortcutPress(event.nativeEvent) ||
      !["ArrowDown", "ArrowUp", "Enter"].includes(event.key)
    )
      return;
    const search = searchRef.current;
    const list = listRef.current;
    if (!search || !list || search.ownerDocument.activeElement !== event.target)
      return;
    const buttons = Array.from(
      list.querySelectorAll<HTMLButtonElement>("button:enabled"),
    );
    if (!buttons.length) return;
    const atSearch = event.target === search;
    if (event.key === "Enter") {
      if (!atSearch || editing || matches.length !== 1 || buttons.length !== 1)
        return;
      event.preventDefault();
      event.stopPropagation();
      buttons[0]?.click();
      return;
    }
    const step = event.key === "ArrowDown" ? 1 : -1;
    const index = atSearch
      ? step === 1
        ? -1
        : buttons.length
      : buttons.findIndex((button) => button === event.target);
    if (!atSearch && index < 0) return;
    event.preventDefault();
    event.stopPropagation();
    (buttons[index + step] ?? search).focus();
  }
  const rows = [
    ...bindings.map((binding) => ({
      ...binding,
      key: binding.key || t("commands.shortcutUnassigned"),
      note:
        (ownersByKey.get(binding.key.toLowerCase())?.size ?? 0) > 1
          ? t("commands.shortcutConflict")
          : "",
    })),
    {
      id: "context-menu",
      label: t("commands.shortcutMenu"),
      key: formatShortcut(CONTEXT_MENU_SHORTCUT),
      note: t("commands.shortcutMenuScope"),
      editable: false,
    },
    {
      id: "send-editor",
      label: t("commands.shortcutSend"),
      key: formatShortcut(SEND_EDITOR_SHORTCUT),
      note: t("commands.shortcutSendContext"),
      editable: false,
    },
    {
      id: "mixed-comment",
      label: t("commands.shortcutComment"),
      key: formatShortcut(MIXED_COMMENT_SHORTCUT),
      note: t("commands.shortcutCommentScope"),
      editable: false,
    },
    ...(globalSend
      ? [
          {
            id: "global-send",
            label: t("commands.globalSend"),
            key:
              globalSend.system?.trigger ??
              (globalSend.binding
                ? formatShortcut(globalSend.binding)
                : t("commands.globalSendOff")),
            note: globalSend.pending
              ? t("commands.globalSendPending")
              : t("commands.globalSendScope"),
            editable: true,
          },
        ]
      : []),
  ];
  const matches = rows.filter(shortcutSearch(query));
  const only = matches.length === 1 ? matches[0] : undefined;

  return (
    <>
      <div className="shrink-0 border-b px-3 py-2">
        <Input
          ref={searchRef}
          type="search"
          aria-label={t("commands.shortcutSearch")}
          placeholder={t("commands.shortcutSearch")}
          aria-describedby="shortcut-navigation"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            navigate(event);
            // 搜索框可能先于弹窗的全局监听器取得焦点。只接管尚未处理的 Esc。
            if (
              event.defaultPrevented ||
              !isInitialShortcutPress(event.nativeEvent) ||
              event.currentTarget !==
                event.currentTarget.ownerDocument.activeElement
            )
              return;
            if (
              event.key !== "Escape" &&
              !(event.key === "Unidentified" && event.code === "Escape")
            )
              return;
            event.preventDefault();
            event.stopPropagation();
            context.setPaletteOpen(false);
          }}
          className="w-full"
        />
        <p
          id="shortcut-navigation"
          className="mt-1.5 text-xs text-muted-foreground"
        >
          {t("commands.shortcutNavigation")}
        </p>
      </div>
      {selected?.rebindable && changeShortcut && (
        <ShortcutEditor
          key={selected.id}
          label={selected.label ?? t(selected.labelKey)}
          defaultShortcut={defaultShortcut}
          commands={available.filter((command) => command.id !== selected.id)}
          globalConflict={globalSend?.system ? undefined : globalSend?.binding}
          onCancel={finishEditing}
          onDisable={
            !defaultShortcut && selected.shortcuts?.length
              ? () => {
                  changeShortcut(selected.id);
                  finishEditing();
                }
              : undefined
          }
          onSave={(binding) => {
            changeShortcut(selected.id, binding);
            finishEditing();
          }}
        />
      )}
      {editingGlobalSend && (
        <ShortcutEditor
          key={editingGlobalSend.system ? "global-send-system" : "global-send"}
          label={t("commands.globalSend")}
          globalSend
          commands={available}
          onCancel={finishEditing}
          system={
            editingGlobalSend.system && {
              trigger: editingGlobalSend.system.trigger,
              open: editingGlobalSend.system.canConfigure
                ? async () => {
                    await editingGlobalSend.openSystemSettings();
                    finishEditing();
                  }
                : undefined,
            }
          }
          onSave={async (binding) => {
            await editingGlobalSend.changeBinding(binding);
            finishEditing();
          }}
          onDisable={
            editingGlobalSend.binding
              ? async () => {
                  await editingGlobalSend.changeBinding(undefined);
                  finishEditing();
                }
              : undefined
          }
        />
      )}
      <div className="min-h-14 max-h-[min(50dvh,20rem)] overflow-y-auto p-1">
        <p
          aria-live="polite"
          aria-atomic="true"
          className={
            matches.length
              ? "sr-only"
              : "px-3 py-4 text-center text-muted-foreground"
          }
        >
          {!matches.length
            ? t("commands.shortcutEmpty")
            : !query.trim() || editing
              ? ""
              : only
                ? t("commands.shortcutResult", {
                    name: only.label,
                    key: only.key,
                  })
                : t("commands.shortcutResults", { count: matches.length })}
        </p>
        {matches.length > 0 && (
          <ul ref={listRef} onKeyDown={navigate}>
            {matches.map(({ id, key, label, note, editable }) => (
              <li
                key={editable ? id : `${id}-${key}`}
                data-selected={editing === id}
                className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 rounded-md px-2 py-1 data-[selected=true]:bg-(--surface-state-selected) data-[selected=true]:text-(--surface-selected-foreground)"
              >
                <span className="wrap-anywhere">{label}</span>
                <span className="flex max-w-[min(64vw,16rem)] items-center gap-2">
                  <kbd
                    id={editable ? "shortcut-key-" + id : undefined}
                    className="min-w-0 font-mono text-xs wrap-anywhere whitespace-normal text-muted-foreground"
                  >
                    <span className="min-w-0">
                      {key.split("+").map((part, index) => (
                        <span key={index}>
                          {index > 0 && (
                            <>
                              +<wbr />
                            </>
                          )}
                          {part}
                        </span>
                      ))}
                    </span>
                  </kbd>
                  {editable && (
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      disabled={globalSend?.pending}
                      aria-label={t("commands.shortcutChange", { name: label })}
                      aria-describedby={"shortcut-key-" + id}
                      aria-expanded={editing === id}
                      aria-controls={
                        editing === id ? "shortcut-editor" : undefined
                      }
                      onClick={(event) => {
                        if (editing === id) {
                          event.currentTarget.ownerDocument
                            .getElementById("shortcut-capture")
                            ?.focus();
                          return;
                        }
                        trigger.current = event.currentTarget;
                        setEditing(id);
                      }}
                    >
                      {t("commands.shortcutEdit")}
                    </Button>
                  )}
                </span>
                {note && (
                  <span className="col-span-2 text-xs wrap-anywhere text-muted-foreground">
                    {note}
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}

function ShortcutEditor({
  label,
  defaultShortcut,
  commands,
  globalSend,
  globalConflict,
  onCancel,
  onSave,
  onDisable,
  system,
}: {
  label: string;
  defaultShortcut?: Shortcut;
  commands: AppCommand[];
  globalSend?: boolean;
  globalConflict?: ShortcutBinding;
  onCancel: () => void;
  onSave: (binding: ShortcutBinding) => void | Promise<void>;
  onDisable?: () => void | Promise<void>;
  system?: { trigger: string; open?: () => Promise<void> };
}) {
  const { t } = useI18n();
  const [draft, setDraft] = useState<ShortcutBinding>();
  const [error, setError] = useState<DictKey>();
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    input.current?.focus();
  }, []);
  const names = draft
    ? commands
        .filter((command) =>
          command.shortcuts?.some((shortcut) => sameShortcut(draft, shortcut)),
        )
        .map((command) => command.label ?? t(command.labelKey))
    : [];
  if (draft && sameShortcut(draft, SEND_EDITOR_SHORTCUT))
    names.push(t("commands.shortcutSend"));
  if (draft && sameShortcut(draft, CONTEXT_MENU_SHORTCUT))
    names.push(t("commands.shortcutMenu"));
  if (
    draft &&
    (!defaultShortcut || defaultShortcut.allowInEditable) &&
    isEditingShortcut(draft)
  )
    names.push(
      sameShortcut(draft, MIXED_COMMENT_SHORTCUT)
        ? t("commands.shortcutComment")
        : t("commands.shortcutEditing"),
    );
  if (draft && globalConflict && sameShortcut(draft, globalConflict))
    names.push(t("commands.globalSend"));
  const conflict = names.join(" · ");
  const systemHelp = system && !system.open;
  const description = conflict || error ? "shortcut-conflict" : undefined;
  async function save(
    action: () => void | Promise<void>,
    failed: DictKey = "commands.globalSendFailed",
  ) {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setError(undefined);
    try {
      await action();
    } catch (reason) {
      const code = nativeErrorCode(reason);
      const message =
        code === "CONFLICT"
          ? "commands.globalSendConflict"
          : code === "PLATFORM_UNAVAILABLE"
            ? "commands.globalSendUnavailable"
            : code === "USER_CANCELLED"
              ? "commands.globalSendCancelled"
              : failed;
      if (input.current) {
        setError(message);
        input.current.focus();
      } else {
        notifyMessage("error", t(message));
      }
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  return (
    <div
      id="shortcut-editor"
      className="grid shrink-0 gap-1.5 border-b px-3 py-2"
    >
      <label htmlFor="shortcut-capture">
        {t("commands.shortcutChange", { name: label })}
      </label>
      <Input
        id="shortcut-capture"
        ref={input}
        readOnly
        placeholder={t("commands.shortcutPress")}
        value={system?.trigger ?? (draft ? formatShortcut(draft) : "")}
        aria-describedby={
          description ?? (systemHelp ? "shortcut-system-help" : undefined)
        }
        aria-busy={pending}
        aria-invalid={!!conflict || error === "commands.shortcutUnsupported"}
        onKeyDown={(event) => {
          if (system || event.key === "Tab" || event.key === "Escape") return;
          event.preventDefault();
          if (
            busy.current ||
            !isInitialShortcutPress(event.nativeEvent) ||
            [
              "Control",
              "Alt",
              "Shift",
              "Meta",
              "AltGraph",
              "Dead",
              "Process",
            ].includes(event.key)
          )
            return;
          const binding = shortcutFromEvent(event.nativeEvent);
          setDraft(binding);
          setError(binding ? undefined : "commands.shortcutUnsupported");
        }}
      />
      {(conflict || error) && (
        <p
          id="shortcut-conflict"
          role="status"
          className="text-sm text-destructive"
        >
          {conflict
            ? t("commands.shortcutTaken", { name: conflict })
            : error && t(error)}
        </p>
      )}
      {systemHelp && (
        <p id="shortcut-system-help" className="text-sm text-muted-foreground">
          {t("commands.globalSendSystemHelp")}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {system ? (
          system.open && (
            <Button
              size="sm"
              disabled={pending}
              onClick={() => {
                if (system.open)
                  void save(system.open, "commands.globalSendSystemFailed");
              }}
            >
              {t(
                pending
                  ? "commands.globalSendPending"
                  : "commands.globalSendSystemOpen",
              )}
            </Button>
          )
        ) : (
          <Button
            size="sm"
            disabled={!draft || !!conflict || pending}
            onClick={() => {
              if (draft && !conflict) void save(() => onSave(draft));
            }}
          >
            {t(pending ? "commands.globalSendPending" : "common.save")}
          </Button>
        )}
        {defaultShortcut && (
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setError(undefined);
              setDraft({
                key: defaultShortcut.key,
                primary: !!defaultShortcut.primary,
                alt: !!defaultShortcut.alt,
                shift: !!defaultShortcut.shift,
              });
            }}
          >
            {t("commands.shortcutDefault")}
          </Button>
        )}
        {onDisable && (
          <Button
            size="sm"
            variant="outline"
            disabled={pending}
            onClick={() => void save(onDisable)}
          >
            {t(
              globalSend
                ? "commands.globalSendDisable"
                : "commands.shortcutRemove",
            )}
          </Button>
        )}
        <Button size="sm" variant="ghost" disabled={pending} onClick={onCancel}>
          {t("common.cancel")}
        </Button>
      </div>
    </div>
  );
}
