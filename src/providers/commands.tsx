import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  BookOpenIcon,
  AppWindowIcon,
  Code2Icon,
  CommandIcon,
  ExpandIcon,
  InfoIcon,
  KeyboardIcon,
  LogOutIcon,
  Maximize2Icon,
  Minimize2Icon,
  MinimizeIcon,
  MinusIcon,
  MonitorIcon,
  PanelLeftIcon,
  PanelTopIcon,
  SettingsIcon,
  SunMoonIcon,
  XIcon,
} from "lucide-react";
import { dismissNotification, notifyMessage } from "@/lib/notifications";
import { APP_CONFIG } from "@/config/app";
import {
  byteSearchCommand,
  paneFocusCommands,
  viewNavigationCommands,
} from "@/commands/view-navigation";
import {
  commandAvailable,
  shortcutAvailable,
  type AppCommand,
} from "@/commands/types";
import {
  fixedShortcutOwner,
  SHORTCUT_HELP_KEY,
  isEditingShortcut,
  sameShortcut,
  type Shortcut,
} from "@/commands/shortcuts";
import type { ShortcutBinding } from "@/lib/generated/bindings";
import { SETTINGS_SEARCH_ENTRIES } from "@/commands/settings-search";
import { SETTINGS_ICONS } from "@/lib/settings-icons";
import { THEME_CHOICES } from "@/lib/theme-choices";
import { useLatestTranslator } from "@/hooks/use-latest-translator";
import { useThemeSwitch } from "@/hooks/use-theme-switch";
import { requestWindowAction } from "@/hooks/use-window-action";
import { useCompactBrowserNavigation } from "@/components/use-title-layout";
import { showHelpLinkFailure } from "@/components/help-link-notice";
import { useOpenExternal } from "@/hooks/use-external-links";
import { useWindowMaximize } from "@/hooks/use-window-maximize";
import { useFullscreen } from "@/hooks/use-fullscreen";
import { nativeErrorCode, nativeErrorText } from "@/lib/native-error";
import { closeWindow, isTauri, minimizeWindow, quitApp } from "@/lib/tauri";
import { useSettings } from "@/providers/settings";
import { APP_ROUTES, settingsLocation } from "@/routes";
import {
  ActivityNavigationContext,
  CommandsContext,
  dispatchCommandShortcut,
} from "./commands-context";
import { useGlobalSendShortcut } from "./use-global-send-shortcut";

