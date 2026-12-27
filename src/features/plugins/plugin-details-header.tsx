import type { Ref } from "react";
import {
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { trackOverflowTabStop } from "@/lib/overflow-tab-stop";
import { useI18n } from "@/providers/i18n";
import { PluginId } from "./plugin-card";

type Props = {
  name: string;
  packageId?: string;
  version?: string;
  anchor?: Ref<HTMLHeadingElement>;
};

export function PluginDetailsHeader({
  name,
  packageId,
  version,
  anchor,
}: Props) {
  const { t } = useI18n();
  return (
    <DialogHeader>
      <div
        ref={trackOverflowTabStop}
        className="max-h-[clamp(3lh,32dvh,6lh)] overflow-y-auto text-base leading-tight"
      >
        <DialogTitle
          ref={anchor}
          tabIndex={anchor ? -1 : undefined}
          className="wrap-anywhere"
        >
          {name}
        </DialogTitle>
      </div>
      <DialogDescription
        ref={trackOverflowTabStop}
        className="max-h-[20dvh] overflow-y-auto text-xs wrap-anywhere empty:hidden"
      >
        {version && t("plugins.version", { version })}
        {packageId && <PluginId id={packageId} />}
      </DialogDescription>
    </DialogHeader>
  );
}
