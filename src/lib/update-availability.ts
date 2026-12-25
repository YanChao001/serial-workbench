import { APP_CONFIG } from "@/config/app";
import type { UpdateStatus } from "@/lib/tauri";

// 部署配置可指定镜像，但不能给缺少验签能力的构建补上信任根。
// 首次检查前仅判断构建能力，有原生回执后以实际配置为准。
export function updateConfigured(status: UpdateStatus | null) {
  return status?.configured ?? Boolean(APP_CONFIG.updates.publicKey.trim());
}
