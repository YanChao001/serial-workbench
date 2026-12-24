import { useId, useState } from "react";
import { FilesIcon, PackageIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/providers/i18n";
import { BundledNotices } from "./bundled-notices";
import { FrontendLicenses } from "./frontend-licenses";

const sources = [
  {
    id: "notices",
    label: "licenses.notices",
    Icon: FilesIcon,
    Panel: BundledNotices,
  },
  {
    id: "frontend",
    label: "licenses.open",
    Icon: PackageIcon,
    Panel: FrontendLicenses,
  },
] as const;

export function AboutLicenses() {
  const { t } = useI18n();
  const prefix = useId();
  const [active, setActive] = useState<(typeof sources)[number]["id"] | null>(
    null,
  );
  return (
    <>
      <div className="grid shrink-0 grid-cols-2 gap-2">
        {sources.map(({ id, label, Icon }) => (
          <Button
            key={id}
            type="button"
            variant="outline"
            className="h-auto min-h-(--control-height) min-w-0 py-1 text-balance whitespace-normal"
            aria-expanded={active === id}
            aria-controls={prefix + id}
            onClick={() => setActive(active === id ? null : id)}
          >
            <Icon aria-hidden="true" />
            {t(label)}
          </Button>
        ))}
      </div>
      {/* 切换时保留各自的查阅位置和导出状态，关闭对话框后再释放。 */}
      {sources.map(({ id, label, Panel }) => (
        <section
          key={id}
          id={prefix + id}
          aria-label={t(label)}
          hidden={active !== id}
          className={
            active === id
              ? "flex min-h-24 min-w-0 flex-col gap-2 overflow-y-auto"
              : "hidden"
          }
        >
          <Panel active={active === id} />
        </section>
      ))}
    </>
  );
}
