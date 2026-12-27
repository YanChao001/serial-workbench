import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { WorkspaceChartBinding } from "@serial-workbench/contracts";
import { en } from "@/i18n/en";
import { createTranslator } from "@/i18n/translate";
import { I18nContext } from "@/providers/i18n-context";
import WorkspaceChartEditor from "./workspace-chart-editor";

const fields = ["voltage", "current"];
const definition = JSON.stringify({
  version: "1",
  byteLength: 2,
  fields: fields.map((id, byteOffset) => ({
    id,
    kind: "integer",
    byteOffset,
    width: 1,
    order: "big",
  })),
});
const chart: WorkspaceChartBinding = {
  format: "json",
  definition,
  fields,
  pages: [
    {
      name: "Bench",
      widgets: [
        { slot: 0, kind: "value", field: "voltage" },
        { slot: 1, kind: "trend", field: "current" },
      ],
    },
  ],
};
const button = (name: string) => screen.getByRole("button", { name });
const originalHit = Object.getOwnPropertyDescriptor(
  document,
  "elementFromPoint",
);
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  if (originalHit)
    Object.defineProperty(document, "elementFromPoint", originalHit);
  else Reflect.deleteProperty(document, "elementFromPoint");
});
function setup(input = chart) {
  const change = vi.fn<(value: WorkspaceChartBinding | undefined) => void>();
  render(
    <I18nContext.Provider value={{ language: "en", t: createTranslator(en) }}>
      <WorkspaceChartEditor chart={input} disabled={false} onChange={change} />
    </I18nContext.Provider>,
  );
  return change;
}

it("protects referenced fields and keeps pages when the replacement is compatible", () => {
  const change = setup();
  expect(screen.getByRole("checkbox", { name: "voltage" })).toBeDisabled();
  expect(button("Remove chart binding")).toBeDisabled();
  fireEvent.click(button("Edit field definition"));
  const source = screen.getByRole("textbox", { name: /Field definition/ });
  fireEvent.change(source, {
    target: { value: definition.replace("voltage", "temperature") },
  });
  expect(screen.getByRole("alert")).toHaveTextContent(/Rebind or delete/);
  expect(change).not.toHaveBeenCalled();
  fireEvent.change(source, { target: { value: definition + " " } });
  expect(change).not.toHaveBeenCalled();
  fireEvent.click(button("Apply definition"));
  expect(change).toHaveBeenCalledWith({
    ...chart,
    definition: definition + " ",
  });
});

it.each([
  "Edit field definition",
  "Delete page",
  "Rename page",
  "Cell 1 voltage Value",
])("rejects stale %s actions after an external change", (action) => {
  const change = vi.fn();
  const renderChart = (input: WorkspaceChartBinding) => (
    <I18nContext.Provider value={{ language: "en", t: createTranslator(en) }}>
      <WorkspaceChartEditor chart={input} disabled={false} onChange={change} />
    </I18nContext.Provider>
  );
  const { rerender } = render(renderChart(chart));
  fireEvent.click(button(action));
  if (action === "Edit field definition")
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: definition + " " },
    });
  rerender(
    renderChart({
      ...chart,
      pages: [
        {
          name: "Bench",
          widgets: [{ slot: 0, field: "current", kind: "value" }],
        },
      ],
    }),
  );
  if (action.startsWith("Cell")) {
    expect(screen.queryByRole("button", { name: "Delete widget" })).toBeNull();
    expect(button("Apply changes")).toBeDisabled();
    expect(screen.getByText(/This cell changed/)).toBeVisible();
    fireEvent.click(button("Cell 1 current Value"));
    expect(button("Delete widget")).toBeEnabled();
  } else {
    expect(screen.getByRole("alert")).toHaveTextContent(
      /chart binding changed/,
    );
    expect(
      button(action === "Edit field definition" ? "Apply definition" : action),
    ).toBeDisabled();
    if (action === "Edit field definition")
      expect(screen.getByRole("textbox")).toHaveValue(definition + " ");
  }
  expect(change).not.toHaveBeenCalled();
});

