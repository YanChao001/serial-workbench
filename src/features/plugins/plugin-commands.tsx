import { useContext, useLayoutEffect } from "react";
import { useNavigate } from "react-router-dom";
import { registerScopedCommands } from "@/commands/register-scoped";
import { CommandsContext } from "@/providers/commands-context";
import { HostContext } from "@/providers/host-context";
import { useI18n } from "@/providers/i18n";
import { loadInstalledPlugins } from "./node-management";
import { pluginName } from "./plugin-card";

// 与插件页使用同一个 Host。只读取可见包的摘要，不加载插件代码或视图。
export function PluginCommands() {
  const host = useContext(HostContext);
  const register = useContext(CommandsContext)?.register;
  const navigate = useNavigate();
  const { t, language } = useI18n();
  const connection =
    host?.state.status === "ready" ? host.connection : undefined;
  const catalog = host?.state.catalog;
  useLayoutEffect(() => {
    if (
      !register ||
      !connection ||
      !catalog ||
      !["node.packages.list", "node.sources.list"].every((id) =>
        catalog.some((spec) => spec.kind === "query" && spec.actionId === id),
      )
    )
      return;
    const controller = new AbortController();
    let unregister: (() => void) | undefined;
    void loadInstalledPlugins(connection, controller.signal).then(
      ({ packages }) => {
        if (controller.signal.aborted || !packages.length) return;
        const counts = new Map<string, number>();
        const entries = packages.map((item) => {
          const label = pluginName(
            item.id,
            item.displayName,
            t,
            language === "zh",
          );
          counts.set(label, (counts.get(label) ?? 0) + 1);
          return { item, label };
        });
        unregister = registerScopedCommands(
          register,
          entries.map(({ item, label }) => ({
            id: "plugin:" + item.id,
            group: "plugins",
            labelKey: "nav.plugins",
            label,
            description: counts.get(label) === 1 ? undefined : item.id,
            keywords: [item.id, item.displayName ?? "", t("nav.plugins")],
            run: () => {
              void navigate("/plugins", {
                state: {
                  pluginId: item.id,
                  pluginArchive: item.archiveSha256,
                  pluginGeneration: connection.generation,
                },
              });
            },
          })),
        );
      },
      () => {
        /* 目录不可用时保留内置命令，插件页提供重试与错误详情。 */
      },
    );
    return () => {
      controller.abort();
      unregister?.();
    };
  }, [catalog, connection, language, navigate, register, t]);
  return null;
}
