import { afterEach, expect, it, vi } from "vitest";
import { restorePickerFocus } from "./file-picker-focus";

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

it.each(["body", "dialog", "moved", "disabled", "closed"])(
  "restores lost picker focus only on a live action (%s)",
  (state) => {
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    dialog.tabIndex = -1;
    const button = document.createElement("button");
    const other = document.createElement("input");
    dialog.append(button, other);
    document.body.append(dialog);
    button.focus();
    let frame!: FrameRequestCallback;
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      frame = callback;
      return 1;
    });
    restorePickerFocus(button);
    button.blur();
    if (state === "dialog") dialog.focus();
    if (state === "moved") other.focus();
    if (state === "disabled") button.disabled = true;
    if (state === "closed") dialog.remove();
    frame(0);
    expect(document.activeElement).toBe(
      state === "moved"
        ? other
        : state === "disabled" || state === "closed"
          ? document.body
          : button,
    );
  },
);
