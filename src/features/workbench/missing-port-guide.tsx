import { useState } from "react";
import { OptionsSelect } from "@/components/options-select";
import { Button } from "@/components/ui/button";
import type { NodeRuntimePlatform } from "@/lib/generated/bindings";
import { nativeErrorText } from "@/lib/native-error";
import { useI18n } from "@/providers/i18n";
import { useToolAction } from "./transfer-capture-actions";

const steps = {
  windows: ["windowsDeviceManager", "windowsDriver"],
  macos: ["macosHardware", "macosAccessory", "macosDriver"],
  linux: ["linuxMissing", "linuxPermissions", "linuxGroup"],
} as const;
type System = keyof typeof steps;
const systems: Record<NodeRuntimePlatform, System> = {
  win32: "windows",
  darwin: "macos",
  linux: "linux",
};

export function MissingPortGuide({
  platform,
  ports,
  stale,
  disabled,
  onRefresh,
}: {
  platform?: NodeRuntimePlatform;
  ports: readonly string[];
  stale: boolean;
  disabled: boolean;
  onRefresh: () => Promise<void>;
}) {
  const { t } = useI18n();
  const [choice, choose] = useState<System | "">("");
  const system = choice || (platform ? systems[platform] : "");
  const [check, setCheck] = useState<{ before?: ReadonlySet<string> }>();
  const action = useToolAction((error) => nativeErrorText(error, t));
  const label = t("workbench.tools.portSystem");
  function status() {
    if (action.busy) return t("workbench.tools.checkingPorts");
    if (!check || disabled) return null;
    if (stale) return t("workbench.tools.deviceListStale");
    const current = new Set(ports);
    const { before } = check;
    function changes(label: string, names: string[]) {
      if (!names.length) return null;
      return (
        <span className="flex flex-wrap gap-x-2">
          <span className="font-medium">{label}</span>
          {names.map((name) => (
            <bdi className="min-w-0 font-mono" key={name}>
              {name}
            </bdi>
          ))}
        </span>
      );
    }
    return (
      <>
        <span>
          {current.size
            ? t("workbench.tools.serialFound", { count: current.size })
            : t("workbench.tools.noSerialFound")}
        </span>
        {before &&
          changes(
            t("workbench.tools.portsAdded"),
            [...current].filter((name) => !before.has(name)),
          )}
        {before &&
          changes(
            t("workbench.tools.portsRemoved"),
            [...before].filter((name) => !current.has(name)),
          )}
      </>
    );
  }
  function refresh() {
    void action.run(async (signal) => {
      setCheck(undefined);
      const before = stale ? undefined : new Set(ports);
      await onRefresh();
      signal.throwIfAborted();
      setCheck({ before });
    });
  }
  return (
    <details className="mb-3 min-w-0 text-sm wrap-anywhere">
      <summary className="cursor-pointer font-medium text-primary">
        {t("workbench.tools.missingPort")}
      </summary>
      <div className="mt-2 grid min-w-0 gap-2">
        <p className="text-muted-foreground">
          {t("workbench.tools.platformHelp")}
        </p>
        <OptionsSelect<System | "">
          label={label}
          placeholder={label}
          value={system}
          className="w-full min-w-0"
          onValueChange={choose}
          options={Object.values(systems).map((value) => ({
            value,
            label: t(`workbench.tools.${value}`),
          }))}
        />
        {system && (
          <ol className="list-decimal space-y-1 ps-5">
            {steps[system].map((step) => (
              <li key={step}>{t(`workbench.tools.${step}`)}</li>
            ))}
          </ol>
        )}
        <p className="text-muted-foreground">
          {t("workbench.tools.platformRefresh")}
        </p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-auto max-w-full justify-self-start whitespace-normal"
          disabled={disabled}
          aria-disabled={action.busy || undefined}
          aria-busy={action.busy || undefined}
          onClick={action.busy ? undefined : refresh}
        >
          {t("workbench.tools.recheckPorts")}
        </Button>
        {action.error ? (
          <p role="alert" className="text-destructive">
            {action.error}
          </p>
        ) : (
          <div role="status" aria-atomic="true">
            {status()}
          </div>
        )}
      </div>
    </details>
  );
}
