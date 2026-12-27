import { createContext } from "react";
import type { AppSettings } from "@/lib/settings-model";
import type { PersistenceStatus } from "@/lib/settings-sync";
import type { MediaPort } from "@/lib/media";
import type { ConnectionPreferences } from "./use-connection-preferences";
import type { AvailableNodeTheme } from "./use-node-themes";

export type SettingsContextValue = {
  settings: AppSettings;
  sharedBlock?:
    | "settings.sharedReadOnly"
    | "settings.sharedAccessChecking"
    | "settings.sharedAccessUnknown";
  update: (patch: Partial<AppSettings>) => void;
  reset: () => Promise<void>;
  persistence: PersistenceStatus;
  persistenceError: string | null;
  persistenceEventKey?: string;
  persistenceScope?: "connection" | "shared" | "client" | "serial" | "effects";
  retrySave: () => void;
  media?: MediaPort;
  connections?: ConnectionPreferences;
  retryNodeThemes?: () => void;
  // 未提供目录时隐藏，读取中为 null，空数组表示已确认没有可用主题。
  nodeThemes?: readonly AvailableNodeTheme[] | null;
  /** 已提交的主题在当前目录中实际提供的颜色，可能与保存中的选择不同。 */
  nodeAccent?: string;
};
// 只供当前窗口显示。共享设置的保存、导出与冲突处理仍读取已确认的值。
export const WallpaperPreviewContext = createContext<{
  intensity?: number;
  setIntensity?: (next: number | undefined) => void;
}>({});

export const SettingsContext = createContext<SettingsContextValue | null>(null);
