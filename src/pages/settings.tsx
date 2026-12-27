import {
  useLayoutEffect,
  useContext,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { RotateCcwIcon, ChevronDownIcon } from "lucide-react";
import {
  guardActionEnter,
  guardControlActivation,
} from "@/commands/guard-action-enter";
import { dismissNotification, notifyMessage } from "@/lib/notifications";
import { LanguageSwitch } from "@/components/language-switch";
import { SkinPicker } from "@/components/skin-picker";
import { AccentPicker } from "@/components/accent-picker";
import { ColorSchemeControls } from "@/components/color-scheme-controls";
import { NodeThemePicker } from "@/components/node-theme-picker";
import { SettingsSearch } from "@/components/settings-search";
import {
  SettingsPersistence,
  SettingsPersistenceRetry,
} from "@/components/settings-persistence";
import { TerminalTypographySettings } from "@/components/terminal-typography-settings";
import { DesktopSettings } from "@/components/desktop-settings";
import { UpdateSettings } from "@/components/update-settings";
import { SettingLabel, SettingRow } from "@/components/setting-row";
import { useThemeSwitch } from "@/hooks/use-theme-switch";
import { browserHostClientId } from "@/lib/browser-host-page";
import { useNativeResource } from "@/hooks/use-native-resource";
import { version as buildVersion } from "../../package.json";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogCancel,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Card } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { WindowPresets } from "@/components/window-presets";
import { useLatestTranslator } from "@/hooks/use-latest-translator";
import { useI18n } from "@/providers/i18n";
import { CommandsContext } from "@/providers/commands-context";
import { useCompactBrowserNavigation } from "@/components/use-title-layout";
import { SidebarWidthControl } from "@/components/sidebar-width-control";
import { useSettings } from "@/providers/settings";
import type { MessageKey } from "@/i18n/zh-CN";
import {
  getAppInfo,
  getWindowGeometry,
  isTauri,
  onWindowMoved,
  onWindowResized,
  resetWindowGeometry,
  setWindowSize,
  type WindowGeometry,
} from "@/lib/tauri";
import { nativeErrorText, windowErrorText } from "@/lib/native-error";
import { SETTINGS_ICONS } from "@/lib/settings-icons";
import { THEME_CHOICES } from "@/lib/theme-choices";
import { FONTS, FONT_SIZES, MOTIONS, RADII } from "@/lib/settings-model";
import { cn } from "@/lib/utils";
import { DiagnosticsContent } from "./diagnostics";
import { focusSetting } from "@/commands/settings-search";

type SizeFailure = {
  reason: unknown;
  message: "settings.windowReadFailed" | "settings.windowResizeFailed";
};

const FONT_LABELS = {
  geist: "settings.fontGeist",
  system: "settings.fontSystem",
  serif: "settings.fontSerif",
  mono: "settings.fontMono",
} as const;

