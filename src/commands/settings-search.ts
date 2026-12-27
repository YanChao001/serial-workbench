import type { Translate } from "../i18n/translate";
import type { MessageKey as DictKey } from "../i18n/zh-CN";
import { BACKGROUND_METADATA, BACKGROUND_STYLES } from "../lib/backgrounds";
import { ACCENTS } from "../lib/accent-colors";
import type { SettingsEntryId } from "../lib/settings-icons";

export type SettingsSearchEntry = {
  id: SettingsEntryId;
  anchor: string;
  labelKey: DictKey;
  /** 快速操作中另有同名即时命令时，区分设置跳转。 */
  commandLabelKey?: DictKey;
  descriptionKey?: DictKey;
  browserDescriptionKey?: DictKey;
  searchKeys?: readonly DictKey[];
  keywords: readonly string[];
  desktopOnly?: boolean;
};

/** 设置搜索与应用命令面板共用的搜索入口 */
export const SETTINGS_SEARCH_ENTRIES: readonly SettingsSearchEntry[] = [
  {
    id: "recovery",
    anchor: "settings-recovery",
    labelKey: "shell.diagnostics",
    descriptionKey: "shell.diagnosticsDescription",
    keywords: ["diagnostics", "recovery", "logs", "诊断", "恢复", "日志"],
  },
  {
    id: "language",
    anchor: "settings-language",
    labelKey: "common.language",
    descriptionKey: "settings.languageDescription",
    keywords: ["language", "locale", "语言", "中文", "english"],
  },
  {
    id: "theme",
    anchor: "settings-theme",
    labelKey: "settings.theme",
    keywords: ["theme", "light", "dark", "主题", "深色", "浅色"],
  },
  {
    id: "accent",
    anchor: "settings-accent",
    labelKey: "settings.accent",
    descriptionKey: "settings.accentHint",
    searchKeys: [
      ...ACCENTS.map((accent) => `settings.color.${accent}` as const),
      "settings.customAccent",
      "settings.customAccentHex",
      "settings.customAccentPicker",
      "settings.nodeTheme",
    ],
    keywords: [
      "accent",
      "color",
      "palette",
      "hex",
      "hexadecimal",
      "custom color",
      "颜色",
      "主题色",
      "色板",
      "取色",
      "十六进制",
      "自定义颜色",
    ],
  },
  {
    id: "colorScheme",
    anchor: "settings-color-scheme",
    labelKey: "settings.colorScheme",
    searchKeys: [
      "settings.importColors",
      "settings.exportColors",
      "settings.colorContrast",
    ],
    keywords: [
      "import colors",
      "export colors",
      "配色",
      "导入配色",
      "导出配色",
    ],
  },
  {
    id: "radius",
    anchor: "settings-radius",
    labelKey: "settings.radius",
    keywords: ["radius", "corners", "圆角"],
  },
  {
    id: "font",
    anchor: "settings-font",
    labelKey: "settings.font",
    keywords: ["font", "typeface", "字体"],
  },
  {
    id: "fontSize",
    anchor: "settings-fontSize",
    labelKey: "settings.fontSize",
    keywords: ["font size", "text size", "字号"],
  },
  {
    id: "terminalTypography",
    anchor: "settings-terminalTypography",
    labelKey: "settings.terminalTypography",
    descriptionKey: "settings.terminalTypographyHint",
    searchKeys: [
      "settings.terminalFontFamily",
      "settings.terminalFontSize",
      "settings.terminalLineHeight",
      "settings.terminalLigatures",
    ],
    keywords: [
      "terminal font family",
      "terminal font size",
      "终端字体",
      "终端字号",
      "typography",
      "monospace",
      "ligatures",
      "line height",
      "终端",
      "排版",
      "等宽",
      "连字",
      "行高",
    ],
  },
  {
    id: "skin",
    anchor: "settings-skin",
    labelKey: "settings.skinGallery",
    descriptionKey: "settings.skinGalleryDescription",
    searchKeys: [
      ...Object.values(BACKGROUND_METADATA).flatMap((item) => [
        item.labelKey,
        item.descriptionKey,
      ]),
      "settings.importBackground",
      "settings.backgroundFit",
      "settings.clearWallpaper",
      "settings.renameWallpaperTitle",
      "settings.wallpaperName",
      "settings.imageFormats",
    ],
    keywords: [
      "background",
      "skin",
      "wallpaper",
      "stars",
      ...Object.keys(BACKGROUND_METADATA),
      ...Object.values(BACKGROUND_STYLES),
      "image",
      "import",
      "背景",
      "皮肤",
      "插画",
      "星星",
      "图片",
      "图库",
      "壁纸",
      "手绘",
      "导入",
      "自定义",
    ],
  },
  {
    id: "backgroundIntensity",
    anchor: "settings-backgroundIntensity",
    labelKey: "settings.backgroundIntensity",
    descriptionKey: "settings.backgroundIntensityDescription",
    searchKeys: ["settings.intensityHidden", "settings.intensityVisible"],
    keywords: [
      "intensity",
      "background transparency",
      "背景透明度",
      "wallpaper visibility",
      "壁纸可见度",
      "opacity",
      "slider",
      "强度",
      "透明",
      "滑条",
      "档位",
    ],
  },
  {
    id: "motion",
    anchor: "settings-motion",
    labelKey: "settings.motion",
    descriptionKey: "settings.motionHint",
    keywords: ["motion", "animation", "reduce", "动画", "动效"],
  },
  {
    id: "menuBar",
    anchor: "settings-menuBar",
    labelKey: "settings.menuBar",
    commandLabelKey: "commands.menuBarSettings",
    descriptionKey: "settings.menuBarHint",
    keywords: ["menu", "titlebar", "菜单", "标题栏"],
  },
  {
    id: "layout",
    anchor: "settings-layout",
    labelKey: "settings.layout",
    keywords: ["layout", "navigation", "布局", "导航"],
  },
  {
    id: "sidebarCollapsed",
    anchor: "settings-sidebarCollapsed",
    labelKey: "settings.sidebarCollapsed",
    commandLabelKey: "commands.sidebarSettings",
    keywords: ["collapse sidebar", "expand sidebar", "折叠侧栏", "展开侧栏"],
  },
  {
    id: "sidebarWidth",
    anchor: "settings-sidebarWidth",
    labelKey: "settings.sidebarWidth",
    keywords: ["sidebar width", "侧栏宽度"],
  },
  {
    id: "networkMode",
    anchor: "settings-networkMode",
    labelKey: "settings.networkMode",
    descriptionKey: "settings.networkModeHint",
    browserDescriptionKey: "settings.networkModeBrowserHint",
    searchKeys: ["settings.networkModeSystem", "settings.networkModeDirect"],
    keywords: [
      "proxy",
      "direct",
      "network",
      "system proxy",
      "代理",
      "直连",
      "直链",
      "网络",
      "系统代理",
    ],
  },
  {
    id: "window",
    anchor: "settings-windowSize",
    labelKey: "settings.windowSize",
    descriptionKey: "settings.windowSizeHint",
    browserDescriptionKey: "desktop.browserOnly",
    searchKeys: [
      "settings.windowCompact",
      "settings.windowStandard",
      "settings.windowComfortable",
      "settings.windowSpacious",
    ],
    keywords: [
      "window",
      "resize",
      "dimensions",
      "preset",
      "窗口",
      "大小",
      "尺寸",
      "预设",
      "宽度",
      "高度",
    ],
  },
  {
    id: "windowPosition",
    anchor: "settings-windowPosition",
    labelKey: "settings.windowPosition",
    descriptionKey: "settings.windowPositionHint",
    browserDescriptionKey: "desktop.browserOnly",
    searchKeys: [
      "settings.windowPositionRemember",
      "settings.windowPositionCenter",
    ],
    keywords: [
      "startup position",
      "center",
      "remember",
      "启动位置",
      "居中",
      "上次位置",
    ],
  },
  {
    id: "autostart",
    anchor: "settings-autostart",
    labelKey: "desktop.autostart",
    descriptionKey: "desktop.autostartDescription",
    browserDescriptionKey: "desktop.browserOnly",
    keywords: ["autostart", "startup", "login", "开机", "登录", "自动启动"],
  },
  {
    id: "background",
    anchor: "settings-background",
    labelKey: "desktop.background",
    descriptionKey: "desktop.backgroundDescription",
    browserDescriptionKey: "desktop.browserOnly",
    keywords: [
      "background",
      "tray",
      "keep running",
      "后台",
      "托盘",
      "关闭窗口",
    ],
  },
  {
    id: "notifications",
    anchor: "settings-notifications",
    labelKey: "desktop.notifications",
    descriptionKey: "desktop.notificationsDescription",
    searchKeys: ["desktop.testNotification"],
    keywords: ["notifications", "permission", "alerts", "通知", "权限", "提醒"],
    desktopOnly: true,
  },
  {
    id: "windows",
    anchor: "settings-windows",
    labelKey: "desktop.windows",
    descriptionKey: "desktop.windowsDescription",
    browserDescriptionKey: "desktop.browserOnly",
    keywords: [
      "windows",
      "multiple windows",
      "move main window",
      "primary display",
      "主屏",
      "second window",
      "多窗口",
      "第二个窗口",
    ],
  },
  {
    id: "browserAccess",
    anchor: "settings-browser-access",
    labelKey: "browserAccess.title",
    descriptionKey: "browserAccess.description",
    keywords: [
      "browser",
      "pairing",
      "pairing code",
      "浏览器",
      "配对码",
      "撤销",
    ],
    desktopOnly: true,
  },
  {
    id: "lanAccess",
    anchor: "settings-lan-access",
    labelKey: "lanAccess.title",
    descriptionKey: "lanAccess.description",
    keywords: [
      "LAN",
      "serial sharing",
      "pairing",
      "局域网",
      "共享串口",
      "配对",
    ],
    desktopOnly: true,
  },
  {
    id: "updates",
    anchor: "settings-updates-check",
    labelKey: "updates.title",
    searchKeys: ["updates.check", "updates.releases"],
    descriptionKey: "updates.description",
    browserDescriptionKey: "updates.browserOnly",
    keywords: ["updates", "upgrade", "check", "更新", "升级", "检查更新"],
  },
  {
    id: "autoUpdates",
    anchor: "settings-updates-auto",
    labelKey: "updates.autoCheck",
    descriptionKey: "updates.autoCheckHint",
    browserDescriptionKey: "updates.browserOnly",
    keywords: [
      "automatic updates",
      "startup check",
      "自动更新",
      "启动检查",
      "自动检查",
    ],
  },
  {
    id: "version",
    anchor: "settings-updates-version",
    labelKey: "settings.appVersion",
    keywords: ["version", "release", "版本", "当前版本"],
  },
  {
    id: "environment",
    anchor: "settings-environment",
    labelKey: "settings.environment",
    searchKeys: [
      "settings.runtime",
      "settings.uiVersion",
      "app.preview",
      "app.native",
      "app.browserWorkbench",
    ],
    keywords: [
      "about",
      "about & resources",
      "runtime",
      "environment",
      "关于",
      "关于与资源",
      "应用信息",
      "运行环境",
    ],
  },
];

