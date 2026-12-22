import { describe, expect, it, vi } from "vitest";
import {
  ariaShortcut,
  formatShortcut,
  isContextMenuShortcut,
  isEditingShortcut,
  matchesShortcut,
  MIXED_COMMENT_SHORTCUT,
  validShortcutBinding,
  shortcutClaimsKey,
  shortcutFromEvent,
  shortcutSearch,
  trackComposition,
} from "./shortcuts";

it("exposes platform modifier names for assistive technology", () => {
  const binding = { primary: true, alt: true, shift: true, key: "k" };
  expect(ariaShortcut(binding, false)).toBe("Control+Alt+Shift+K");
  expect(ariaShortcut(binding, true)).toBe("Meta+Alt+Shift+K");
  expect(formatShortcut(binding, true)).toBe("⌥⇧⌘K");
  expect(ariaShortcut({ key: "F11" }, true)).toBe("F11");
  expect(ariaShortcut({ key: ",", primary: true }, false)).toBe("Control+,");
});

it("tracks unmarked preedit keys only for their editor until blur, end or disposal", () => {
  const stop = trackComposition(document);
  const first = document.createElement("input");
  const second = document.createElement("textarea");
  document.body.append(first, second);
  const begin = () =>
    first.dispatchEvent(new CompositionEvent("compositionstart"));
  const claims = (field: HTMLElement) => {
    const event = new KeyboardEvent("keydown", { key: "F6" });
    field.dispatchEvent(event);
    return shortcutClaimsKey(event, { key: "F6", allowInEditable: true });
  };
  try {
    first.focus();
    begin();
    expect(claims(first)).toBe(false);
    expect(claims(second)).toBe(true);
    first.dispatchEvent(new FocusEvent("blur"));
    expect(claims(first)).toBe(false);
    second.focus();
    first.focus();
    expect(claims(first)).toBe(true);
    begin();
    first.dispatchEvent(new CompositionEvent("compositionend"));
    expect(claims(first)).toBe(true);
    begin();
    stop();
    expect(claims(first)).toBe(true);
  } finally {
    stop();
    first.remove();
    second.remove();
  }
});

describe("shortcut search", () => {
  const find = (query: string, key: string) =>
    shortcutSearch(query)({ key, label: "Quick actions", note: "" });
  it("distinguishes function keys and preserves text filters", () => {
    expect(find("F1", "F11")).toBe(false);
    expect(find("F1", "Shift+F10")).toBe(false);
    expect(find("f10 quick", "Shift+F10")).toBe(true);
    expect(find("  ", "F1")).toBe(true);
    expect(
      shortcutSearch("command")({
        label: "Command sequence",
        key: "F8",
        note: "",
      }),
    ).toBe(true);
  });
  it("matches a complete chord with the same modifiers in either order", () => {
    expect(find("shift + control + K", "Ctrl+Shift+K")).toBe(true);
    expect(find("Control+K", "Ctrl+Shift+K")).toBe(false);
    expect(find("command+option+k", "⌥⌘K")).toBe(true);
    expect(find("cmd+k", "⌘K")).toBe(true);
    expect(find("ctrl+k", "⌘K")).toBe(false);
    expect(find("⌘K", "⇧⌘K")).toBe(false);
  });
});

