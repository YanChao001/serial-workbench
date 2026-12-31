import type { NodePackageSummary } from "@serial-workbench/contracts";
import { navigateSearchResults } from "@/commands/navigate-search-results";
import { Fragment, type ReactNode, type Ref, type RefObject } from "react";
import {
  ChevronRightIcon,
  TimerIcon,
  ChartLineIcon,
  FileUpIcon,
  ScanLineIcon,
  CableIcon,
  NetworkIcon,
  ActivityIcon,
  RadioIcon,
  WebhookIcon,
  ListTreeIcon,
  LayersIcon,
  GaugeIcon,
  WorkflowIcon,
} from "lucide-react";
import { LOCALES } from "@/i18n/registry";
import { createTranslator, type Translate } from "@/i18n/translate";

const protocolLearning = {
  icon: ScanLineIcon,
  label: "protocolLearning",
} as const;

const product = {
  "swb.builtin.automation": { icon: TimerIcon, label: "automation" },
  "swb.builtin.chart": { icon: ChartLineIcon, label: "chart" },
  "swb.builtin.file-protocol": { icon: FileUpIcon, label: "fileProtocol" },
  "swb.builtin.protocol-learning": protocolLearning,
  "swb.builtin.rfc2217": { icon: CableIcon, label: "rfc2217" },
  "swb.builtin.tcp": { icon: NetworkIcon, label: "tcp" },
  "swb.builtin.uart-waveform": { icon: ActivityIcon, label: "uart" },
  "swb.builtin.udp": { icon: RadioIcon, label: "udp" },
  "swb.builtin.websocket": { icon: WebhookIcon, label: "websocket" },
  "swb.market.protocol-learning": protocolLearning,
  "swb.reference.fields": { icon: ListTreeIcon, label: "fields" },
  "swb.reference.framing": { icon: LayersIcon, label: "framing" },
  "swb.reference.modbus": { icon: GaugeIcon, label: "modbus" },
  "swb.reference.modbus.slave": { icon: WorkflowIcon, label: "modbusSlave" },
} as const;

function productPresentation(id: string) {
  return Object.hasOwn(product, id)
    ? product[id as keyof typeof product]
    : undefined;
}

export function pluginName(
  id: string,
  displayName: string | undefined,
  t: Translate,
  chinese: boolean,
) {
  const known = productPresentation(id);
  return chinese && known
    ? t(`plugins.product.${known.label}.name`)
    : (displayName ?? t("plugins.unnamed"));
}

// 用完整安装清单判重，搜索只剩一个结果时仍能核对目标。
export function namedPlugins(
  packages: NodePackageSummary[],
  t: Translate,
  chinese: boolean,
) {
  return distinguishPlugins(packages, (item) =>
    pluginName(item.id, item.displayName, t, chinese),
  );
}

export function distinguishPlugins<T extends { id: string }>(
  packages: readonly T[],
  labelOf: (item: T) => string,
) {
  const counts = new Map<string, number>();
  const entries = packages.map((item) => {
    const label = labelOf(item);
    counts.set(label, (counts.get(label) ?? 0) + 1);
    return { item, label };
  });
  return entries.map(({ item, label }) => ({
    item,
    label,
    disambiguator: counts.get(label) === 1 ? undefined : item.id,
  }));
}

export function PluginId({ id }: { id: string }) {
  return (
    <code
      dir="ltr"
      className="block select-all text-xs wrap-anywhere text-muted-foreground"
    >
      {id.split(".").map((part, index) => (
        <Fragment key={index}>
          {index > 0 && (
            <>
              .<wbr />
            </>
          )}
          {part}
        </Fragment>
      ))}
    </code>
  );
}

export function pluginViewTitles(
  id: string,
  displayName: string | undefined,
  view?: string,
) {
  function title(language: "en" | "zh") {
    const name = pluginName(
      id,
      displayName,
      createTranslator(LOCALES[language].messages),
      language === "zh",
    );
    return view ? view + " · " + name : name;
  }
  return { en: title("en"), zh: title("zh") };
}

export function pluginDescription(
  id: string,
  description: string | undefined,
  t: Translate,
  chinese: boolean,
) {
  const known = productPresentation(id);
  return chinese && known
    ? t(`plugins.product.${known.label}.description`)
    : description;
}

export function PluginGrid({
  ref,
  search,
  children,
}: {
  ref: Ref<HTMLUListElement>;
  search: RefObject<HTMLInputElement | null>;
  children: ReactNode;
}) {
  return (
    <ul
      ref={ref}
      className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,13rem),1fr))] gap-2"
      onKeyDown={(event) =>
        navigateSearchResults(
          event,
          search.current,
          event.currentTarget,
          "none",
          "grid",
        )
      }
    >
      {children}
    </ul>
  );
}

export function pluginEnablement(item: NodePackageSummary) {
  if (!item.executionApproved) return "plugins.executionPending";
  return item.enabled ? "plugins.enabled" : "plugins.disabled";
}

export function PluginCard({
  ref,
  id,
  name,
  disambiguator,
  version,
  status,
  open,
}: {
  ref?: Ref<HTMLButtonElement>;
  id: string;
  name: string;
  disambiguator?: string;
  version?: string;
  status?: string;
  open: () => void;
}) {
  const Icon = productPresentation(id)?.icon;
  const initials = name.trim().match(/^[\p{Letter}\p{Number}]{1,2}/u)?.[0];
  return (
    <li className="@container/plugin min-w-0">
      <button
        ref={ref}
        type="button"
        aria-haspopup="dialog"
        data-surface="solid"
        className="grid h-full min-h-14 w-full min-w-0 scroll-my-1 cursor-pointer grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 @max-[13rem]/plugin:gap-1 rounded-lg border border-border p-2 text-start hover:border-primary/50"
        onFocus={(event) => {
          // 详情打开后可能缩窗。键盘返回时让原卡片可见，不移动指针下的点击目标。
          const card = event.currentTarget;
          if (card.matches(":focus-visible"))
            card.scrollIntoView({ block: "nearest", inline: "nearest" });
        }}
        onClick={open}
      >
        <span
          className="grid size-8 @max-[13rem]/plugin:size-6 place-items-center rounded-md bg-primary/10 text-xs font-semibold text-primary"
          aria-hidden="true"
        >
          {Icon ? (
            <Icon className="size-4" />
          ) : (
            (initials ?? id.slice(0, 2)).toUpperCase()
          )}
        </span>
        <span className="flex min-w-0 flex-col self-stretch justify-center [&>code]:flex-1">
          <span className="block wrap-anywhere text-sm font-semibold leading-tight">
            {name}
          </span>
          {disambiguator && <PluginId id={disambiguator} />}
          {version || status ? (
            <span className="flex flex-wrap gap-x-2 text-xs text-muted-foreground wrap-anywhere">
              {version && <span>{version}</span>}
              {status && <span>{status}</span>}
            </span>
          ) : null}
        </span>
        <ChevronRightIcon
          className="size-3.5 text-muted-foreground"
          aria-hidden="true"
        />
      </button>
    </li>
  );
}
