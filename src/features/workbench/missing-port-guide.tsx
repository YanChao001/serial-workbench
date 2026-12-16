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
  ports: number;
  stale: boolean;
  disabled: boolean;
  onRefresh: () => Promise<void>;
}) {
  const { t } = useI18n();
  const [system, choose] = useState<System | "">(
    platform ? systems[platform] : "",
  );
  const [checked, setChecked] = useState(false);
  const action = useToolAction((error) => nativeErrorText(error, t));
  const label = t("workbench.tools.portSystem");
  function status() {
    if (action.busy) return t("workbench.tools.checkingPorts");
    if (!checked || disabled) return null;
    if (stale) return t("workbench.tools.deviceListStale");
    return ports
      ? t("workbench.tools.serialFound", { count: ports })
      : t("workbench.tools.noSerialFound");
  }
  function refresh() {
    void action.run(async (signal) => {
      setChecked(false);
      await onRefresh();
      signal.throwIfAborted();
      setChecked(true);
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
          <p role="status">{status()}</p>
        )}
      </div>
    </details>
  );
}