describe("application shortcuts", () => {
  it("checks exact menu modifiers and composition", () => {
    for (const extra of [
      { metaKey: true },
      { altKey: true },
      { isComposing: true },
      { keyCode: 229 },
    ])
      expect(
        isContextMenuShortcut(
          new KeyboardEvent("keydown", {
            key: "F10",
            shiftKey: true,
            ...extra,
          }),
        ),
      ).toBe(false);
  });
  it.each([false, true])(
    "keeps the primary slash readable but reserved for mixed comments (Mac %s)",
    (mac) => {
      const key = new KeyboardEvent("keydown", {
        key: "/",
        code: "Slash",
        ctrlKey: !mac,
        metaKey: mac,
      });
      const binding = shortcutFromEvent(key, mac)!;
      expect(validShortcutBinding(binding)).toBe(true);
      expect(matchesShortcut(key, MIXED_COMMENT_SHORTCUT, mac)).toBe(true);
      expect(ariaShortcut(MIXED_COMMENT_SHORTCUT, mac)).toBe(
        mac ? "Meta+/" : "Control+/",
      );
      expect(isEditingShortcut(binding)).toBe(true);
      expect(isEditingShortcut({ ...binding, shift: true })).toBe(false);
      expect(isEditingShortcut({ ...binding, alt: true })).toBe(false);
      expect(isEditingShortcut({ ...binding, primary: false, alt: true })).toBe(
        false,
      );
    },
  );
  it("protects primary editing keys on macOS without blocking unrelated chords", () => {
    const copy = shortcutFromEvent(
      new KeyboardEvent("keydown", { key: "c", metaKey: true }),
      true,
    )!;
    expect(isEditingShortcut(copy)).toBe(true);
    expect(isEditingShortcut({ ...copy, alt: true })).toBe(false);
    expect(isEditingShortcut({ ...copy, shift: true })).toBe(false);
  });
  it("uses the platform primary modifier and rejects unrelated modifiers", () => {
    const shortcut = { key: "k", primary: true };
    expect(
      matchesShortcut(
        new KeyboardEvent("keydown", { key: "K", ctrlKey: true }),
        shortcut,
        false,
      ),
    ).toBe(true);
    expect(
      matchesShortcut(
        new KeyboardEvent("keydown", { key: "k", metaKey: true }),
        shortcut,
        true,
      ),
    ).toBe(true);
    for (const extra of [
      { shiftKey: true },
      { altKey: true },
      { metaKey: true },
    ]) {
      expect(
        matchesShortcut(
          new KeyboardEvent("keydown", { key: "k", ctrlKey: true, ...extra }),
          shortcut,
          false,
        ),
      ).toBe(false);
    }
    expect(formatShortcut(shortcut, false)).toBe("Ctrl+K");
    expect(formatShortcut(shortcut, true)).toBe("⌘K");
  });

  it("leaves AltGr input to the editor while preserving explicit Ctrl+Alt bindings", () => {
    const binding = { key: "q", primary: true, alt: true, shift: false };
    const shortcut = { ...binding, allowInEditable: true };
    const editor = document.createElement("textarea");
    const event = new KeyboardEvent("keydown", {
      key: "q",
      ctrlKey: true,
      altKey: true,
    });
    editor.dispatchEvent(event);
    expect(shortcutFromEvent(event, false)).toEqual(binding);
    expect(matchesShortcut(event, shortcut, false)).toBe(true);
    vi.spyOn(event, "getModifierState").mockImplementation(
      (key) => key === "AltGraph",
    );
    expect(shortcutFromEvent(event, false)).toBeUndefined();
    expect(shortcutClaimsKey(event, shortcut, false)).toBe(false);
    expect(matchesShortcut(event, shortcut, false)).toBe(false);
  });

  it.each([
    ["Digit1", "!", "1"],
    ["Digit0", ")", "0"],
    ["Comma", "<", ","],
    ["Period", ">", "."],
    ["Slash", "?", "/"],
    ["Digit2", "@", "2"],
  ])(
    "uses the same shifted %s binding for capture, commands and held terminal keys",
    (code, key, base) => {
      for (const mac of [false, true]) {
        const init = { code, key, shiftKey: true, ctrlKey: !mac, metaKey: mac };
        const event = new KeyboardEvent("keydown", init);
        const binding = { key: base, primary: true, shift: true, alt: false };
        expect(shortcutFromEvent(event, mac)).toEqual(binding);
        expect(matchesShortcut(event, binding, mac)).toBe(true);
        expect(matchesShortcut(event, { ...binding, shift: false }, mac)).toBe(
          false,
        );
        const held = new KeyboardEvent("keydown", { ...init, repeat: true });
        expect(shortcutClaimsKey(held, binding, mac)).toBe(true);
        expect(matchesShortcut(held, binding, mac)).toBe(false);
        expect(shortcutFromEvent(held, mac)).toBeUndefined();
      }
    },
  );

  it("prefers layout characters and leaves unrelated, composing and AltGr keys alone", () => {
    const keydown = (key: string, code: string, shiftKey = true) =>
      new KeyboardEvent("keydown", { key, code, shiftKey, altKey: true });
    const binding = { key: "/", shift: true, primary: false, alt: true };
    expect(shortcutFromEvent(keydown("/", "Digit7"), false)).toEqual(binding);
    expect(
      matchesShortcut(keydown("/", "Digit7"), { ...binding, key: "7" }, false),
    ).toBe(false);
    expect(shortcutFromEvent(keydown("?", "Slash"), false)).toEqual(binding);
    for (const event of [
      keydown("?", "IntlRo"),
      keydown("?", "Slash", false),
      keydown("Dead", "Slash"),
      keydown("?", ""),
      new KeyboardEvent("keydown", {
        key: "?",
        code: "Slash",
        altKey: true,
        shiftKey: true,
        isComposing: true,
      }),
    ]) {
      expect(shortcutFromEvent(event, false)).toBeUndefined();
      expect(shortcutClaimsKey(event, binding, false)).toBe(false);
    }
    const altGr = keydown("?", "Slash");
    vi.spyOn(altGr, "getModifierState").mockImplementation(
      (k) => k === "AltGraph",
    );
    expect(shortcutFromEvent(altGr, false)).toBeUndefined();
    expect(shortcutClaimsKey(altGr, binding, false)).toBe(false);
  });

  it("reserves a held shortcut without executing the command again", () => {
    const event = new KeyboardEvent("keydown", { key: "F1", repeat: true });
    expect(shortcutClaimsKey(event, { key: "F1" })).toBe(true);
    expect(matchesShortcut(event, { key: "F1" })).toBe(false);
    expect(shortcutClaimsKey(event, { key: "F2" })).toBe(false);
  });

  it("leaves handled, repeated and IME events alone", () => {
    const shortcut = { key: "b", primary: true };
    for (const extra of [
      { repeat: true },
      { isComposing: true },
      { keyCode: 229 },
    ]) {
      expect(
        matchesShortcut(
          new KeyboardEvent("keydown", { key: "b", ctrlKey: true, ...extra }),
          shortcut,
          false,
        ),
      ).toBe(false);
    }
    const handled = new KeyboardEvent("keydown", {
      key: "b",
      ctrlKey: true,
      cancelable: true,
    });
    handled.preventDefault();
    expect(matchesShortcut(handled, shortcut, false)).toBe(false);
  });

  it("only checks the editing context when the key and modifiers match", () => {
    const editor = document.createElement("textarea");
    const closest = vi.spyOn(editor, "closest");
    const shortcut = { key: "k", primary: true };
    const matches = (key: string, ctrlKey: boolean, shiftKey = false) => {
      const event = new KeyboardEvent("keydown", { key, ctrlKey, shiftKey });
      editor.dispatchEvent(event);
      return matchesShortcut(event, shortcut, false);
    };
    expect(matches("a", true)).toBe(false);
    expect(matches("k", false)).toBe(false);
    expect(matches("k", true, true)).toBe(false);
    expect(closest).not.toHaveBeenCalled();
    expect(matches("k", true)).toBe(false);
    expect(closest).toHaveBeenCalledTimes(1);
  });

  it("protects editable controls unless an action explicitly permits them", () => {
    for (const tag of ["input", "textarea", "select", "div"]) {
      const element = document.createElement(tag);
      if (tag === "div") element.contentEditable = "true";
      if (tag === "div") element.setAttribute("contenteditable", "true");
      const event = new KeyboardEvent("keydown", { key: "k", ctrlKey: true });
      element.dispatchEvent(event);
      expect(matchesShortcut(event, { key: "k", primary: true }, false)).toBe(
        false,
      );
      expect(
        matchesShortcut(
          event,
          { key: "k", primary: true, allowInEditable: true },
          false,
        ),
      ).toBe(true);
    }
  });
});
