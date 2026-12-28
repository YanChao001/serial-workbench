import { CopyTextAction } from "@/components/copy-text-action";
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
  return (
    <div className="grid min-w-0 gap-1">
      <p>{t("common.openFailed")}</p>
      <p dir="ltr" className="select-all text-xs wrap-anywhere">
        {url}
      </p>
      <CopyTextAction text={url} label={t("commands.copyLink")} />
    </div>
  );
}
