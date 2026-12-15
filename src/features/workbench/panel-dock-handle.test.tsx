import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { en } from "@/i18n/en";
import { createTranslator } from "@/i18n/translate";
import { I18nContext } from "@/providers/i18n-context";
import { PanelDockHandle } from "./panel-dock-handle";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function setup() {
  const onChange = vi.fn();
  const view = (scope: string) => (
    <I18nContext.Provider value={{ language: "en", t: createTranslator(en) }}>
      <div className="workbench-panels">
        <PanelDockHandle
          panel="receive"
          dock="right"
          collapsed="send"
          scope={scope}
          onChange={onChange}
        />
      </div>
    </I18nContext.Provider>
  );
  const { rerender } = render(view("a"));
  const button = screen.getByRole("button", { name: "Receive panel layout" });
  function drag() {
    vi.stubGlobal(
      "PointerEvent",
      class extends MouseEvent {
        pointerId = 2;
        pointerType = "mouse";
        isPrimary = true;
      },
    );
    const area = button.closest(".workbench-panels");
    if (!area) throw new Error("Missing panel container");
    vi.spyOn(area, "getBoundingClientRect").mockReturnValue(
      new DOMRect(0, 0, 600, 400),
    );
    fireEvent.pointerDown(button, { clientX: 300, clientY: 200 });
    fireEvent.pointerMove(button, { clientX: 300, clientY: 10 });
    expect(document.querySelector("[data-panel-drop=top]")).toBeTruthy();
  }
  return { button, onChange, drag, switchScope: () => rerender(view("b")) };
}

it("shows the receive side and maps a keyboard move to the opposite send side", async () => {
  const { button, onChange } = setup();
  fireEvent.keyDown(button, { key: "ArrowDown" });
  expect(
    await screen.findByRole("menuitemradio", { name: "Dock on left" }),
  ).toHaveAttribute("aria-checked", "true");
  fireEvent.keyDown(
    screen.getByRole("menuitemradio", { name: "Dock at bottom" }),
    { key: "Enter" },
  );
  expect(onChange).toHaveBeenCalledWith("top", "none");
});

it("opens the opposite panel when collapsing the only visible panel", async () => {
  const { button, onChange } = setup();
  fireEvent.click(button);
  fireEvent.click(
    await screen.findByRole("menuitem", { name: "Collapse receive panel" }),
  );
  expect(onChange).toHaveBeenCalledWith("right", "receive");
});

it("commits only the final drop and suppresses the trailing click", () => {
  const { button, onChange, drag } = setup();
  drag();
  expect(onChange).not.toHaveBeenCalled();
  fireEvent.pointerUp(button, { clientX: 590, clientY: 200 });
  fireEvent.click(button, { detail: 1 });
  expect(onChange).toHaveBeenCalledWith("left", "none");
  expect(screen.queryByRole("menu")).toBeNull();
  expect(document.querySelector("[data-panel-drop]")).toBeNull();
});

it.each(["escape", "pointercancel", "scope", "outside", "center"])(
  "discards an unfinished drag on %s",
  (reason) => {
    const { button, onChange, drag, switchScope } = setup();
    drag();
    if (reason === "escape") fireEvent.keyDown(window, { key: "Escape" });
    if (reason === "pointercancel") fireEvent.pointerCancel(button);
    if (reason === "scope") switchScope();
    fireEvent.pointerUp(button, {
      clientX: 300,
      clientY: reason === "outside" ? -5 : reason === "center" ? 200 : 10,
    });
    expect(onChange).not.toHaveBeenCalled();
    expect(document.querySelector("[data-panel-drop]")).toBeNull();
  },
);