function AppearanceOptions<T extends string>({
  id,
  value,
  options,
  labels,
  onChange,
}: {
  id: "radius" | "fontSize" | "motion";
  value: T;
  options: readonly T[];
  labels: Record<T, MessageKey>;
  onChange: (value: T) => void;
}) {
  const { t } = useI18n();
  const { sharedBlock } = useSettings();
  const label = t(`settings.${id}`);
  return (
    <SettingRow id={`settings-${id}`} icon={SETTINGS_ICONS[id]} label={label}>
      <ToggleGroup
        disabled={!!sharedBlock}
        type="single"
        aria-label={label}
        value={value}
        onValueChange={(raw) => {
          const next = options.find((item) => item === raw);
          if (next && next !== value) onChange(next);
        }}
      >
        {options.map((item) => (
          <ToggleGroupItem key={item} value={item}>
            {t(labels[item])}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </SettingRow>
  );
}

export default function Settings() {
  const { t } = useI18n();
  const translateLatest = useLatestTranslator();
  const searchInput = useRef<HTMLInputElement>(null);
  const { theme, setTheme } = useThemeSwitch();
  const {
    settings,
    sharedBlock,
    update,
    reset,
    persistence,
    persistenceError,
  } = useSettings();
  const native = isTauri();
  const fullscreen = useContext(CommandsContext)?.fullscreen ?? false;
  const compactBrowser = useCompactBrowserNavigation(fullscreen);
  const resetHint = useRef<HTMLSpanElement>(null);
  const paired = !native && browserHostClientId() !== undefined;
  const accessBlock = sharedBlock ? t(sharedBlock) : null;
  const resetBlock =
    persistence === "error"
      ? t(
          persistenceError === "FUTURE_FORMAT"
            ? "settings.persistenceFuture"
            : "settings.resetBlocked",
        )
      : persistence === "loading"
        ? t("settings.persistenceLoading")
        : persistence === "saving"
          ? t("settings.persistenceSaving")
          : accessBlock;
  const { data: appInfo } = useNativeResource(getAppInfo, native);
  const environment = native
    ? "app.native"
    : paired
      ? "app.browserWorkbench"
      : "app.preview";
  const [confirmReset, setConfirmReset] = useState(false);
  const [windowGeometry, setGeometry] = useState<WindowGeometry | null>(null);
  const [rechecking, setRechecking] = useState(false);
  const [watchFailed, setWatchFailed] = useState(false);
  const [watchAttempt, setWatchAttempt] = useState(0);
  const [windowError, setWindowError] = useState<SizeFailure | null>(null);
  const [pending, setPending] = useState(false);
  const resetDescription = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    if (confirmReset && !pending && resetBlock)
      resetDescription.current?.focus();
  }, [confirmReset, pending, resetBlock]);
  const mounted = useRef(false);
  const running = useRef<"writing" | "refreshDue" | null>(null);
  const geometryGeneration = useRef(0);
  const sizeSection = useRef<HTMLDivElement>(null);
  const sizeRetry = useRef<HTMLButtonElement>(null);
  const sizeNotice = useRef<string | number | null>(null);
  const sizeFocus = useRef<Element | null>(null);
  const showGeometry = useCallback(
    (geometry: WindowGeometry | null, error: SizeFailure | null = null) => {
      const active = document.activeElement;
      sizeFocus.current = sizeSection.current?.contains(active) ? active : null;
      if (geometry && sizeNotice.current !== null) {
        dismissNotification(sizeNotice.current);
        sizeNotice.current = null;
      }
      setGeometry(geometry);
      setWindowError(error);
      setRechecking(false);
    },
    [],
  );
  // 跨屏后档位可能消失或换成禁用说明。仅接续本组失去的焦点。
  useLayoutEffect(() => {
    const previous = sizeFocus.current;
    sizeFocus.current = null;
    if (
      !previous ||
      (document.activeElement !== previous &&
        document.activeElement !== document.body)
    )
      return;
    if (windowError) sizeRetry.current?.focus();
    else if (!previous.isConnected)
      sizeSection.current?.focus({ preventScroll: true });
  }, [windowGeometry, windowError, rechecking]);
  const invalidateGeometry = useCallback(() => {
    geometryGeneration.current++;
  }, []);

  const refreshWindow = useCallback(async () => {
    if (running.current) {
      // A move or resize settled before the native write finished.
      running.current = "refreshDue";
      return;
    }
    const generation = ++geometryGeneration.current;
    setRechecking(true);
    try {
      const geometry = await getWindowGeometry();
      if (!mounted.current || geometryGeneration.current !== generation) return;
      showGeometry(geometry);
    } catch (error) {
      if (mounted.current && geometryGeneration.current === generation)
        showGeometry(null, {
          reason: error,
          message: "settings.windowReadFailed",
        });
    }
  }, [showGeometry]);

  useEffect(() => {
    mounted.current = true;
    let stopped = false;
    const unlisten: Array<() => void> = [];
    let timer: ReturnType<typeof setTimeout> | undefined;
    if (native) {
      const changed = () => {
        if (stopped) return;
        invalidateGeometry();
        // 保留档位布局，读回当前屏幕范围前不再应用旧尺寸。
        setRechecking(true);
        clearTimeout(timer);
        timer = setTimeout(() => void refreshWindow(), 200);
      };
      const register = async (listen: typeof onWindowMoved) => {
        const stop = await listen(changed);
        if (stopped) stop();
        else unlisten.push(stop);
      };
      void Promise.all([
        register(onWindowResized),
        register(onWindowMoved),
      ]).then(
        () => {
          if (stopped) return;
          setWatchFailed(false);
          // 切回应用时，系统工作区可能已经变化，窗口本身仍在原位。
          window.addEventListener("focus", changed);
          unlisten.push(() => window.removeEventListener("focus", changed));
          void refreshWindow();
        },
        () => {
          if (stopped) return;
          setWatchFailed(true);
          setRechecking(false);
        },
      );
    }
    return () => {
      mounted.current = false;
      stopped = true;
      invalidateGeometry();
      // 缓存页面隐藏后不再监听跨屏变化，返回时先复核范围再允许套用。
      if (native) setRechecking(true);
      clearTimeout(timer);
      for (const stop of unlisten) stop();
    };
  }, [native, refreshWindow, invalidateGeometry, watchAttempt]);

  function finishWindowChange() {
    const refreshDue = running.current === "refreshDue";
    running.current = null;
    setPending(false);
    if (mounted.current && refreshDue) void refreshWindow();
  }

  function acceptGeometry(geometry: WindowGeometry, generation: number) {
    if (!mounted.current || geometryGeneration.current !== generation) return;
    geometryGeneration.current++;
    showGeometry(geometry);
  }

  async function applyWindowSize(width: number, height: number) {
    if (
      !native ||
      running.current ||
      watchFailed ||
      rechecking ||
      !windowGeometry ||
      width < windowGeometry.minWidth ||
      width > windowGeometry.maxWidth ||
      height < windowGeometry.minHeight ||
      height > windowGeometry.maxHeight
    )
      return;
    running.current = "writing";
    const generation = ++geometryGeneration.current;
    setPending(true);
    setWindowError(null);
    try {
      const geometry = await setWindowSize(width, height);
      acceptGeometry(geometry, generation);
    } catch (error) {
      if (mounted.current && geometryGeneration.current === generation) {
        const failure: SizeFailure = {
          reason: error,
          message: "settings.windowResizeFailed",
        };
        showGeometry(null, failure);
        // 本组内直接交接给重新读取按钮。已移到其他设置时才另发提醒。
        if (!sizeFocus.current)
          sizeNotice.current = notifyMessage(
            "error",
            windowErrorText(error, translateLatest, failure.message),
            { id: "window-resize-error" },
          );
      }
    } finally {
      finishWindowChange();
    }
  }

  async function restorePreferences() {
    // 设置已不可写时，避免先改变实际窗口再被偏好存储拒绝。
    if (running.current || resetBlock) return;
    running.current = "writing";
    const generation = geometryGeneration.current;
    setPending(true);
    try {
      const geometry = native ? await resetWindowGeometry(false) : null;
      if (geometry) acceptGeometry(geometry, generation);
      await reset();
      if (mounted.current) {
        setConfirmReset(false);
      }
    } catch (error) {
      if (mounted.current)
        notifyMessage("error", nativeErrorText(error, translateLatest));
    } finally {
      finishWindowChange();
    }
  }

  return (
    <div className="studio-page settings-studio">
      <header className="settings-header">
        <h1>{t("settings.title")}</h1>
        <div className="settings-header-tools">
          <SettingsPersistenceRetry
            onRecovered={() => searchInput.current?.focus()}
          />
          <SettingsSearch inputRef={searchInput} />
        </div>
      </header>
      <nav aria-label={t("settings.sections")} className="settings-section-nav">
        {(
          [
            ["settings-appearance", "settings.appearance"],
            ["settings-terminalTypography", "settings.terminalTypography"],
            ["settings-skin", "settings.skinGallery"],
            ["settings-layout", "studio.settingsWorkspace"],
            ["settings-window", "desktop.settingsTitle"],
            ["settings-network", "settings.network"],
          ] as const
        ).map(([anchor, key]) => (
          <Button
            key={anchor}
            variant="ghost"
            size="sm"
            onClick={() => focusSetting(anchor)}
          >
            {t(key)}
          </Button>
        ))}
      </nav>
      <SettingsPersistence />
      {sharedBlock && (
        <p role="status" className="text-xs text-muted-foreground">
          {t(sharedBlock)}
        </p>
      )}

      <fieldset
        data-surface="panel"
        id="settings-appearance"
        data-shared-blocked={sharedBlock ? "" : undefined}
        tabIndex={-1}
        className="settings-fieldset"
      >
        <legend className="text-sm font-medium">
          {t("settings.appearance")}
        </legend>
        <div className="settings-list">
          <SettingRow
            id="settings-language"
            icon={SETTINGS_ICONS.language}
            label={t("common.language")}
          >
            <LanguageSwitch />
          </SettingRow>
          <div
            id="settings-theme"
            tabIndex={-1}
            className="space-y-2 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <SettingLabel
              icon={SETTINGS_ICONS.theme}
              label={t("settings.theme")}
            />
            <div
              className="settings-theme-grid"
              role="group"
              aria-label={t("settings.theme")}
              onKeyDownCapture={guardControlActivation}
            >
              {THEME_CHOICES.map((item) => {
                const active = theme === item.value;
                return (
                  <button
                    key={item.value}
                    data-surface="control"
                    type="button"
                    disabled={!!sharedBlock}
                    aria-pressed={active}
                    onClick={() => setTheme(item.value)}
                    className={cn(
                      "flex flex-col items-center justify-center gap-1.5 rounded-lg border px-1.5 py-2 text-xs transition-colors",
                      active
                        ? "border-primary bg-(--surface-state-selected) font-medium"
                        : "text-muted-foreground hover:bg-(--surface-state-hover)",
                    )}
                  >
                    <item.icon className="size-4" />
                    {t(item.labelKey)}
                  </button>
                );
              })}
            </div>
          </div>

          <AccentPicker />
          <NodeThemePicker />
          <ColorSchemeControls />

          <AppearanceOptions
            id="radius"
            value={settings.radius}
            options={RADII}
            labels={{
              sharp: "settings.radiusSharp",
              soft: "settings.radiusSoft",
              round: "settings.radiusRound",
            }}
            onChange={(radius) => update({ radius })}
          />

          <SettingRow
            id="settings-font"
            icon={SETTINGS_ICONS.font}
            label={t("settings.font")}
          >
            <Select
              disabled={!!sharedBlock}
              value={settings.font}
              onValueChange={(value) => {
                const font = FONTS.find((item) => item === value);
                if (font && font !== settings.font) update({ font });
              }}
            >
              <SelectTrigger
                className="w-40"
                size="sm"
                aria-label={t("settings.font")}
                onKeyDownCapture={guardControlActivation}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent onKeyDownCapture={guardControlActivation}>
                {FONTS.map((font) => (
                  <SelectItem key={font} value={font}>
                    {t(FONT_LABELS[font])}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </SettingRow>

          <AppearanceOptions
            id="fontSize"
            value={settings.fontSize}
            options={FONT_SIZES}
            labels={{
              sm: "settings.fontSizeSm",
              md: "settings.fontSizeMd",
              lg: "settings.fontSizeLg",
            }}
            onChange={(fontSize) => update({ fontSize })}
          />

          <AppearanceOptions
            id="motion"
            value={settings.motion}
            options={MOTIONS}
            labels={{
              full: "settings.motionFull",
              reduced: "settings.motionReduced",
            }}
            onChange={(motion) => update({ motion })}
          />
        </div>
      </fieldset>

      <TerminalTypographySettings />

      <section
        id="settings-skin"
        tabIndex={-1}
        className="rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <SkinPicker />
      </section>

      <fieldset
        data-surface="panel"
        id="settings-layout"
        onKeyDownCapture={guardControlActivation}
        tabIndex={-1}
        className="settings-fieldset"
      >
        <legend className="text-sm font-medium">
          {t("studio.settingsWorkspace")}
        </legend>
        <div className="settings-list">
          <SettingRow
            id="settings-menuBar"
            icon={SETTINGS_ICONS.menuBar}
            label={t("settings.menuBar")}
          >
            <Switch
              checked={settings.menuBar}
              onCheckedChange={(checked) => update({ menuBar: checked })}
              aria-label={t("settings.menuBar")}
            />
          </SettingRow>
          <SettingRow
            id="settings-sidebarCollapsed"
            icon={SETTINGS_ICONS.sidebarCollapsed}
            label={t("settings.sidebarCollapsed")}
          >
            <Switch
              aria-label={t("settings.sidebarCollapsed")}
              aria-describedby={
                compactBrowser ? "sidebar-width-hint" : undefined
              }
              checked={settings.sidebarCollapsed}
              onCheckedChange={(value) => update({ sidebarCollapsed: value })}
            />
          </SettingRow>
          <SettingRow
            id="settings-sidebarWidth"
            icon={SETTINGS_ICONS.sidebarWidth}
            label={t("settings.sidebarWidth")}
          >
            <SidebarWidthControl compact={compactBrowser} />
          </SettingRow>
        </div>
      </fieldset>

      <fieldset
        data-surface="panel"
        id="settings-window"
        onKeyDownCapture={guardControlActivation}
        tabIndex={-1}
        className="settings-fieldset"
      >
        <legend className="text-sm font-medium">
          {t("desktop.settingsTitle")}
        </legend>
        <div className="settings-list">
          <DesktopSettings />
          {native && (
            <>
              <div
                id="settings-windowSize"
                ref={sizeSection}
                tabIndex={-1}
                className="space-y-2 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <SettingLabel
                    icon={SETTINGS_ICONS.window}
                    label={t("settings.windowSize")}
                  />
                  {!watchFailed && !windowError ? (
                    <span
                      className="text-xs tabular-nums text-muted-foreground"
                      aria-live="polite"
                    >
                      {pending
                        ? t("settings.windowApplying")
                        : rechecking
                          ? t("settings.windowChecking")
                          : windowGeometry
                            ? t("settings.windowCurrentSize", {
                                width: windowGeometry.width,
                                height: windowGeometry.height,
                              })
                            : t("common.loading")}
                    </span>
                  ) : null}
                </div>
                <p
                  id="window-size-hint"
                  className="text-xs text-muted-foreground"
                >
                  {t("settings.windowSizeHint")}
                </p>
                <WindowPresets
                  geometry={windowGeometry}
                  disabled={watchFailed}
                  busy={rechecking || pending}
                  onApply={applyWindowSize}
                />
                {watchFailed || windowError ? (
                  <div className="flex min-h-8 min-w-0 flex-wrap items-center justify-between gap-2 text-xs">
                    {rechecking && !watchFailed ? (
                      <span role="status" className="text-muted-foreground">
                        {t("settings.windowChecking")}
                      </span>
                    ) : (
                      <span
                        role="alert"
                        className="min-w-0 wrap-anywhere text-destructive"
                      >
                        {watchFailed
                          ? t("settings.windowWatchFailed")
                          : windowError &&
                            windowErrorText(
                              windowError.reason,
                              t,
                              windowError.message,
                            )}
                      </span>
                    )}
                    <Button
                      ref={sizeRetry}
                      variant="outline"
                      size="sm"
                      aria-disabled={pending || rechecking}
                      aria-busy={rechecking}
                      className="h-auto min-h-(--control-height) max-w-full py-1 text-balance whitespace-normal"
                      onClick={() => {
                        if (pending || rechecking) return;
                        if (!watchFailed) return void refreshWindow();
                        if (document.activeElement === sizeRetry.current)
                          sizeSection.current?.focus({ preventScroll: true });
                        setGeometry(null);
                        setWindowError(null);
                        setWatchFailed(false);
                        setWatchAttempt((attempt) => attempt + 1);
                      }}
                    >
                      {t(
                        watchFailed
                          ? "common.retry"
                          : "settings.windowReadAgain",
                      )}
                    </Button>
                  </div>
                ) : null}
              </div>
              <SettingRow
                id="settings-windowPosition"
                icon={SETTINGS_ICONS.windowPosition}
                label={t("settings.windowPosition")}
              >
                <div className="window-position-options flex min-w-0 flex-col items-start gap-1">
                  <ToggleGroup
                    type="single"
                    aria-describedby="window-position-hint"
                    aria-label={t("settings.windowPosition")}
                    disabled={pending}
                    value={settings.windowPosition}
                    onValueChange={(value) => {
                      if (value === "remember" || value === "center")
                        update({ windowPosition: value });
                    }}
                  >
                    <ToggleGroupItem
                      value="remember"
                      data-window-position="remember"
                    >
                      {t("settings.windowPositionRemember")}
                    </ToggleGroupItem>
                    <ToggleGroupItem
                      value="center"
                      data-window-position="center"
                    >
                      {t("settings.windowPositionCenter")}
                    </ToggleGroupItem>
                  </ToggleGroup>
                  <p
                    id="window-position-hint"
                    className="max-w-80 text-xs text-muted-foreground"
                  >
                    {t("settings.windowPositionHint")}
                  </p>
                </div>
              </SettingRow>
            </>
          )}
        </div>
      </fieldset>

      <UpdateSettings />

      <fieldset
        data-surface="panel"
        id="settings-network"
        onKeyDownCapture={guardControlActivation}
        tabIndex={-1}
        className="settings-fieldset"
      >
        <legend className="text-sm font-medium">{t("settings.network")}</legend>
        <div className="settings-list">
          <SettingRow
            id="settings-networkMode"
            icon={SETTINGS_ICONS.networkMode}
            label={t("settings.networkMode")}
            hint={t(
              native
                ? "settings.networkModeHint"
                : "settings.networkModeBrowserHint",
            )}
          >
            {native ? (
              <Select
                value={settings.networkMode}
                onValueChange={(value) => {
                  if (value === "system" || value === "direct")
                    update({ networkMode: value });
                }}
              >
                <SelectTrigger
                  className="w-44"
                  size="sm"
                  aria-label={t("settings.networkMode")}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="system">
                    {t("settings.networkModeSystem")}
                  </SelectItem>
                  <SelectItem value="direct">
                    {t("settings.networkModeDirect")}
                  </SelectItem>
                </SelectContent>
              </Select>
            ) : (
              <span className="text-sm text-muted-foreground">
                {t("settings.networkModeManaged")}
              </span>
            )}
          </SettingRow>
        </div>
      </fieldset>

      <details
        data-disclosure-radius="xl"
        className="studio-panel settings-about"
        id="settings-about"
      >
        <summary id="settings-environment" onKeyDown={guardActionEnter}>
          {t("settings.runtime")}
          <ChevronDownIcon size={16} aria-hidden="true" />
        </summary>
        <dl className="grid gap-1.5 px-2 pt-1 pb-2 text-sm">
          <div className="flex flex-wrap items-baseline justify-between gap-x-2">
            <dt className="text-muted-foreground">
              {t(appInfo ? "settings.appVersion" : "settings.uiVersion")}
            </dt>
            <dd className="min-w-0 font-mono text-xs wrap-anywhere">
              {appInfo?.version ?? buildVersion}
            </dd>
          </div>
          <div className="flex flex-wrap items-baseline justify-between gap-x-2">
            <dt className="text-muted-foreground">
              {t("settings.environment")}
            </dt>
            <dd className="min-w-0 wrap-anywhere">{t(environment)}</dd>
          </div>
        </dl>
      </details>

      <fieldset
        data-surface="panel"
        id="settings-recovery"
        tabIndex={-1}
        className="settings-fieldset"
      >
        <legend className="text-sm font-medium">
          {t("shell.diagnostics")}
        </legend>
        <div className="space-y-3">
          {native ? (
            <DiagnosticsContent />
          ) : (
            <p className="text-sm text-muted-foreground">
              {t("native.description")}
            </p>
          )}
        </div>
      </fieldset>

      <Card className="px-3 py-2">
        <SettingRow
          label={
            <span
              ref={resetHint}
              tabIndex={-1}
              id="settings-reset-hint"
              className="font-normal text-muted-foreground"
            >
              {resetBlock ?? t("settings.resetSummary")}
            </span>
          }
        >
          <Button
            variant="outline"
            size="sm"
            aria-describedby="settings-reset-hint"
            disabled={pending || !!resetBlock}
            onKeyDown={guardControlActivation}
            onClick={() => {
              setConfirmReset(true);
            }}
          >
            <RotateCcwIcon />
            {t("common.reset")}
          </Button>
        </SettingRow>
      </Card>
      <Dialog
        open={confirmReset}
        onOpenChange={(open) => {
          if (!pending) setConfirmReset(open);
        }}
      >
        <DialogContent
          returnFocusRef={resetBlock ? resetHint : undefined}
          className="sm:max-w-md"
          closeLabel={t("common.close")}
          onKeyDownCapture={guardControlActivation}
        >
          <DialogHeader>
            <DialogTitle>{t("settings.resetConfirmTitle")}</DialogTitle>
            <DialogDescription
              ref={resetDescription}
              tabIndex={-1}
              className="rounded-sm focus-visible:ring-2 focus-visible:ring-ring"
            >
              {resetBlock && !pending
                ? resetBlock
                : t("settings.resetConfirmDescription")}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogCancel disabled={pending}>{t("common.cancel")}</DialogCancel>
            <Button
              variant="destructive"
              disabled={pending || !!resetBlock}
              onClick={() => void restorePreferences()}
            >
              {t("common.reset")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
