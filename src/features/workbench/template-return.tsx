import { useEffect, useRef } from "react";
import { useLocation } from "react-router-dom";

// 工作台在后台仍挂载。只响应从管理插件页直接回到原历史条目的那次导航。
export function TemplateReturn({
  entryKey,
  onFinish,
}: {
  entryKey: string;
  onFinish: (returned: boolean) => void;
}) {
  const { key, pathname } = useLocation();
  const visited = useRef(false);
  useEffect(() => {
    if (pathname === "/plugins") {
      visited.current = true;
      return;
    }
    if (!visited.current && key === entryKey) return;
    onFinish(visited.current && key === entryKey && pathname === "/");
  }, [entryKey, key, pathname, onFinish]);
  return null;
}
