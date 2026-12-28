import { isMacOS } from "@/lib/platform";
import type { ShortcutBinding } from "@/lib/generated/bindings";
import { commandAvailable, type AppCommand } from "./types";

export type Shortcut = {
  key: string;
  primary?: boolean;
  alt?: boolean;
  shift?: boolean;
  allowInEditable?: boolean;
  allowInTerminal?: boolean;
};

export const SHORTCUT_HELP_KEY: Shortcut = { key: "F1", allowInEditable: true };

export const CONTEXT_MENU_SHORTCUT: Shortcut = {
  key: "F10",
  shift: true,
  allowInEditable: true,
};

export function isContextMenuShortcut(event: KeyboardEvent) {
  return (
    shortcutClaimsKey(event, CONTEXT_MENU_SHORTCUT) ||
    shortcutClaimsKey(event, { key: "ContextMenu", allowInEditable: true })
  );
}

export const MIXED_COMMENT_SHORTCUT: Shortcut = {
  key: "/",
  primary: true,
  allowInEditable: true,
};

export function isEditingShortcut({ primary, alt, shift, key }: Shortcut) {
  if (!primary || alt) return false;
  return (
    shift
      ? ["z", "v"]
      : ["a", "c", "v", "x", "z", "y", MIXED_COMMENT_SHORTCUT.key]
  ).includes(key.toLowerCase());
}

export const SEND_EDITOR_SHORTCUT: Shortcut = {
  key: "Enter",
  primary: true,
  allowInEditable: true,
};

/** 固定按键在录入和恢复已有绑定时采用同一规则。 */
export function fixedShortcutOwner(
  shortcut: Shortcut,
): AppCommand["labelKey"] | undefined {
  if (sameShortcut(shortcut, SHORTCUT_HELP_KEY)) return "commands.shortcuts";
  if (sameShortcut(shortcut, SEND_EDITOR_SHORTCUT))
    return "commands.shortcutSend";
  if (sameShortcut(shortcut, CONTEXT_MENU_SHORTCUT))
    return "commands.shortcutMenu";
}

export const UNDO_EDIT_SHORTCUT: Shortcut = {
  key: "z",
  primary: true,
  allowInEditable: true,
};
export const REDO_EDIT_SHORTCUT: Shortcut = {
  ...UNDO_EDIT_SHORTCUT,
  shift: true,
};
export const REDO_EDIT_ALTERNATE: Shortcut = {
  ...UNDO_EDIT_SHORTCUT,
  key: "y",
};

const FUNCTION_KEYS = new Set(
  Array.from({ length: 12 }, (_, index) => `F${index + 1}`),
);

const BINDABLE_CHARACTER = /^[a-z0-9,./]$/;
const SHIFTED_KEYS = new Map<string, string>([
  ...Array.from({ length: 10 }, (_, i) => ["Digit" + i, String(i)] as const),
  ["Comma", ","],
  ["Period", "."],
  ["Slash", "/"],
] as const);

// 优先使用当前布局产生的字符。Shift 将数字或标点变成符号时，
// 录入、命令执行和 ANSI 按键保留共用同一个基础键。
function shortcutKey(event: KeyboardEvent) {
  const key = event.key;
  if (key.length !== 1) return key;
  const character = key.toLowerCase();
  if (event.shiftKey && !BINDABLE_CHARACTER.test(character))
    return SHIFTED_KEYS.get(event.code) ?? character;
  return character;
}

export function validShortcutBinding({
  key,
  primary,
  alt,
}: ShortcutBinding): boolean {
  return (
    FUNCTION_KEYS.has(key) ||
    ((primary || alt) && (key === "Enter" || BINDABLE_CHARACTER.test(key)))
  );
}

// 部分输入法在 compositionend 前会发出没有组字标记的功能键。
const composing = new WeakMap<Document, EventTarget>();

export function trackComposition(
  doc: Document,
  onChange?: (active: boolean) => void,
) {
  function start(event: CompositionEvent) {
    if (!event.target) return;
    composing.set(doc, event.target);
    onChange?.(true);
  }
  function finish(event: Event) {
    if (event.target !== composing.get(doc)) return;
    // 切到后台时编辑器可能仍持有未确认的候选。
    if (event.type === "blur" && doc.activeElement === event.target) return;
    composing.delete(doc);
    onChange?.(false);
  }
  doc.addEventListener("compositionstart", start, true);
  doc.addEventListener("compositionend", finish, true);
  doc.addEventListener("blur", finish, true);
  return () => {
    doc.removeEventListener("compositionstart", start, true);
    doc.removeEventListener("compositionend", finish, true);
    doc.removeEventListener("blur", finish, true);
    composing.delete(doc);
  };
}

export function isImeKey(event: KeyboardEvent) {
  const target = event.target;
  return (
    event.isComposing ||
    event.keyCode === 229 ||
    (target instanceof Element &&
      composing.get(target.ownerDocument) === target)
  );
}

// AltGr 在部分键盘布局上也会置位 Ctrl+Alt。录入与执行都要让出字符输入。
function isComposingOrAltGraph(event: KeyboardEvent) {
  return isImeKey(event) || event.getModifierState("AltGraph");
}

