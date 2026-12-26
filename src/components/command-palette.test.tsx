import { MemoryRouter } from "react-router-dom";
import { useState } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AppCommand } from "@/commands/types";
import { CommandsContext } from "@/providers/commands-context";
import { CommandPalette } from "./command-palette";
import ShortcutReference from "./shortcut-reference";

vi.mock("@/providers/i18n", async () => {
  const { createTranslator } = await import("@/i18n/translate");
  const { en } = await import("@/i18n/en");
  return { useI18n: () => ({ t: createTranslator(en), language: "en" }) };
});

const execute = vi.fn(async () => true);
const commands: AppCommand[] = [
  {
    id: "settings",
    labelKey: "nav.settings",
    group: "navigation",
    run: () => {},
  },
  {
    id: "registered-command",
    labelKey: "common.save",
    label: "Registered action",
    group: "tools",
    run: () => {},
  },
  {
    id: "unavailable",
    labelKey: "nav.settings",
    label: "Unavailable action",
    group: "tools",
    available: () => false,
    run: () => {},
  },
];
function Palette({
  shortcutHelp = false,
  registered = commands,
}: {
  shortcutHelp?: boolean;
  registered?: AppCommand[];
} = {}) {
  const [paletteOpen, setPaletteOpen] = useState(true);
  return (
    <MemoryRouter>
      <CommandsContext.Provider
        value={{
          commands: registered,
          register: () => () => {},
          paletteOpen,
          shortcutHelp,
          setPaletteOpen,
          execute,
          aboutOpen: false,
          setAboutOpen: () => {},
          fullscreen: false,
        }}
      >
        <CommandPalette />
      </CommandsContext.Provider>
    </MemoryRouter>
  );
}
beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

it("filters without reevaluating command availability on every keystroke", async () => {
  const user = userEvent.setup();
  const available = vi.fn(() => true);
  const registered = commands.map((command) =>
    command.id === "settings" ? { ...command, available } : command,
  );
  render(<Palette registered={registered} />);
  const input = await screen.findByRole("combobox", { name: "Quick actions" });
  expect(available).toHaveBeenCalled();
  available.mockClear();
  await user.type(input, "Settings");
  expect(screen.getAllByRole("option")).toHaveLength(1);
  await user.clear(input);
  expect(screen.getAllByRole("option")).toHaveLength(2);
  expect(available).not.toHaveBeenCalled();
  await user.type(input, "Registered action{Enter}");
  expect(execute).toHaveBeenCalledExactlyOnceWith("registered-command");
});

it("drops fuzzy false positives for literal names and restores abbreviation search", async () => {
  render(
    <Palette
      registered={[
        ...commands,
        {
          id: "tools:diagnostics",
          group: "tools",
          label: "Station health",
          labelKey: "common.save",
          keywords: ["s-t-a-t-u-s"],
          run: () => {},
        },
        {
          id: "status",
          group: "tools",
          label: "Port status",
          labelKey: "common.save",
          keywords: ["line status"],
          run: () => {},
        },
      ]}
    />,
  );
  const input = await screen.findByRole("combobox", { name: "Quick actions" });
  fireEvent.change(input, { target: { value: "STATUS" } });
  expect(screen.getAllByRole("option")).toHaveLength(1);
  expect(screen.getByRole("option", { name: "Port status" })).toBeVisible();
  fireEvent.change(input, { target: { value: "sthlth" } });
  expect(screen.getByRole("option", { name: "Station health" })).toBeVisible();
  fireEvent.change(input, { target: { value: "status" } });
  expect(screen.getAllByRole("option")).toHaveLength(1);
});

it("filters registered application actions", async () => {
  render(<Palette />);
  fireEvent.change(
    await screen.findByRole("combobox", { name: "Quick actions" }),
    {
      target: { value: "settings" },
    },
  );
  expect(screen.getByRole("option", { name: "Settings" })).toBeVisible();
});

