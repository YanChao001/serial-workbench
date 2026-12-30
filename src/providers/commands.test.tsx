import { type ReactNode } from "react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { SaveIcon } from "lucide-react";
import type { AppCommand } from "@/commands/types";
import { CommandPalette } from "@/components/command-palette";
import { CommandMenuItem } from "@/components/command-menu-item";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { I18nProvider } from "@/providers/i18n";
import {
  SettingsProvider,
  STORAGE_KEY,
  useSettings,
} from "@/providers/settings";
import { CommandsProvider, useCommands, useRegisterCommands } from "./commands";

const theme = vi.hoisted(() => ({ setTheme: vi.fn(), toggle: vi.fn() }));
vi.mock("@/hooks/use-theme-switch", () => ({
  useThemeSwitch: () => ({ resolvedTheme: "light", ...theme }),
}));
vi.mock("@/lib/tauri", () => ({
  isTauri: () => false,
  minimizeWindow: vi.fn(),
  closeWindow: vi.fn(),
  quitApp: vi.fn(),
  toggleMaximizeWindow: vi.fn(),
  openExternal: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("@/routes", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/routes")>()),
  APP_ROUTES: [
    { path: "/", labelKey: "nav.overview", icon: () => null },
    {
      path: "/diagnostics",
      labelKey: "nav.diagnostics",
      icon: () => null,
      hidden: true,
    },
    {
      path: "/recovery",
      labelKey: "recovery.title",
      icon: () => null,
      hidden: true,
    },
  ],
}));

async function paletteInput() {
  expect(screen.getByRole("dialog", { name: "快速操作" })).toBeVisible();
  // 弹窗先挂载，搜索框由按需加载的命令面板提供。
  await act(async () => {
    await import("@/components/command-actions");
  });
  return screen.findByRole("combobox", { name: "快速操作" });
}

function RegisteredActions({ items }: { items: readonly AppCommand[] }) {
  useRegisterCommands(items);
  return null;
}
function Probe() {
  const commands = useCommands();
  const { settings, update } = useSettings();
  const { pathname, search } = useLocation();
  return (
    <>
      <output data-testid="collapsed">
        {String(settings.sidebarCollapsed)}
      </output>
      <output data-testid="location">
        {pathname}
        {search}
      </output>
      <input aria-label="Editor" />
      <button onClick={() => void commands.execute("test")}>Run action</button>
      <button onClick={() => void commands.execute("theme-light")}>
        Light
      </button>
      <button onClick={() => void commands.execute("navigate:/")}>Home</button>
      <button onClick={() => void commands.execute("open-settings")}>
        Open settings
      </button>
      <button onClick={() => void commands.execute("open-desktop")}>
        Window settings
      </button>
      <button onClick={() => void commands.execute("open-window")}>
        Window options
      </button>
      <button onClick={() => void commands.execute("settings:updates")}>
        Update settings
      </button>
      <button onClick={() => update({ language: "en" })}>English</button>
      <button onClick={() => commands.setPaletteOpen(true)}>Palette</button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button>Actions menu</button>
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <CommandMenuItem id="test" />
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}
function Harness({
  children,
  initialPath = "/",
}: {
  children?: ReactNode;
  initialPath?: string;
}) {
  return (
    <MemoryRouter initialEntries={[initialPath]}>
      <SettingsProvider>
        <I18nProvider>
          <CommandsProvider>
            {children}
            <Probe />
            <CommandPalette />
          </CommandsProvider>
        </I18nProvider>
      </SettingsProvider>
    </MemoryRouter>
  );
}

describe("unified application commands", () => {
  it("accepts consecutive synchronous theme choices without waiting for a microtask", () => {
    function RapidChoices() {
      const { execute } = useCommands();
      return (
        <button
          onClick={() => {
            void execute("toggle-theme");
            void execute("toggle-theme");
          }}
        >
          Rapid theme choices
        </button>
      );
    }
    render(
      <Harness>
        <RapidChoices />
      </Harness>,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Rapid theme choices" }),
    );
    expect(theme.toggle).toHaveBeenCalledTimes(2);
  });
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ language: "zh" }));
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    Element.prototype.scrollIntoView = vi.fn();
    vi.clearAllMocks();
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("shares keyboard actions and protects editing while allowing the palette from inputs", async () => {
    render(<Harness />);
    expect(screen.getByTestId("collapsed")).toHaveTextContent("true");
    fireEvent.keyDown(document.body, { key: "b", ctrlKey: true });
    expect(screen.getByTestId("collapsed")).toHaveTextContent("false");
    const editor = screen.getByRole("textbox", { name: "Editor" });
    fireEvent.keyDown(editor, { key: "b", ctrlKey: true });
    fireEvent.keyDown(document.body, {
      key: "b",
      ctrlKey: true,
      isComposing: true,
    });
    expect(screen.getByTestId("collapsed")).toHaveTextContent("false");
    fireEvent.keyDown(editor, { key: "k", ctrlKey: true });
    const input = await paletteInput();
    expect(input).toHaveFocus();
    expect(
      screen.queryByRole("option", { name: /最小化/ }),
    ).not.toBeInTheDocument();
    fireEvent.change(input, { target: { value: "theme" } });
    const settingsTheme = await screen.findByRole("option", { name: "主题" });
    fireEvent.click(settingsTheme);
    await waitFor(() =>
      expect(screen.getByTestId("location")).toHaveTextContent(
        "/settings?focus=theme",
      ),
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("restores overridden actions on feature unmount and prevents duplicate in-flight execution", async () => {
    let resolve!: () => void;
    const run = vi.fn(
      () =>
        new Promise<void>((done) => {
          resolve = done;
        }),
    );
    const override = vi.fn();
    const items: AppCommand[] = [
      { id: "test", labelKey: "common.save", group: "tools", run },
      {
        id: "theme-light",
        labelKey: "title.light",
        group: "appearance",
        run: override,
      },
    ];
    const view = render(
      <Harness>
        <RegisteredActions items={items} />
      </Harness>,
    );
    fireEvent.click(screen.getByText("Light"));
    expect(override).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByText("Run action"));
    fireEvent.click(screen.getByText("Run action"));
    expect(run).toHaveBeenCalledOnce();
    await act(async () => resolve());
    view.rerender(<Harness />);
    fireEvent.click(screen.getByText("Light"));
    expect(theme.setTheme).toHaveBeenCalledWith("light");
  });

  it("uses the current language when an asynchronous command fails", async () => {
    let reject!: (error: Error) => void;
    const items: AppCommand[] = [
      {
        id: "test",
        labelKey: "common.save",
        group: "tools",
        run: () =>
          new Promise((_, fail) => {
            reject = fail;
          }),
      },
    ];
    render(
      <Harness>
        <RegisteredActions items={items} />
      </Harness>,
    );
    fireEvent.click(screen.getByText("Run action"));
    fireEvent.click(screen.getByText("English"));
    await act(async () => reject(new Error("offline")));
    expect(toast.error).toHaveBeenCalledWith("Operation failed: offline");
  });

  it("opens shared settings but ignores the native window switch in a browser", () => {
    render(<Harness />);
    fireEvent.click(screen.getByText("Window settings"));
    expect(screen.getByTestId("location")).toHaveTextContent(
      "/settings?section=desktop",
    );
    fireEvent.click(screen.getByText("Window options"));
    expect(screen.getByTestId("location")).toHaveTextContent(
      "/settings?section=desktop",
    );
    fireEvent.click(screen.getByText("Update settings"));
    expect(screen.getByTestId("location")).toHaveTextContent(
      "/settings?focus=updates",
    );
  });
  it("opens settings at its search field and omits browser page commands", async () => {
    render(<Harness />);
    fireEvent.click(screen.getByText("Open settings"));
    expect(screen.getByTestId("location")).toHaveTextContent(
      "/settings?focus=search",
    );
    fireEvent.click(screen.getByText("Palette"));
    const input = await screen.findByRole("combobox");
    for (const label of ["重新加载", "复制地址", "全选", "将主窗口移回主屏"]) {
      fireEvent.change(input, {
        target: { value: label },
      });
      expect(
        screen.queryByRole("option", { name: new RegExp(label) }),
      ).not.toBeInTheDocument();
    }
  });
  it("finds the combined recovery destination without exposing the legacy recovery command", async () => {
    render(<Harness />);
    fireEvent.click(screen.getByText("Palette"));
    const input = await paletteInput();
    fireEvent.change(input, { target: { value: "恢复" } });
    const destination = await screen.findByRole("option", {
      name: "诊断与恢复",
    });
    expect(
      screen.queryByRole("option", { name: "启动故障恢复" }),
    ).not.toBeInTheDocument();
    fireEvent.click(destination);
    expect(screen.getByTestId("location")).toHaveTextContent(
      "/settings?focus=recovery",
    );
  });

  it("dispatches registered commands from menus with the same availability", async () => {
    const run = vi.fn();
    const items: AppCommand[] = [
      {
        id: "test",
        labelKey: "common.save",
        group: "tools",
        icon: SaveIcon,
        run,
      },
    ];
    render(
      <Harness>
        <RegisteredActions items={items} />
      </Harness>,
    );
    fireEvent.keyDown(screen.getByText("Actions menu"), { key: "ArrowDown" });
    const item = await screen.findByRole("menuitem", { name: "保存" });
    expect(item).not.toHaveAttribute("aria-keyshortcuts");
    expect(item.querySelector("svg")).toHaveClass("lucide-save", "size-4");
    expect(item.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
    fireEvent.click(item);
    expect(run).toHaveBeenCalledOnce();
  });

  it("does not announce a disabled menu shortcut as active", async () => {
    const items: AppCommand[] = [
      {
        id: "test",
        labelKey: "common.save",
        group: "tools",
        shortcuts: [{ key: "F7" }],
        available: () => false,
        run: vi.fn(),
      },
    ];
    render(
      <Harness>
        <RegisteredActions items={items} />
      </Harness>,
    );
    fireEvent.keyDown(screen.getByText("Actions menu"), { key: "ArrowDown" });
    const item = await screen.findByRole("menuitem", { name: "保存" });
    expect(item).toHaveAttribute("aria-disabled", "true");
    expect(item).not.toHaveAttribute("aria-keyshortcuts");
    expect(item).toHaveTextContent("F7");
  });
});