it("renames only on a fresh plain Enter outside composition", () => {
  const change = setup();
  fireEvent.click(button("Rename page"));
  const input = screen.getByRole("textbox", { name: "Page name" });
  fireEvent.change(input, { target: { value: "  供电  " } });
  for (const modifiers of [
    { repeat: true },
    { isComposing: true },
    { keyCode: 229 },
    { ctrlKey: true },
    { shiftKey: true },
  ])
    fireEvent.keyDown(input, { key: "Enter", ...modifiers });
  expect(change).not.toHaveBeenCalled();
  fireEvent.keyDown(input, { key: "Enter" });
  expect(change).toHaveBeenCalledOnce();
  expect(change.mock.calls[0]?.[0]?.pages?.[0]?.name).toBe("供电");
});

it("swaps occupied cells with the keyboard without wrapping at the edges", () => {
  const change = setup();
  const first = button("Cell 1 voltage Value");
  fireEvent.keyDown(first, { key: "ArrowLeft" });
  fireEvent.keyDown(first, { key: "ArrowUp" });
  for (const modifiers of [
    { shiftKey: true },
    { isComposing: true },
    { keyCode: 229 },
  ])
    fireEvent.keyDown(first, { key: "ArrowRight", ...modifiers });
  expect(change).not.toHaveBeenCalled();
  fireEvent.keyDown(first, { key: "ArrowRight" });
  expect(button("Cell 2 current Trend")).toHaveFocus();
  expect(change).toHaveBeenCalledWith({
    ...chart,
    pages: [
      {
        name: "Bench",
        widgets: [
          { slot: 1, kind: "value", field: "voltage" },
          { slot: 0, kind: "trend", field: "current" },
        ],
      },
    ],
  });
});

it("cancels a drag on escape, blur or an outside drop and commits the next gesture once", () => {
  const change = setup();
  vi.stubGlobal(
    "PointerEvent",
    class extends MouseEvent {
      pointerId = 2;
      isPrimary = true;
    },
  );
  const source = button("Cell 1 voltage Value");
  const destination = button("Cell 16");
  const hit = vi.fn<() => Element | null>().mockReturnValue(destination);
  Object.defineProperty(document, "elementFromPoint", {
    configurable: true,
    value: hit,
  });
  const drag = () => {
    source.focus();
    fireEvent.pointerDown(source);
    fireEvent.pointerMove(source);
  };
  drag();
  expect(source.hasPointerCapture(2)).toBe(true);
  act(() => destination.focus());
  expect(destination).toHaveFocus();
  expect(source.hasPointerCapture(2)).toBe(false);
  expect(destination).toHaveAttribute("data-drop", "false");
  fireEvent.pointerUp(source);
  expect(change).not.toHaveBeenCalled();
  drag();
  fireEvent.keyDown(window, { key: "Escape" });
  expect(source.hasPointerCapture(2)).toBe(false);
  fireEvent.pointerUp(source);
  drag();
  fireEvent.blur(window);
  fireEvent.pointerUp(source);
  drag();
  hit.mockReturnValueOnce(null);
  fireEvent.pointerUp(source);
  expect(change).not.toHaveBeenCalled();
  drag();
  fireEvent.pointerUp(source);
  expect(change).toHaveBeenCalledOnce();
  expect(change.mock.calls[0]?.[0]?.pages?.[0]?.widgets[0]?.slot).toBe(15);
});

it("keeps a full page editable without offering an occupied cell for insertion", () => {
  const change = setup({
    ...chart,
    pages: [
      {
        name: "Full",
        widgets: Array.from({ length: 16 }, (_, slot) => ({
          slot,
          kind: "trend",
          field: "voltage",
        })),
      },
    ],
  });
  expect(button("Add widget")).toBeDisabled();
  expect(screen.getByText(en["workbench.dashboardEditor.full"])).toBeVisible();
  fireEvent.click(button("Cell 16 voltage Trend"));
  expect(button("Apply changes")).toBeDisabled();
  expect(button("Delete widget")).toBeEnabled();
  expect(change).not.toHaveBeenCalled();
});

it("limits the page count and omits pages after the last page is removed", () => {
  const change = setup();
  fireEvent.click(button("Delete page"));
  expect(change).not.toHaveBeenCalled();
  fireEvent.click(button("Delete page"));
  expect(change).toHaveBeenCalledWith({ definition, fields, format: "json" });
  cleanup();
  setup({
    ...chart,
    pages: Array.from({ length: 8 }, () => ({ name: "Bench", widgets: [] })),
  });
  expect(button("Add dashboard page")).toBeDisabled();
});