export function isInitialShortcutPress(event: KeyboardEvent) {
  return !event.repeat && !isComposingOrAltGraph(event);
}

// 浮层在捕获阶段处理 Escape。长按键不能随着焦点归还继续关闭下一层。
export function onInitialEscape(handler?: (event: KeyboardEvent) => void) {
  return (event: KeyboardEvent) => {
    if (!isInitialShortcutPress(event)) event.preventDefault();
    else handler?.(event);
  };
}

export function shortcutFromEvent(
  event: KeyboardEvent,
  mac = isMacOS(),
): ShortcutBinding | undefined {
  if (!isInitialShortcutPress(event) || (mac ? event.ctrlKey : event.metaKey))
    return;
  const binding = {
    key: shortcutKey(event),
    primary: mac ? event.metaKey : event.ctrlKey,
    alt: event.altKey,
    shift: event.shiftKey,
  };
  return validShortcutBinding(binding) ? binding : undefined;
}

export function sameShortcut(left: Shortcut, right: Shortcut): boolean {
  return (
    left.key.toLowerCase() === right.key.toLowerCase() &&
    !!left.primary === !!right.primary &&
    !!left.alt === !!right.alt &&
    !!left.shift === !!right.shift
  );
}

export function isEditableTarget(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    !!target.closest(
      'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]',
    )
  );
}

/** 仅处理尚未消费且未处于输入法组合状态的应用快捷键 */
export function matchesShortcut(
  event: KeyboardEvent,
  shortcut: Shortcut,
  mac?: boolean,
): boolean {
  return !event.repeat && shortcutClaimsKey(event, shortcut, mac);
}

/** 应用快捷键长按时仍占用按键，但不重复执行命令。 */
export function shortcutClaimsKey(
  event: KeyboardEvent,
  shortcut: Shortcut,
  mac?: boolean,
): boolean {
  if (
    event.defaultPrevented ||
    event.altKey !== !!shortcut.alt ||
    event.shiftKey !== !!shortcut.shift ||
    shortcutKey(event).toLowerCase() !== shortcut.key.toLowerCase()
  )
    return false;
  const useMeta = mac ?? isMacOS();
  return (
    (useMeta ? event.metaKey : event.ctrlKey) === !!shortcut.primary &&
    !(useMeta ? event.ctrlKey : event.metaKey) &&
    !isComposingOrAltGraph(event) &&
    (shortcut.allowInEditable ||
      !isEditableTarget(event.target) ||
      (!!shortcut.allowInTerminal &&
        event.target instanceof Element &&
        !!event.target.closest(".workbench-ansi-screen")))
  );
}

export function commandClaimsKey(
  event: KeyboardEvent,
  command: AppCommand,
): boolean {
  return (
    commandAvailable(command) &&
    !!command.shortcuts?.some((shortcut) =>
      shortcutClaimsKey(event, shortcut),
    ) &&
    !(
      command.viewShortcut &&
      event.target instanceof Element &&
      event.target.closest(
        '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]',
      )
    )
  );
}

// Keep search aliases separate from the keys accepted by the command dispatcher.
function searchKeys(value: string) {
  return value
    .toLowerCase()
    .replaceAll("⌘", "cmd+")
    .replaceAll("⌥", "alt+")
    .replaceAll("⇧", "shift+")
    .replace(/\bcommand\b/g, "cmd")
    .replace(/\boption\b/g, "alt")
    .replace(/\bcontrol\b/g, "ctrl")
    .replace(/\s*\+\s*/g, "+");
}

export function shortcutSearch(query: string) {
  const terms = query
    .trim()
    .toLowerCase()
    .replace(/\s*\+\s*/g, "+")
    .split(/\s+/)
    .map((word) => ({ word, term: searchKeys(word) }));
  return ({
    label,
    key,
    note,
  }: {
    label: string;
    key: string;
    note: string;
  }) => {
    const chord = searchKeys(key);
    const parts = chord.split("+");
    const text = (label + " " + note).toLowerCase();
    return terms.every(({ word, term }) => {
      if (/^f\d+$/.test(term)) return parts.includes(term);
      if (term.includes("+") && !term.endsWith("+")) {
        const requested = term.split("+");
        return (
          requested.length === parts.length &&
          requested.sort().join("+") === parts.sort().join("+")
        );
      }
      return chord.includes(term) || text.includes(word);
    });
  };
}

function keyName({ key }: Shortcut) {
  return key.length === 1 ? key.toUpperCase() : key;
}

function namedShortcut(shortcut: Shortcut, primary: string) {
  return [
    shortcut.primary && primary,
    shortcut.alt && "Alt",
    shortcut.shift && "Shift",
    keyName(shortcut),
  ]
    .filter(Boolean)
    .join("+");
}

export function ariaShortcut(shortcut: Shortcut, mac = isMacOS()) {
  return namedShortcut(shortcut, mac ? "Meta" : "Control");
}

export function formatShortcut(shortcut: Shortcut, mac = isMacOS()): string {
  return mac
    ? `${shortcut.alt ? "⌥" : ""}${shortcut.shift ? "⇧" : ""}${shortcut.primary ? "⌘" : ""}${keyName(shortcut)}`
    : namedShortcut(shortcut, "Ctrl");
}
