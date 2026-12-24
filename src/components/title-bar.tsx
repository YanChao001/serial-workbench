import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  Maximize2Icon,
  MenuIcon,
  PanelTopIcon,
  MinimizeIcon,
  MinusIcon,
  MonitorIcon,
  MoonIcon,
  SunIcon,
  SearchIcon,
  XIcon,
  ExpandIcon,
  AppWindowIcon,
  HourglassIcon,
} from "lucide-react";
import { version as buildVersion } from "../../package.json";
import { useWindowActionPending } from "@/hooks/use-window-action";
import { useTitleLayout } from "./use-title-layout";
import { AboutLicenses } from "./about-licenses";
import { APP_CONFIG } from "@/config/app";
import appIcon from "../../resources/branding/app-icon.svg";
import { CommandMenuItem } from "@/components/command-menu-item";
import { Button } from "@/components/ui/button";
import { CompactNavigation } from "@/components/compact-navigation";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useThemeSwitch } from "@/hooks/use-theme-switch";
import { useI18n } from "@/providers/i18n";
import { isMacOS } from "@/lib/platform";
import { useSettings } from "@/providers/settings";
import { useCommands } from "@/providers/commands";
import {
  ariaShortcut,
  formatShortcut,
  isInitialShortcutPress,
} from "@/commands/shortcuts";
import { guardControlActivation } from "@/commands/guard-action-enter";
import { commandAvailable } from "@/commands/types";
import { isTauri, isWindowMaximized, onWindowResized } from "@/lib/tauri";
import { cn } from "@/lib/utils";

/**
 * 自绘标题栏：菜单、拖拽区域与窗口按钮。
 *
 * Windows / Linux 用右侧的自绘按钮；macOS 由平台配置保留系统红绿灯，
 * 这里只负责给红绿灯让出位置（见 src-tauri/tauri.macos.conf.json）。
 */
