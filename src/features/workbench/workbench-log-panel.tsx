import { useContext, useRef, useState, useSyncExternalStore } from "react";
import { Eraser, Info } from "lucide-react";
import { useI18n } from "@/providers/i18n";
import {
  removeUserLogEntries,
  type UserLogEntry,
  getUserLog,
  subscribeUserLog,
  USER_LOG_MODULES,
  type UserLogLevel,
  type UserLogModule,
} from "@/lib/user-log";
import { guardControlActivation } from "@/commands/guard-action-enter";
import { OptionsSelect } from "@/components/options-select";
import { Input } from "@/components/ui/input";
import { copyText } from "@/lib/clipboard";
import { useToolAction } from "./transfer-capture-actions";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Textarea } from "@/components/ui/textarea";
import { WorkbenchIconButton } from "./workbench-icon-button";
import { SettingsContext } from "@/providers/settings-context";
import { Button } from "@/components/ui/button";

function LogDetails({ entry }: { entry: UserLogEntry }) {
  const { t } = useI18n();
  const settings = useContext(SettingsContext);
  const copy = useToolAction(() => t("workbench.copyFailed"));
  const [copied, setCopied] = useState<string>();
  const details = [
    [t("logs.firstAt"), entry.firstAt],
    [t("logs.lastAt"), entry.lastAt],
    [t("logs.module"), t(`logs.module.${entry.module}`)],
    [t("logs.level"), t(`logs.level.${entry.level}`)],
    [t("logs.message"), entry.message],
    [t("logs.context"), entry.context],
    [t("logs.code"), entry.code],
    [t("logs.count"), String(entry.count)],
  ]
    .filter(([, value]) => value !== undefined)
    .map(([label, value]) => `${label}: ${value}`)
    .join("\n");
  return (
    <>
      <Textarea
        readOnly
        value={details}
        aria-label={t("logs.details")}
        className="workbench-log-details"
        onFocus={(event) => event.currentTarget.select()}
      />
      <div className="flex flex-wrap items-center justify-end gap-2">
        <span role="status" className="me-auto text-xs">
          {copy.error ?? (copied === details ? t("common.copied") : "")}
        </span>
        {entry.module ===
          (settings?.persistenceScope === "serial" ? "serial" : "settings") &&
          settings?.persistence === "error" &&
          settings.persistenceScope !== "connection" &&
          settings.persistenceError === entry.code &&
          entry.code !== "FUTURE_FORMAT" && (
            <Button size="sm" variant="outline" onClick={settings.retrySave}>
              {t("common.retry")}
            </Button>
          )}
        <Button
          size="sm"
          variant="outline"
          aria-disabled={copy.busy}
          onClick={() =>
            void copy.run(async (signal) => {
              setCopied(undefined);
              await copyText(details);
              if (!signal.aborted) setCopied(details);
            })
          }
        >
          {t("logs.copy")}
        </Button>
      </div>
    </>
  );
}

