import { useId, useLayoutEffect, useState } from "react";
import type { OpenModbus } from "./modbus-navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { OptionsSelect } from "@/components/options-select";
import { useI18n } from "@/providers/i18n";
import { useQueryInput } from "@/hooks/use-query-input";
import { keepComposition } from "./use-draft-input";
import { protocolSamples } from "./protocol-samples";

type Access = {
  session: boolean;
  readOnly: boolean;
  raw: boolean;
  master: boolean;
  slave: boolean;
};
type Role = "codec" | "reader" | "client" | "server";
type Need = "offline" | "raw" | "master" | "slave";
type Entry = {
  id: string;
  tool:
    | "dmx"
    | "sbus"
    | "modbus"
    | "midi"
    | "nmea"
    | "at"
    | "escape"
    | "trace"
    | "timeline"
    | "registers"
    | "server";
  sample: keyof typeof protocolSamples;
  name: string;
  role: Role;
  need: Need;
  description:
    | "dmx"
    | "sbus"
    | "frames"
    | "midi"
    | "navigation"
    | "responses"
    | "slip"
    | "dle"
    | "trace"
    | "registers"
    | "timeline"
    | "server"
    | "slave";
};
const entries: Entry[] = [
  ...(["rtu", "ascii", "tcp"] as const).map(
    (sample) =>
      ({
        id: sample,
        tool: "modbus",
        sample,
        name: "Modbus " + sample.toUpperCase(),
        role: "codec",
        need: "offline",
        description: "frames",
      }) as const,
  ),
  {
    id: "at",
    tool: "at",
    sample: "at",
    name: "AT · URC",
    role: "reader",
    need: "offline",
    description: "responses",
  },
  {
    id: "nmea",
    tool: "nmea",
    sample: "nmea",
    name: "NMEA 0183",
    role: "reader",
    need: "offline",
    description: "navigation",
  },
  {
    id: "dmx",
    name: "DMX512",
    tool: "dmx",
    sample: "dmx",
    role: "reader",
    need: "offline",
    description: "dmx",
  },
  {
    id: "sbus",
    name: "S.Bus",
    tool: "sbus",
    sample: "sbus",
    role: "reader",
    need: "offline",
    description: "sbus",
  },
  {
    id: "midi",
    tool: "midi",
    name: "MIDI 1.0",
    sample: "midi",
    role: "reader",
    need: "offline",
    description: "midi",
  },
  {
    id: "slip",
    tool: "escape",
    sample: "slip",
    name: "SLIP · RFC 1055",
    role: "codec",
    need: "offline",
    description: "slip",
  },
  {
    id: "dle",
    tool: "escape",
    sample: "dle",
    name: "DLE STX/ETX",
    role: "codec",
    need: "offline",
    description: "dle",
  },
  {
    id: "sim",
    tool: "server",
    sample: "rtu",
    name: "Modbus RTU / ASCII / TCP",
    role: "server",
    need: "offline",
    description: "server",
  },
  {
    id: "trace",
    tool: "trace",
    sample: "tcp",
    name: "Modbus TCP",
    role: "reader",
    need: "raw",
    description: "trace",
  },
  {
    id: "master",
    tool: "timeline",
    sample: "rtu",
    name: "Modbus RTU / ASCII / TCP",
    role: "client",
    need: "master",
    description: "timeline",
  },
  {
    id: "registers",
    tool: "registers",
    sample: "rtu",
    name: "Modbus FC03 / FC04",
    role: "client",
    need: "master",
    description: "registers",
  },
  {
    id: "slave",
    tool: "server",
    sample: "rtu",
    name: "Modbus RTU / ASCII / TCP",
    role: "server",
    need: "slave",
    description: "slave",
  },
];

function missing(need: Need, access: Access) {
  if (need === "offline") return;
  if (!access.session) return "session";
  if (need === "raw") return access.raw ? undefined : "subscription";
  if (access.readOnly) return "write";
  if (!access[need]) return need;
}

