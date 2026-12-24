import { useState } from "react";
import { guardControlActivation } from "@/commands/guard-action-enter";
import { Button } from "@/components/ui/button";
import { copyText } from "@/lib/clipboard";
import { notifyCustom } from "@/lib/notifications";
import { useI18n } from "@/providers/i18n";

// 菜单关闭后只展示项目公开地址。终端、配对和插件链接不进入通知。
export function showHelpLinkFailure(url: string) {
  notifyCustom(() => <HelpLinkNotice url={url} />, {
    id: "help-link-" + url,
    level: "error",
    duration: 12000,
  });
}

function HelpLinkNotice({ url }: { url: string }) {
  const { t } = useI18n();
  const [phase, setPhase] = useState<"idle" | "copying" | "copied" | "failed">(
    "idle",
  );
  const copying = phase === "copying";
  async function copy() {
    if (copying) return;
    setPhase("copying");
    try {
      await copyText(url);
      setPhase("copied");
    } catch {
      setPhase("failed");
    }
  }
  return (
    <div className="grid min-w-0 gap-1">
      <p>{t("common.openFailed")}</p>
      <p dir="ltr" className="select-all text-xs wrap-anywhere">
        {url}
      </p>
      <div className="mt-1 flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-disabled={copying}
          aria-busy={copying}
          onKeyDownCapture={guardControlActivation}
          onClick={() => void copy()}
        >
          {t("commands.copyLink")}
        </Button>
        <span role="status">
          {phase === "copied"
            ? t("common.copied")
            : phase === "failed"
              ? t("workbench.copyFailed")
              : null}
        </span>
      </div>
    </div>
  );
}
