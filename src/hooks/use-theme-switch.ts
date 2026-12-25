import { useTheme } from "next-themes";
import { useSettings } from "@/providers/settings";
import { useCallback, useEffect, useRef } from "react";
import { THEMES, THEME_STORAGE_KEY, type AppTheme } from "@/lib/settings-model";
import { isTauri } from "@/lib/tauri";
import { flushSync } from "react-dom";
import { useMotionActivity } from "./use-motion-activity";
import { startThemeReveal } from "./theme-reveal";

/** 接受后的共享主题即时应用；整页 View Transition 会阻断原页面命中。 */
export function useSynchronizedTheme() {
  const { theme, setTheme } = useTheme();
  const { settings, persistence } = useSettings();
  const native = isTauri();
  useEffect(() => {
    // 主题缓存仅用于首屏，运行时由 SettingsSync 接受的 revision 决定。
    const onStorage = (event: StorageEvent) => {
      if (event.key === THEME_STORAGE_KEY) event.stopImmediatePropagation();
    };
    window.addEventListener("storage", onStorage, true);
    return () => window.removeEventListener("storage", onStorage, true);
  }, []);
  useEffect(() => {
    if (native && persistence === "loading") return;
    if (theme !== settings.theme)
      startThemeReveal(() => setTheme(settings.theme), false);
  }, [theme, settings.theme, persistence, setTheme, native]);
}

/** 设置、命令和标题栏共用即时提交；连续点击以最新意图决定下一个主题。 */
export function useThemeSwitch() {
  const { setTheme: applyTheme, resolvedTheme } = useTheme();
  const { settings, update, sharedBlock } = useSettings();
  const { active: motionActive } = useMotionActivity();
  const visual = useRef<(() => void) | undefined>(undefined);
  useEffect(() => () => visual.current?.(), []);
  useEffect(() => {
    if (!motionActive) visual.current?.();
  }, [motionActive]);
  // 模式决定是否需要保存，实际深浅决定动画和下次切换方向。
  const requested = useRef({ mode: settings.theme, resolved: resolvedTheme });
  useEffect(() => {
    requested.current = {
      mode: settings.theme,
      resolved: settings.theme === "system" ? resolvedTheme : settings.theme,
    };
  }, [settings.theme, resolvedTheme]);
  const commitTheme = useCallback(
    (value: AppTheme) => {
      const previous = requested.current;
      if (sharedBlock || previous.mode === value) return;
      const resolved =
        value === "system"
          ? window.matchMedia("(prefers-color-scheme: dark)").matches
            ? "dark"
            : "light"
          : value;
      requested.current = { mode: value, resolved };
      visual.current = startThemeReveal(
        () => {
          flushSync(() => {
            update({ theme: value });
            applyTheme(value);
          });
        },
        motionActive && resolved !== previous.resolved,
      );
    },
    [update, applyTheme, motionActive, sharedBlock],
  );
  const setTheme = useCallback(
    (value: string) => {
      const mode = THEMES.find((item) => item === value);
      if (mode) commitTheme(mode);
    },
    [commitTheme],
  );
  const toggle = useCallback(
    () => commitTheme(requested.current.resolved === "dark" ? "light" : "dark"),
    [commitTheme],
  );
  return { theme: settings.theme, setTheme, resolvedTheme, toggle };
}