export function WorkbenchLogPanel() {
  const { t } = useI18n();
  const search = useRef<HTMLInputElement>(null);
  const cleared = useRef(false);
  const [pending, setPending] = useState<readonly UserLogEntry[]>();
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const entries = useSyncExternalStore(
    subscribeUserLog,
    getUserLog,
    getUserLog,
  );
  const [module, setModule] = useState<UserLogModule | "all">("all");
  const [level, setLevel] = useState<UserLogLevel | "all">("all");
  const filtered = module !== "all" || level !== "all" || !!needle;
  const visible = entries.filter(
    (entry) =>
      (module === "all" || entry.module === module) &&
      (level === "all" || entry.level === level) &&
      (!needle ||
        [entry.message, entry.context, entry.code].some((value) =>
          value?.toLowerCase().includes(needle),
        )),
  );
  const clearLabel = t(filtered ? "logs.clearFiltered" : "logs.clear");
  return (
    <section
      className="workbench-log-panel"
      aria-label={t("workbench.logs")}
      onKeyDownCapture={guardControlActivation}
    >
      <div className="workbench-log-filters">
        <OptionsSelect<UserLogModule | "all">
          value={module}
          onValueChange={setModule}
          label={t("logs.module")}
          options={[
            { value: "all", label: t("logs.allModules") },
            ...USER_LOG_MODULES.map((value) => ({
              value,
              label: t(`logs.module.${value}`),
            })),
          ]}
        />
        <OptionsSelect<UserLogLevel | "all">
          value={level}
          onValueChange={setLevel}
          label={t("logs.level")}
          options={[
            { value: "all", label: t("logs.allLevels") },
            ...(["info", "warning", "error"] as const).map((value) => ({
              value,
              label: t(`logs.level.${value}`),
            })),
          ]}
        />
        <Input
          type="search"
          ref={search}
          aria-label={t("logs.search")}
          placeholder={t("logs.search")}
          value={query}
          onChange={(e) => setQuery(e.currentTarget.value)}
        />
        <output
          data-surface="transparent"
          aria-live="off"
          className="px-1 py-0 text-xs text-muted-foreground tabular-nums whitespace-nowrap"
          aria-label={t("logs.results", {
            shown: visible.length,
            total: entries.length,
          })}
        >
          {visible.length} / {entries.length}
        </output>
        <Popover
          open={!!pending}
          onOpenChange={(open) => setPending(open ? visible : undefined)}
        >
          <PopoverTrigger asChild>
            <WorkbenchIconButton label={clearLabel} disabled={!visible.length}>
              <Eraser aria-hidden="true" />
            </WorkbenchIconButton>
          </PopoverTrigger>
          <PopoverContent
            align="end"
            aria-label={clearLabel}
            className="workbench-detail-popover workbench-form-popover"
            onCloseAutoFocus={(event) => {
              if (!cleared.current) return;
              cleared.current = false;
              event.preventDefault();
              search.current?.focus();
            }}
          >
            {pending && (
              <>
                <p className="text-balance">
                  {t("logs.clearPrompt", { count: pending.length })}
                </p>
                <div className="flex justify-end gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setPending(undefined)}
                  >
                    {t("common.cancel")}
                  </Button>
                  <Button
                    size="sm"
                    variant="destructive"
                    onClick={() => {
                      cleared.current = true;
                      removeUserLogEntries(pending);
                      setPending(undefined);
                    }}
                  >
                    {t("logs.confirmClear", { count: pending.length })}
                  </Button>
                </div>
              </>
            )}
          </PopoverContent>
        </Popover>
      </div>
      <div
        className="workbench-log-list app-scroll-region"
        role="log"
        aria-live="off"
        aria-label={t("workbench.logs")}
      >
        {!visible.length && (
          <p className="text-muted-foreground">
            {t(entries.length ? "logs.noMatch" : "logs.empty")}
          </p>
        )}
        <ul>
          {visible.map((entry) => {
            const moduleName = t(`logs.module.${entry.module}`);
            const levelName = t(`logs.level.${entry.level}`);
            return (
              <li key={entry.id} data-level={entry.level}>
                <time dateTime={entry.lastAt} title={entry.lastAt}>
                  {new Date(entry.lastAt).toLocaleTimeString(undefined, {
                    hourCycle: "h23",
                  })}
                </time>
                <span className="workbench-log-module">{moduleName}</span>
                <div className="workbench-log-message">
                  <span className="workbench-log-level">{levelName}</span>{" "}
                  {entry.context && <span>{entry.context}: </span>}
                  {entry.message}
                </div>
                <span
                  className="workbench-log-count"
                  aria-label={t("logs.count")}
                  title={t("logs.count")}
                >
                  {entry.count > 1 ? `×${entry.count}` : ""}
                </span>
                <Popover>
                  <PopoverTrigger asChild>
                    <WorkbenchIconButton label={t("common.details")}>
                      <Info aria-hidden="true" />
                    </WorkbenchIconButton>
                  </PopoverTrigger>
                  <PopoverContent
                    className="workbench-detail-popover"
                    aria-label={t("logs.details")}
                    side="left"
                    align="end"
                  >
                    <LogDetails entry={entry} />
                  </PopoverContent>
                </Popover>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