export default function ProtocolCatalog({
  access,
  onOpenModbus,
}: {
  access: Access;
  onOpenModbus?: OpenModbus;
}) {
  const { t } = useI18n();
  const id = useId();
  const [search, setSearch] = useState("");
  const { inputProps, composing } = useQueryInput(search, setSearch);
  const protect = composing ? keepComposition : undefined;
  const [role, setRole] = useState<Role | "all">("all");
  const [need, setNeed] = useState<Need | "all">("all");
  const [choice, setChoice] = useState("");
  const [destination, setDestination] = useState<HTMLDetailsElement>();
  useLayoutEffect(() => {
    const title = destination?.querySelector("summary");
    if (!destination || !title) return;
    // 第一次打开时正文可能仍在加载。只在标题持有焦点期间跟进展开后的高度。
    const release = () => setDestination(undefined);
    const reveal = () => {
      if (!destination.open || title.ownerDocument.activeElement !== title)
        return release();
      destination.scrollIntoView({ block: "start" });
    };
    const observer = new ResizeObserver(reveal);
    observer.observe(destination);
    title.addEventListener("blur", release);
    return () => {
      observer.disconnect();
      title.removeEventListener("blur", release);
    };
  }, [destination]);
  const terms = search.trim().toLowerCase().split(/\s+/);
  const filtered = entries.filter((entry) => {
    if (
      (role !== "all" && role !== entry.role) ||
      (need !== "all" && need !== entry.need)
    )
      return false;
    const text = [
      entry.name,
      t(`workbench.catalog.role.${entry.role}`),
      t(`workbench.catalog.need.${entry.need}`),
      t(`workbench.catalog.description.${entry.description}`),
    ]
      .join(" ")
      .toLowerCase();
    return terms.every((term) => text.includes(term));
  });
  const current = filtered.find((entry) => entry.id === choice) ?? filtered[0];
  const reason = current && missing(current.need, access);
  return (
    <div className="mt-3 space-y-3 text-sm">
      <div className="flex flex-wrap items-end gap-2">
        <label className="grid min-w-0 grow gap-1">
          {t("workbench.catalog.search")}
          <Input type="search" {...inputProps} />
        </label>
        <div className="grid gap-1">
          <label htmlFor={id + "-role"}>{t("workbench.catalog.role")}</label>
          <OptionsSelect<Role | "all">
            id={id + "-role"}
            disabled={composing}
            value={role}
            onValueChange={setRole}
            options={(
              ["all", "codec", "reader", "client", "server"] as const
            ).map((value) => ({
              value,
              label: t(`workbench.catalog.role.${value}`),
            }))}
          />
        </div>
        <div className="grid gap-1">
          <label htmlFor={id + "-need"}>{t("workbench.catalog.need")}</label>
          <OptionsSelect<Need | "all">
            id={id + "-need"}
            disabled={composing}
            value={need}
            onValueChange={setNeed}
            options={(
              ["all", "offline", "raw", "master", "slave"] as const
            ).map((value) => ({
              value,
              label: t(`workbench.catalog.need.${value}`),
            }))}
          />
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={composing}
          {...protect}
          onClick={() => {
            setSearch("");
            setRole("all");
            setNeed("all");
            setChoice("");
          }}
        >
          {t("workbench.catalog.reset")}
        </Button>
      </div>
      {!current ? (
        <p role="status">{t("workbench.catalog.empty")}</p>
      ) : (
        <>
          <div className="grid gap-1">
            <label htmlFor={id + "-entry"}>
              {t("workbench.catalog.matches", { count: filtered.length })}
            </label>
            <OptionsSelect
              id={id + "-entry"}
              disabled={composing}
              multiline
              value={current.id}
              onValueChange={setChoice}
              options={filtered.map((entry) => ({
                value: entry.id,
                label:
                  entry.name +
                  " · " +
                  t(`workbench.catalog.role.${entry.role}`) +
                  " · " +
                  t(`workbench.catalog.need.${entry.need}`),
              }))}
            />
          </div>
          <p>{t(`workbench.catalog.description.${current.description}`)}</p>
          <label className="grid gap-1">
            {t("workbench.catalog.preview")}
            <Textarea
              className="min-h-16 font-mono text-xs"
              readOnly
              value={protocolSamples[current.sample]}
              onFocus={(event) => event.currentTarget.select()}
            />
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              disabled={composing || !!reason}
              {...protect}
              aria-describedby={id + "-hint"}
              onClick={(event) => {
                const { tool } = current;
                if (
                  tool === "server" ||
                  tool === "timeline" ||
                  tool === "registers"
                ) {
                  onOpenModbus?.(tool);
                  return;
                }
                const parent =
                  event.currentTarget.closest("details")?.parentElement;
                const panel = parent?.querySelector<HTMLDetailsElement>(
                  `:scope > details[data-protocol-tool="${current.tool}"]`,
                );
                if (!panel) return;
                panel.open = true;
                panel.querySelector("summary")?.focus({ preventScroll: true });
                setDestination(panel);
              }}
            >
              {t("workbench.catalog.open")}
            </Button>
            <p
              id={id + "-hint"}
              role="status"
              className="min-w-0 basis-32 grow text-xs wrap-anywhere text-muted-foreground"
            >
              {reason
                ? t(`workbench.catalog.missing.${reason}`)
                : t("workbench.catalog.hint")}
            </p>
          </div>
        </>
      )}
    </div>
  );
}
