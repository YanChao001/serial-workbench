import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { SessionTabs } from "./session-tabs";
import { labels } from "./test-fixtures";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const tab = { id: "view", sessionId: "session" };
const label = "Open in another window";

function setup() {
  const open = vi.fn();
  const onSelect = vi.fn();
  const onClose = vi.fn();
  const view = (scope = "first", enabled = true) => (
    <SessionTabs
      tabs={[tab]}
      selected={tab.id}
      panelId="workbench"
      labels={labels}
      name={() => "Serial"}
      status={() => undefined}
      onSelect={onSelect}
      onClose={onClose}
      onDuplicate={vi.fn()}
      windowAction={{ label, canOpen: () => enabled, open, scope: () => scope }}
    />
  );
  const { rerender } = render(view());
  return {
    button: screen.getByRole("tab"),
    open,
    onSelect,
    onClose,
    update: (scope: string, enabled = true) => rerender(view(scope, enabled)),
  };
}

it("reserves held Shift+F10 but leaves Ctrl+Shift+F10 available", () => {
  const { button } = setup();
  const element = button;
  const menuKey = { key: "F10", shiftKey: true };
  expect(fireEvent.keyDown(element, { ...menuKey, ctrlKey: true })).toBe(true);
  expect(fireEvent.keyDown(element, { ...menuKey, repeat: true })).toBe(false);
  expect(screen.queryByRole("menu")).toBeNull();
});

it.each(["Shift+F10", "ContextMenu", "mouse"])(
  "通过 %s 在另一窗口打开并保留原标签",
  async (key) => {
    const { button, open, onClose, onSelect } = setup();
    button.focus();
    if (key === "mouse") fireEvent.contextMenu(button);
    else
      fireEvent.keyDown(
        button,
        key === "ContextMenu" ? { key } : { key: "F10", shiftKey: true },
      );
    const item = await screen.findByRole("menuitem", { name: label });
    if (key === "mouse") fireEvent.click(item);
    else fireEvent.keyDown(item, { key: "Enter" });
    expect(open).toHaveBeenCalledExactlyOnceWith(tab);
    expect(onSelect).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  },
);

it("菜单打开后即使切回原目标也不复用旧请求", async () => {
  const { button, open, update } = setup();
  fireEvent.contextMenu(button);
  const item = await screen.findByRole("menuitem", { name: label });
  update("second");
  update("first");
  fireEvent.click(item);
  expect(open).not.toHaveBeenCalled();
});

function mouseSetup() {
  vi.stubGlobal(
    "PointerEvent",
    class extends MouseEvent {
      pointerId = 2;
      pointerType = "mouse";
    },
  );
  const state = setup();
  const { button } = state;
  const down = (x = 20) => fireEvent.pointerDown(button, { clientX: x });
  const up = (x = -20) => fireEvent.pointerUp(button, { clientX: x });
  const click = () => fireEvent.click(button, { detail: 1 });
  return { ...state, down, up, click };
}

it("仅在窗口外释放时打开一次，吞掉捕获后的点击并保留普通点击", () => {
  const { button, open, onSelect, onClose, down, up, click } = mouseSetup();
  down();
  expect(button.hasPointerCapture(2)).toBe(true);
  fireEvent.pointerMove(button, { clientX: -10 });
  expect(open).not.toHaveBeenCalled();
  up();
  click();
  expect(open).toHaveBeenCalledExactlyOnceWith(tab);
  expect(onSelect).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
  down();
  up(20);
  click();
  expect(onSelect).toHaveBeenCalledExactlyOnceWith(tab.id);
  expect(open).toHaveBeenCalledTimes(1);
});

it("拖动时不接受标签操作，窗口失焦后不再跨窗打开", () => {
  const { button, down, up, open, click, onSelect, onClose } = mouseSetup();
  down();
  fireEvent.pointerMove(button, { clientX: -12 });
  for (const key of [
    "Enter",
    " ",
    "Delete",
    "ArrowRight",
    "Home",
    "End",
    "ContextMenu",
  ]) {
    expect(fireEvent.keyDown(button, { key })).toBe(false);
  }
  fireEvent.click(button, { detail: 0 });
  fireEvent.blur(window);
  up();
  click();
  expect(open).not.toHaveBeenCalled();
  expect(onSelect).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
  down();
  up();
  expect(open).toHaveBeenCalledExactlyOnceWith(tab);
});

it("窗口内释放、位移不足、取消、捕获丢失、禁用和目标切换均不打开", () => {
  const { button, open, down, up, update } = mouseSetup();
  down();
  fireEvent.pointerMove(button, { clientX: -10 });
  up(50);
  down(2);
  up(-1);
  down();
  fireEvent.pointerCancel(button);
  up();
  down();
  fireEvent.lostPointerCapture(button);
  up();
  down();
  fireEvent.blur(button);
  up();
  down();
  expect(fireEvent.keyDown(button, { key: "Escape" })).toBe(false);
  expect(fireEvent.keyDown(button, { key: "Escape" })).toBe(true);
  up();
  down();
  fireEvent.pointerMove(button, { clientX: -10 });
  fireEvent.keyDown(document.body, { key: "Escape" });
  up();
  down();
  update("second");
  update("first");
  up();
  update("first", false);
  down();
  up();
  expect(open).not.toHaveBeenCalled();
});