it("executes registered commands and closes the palette while excluding unavailable actions", async () => {
  const user = userEvent.setup();
  render(<Palette />);
  const registered = await screen.findByRole("option", {
    name: "Registered action",
  });
  expect(
    screen.queryByRole("option", { name: "Unavailable action" }),
  ).not.toBeInTheDocument();
  await user.click(registered);
  expect(execute).toHaveBeenCalledExactlyOnceWith("registered-command");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

it("keeps held Enter out of the selected command but allows fresh Enter", async () => {
  render(<Palette />);
  const input = await screen.findByRole("combobox", { name: "Quick actions" });
  fireEvent.change(input, { target: { value: "Registered action" } });
  const item = await screen.findByRole("option", { name: "Registered action" });
  expect(item).toHaveAttribute("aria-selected", "true");
  for (const init of [
    { repeat: true },
    { isComposing: true },
    { keyCode: 229 },
  ]) {
    fireEvent.keyDown(input, { key: "Enter", ...init });
    expect(execute).not.toHaveBeenCalled();
  }
  fireEvent.keyDown(input, { key: "Enter" });
  expect(execute).toHaveBeenCalledExactlyOnceWith("registered-command");
});

it("requires a new selection if a same-name command replaces the selected target", async () => {
  const command = commands[1]!;
  const view = render(<Palette registered={[command]} />);
  const input = await screen.findByRole("combobox", { name: "Quick actions" });
  fireEvent.change(input, { target: { value: "Registered" } });
  const replacement = { ...command, id: "other-session" };
  view.rerender(<Palette registered={[replacement]} />);
  expect(await screen.findByRole("status")).toHaveTextContent(
    "action or target changed",
  );
  fireEvent.keyDown(input, { key: "Enter" });
  expect(execute).not.toHaveBeenCalled();
  fireEvent.keyDown(input, { key: "ArrowDown", isComposing: true });
  expect(screen.getByRole("status")).toBeVisible();
  fireEvent.keyDown(input, { key: "ArrowDown" });
  expect(screen.queryByRole("status")).not.toBeInTheDocument();
  fireEvent.keyDown(input, { key: "Enter" });
  expect(execute).toHaveBeenCalledExactlyOnceWith("other-session");
});

it("allows searching again after a selected action disappears without blocking unrelated changes", async () => {
  const view = render(<Palette registered={commands} />);
  const input = await screen.findByRole("combobox", { name: "Quick actions" });
  fireEvent.change(input, { target: { value: "Registered" } });
  view.rerender(<Palette registered={[commands[1]!]} />);
  expect(screen.queryByRole("status")).not.toBeInTheDocument();
  view.rerender(<Palette registered={[commands[0]!]} />);
  expect(await screen.findByRole("status")).toBeVisible();
  fireEvent.change(input, { target: { value: "Settings" } });
  expect(screen.queryByRole("status")).not.toBeInTheDocument();
  fireEvent.keyDown(input, { key: "Enter" });
  expect(execute).toHaveBeenCalledExactlyOnceWith("settings");
});

it("shows an empty state for unmatched commands", async () => {
  render(<Palette />);
  fireEvent.change(
    await screen.findByRole("combobox", { name: "Quick actions" }),
    {
      target: { value: "unmatched" },
    },
  );
  expect(screen.getByText("No matching actions")).toBeVisible();
});

it("finds editor keys and marks collisions between available registered commands", async () => {
  render(
    <Palette
      shortcutHelp
      registered={commands.map((command) => ({
        ...command,
        shortcuts: [{ key: "F8" }],
      }))}
    />,
  );
  const search = await screen.findByRole("searchbox", {
    name: "Search keyboard shortcuts",
  });
  fireEvent.change(search, { target: { value: "F8" } });
  expect(
    screen.getAllByText("Shortcut is shared by multiple actions"),
  ).toHaveLength(2);
  expect(screen.queryByText("Unavailable action")).not.toBeInTheDocument();
  fireEvent.change(search, { target: { value: "enter hex" } });
  expect(screen.getByText("Send draft")).toBeVisible();
  expect(
    screen.getByText("Send editor in Text, Line or HEX mode"),
  ).toBeVisible();
  expect(screen.queryByText("Registered action")).not.toBeInTheDocument();
  expect(execute).not.toHaveBeenCalled();
});

it.each([false, true])(
  "restores focus after the saved shortcut is enabled unless focus moved (%s)",
  async (moved) => {
    const user = userEvent.setup();
    const changeBinding = vi.fn(async () => {});
    const view = (pending: boolean) => (
      <ShortcutReference
        context={{
          commands,
          setPaletteOpen: vi.fn(),
          globalSend: {
            binding: undefined,
            system: undefined,
            registerTarget: undefined,
            pending,
            changeBinding,
            openSystemSettings: vi.fn(),
          },
        }}
      />
    );
    const { rerender } = render(view(false));
    const change = screen.getByRole("button", {
      name: /Change shortcut for Global send/,
    });
    await user.click(change);
    const capture = screen.getByRole("textbox", { name: /Change shortcut/ });
    fireEvent.keyDown(capture, {
      key: "F9",
      code: "F9",
      ctrlKey: true,
      shiftKey: true,
    });
    rerender(view(true));
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(changeBinding).toHaveBeenCalledOnce();
    expect(capture).not.toBeInTheDocument();
    expect(change).toBeDisabled();
    const search = screen.getByRole("searchbox");
    if (moved) await user.click(search);
    rerender(view(false));
    expect(moved ? search : change).toHaveFocus();
  },
);

it("closes shortcut search with one Escape before the dialog listener is ready", () => {
  const close = vi.fn();
  render(<ShortcutReference context={{ commands, setPaletteOpen: close }} />);
  const search = screen.getByRole("searchbox");
  search.focus();
  fireEvent.keyDown(search, { key: "Escape", isComposing: true });
  fireEvent.keyDown(search, { key: "Escape", repeat: true });
  fireEvent.keyDown(search, { key: "Escape", keyCode: 229 });
  expect(close).not.toHaveBeenCalled();
  expect(fireEvent.keyDown(search, { key: "Escape" })).toBe(false);
  expect(close).toHaveBeenCalledExactlyOnceWith(false);
});

it("recognizes an unidentified Escape by physical code only in the focused shortcut search", () => {
  const close = vi.fn();
  render(<ShortcutReference context={{ commands, setPaletteOpen: close }} />);
  const search = screen.getByRole("searchbox");
  const key = { key: "Unidentified", code: "Escape" };
  fireEvent.keyDown(search, key);
  search.focus();
  fireEvent.keyDown(search, { key: "Unidentified", code: "KeyA" });
  expect(close).not.toHaveBeenCalled();
  fireEvent.keyDown(search, key);
  expect(close).toHaveBeenCalledExactlyOnceWith(false);
});

it("keeps the shortcut dialog open for IME or repeated Escape before a fresh press", async () => {
  render(<Palette shortcutHelp />);
  const search = await screen.findByRole("searchbox");
  search.focus();
  for (const detail of [
    { isComposing: true },
    { keyCode: 229 },
    { repeat: true },
  ]) {
    fireEvent.keyDown(search, { key: "Escape", ...detail });
    expect(search).toHaveFocus();
  }
  fireEvent.keyDown(search, { key: "Escape" });
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});