export function CommandsProvider({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const openHelp = useOpenExternal(showHelpLinkFailure);
  const { settings, update, sharedBlock } = useSettings();
  const sidebarAction = settings.sidebarCollapsed
    ? "layout.expandSidebar"
    : "layout.collapseSidebar";
  const { setTheme, toggle } = useThemeSwitch();
  const themeToggle = useRef(toggle);
  useLayoutEffect(() => {
    themeToggle.current = toggle;
  }, [toggle]);
  const t = useLatestTranslator();
  const { fullscreen, change: changeFullscreen } = useFullscreen();
  const compactBrowser = useCompactBrowserNavigation(fullscreen);
  const { maximized, toggleMaximize } = useWindowMaximize();
  const [overlay, setOverlay] = useState<"actions" | "shortcuts" | null>(null);
  const setPaletteOpen = useCallback((open: boolean) => {
    setOverlay(open ? "actions" : null);
  }, []);
  const [aboutOpen, setAboutOpen] = useState(false);
  const globalSend = useGlobalSendShortcut(
    pathname !== "/" || overlay !== null || aboutOpen,
  );
  const [registrations, setRegistrations] = useState<
    Map<symbol, readonly AppCommand[]>
  >(() => new Map());
  const running = useRef(new Set<string>());
  // 请求属于发起窗口。切换页面保留结果，销毁窗口后结束反馈。
  useLayoutEffect(() => {
    const active = running.current;
    return () => active.clear();
  }, []);
  const paletteReturnFocus = useRef<HTMLElement | null>(null);
  const revealActivityPage = useCallback(
    (pageId: string) => {
      const path = pageId === "workbench" ? "/" : `/${pageId}`;
      if (
        path !== pathname &&
        APP_ROUTES.some((route) => route.path === path && !route.hidden)
      )
        navigate(path, { replace: true });
    },
    [navigate, pathname],
  );

  const builtins = useMemo<AppCommand[]>(
    () => [
      ...viewNavigationCommands(),
      ...paneFocusCommands(),
      byteSearchCommand(),
      ...APP_ROUTES.filter(
        (route) => route.path !== "/settings" && !route.hidden,
      ).map((route) => ({
        id: `navigate:${route.path}`,
        labelKey: route.labelKey,
        group: "navigation" as const,
        icon: route.icon,
        keywords: [route.path],
        run: () => navigate(route.path),
      })),
      {
        id: "command-palette",
        labelKey: "commands.open",
        group: "navigation",
        icon: CommandIcon,
        shortcuts: [{ key: "k", primary: true, allowInEditable: true }],
        rebindable: true,
        run: () =>
          setOverlay((mode) => (mode === "actions" ? null : "actions")),
      },
      ...SETTINGS_SEARCH_ENTRIES.map((entry) => ({
        id: `settings:${entry.id}`,
        labelKey: entry.commandLabelKey ?? entry.labelKey,
        group: "settings" as const,
        icon: SETTINGS_ICONS[entry.id],
        keywords: [...entry.keywords],
        keywordKeys: entry.commandLabelKey
          ? [entry.labelKey, ...(entry.searchKeys ?? [])]
          : entry.searchKeys,
        available: entry.desktopOnly ? isTauri : undefined,
        run: () => navigate(settingsLocation(entry.id)),
      })),
      {
        id: "open-settings",
        labelKey: "title.settings",
        group: "navigation",
        icon: SettingsIcon,
        shortcuts: [{ key: ",", primary: true }],
        rebindable: true,
        run: () =>
          navigate("/settings?focus=search", {
            replace: pathname === "/settings",
          }),
      },
      {
        id: "toggle-sidebar",
        labelKey: compactBrowser
          ? settings.sidebarCollapsed
            ? "layout.expandSidebarWide"
            : "layout.collapseSidebarWide"
          : sidebarAction,
        keywordKeys: compactBrowser
          ? ["layout.toggleSidebar", sidebarAction]
          : ["layout.toggleSidebar"],
        selectionScope: String(settings.sidebarCollapsed),
        group: "appearance",
        icon: PanelLeftIcon,
        shortcuts: [{ key: "b", primary: true }],
        rebindable: true,
        run: () => update({ sidebarCollapsed: !settings.sidebarCollapsed }),
      },
      {
        id: "toggle-menu",
        labelKey: settings.menuBar ? "title.hideMenu" : "title.toggleMenu",
        selectionScope: String(settings.menuBar),
        group: "appearance",
        icon: PanelTopIcon,
        run: () => update({ menuBar: !settings.menuBar }),
      },
      {
        id: "toggle-fullscreen",
        labelKey: fullscreen ? "title.exitFullscreen" : "title.fullscreen",
        group: "window",
        icon: fullscreen ? MinimizeIcon : ExpandIcon,
        shortcuts: [{ key: "F11", allowInEditable: true }],
        rebindable: true,
        available: () => isTauri() || !!document.fullscreenEnabled,
        run: () => changeFullscreen(),
      },
      {
        id: "exit-fullscreen",
        labelKey: "title.exitFullscreen",
        group: "window",
        icon: MinimizeIcon,
        shortcuts: [{ key: "Escape", allowInEditable: true }],
        available: () => fullscreen,
        run: () => changeFullscreen(false),
      },
      {
        id: "toggle-theme",
        labelKey: "title.toggleTheme",
        group: "appearance",
        icon: SunMoonIcon,
        available: () => !sharedBlock,
        run: () => themeToggle.current(),
      },
      ...THEME_CHOICES.map(({ value, labelKey, icon }) => ({
        id: `theme-${value}`,
        labelKey,
        group: "appearance" as const,
        icon,
        available: () => !sharedBlock,
        run: () => setTheme(value),
      })),
      {
        id: "minimize-window",
        labelKey: "title.minimize",
        group: "window",
        icon: MinusIcon,
        available: isTauri,
        run: minimizeWindow,
      },
      {
        id: "toggle-maximize",
        labelKey: maximized ? "title.restore" : "title.maximize",
        group: "window",
        icon: maximized ? Minimize2Icon : Maximize2Icon,
        available: isTauri,
        run: toggleMaximize,
      },
      {
        id: "close-window",
        labelKey: "title.close",
        group: "window",
        icon: XIcon,
        available: isTauri,
        run: closeWindow,
      },
      {
        id: "quit",
        labelKey: "title.quit",
        group: "window",
        icon: LogOutIcon,
        available: isTauri,
        run: quitApp,
      },
      {
        id: "keyboard-shortcuts",
        labelKey: "commands.shortcuts",
        group: "help",
        icon: KeyboardIcon,
        shortcuts: [SHORTCUT_HELP_KEY],
        run: () =>
          setOverlay((mode) => (mode === "shortcuts" ? null : "shortcuts")),
      },
      {
        id: "open-docs",
        labelKey: "title.docs",
        group: "help",
        icon: BookOpenIcon,
        run: () => openHelp(APP_CONFIG.docsUrl),
      },
      {
        id: "open-repo",
        labelKey: "title.repo",
        group: "help",
        icon: Code2Icon,
        run: () => openHelp(APP_CONFIG.repositoryUrl),
      },
      {
        id: "about",
        labelKey: "title.about",
        group: "help",
        icon: InfoIcon,
        run: () => setAboutOpen(true),
      },
      {
        id: "open-desktop",
        labelKey: "desktop.settingsTitle",
        group: "settings",
        icon: MonitorIcon,
        run: () => navigate("/settings?section=desktop"),
      },
      {
        id: "open-window",
        labelKey: "commands.openWindow",
        group: "window",
        icon: AppWindowIcon,
        available: isTauri,
        rebindable: true,
        viewShortcut: isTauri(),
        run: () => requestWindowAction("open-window"),
      },
      {
        id: "recover-main-window",
        labelKey: "commands.recoverMainWindow",
        keywordKeys: ["commands.findWindow"],
        group: "window",
        icon: MonitorIcon,
        available: isTauri,
        rebindable: true,
        viewShortcut: isTauri(),
        run: () => requestWindowAction("recover-main-window"),
      },
    ],
    [
      navigate,
      openHelp,
      pathname,
      fullscreen,
      changeFullscreen,
      maximized,
      toggleMaximize,
      setTheme,
      sharedBlock,
      settings.menuBar,
      settings.sidebarCollapsed,
      compactBrowser,
      sidebarAction,
      update,
    ],
  );

  const commands = useMemo(() => {
    const result = new Map(builtins.map((command) => [command.id, command]));
    for (const registration of registrations.values())
      for (const command of registration) result.set(command.id, command);
    return [...result.values()].map<AppCommand>((command) => {
      const defaultShortcut = command.shortcuts?.[0];
      if (!command.rebindable) return command;
      const binding = settings.shortcutOverrides?.[command.id];
      if (!binding) return { ...command, defaultShortcut };
      const shortcut: Shortcut = {
        ...(defaultShortcut ?? { allowInEditable: true }),
        ...binding,
      };
      const owner = fixedShortcutOwner(shortcut);
      if (owner)
        return {
          ...command,
          defaultShortcut,
          shortcuts: undefined,
          inactiveShortcut: { binding: shortcut, owner },
        };
      if (shortcut.allowInEditable && isEditingShortcut(shortcut)) {
        // Legacy overrides must leave text editing intact without forwarding
        // formerly reserved keystrokes to a connected ANSI device.
        shortcut.allowInEditable = false;
        shortcut.allowInTerminal = true;
      }
      return { ...command, defaultShortcut, shortcuts: [shortcut] };
    });
  }, [builtins, registrations, settings.shortcutOverrides]);

  const changeShortcut = useCallback(
    (id: string, binding?: ShortcutBinding) => {
      const selected = commands.find((command) => command.id === id);
      if (!selected?.rebindable || !shortcutAvailable(selected)) return;
      if (binding && fixedShortcutOwner(binding)) return;
      const shortcutOverrides: Record<string, ShortcutBinding> = {
        ...settings.shortcutOverrides,
      };
      if (
        !binding ||
        (selected.defaultShortcut &&
          sameShortcut(selected.defaultShortcut, binding))
      )
        delete shortcutOverrides[id];
      else shortcutOverrides[id] = binding;
      update({ shortcutOverrides });
    },
    [commands, settings.shortcutOverrides, update],
  );

  const register = useCallback((items: readonly AppCommand[]) => {
    const token = Symbol("commands");
    setRegistrations((current) => new Map(current).set(token, items));
    return () => {
      setRegistrations((current) => {
        const next = new Map(current);
        next.delete(token);
        return next;
      });
    };
  }, []);

  const execute = useCallback(
    async (id: string) => {
      const command = commands.find((item) => item.id === id);
      if (!command || !commandAvailable(command) || running.current.has(id))
        return false;
      const windowFailure =
        id === "open-window"
          ? "desktop.openWindowFailed"
          : id === "recover-main-window"
            ? "desktop.recoverWindowFailed"
            : undefined;
      running.current.add(id);
      try {
        const result = command.run();
        if (result) await result;
        if (windowFailure && running.current.has(id)) dismissNotification(id);
        return true;
      } catch (error) {
        if (!running.current.has(id)) return false;
        if (windowFailure) {
          const code = nativeErrorCode(error);
          const message =
            code && code !== "WINDOW_ERROR"
              ? nativeErrorText(error, t)
              : t(windowFailure);
          notifyMessage("error", message, { id });
        } else notifyMessage("error", nativeErrorText(error, t));
        return false;
      } finally {
        running.current.delete(id);
      }
    },
    [commands, t],
  );

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      dispatchCommandShortcut(event, { commands, execute });
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [commands, execute]);

  const value = useMemo(
    () => ({
      commands,
      execute,
      register,
      paletteOpen: overlay !== null,
      paletteReturnFocus,
      shortcutHelp: overlay === "shortcuts",
      changeShortcut,
      globalSend,
      setPaletteOpen,
      aboutOpen,
      setAboutOpen,
      fullscreen,
    }),
    [
      commands,
      execute,
      register,
      overlay,
      changeShortcut,
      globalSend,
      setPaletteOpen,
      aboutOpen,
      fullscreen,
    ],
  );
  return (
    <CommandsContext.Provider value={value}>
      <ActivityNavigationContext.Provider value={revealActivityPage}>
        {children}
      </ActivityNavigationContext.Provider>
    </CommandsContext.Provider>
  );
}

export function useCommands() {
  const value = useContext(CommandsContext);
  if (!value) throw new Error("useCommands requires CommandsProvider");
  return value;
}

/** 注册引用稳定的命令数组；清理时恢复该功能覆盖的命令 */
export function useRegisterCommands(commands: readonly AppCommand[]) {
  const { register } = useCommands();
  useEffect(() => register(commands), [commands, register]);
}
