import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useNavigate } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/providers/i18n";
import { SettingsProvider, STORAGE_KEY } from "@/providers/settings";
import { SettingsSearch } from "./settings-search";

vi.mock("@/lib/tauri", () => ({ isTauri: () => false }));
function Content() {
  const navigate = useNavigate();
  return (
    <main>
      <SettingsSearch />
      <section id="settings-theme" tabIndex={-1}>
        Theme target
      </section>
      <section id="settings-desktop" tabIndex={-1}>
        Desktop target
      </section>
      <section id="settings-background" tabIndex={-1}>
        Background target
      </section>
      <section id="settings-updates" tabIndex={-1}>
        Updates target
      </section>
      <section id="settings-updates-auto" tabIndex={-1}>
        Automatic updates target
      </section>
      <button onClick={() => navigate("/settings?focus=theme")}>
        Locate again
      </button>
      <button
        onClick={() => navigate("/settings?focus=search", { replace: true })}
      >
        Open settings again
      </button>
    </main>
  );
}
function search(initial = "/settings") {
  return render(
    <MemoryRouter initialEntries={[initial]}>
      <SettingsProvider>
        <I18nProvider>
          <Content />
        </I18nProvider>
      </SettingsProvider>
    </MemoryRouter>,
  );
}
describe("settings search", () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ language: "zh" }));
    Element.prototype.scrollIntoView = vi.fn();
  });
  afterEach(cleanup);
  it("moves focus to a result while respecting IME input", () => {
    search();
    const input = screen.getByRole("searchbox", { name: "搜索设置" });
    fireEvent.change(input, { target: { value: "dark" } });
    input.focus();
    fireEvent.keyDown(input, { key: "Enter", isComposing: true });
    expect(input).toHaveFocus();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByText("Theme target")).toHaveFocus();
    expect(input).toHaveValue("");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    fireEvent.change(input, { target: { value: "unknown-no-match" } });
    expect(screen.getByRole("status")).toHaveTextContent("没有匹配的设置");
  });
  it.each([{ isComposing: true }, { keyCode: 229 }])(
    "keeps the search open when Escape belongs to the IME (%o)",
    (flags) => {
      search();
      const input = screen.getByRole("searchbox", { name: "搜索设置" });
      input.focus();
      fireEvent.change(input, { target: { value: "dark" } });
      fireEvent.keyDown(input, { key: "Escape", ...flags });
      expect(input).toHaveValue("dark");
      expect(input).toHaveFocus();
      expect(screen.getByRole("dialog")).toBeVisible();
    },
  );
  it("renders results in an anchored popup and keeps typing focus until selection or Escape", () => {
    const { container } = search();
    const input = screen.getByRole("searchbox", { name: "搜索设置" });
    input.focus();
    fireEvent.change(input, { target: { value: "dark" } });
    const popup = screen.getByRole("dialog", { name: "搜索设置" });
    expect(container).not.toContainElement(popup);
    expect(input).toHaveFocus();
    expect(input).toHaveAccessibleDescription(/\d+ 项设置/);
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(screen.getByRole("button", { name: /主题/ })).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: /主题/ }));
    expect(screen.getByText("Theme target")).toHaveFocus();
    expect(input).toHaveValue("");
    fireEvent.change(input, { target: { value: "dark" } });
    input.focus();
    fireEvent.keyDown(input, { key: "Escape" });
    expect(input).toHaveValue("");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
  it("returns Escape from a result to search and keeps a selected setting focused", async () => {
    const user = userEvent.setup();
    search();
    const input = screen.getByRole("searchbox", { name: "搜索设置" });
    await user.type(input, "dark");
    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("button", { name: /主题/ })).toHaveFocus();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(input).toHaveFocus());
    expect(input).toHaveValue("");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await user.type(input, "dark");
    await user.keyboard("{ArrowDown}{Enter}");
    await waitFor(() => expect(screen.getByText("Theme target")).toHaveFocus());
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
  it("ignores modified navigation and repeated Enter on both the input and a result", async () => {
    const user = userEvent.setup();
    search();
    const input = screen.getByRole("searchbox", { name: "搜索设置" });
    await user.type(input, "dark");
    const result = screen.getByRole("button", { name: /主题/ });
    expect(input).toHaveAttribute(
      "aria-controls",
      screen.getByRole("dialog").id,
    );
    await user.keyboard("{Shift>}{ArrowDown}{Enter}{/Shift}");
    expect(input).toHaveFocus();
    expect(fireEvent.keyDown(input, { key: "Enter", repeat: true })).toBe(
      false,
    );
    await user.keyboard("{ArrowUp}");
    expect(result).toHaveFocus();
    expect(fireEvent.keyDown(result, { key: "Enter", repeat: true })).toBe(
      false,
    );
    fireEvent.keyDown(result, { key: "ArrowUp", isComposing: true });
    expect(result).toHaveFocus();
    await user.keyboard("{ArrowDown}");
    expect(input).toHaveFocus();
    expect(input).toHaveValue("dark");
    await user.keyboard("{Escape}");
    expect(input).not.toHaveAttribute("aria-controls");
  });
  it("focuses deep links on entry and repeated navigation to the same setting", () => {
    search("/settings?focus=theme");
    const target = screen.getByText("Theme target");
    expect(target).toHaveFocus();
    screen.getByRole("searchbox").focus();
    fireEvent.click(screen.getByText("Locate again"));
    expect(target).toHaveFocus();
  });
  it("returns to the top and focuses search on every settings request", () => {
    search("/settings?focus=search");
    const input = screen.getByRole("searchbox", { name: "搜索设置" });
    expect(input).toHaveFocus();
    const main = screen.getByRole("main");
    main.scrollTop = 400;
    fireEvent.change(input, { target: { value: "dark" } });
    fireEvent.click(screen.getByText("Open settings again"));
    expect(main.scrollTop).toBe(0);
    expect(input).toHaveFocus();
    expect(input).toHaveValue("");
  });
  it("locates the desktop section and gives a specific valid focus target priority", () => {
    const view = search("/settings?section=desktop");
    expect(screen.getByText("Desktop target")).toHaveFocus();
    view.unmount();
    search("/settings?section=desktop&focus=background");
    expect(screen.getByText("Background target")).toHaveFocus();
  });
  it("locates the update section and prioritizes a valid specific setting", () => {
    const view = search("/settings?section=updates&focus=unknown");
    expect(screen.getByText("Updates target")).toHaveFocus();
    view.unmount();
    search("/settings?section=updates&focus=autoUpdates");
    expect(screen.getByText("Automatic updates target")).toHaveFocus();
  });
});
