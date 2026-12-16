import { describe, expect, it, vi } from "vitest";
import {
  formatShortcut,
  isContextMenuShortcut,
  isEditingShortcut,
  matchesShortcut,
  shortcutClaimsKey,
  shortcutFromEvent,
} from "./shortcuts";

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
