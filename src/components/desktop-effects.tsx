import { useEffect, useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { ClipboardListIcon, SearchIcon } from "lucide-react";
import { notifyMessage } from "@/lib/notifications";
import { useRegisterCommands } from "@/providers/commands";
import { useLatestTranslator } from "@/hooks/use-latest-translator";
import { copyText } from "@/lib/clipboard";
import { getDiagnosticsReport, isTauri } from "@/lib/tauri";
import { reportClientError } from "@/lib/report-error";
import {
  attachUpdateEvents,
  checkUpdates,
  useCanCheckUpdates,
} from "@/lib/updates-store";
import type { AppCommand } from "@/commands/types";
import { SettingsPersistence } from "@/components/settings-persistence";
import { useWorkspace } from "@/hooks/use-workspace";
import { useStartupUpdates } from "@/hooks/use-startup-updates";
export function DesktopEffects() {
  useWorkspace();
  useStartupUpdates();
  const navigate = useNavigate();
  const canCheck = useCanCheckUpdates();
  const t = useLatestTranslator();
  useEffect(() => {
    const onError = (event: ErrorEvent) =>
      reportClientError(event.error ?? event.message);
    const onRejection = (event: PromiseRejectionEvent) =>
      reportClientError(event.reason);
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    let disposed = false;
    let unlisten: (() => void) | undefined;
    if (isTauri())
      void attachUpdateEvents()
        .then((stop) => {
          if (disposed) stop();
          else unlisten = stop;
        })
        .catch(reportClientError);
    return () => {
      disposed = true;
      unlisten?.();
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, []);
  const actions = useMemo<AppCommand[]>(
    () => [
      {
        id: "check-updates",
        labelKey: "commands.checkUpdates",
        group: "tools",
        icon: SearchIcon,
        keywordKeys: ["updates.check"],
        available: () => isTauri() && canCheck,
        run: async () => {
          navigate("/settings?section=updates");
          await checkUpdates();
        },
      },
      {
        id: "copy-diagnostics",
        labelKey: "commands.copyDiagnostics",
        group: "tools",
        icon: ClipboardListIcon,
        available: isTauri,
        run: async () => {
          await copyText(JSON.stringify(await getDiagnosticsReport(), null, 2));
          notifyMessage("success", t("diagnostics.copied"));
        },
      },
    ],
    [navigate, t, canCheck],
  );
  useRegisterCommands(actions);
  return <SettingsPersistence compact />;
}