export const BROWSER_WINDOW_SETTINGS = SETTINGS_SEARCH_ENTRIES.filter(
  (entry) => entry.browserDescriptionKey === "desktop.browserOnly",
);

export function searchSettings(
  query: string,
  t: Translate,
  desktop = false,
): SettingsSearchEntry[] {
  const normalized = query.trim().normalize("NFKC").toLocaleLowerCase();
  if (!normalized) return [];
  const terms = normalized.split(/\s+/);
  return SETTINGS_SEARCH_ENTRIES.map((entry, index) => {
    const label = t(entry.labelKey).toLocaleLowerCase();
    const haystack = [
      label,
      entry.descriptionKey && t(entry.descriptionKey),
      !desktop && entry.browserDescriptionKey && t(entry.browserDescriptionKey),
      ...(entry.searchKeys?.map((key) => t(key)) ?? []),
      ...entry.keywords,
    ]
      .filter(Boolean)
      .join(" ")
      .normalize("NFKC")
      .toLocaleLowerCase();
    return {
      entry,
      index,
      label,
      matches: terms.every((term) => haystack.includes(term)),
    };
  })
    .filter(({ entry, matches }) => matches && (!entry.desktopOnly || desktop))
    .sort(
      (a, b) =>
        Number(b.label === normalized) - Number(a.label === normalized) ||
        a.index - b.index,
    )
    .map(({ entry }) =>
      !desktop && entry.browserDescriptionKey
        ? { ...entry, descriptionKey: entry.browserDescriptionKey }
        : entry,
    );
}

export function focusSetting(anchor: string): boolean {
  const target = document.getElementById(anchor);
  if (!target) return false;
  const disclosure = target.closest("details");
  if (disclosure) disclosure.open = true;
  // 窄窗换行可能让普通设置项高于正文，居中会裁掉标题和操作说明。
  const main = target.closest("main");
  const fromStart =
    target.matches("section, fieldset") ||
    (main && target.offsetHeight > main.clientHeight);
  target.scrollIntoView({
    block: fromStart ? "start" : "center",
    behavior: "auto",
  });
  target.focus({ preventScroll: true });
  return true;
}