export function TitleBar() {
  const { t, language } = useI18n();
  const { settings } = useSettings();
  const { theme } = useThemeSwitch();
  const {
    commands,
    execute,
    paletteOpen,
    aboutOpen,
    setAboutOpen,
    fullscreen,
  } = useCommands();
  function shortcutFor(id: string) {
    const command = commands.find((item) => item.id === id);
    return command && commandAvailable(command)
      ? command.shortcuts?.[0]
      : undefined;
  }
  const quickActions = shortcutFor("command-palette");
  const toggle = shortcutFor("toggle-fullscreen");
  const fullscreenLabel = t(
    fullscreen ? "title.exitFullscreen" : "title.fullscreen",
  );
  const mac = isMacOS();

  const native = isTauri();
  const { bar, compact } = useTitleLayout();
  const quickButton = useRef<HTMLButtonElement>(null);
  const paletteOrigin = useRef<HTMLElement | null>(null);
  const aboutReturn = useRef<HTMLElement | null>(null);
  // 快速操作和菜单先于「关于」卸载，关闭时回到原编辑位置或当前布局的菜单入口。
  useLayoutEffect(() => {
    if (paletteOpen) {
      const target = document.activeElement;
      paletteOrigin.current =
        target instanceof HTMLElement && target !== document.body
          ? target
          : null;
    } else if (!aboutOpen) paletteOrigin.current = null;
  }, [paletteOpen, aboutOpen]);
  const opening = useWindowActionPending("open-window");
  const windowShortcut = shortcutFor("open-window");
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    if (!native) return;
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    let request = 0;

    async function syncMaximized() {
      if (cancelled) return;
      const current = ++request;
      try {
        const value = await isWindowMaximized();
        if (!cancelled && current === request) setMaximized(value);
      } catch (error) {
        console.warn("读取窗口状态失败", error);
      }
    }

    void onWindowResized(() => {
      void syncMaximized();
    })
      .then((stop) => {
        // 订阅注册是异步的，StrictMode 的清理可能先于它完成
        if (cancelled) stop();
        else {
          unlisten = stop;
          void syncMaximized();
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          console.warn("监听窗口状态失败", error);
          void syncMaximized();
        }
      });

    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [native]);

  const menus = [
    {
      id: "file",
      label: t("title.file"),
      items: (
        <>
          <CommandMenuItem id="open-settings" />
          <CommandMenuItem id="quit" />
        </>
      ),
    },
    {
      id: "view",
      label: t("title.view"),
      items: (
        <>
          {!compact && (
            <DropdownMenuLabel>{t("settings.theme")}</DropdownMenuLabel>
          )}
          <DropdownMenuRadioGroup
            aria-label={t("settings.theme")}
            value={theme ?? "system"}
            onValueChange={(value) => void execute(`theme-${value}`)}
          >
            <DropdownMenuRadioItem value="light">
              <SunIcon />
              {t("title.light")}
            </DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="dark">
              <MoonIcon />
              {t("title.dark")}
            </DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="system">
              <MonitorIcon />
              {t("title.system")}
            </DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
          <DropdownMenuSeparator />
          <DropdownMenuCheckboxItem
            checked={settings.menuBar}
            onCheckedChange={() => {
              quickButton.current?.focus({ preventScroll: true });
              void execute("toggle-menu");
            }}
          >
            <PanelTopIcon aria-hidden="true" />
            {t("title.toggleMenu")}
          </DropdownMenuCheckboxItem>
          <CommandMenuItem id="toggle-sidebar" />
          <CommandMenuItem id="toggle-fullscreen" />
          <CommandMenuItem id="command-palette" />
        </>
      ),
    },
    {
      id: "help",
      label: t("title.help"),
      items: (
        <>
          <CommandMenuItem id="keyboard-shortcuts" />
          <CommandMenuItem id="open-docs" />
          <CommandMenuItem id="open-repo" />
          <DropdownMenuSeparator />
          <CommandMenuItem id={native ? "check-updates" : "settings:updates"} />
          {native && <CommandMenuItem id="copy-diagnostics" />}
          <CommandMenuItem id="about" />
        </>
      ),
    },
  ];

  return (
    <div
      ref={bar}
      data-tauri-drag-region
      onKeyDownCapture={guardControlActivation}
      data-compact={compact ? "" : undefined}
      className="app-title-bar flex shrink-0 select-none items-stretch"
      onMouseDownCapture={(event) => {
        if (
          event.detail > 1 &&
          event.target instanceof Element &&
          event.target.closest("button,[role=button]")
        )
          event.preventDefault();
      }}
    >
      <div
        data-native-traffic-lights={native && mac ? "" : undefined}
        className={cn(
          "app-title-leading flex shrink-0 items-center gap-(--app-toolbar-inset) pl-(--app-toolbar-inset)",
          native && mac && "pl-[78px]",
        )}
      >
        <img
          src={appIcon}
          alt={APP_CONFIG.name}
          width={24}
          height={24}
          draggable={false}
          data-tauri-drag-region
          className="size-6 shrink-0"
        />

        {settings.menuBar ? (
          <nav
            className="flex items-center gap-(--app-toolbar-inset)"
            aria-label={APP_CONFIG.name}
          >
            {compact ? (
              <DropdownMenu modal={false}>
                <Tooltip disableHoverableContent>
                  <TooltipTrigger asChild>
                    <DropdownMenuTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="app-title-icon-button"
                        data-title-menu="compact"
                        aria-label={t("title.applicationMenu")}
                      >
                        <MenuIcon aria-hidden="true" />
                      </Button>
                    </DropdownMenuTrigger>
                  </TooltipTrigger>
                  <TooltipContent side="bottom">
                    {t("title.applicationMenu")}
                  </TooltipContent>
                </Tooltip>
                <DropdownMenuContent data-title-menu="compact">
                  {menus.map((menu, index) => (
                    <DropdownMenuGroup
                      key={menu.id}
                      data-title-menu={menu.id}
                      aria-label={menu.label}
                    >
                      {index > 0 ? <DropdownMenuSeparator /> : null}
                      <DropdownMenuLabel>{menu.label}</DropdownMenuLabel>
                      {menu.items}
                    </DropdownMenuGroup>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            ) : (
              menus.map((menu) => (
                <DropdownMenu key={menu.id} modal={false}>
                  <DropdownMenuTrigger asChild>
                    <button
                      data-surface="transparent"
                      type="button"
                      data-variant="ghost"
                      data-title-menu={menu.id}
                      className="app-title-menu-trigger"
                    >
                      <span className="app-title-menu-label" lang={language}>
                        {menu.label}
                      </span>
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent data-title-menu={menu.id}>
                    {menu.items}
                  </DropdownMenuContent>
                </DropdownMenu>
              ))
            )}
          </nav>
        ) : null}
      </div>

      {!native && compact ? <CompactNavigation /> : null}
      <div data-tauri-drag-region className="min-w-2 flex-1" />

      <div className="flex shrink-0 items-stretch gap-(--app-toolbar-inset) pe-(--app-toolbar-inset)">
        <Tooltip disableHoverableContent>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="app-title-icon-button rounded-none"
              ref={quickButton}
              aria-label={t("commands.open")}
              aria-keyshortcuts={quickActions && ariaShortcut(quickActions)}
              onClick={() => void execute("command-palette")}
            >
              <SearchIcon className="size-4" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom">
            {t("commands.open")}
            {quickActions && (
              <kbd className="font-mono opacity-75">
                {formatShortcut(quickActions)}
              </kbd>
            )}
          </TooltipContent>
        </Tooltip>
        <Tooltip disableHoverableContent>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="app-title-icon-button rounded-none"
              aria-label={t("title.toggleTheme")}
              data-theme-control
              onClick={() => void execute("toggle-theme")}
            >
              <SunIcon className="size-4 rotate-0 scale-100 transition-transform dark:-rotate-90 dark:scale-0" />
              <MoonIcon className="absolute size-4 rotate-90 scale-0 transition-transform dark:rotate-0 dark:scale-100" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom">
            {t("title.toggleTheme")}
          </TooltipContent>
        </Tooltip>

        {native && (
          <Tooltip disableHoverableContent>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="app-title-icon-button rounded-none"
                aria-label={t("commands.openWindow")}
                aria-busy={opening}
                aria-disabled={opening}
                aria-keyshortcuts={
                  windowShortcut && ariaShortcut(windowShortcut)
                }
                onClick={() => {
                  if (!opening) void execute("open-window");
                }}
              >
                {opening ? (
                  <HourglassIcon aria-hidden="true" className="size-4" />
                ) : (
                  <AppWindowIcon className="size-4" />
                )}
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom">
              {t(opening ? "commands.openingWindow" : "commands.openWindow")}
              {windowShortcut && (
                <kbd className="font-mono opacity-75">
                  {formatShortcut(windowShortcut)}
                </kbd>
              )}
            </TooltipContent>
          </Tooltip>
        )}
        {toggle && (
          <Tooltip disableHoverableContent>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="app-title-icon-button rounded-none"
                aria-label={fullscreenLabel}
                aria-keyshortcuts={
                  ariaShortcut(toggle) + (fullscreen ? " Escape" : "")
                }
                onClick={() => void execute("toggle-fullscreen")}
              >
                {fullscreen ? (
                  <MinimizeIcon className="size-4" />
                ) : (
                  <ExpandIcon className="size-4" />
                )}
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom">
              {fullscreen ? (
                t("title.fullscreenHint", { key: formatShortcut(toggle) })
              ) : (
                <>
                  {fullscreenLabel}
                  <kbd className="font-mono opacity-75">
                    {formatShortcut(toggle)}
                  </kbd>
                </>
              )}
            </TooltipContent>
          </Tooltip>
        )}

        {native && !mac ? (
          <>
            <Tooltip disableHoverableContent>
              <TooltipTrigger asChild>
                <button
                  data-surface="transparent"
                  type="button"
                  aria-label={t("title.minimize")}
                  data-window-control
                  data-variant="ghost"
                  onClick={() => void execute("minimize-window")}
                  className="flex items-center justify-center text-foreground transition-colors hover:bg-(--surface-state-hover)"
                >
                  <MinusIcon className="size-4" />
                </button>
              </TooltipTrigger>
              <TooltipContent side="bottom">
                {t("title.minimize")}
              </TooltipContent>
            </Tooltip>
            <Tooltip disableHoverableContent>
              <TooltipTrigger asChild>
                <button
                  data-surface="transparent"
                  type="button"
                  aria-label={
                    maximized ? t("title.restore") : t("title.maximize")
                  }
                  data-window-control
                  data-variant="ghost"
                  onClick={() => void execute("toggle-maximize")}
                  className="flex items-center justify-center text-foreground transition-colors hover:bg-(--surface-state-hover)"
                >
                  <Maximize2Icon className="size-3.5" />
                </button>
              </TooltipTrigger>
              <TooltipContent side="bottom">
                {maximized ? t("title.restore") : t("title.maximize")}
              </TooltipContent>
            </Tooltip>
            <Tooltip disableHoverableContent>
              <TooltipTrigger asChild>
                <button
                  data-surface="transparent"
                  type="button"
                  aria-label={t("title.close")}
                  data-window-control
                  data-variant="ghost"
                  onClick={() => void execute("close-window")}
                  className="flex items-center justify-center text-foreground transition-colors hover:bg-destructive hover:text-destructive-foreground"
                >
                  <XIcon className="size-4" />
                </button>
              </TooltipTrigger>
              <TooltipContent side="bottom">{t("title.close")}</TooltipContent>
            </Tooltip>
          </>
        ) : null}
      </div>

      <Dialog open={aboutOpen} onOpenChange={setAboutOpen}>
        <DialogContent
          className="flex min-w-0 flex-col gap-2 sm:max-w-xl"
          returnFocusRef={aboutReturn}
          onOpenAutoFocus={() => {
            aboutReturn.current = paletteOrigin.current;
          }}
          onCloseAutoFocus={() => {
            if (!aboutReturn.current?.isConnected)
              aboutReturn.current =
                bar.current?.querySelector<HTMLElement>(
                  `button[data-title-menu="${compact ? "compact" : "help"}"]`,
                ) ?? quickButton.current;
          }}
          onEscapeKeyDown={(event) => {
            if (!isInitialShortcutPress(event)) event.preventDefault();
          }}
          closeLabel={t("common.close")}
        >
          <DialogHeader className="shrink-0 pr-7">
            <DialogTitle>
              {t("title.about")} {APP_CONFIG.name}
            </DialogTitle>
            <DialogDescription>
              {t("title.aboutBody")} · v{buildVersion}
            </DialogDescription>
          </DialogHeader>
          <AboutLicenses />
          <DialogFooter className="shrink-0">
            <Button variant="outline" onClick={() => setAboutOpen(false)}>
              {t("common.close")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
