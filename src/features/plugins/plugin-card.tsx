import type { NodePackageSummary } from "@serial-workbench/contracts";
import { Fragment, type ReactNode, type Ref } from "react";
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

export function pluginViewTitles(id: string, displayName: string | undefined) {
  return {
    en: pluginName(
      id,
      displayName,
      createTranslator(LOCALES.en.messages),
      false,
    ),
    zh: pluginName(
      id,
      displayName,
      createTranslator(LOCALES.zh.messages),
      true,
    ),
  };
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

export function PluginGrid({ children }: { children: ReactNode }) {
  return (
    <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,13rem),1fr))] gap-2">
      {children}
    </ul>
  );
}

export function PluginCard({
  ref,
  id,
  name,
  disambiguator,
  meta,
  active = false,
  open,
}: {
  ref?: Ref<HTMLButtonElement>;
  id: string;
  name: string;
  disambiguator?: string;
  meta?: string;
  active?: boolean;
  open: () => void;
}) {
  const Icon = productPresentation(id)?.icon;
  const initials = name.trim().match(/^[\p{Letter}\p{Number}]{1,2}/u)?.[0];
  return (
    <li className="min-w-0">
      <button
        ref={ref}
        type="button"
        aria-haspopup="dialog"
        data-surface="solid"
        className="grid h-full min-h-14 w-full min-w-0 cursor-pointer grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 rounded-lg border border-border p-2 text-start hover:border-primary/50"
        onClick={open}
      >
        <span
          className="grid size-8 place-items-center rounded-md bg-primary/10 text-xs font-semibold text-primary"
          aria-hidden="true"
        >
          {Icon ? (
            <Icon className="size-4" />
          ) : (
            (initials ?? id.slice(0, 2)).toUpperCase()
          )}
        </span>
        <span className="flex min-w-0 flex-col self-stretch justify-center [&>code]:flex-1">
          <span className="block truncate text-sm font-semibold" title={name}>
            {name}
          </span>
          {disambiguator && <PluginId id={disambiguator} />}
          {meta ? (
            <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
              {active ? (
                <span
                  className="size-1.5 shrink-0 rounded-full bg-primary"
                  aria-hidden="true"
                />
              ) : null}
              <span className="truncate">{meta}</span>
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
