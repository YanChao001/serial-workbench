import { createContext } from "react";
import type { RecoveryStatus } from "@/lib/tauri";

// 同一窗口的启动恢复和诊断页共用一次安排，确认弹窗仍由发起页面持有。
export type RecoveryStage = "preparing" | RecoveryStatus | null;
export const RecoveryContext = createContext<{
  stage: RecoveryStage;
  setStage: (stage: RecoveryStage) => void;
} | null>(null);
