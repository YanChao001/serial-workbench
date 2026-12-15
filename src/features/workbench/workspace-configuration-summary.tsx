import { FieldColumnsSummary } from "./field-columns-summary";
import { useId } from "react";
import type {
  DashboardPage,
  TerminalMode,
  TextEncoding,
  WorkspaceConfigurationInspection,
} from "@serial-workbench/contracts";
import { ENCODING_NAMES } from "@/lib/text-encoding";
import { useI18n } from "@/providers/i18n";
import { panelLayoutMessage } from "./workspace-import";
import { restorePanelHeight, workspaceSidebarWidth } from "./workspace-model";

export function DashboardSummary({
  pages,
  label,
}: {
  pages?: DashboardPage[];
  label?: string;
}) {
  const { t } = useI18n();
  if (!pages?.length) return null;
  return (
    <details className="text-xs wrap-anywhere">
      <summary className="cursor-pointer">
        {label && label + " · "}
        {t("workbench.dashboard.liveTitle")} · {pages.length}
      </summary>
      {pages.map(({ name, widgets }, index) => (
        <div key={index} className="my-1">
          <p className="font-medium">
            {t("workbench.dashboard.liveTitle")} · {index + 1} · {name}
          </p>
          {widgets.length === 0 ? (
            <p>{t("workbench.dashboard.liveEmpty")}</p>
          ) : (
            <ul>
              {[...widgets]
                .sort((a, b) => a.slot - b.slot)
                .map(({ field, kind, slot }) => (
                  <li key={slot}>
                    {t("workbench.dashboardEditor.cell", { n: slot + 1 })} ·{" "}
                    {t(`workbench.dashboardEditor.${kind}`)} · {field}
                  </li>
                ))}
            </ul>
          )}
        </div>
      ))}
    </details>
  );
}

export function WorkspaceConfigurationSummary({
  hostId,
  mode = "import",
  preview,
  targetName,
}: {
  hostId: string;
  mode?: "import" | "export";
  preview: WorkspaceConfigurationInspection;
  targetName?: string;
}) {
  const { t } = useI18n();
  const id = useId();
  const {
    format,
    version,
    workspace,
    groups,
    commands,
    scripts,
    credentialRefs,
  } = preview.configuration;
  const ports = new Map(
    workspace.bindings.map(({ bindingId, portName }) => [bindingId, portName]),
  );
  function viewFormat(mode: TerminalMode, encoding?: TextEncoding | null) {
    const label = t(`workbench.tools.${mode}`);
    if (mode === "hex" || encoding === undefined) return label;
    return `${label} ${encoding === null ? t("workbench.encodingAuto") : ENCODING_NAMES[encoding]}`;
  }
  const panelHeight = restorePanelHeight(workspace.layout);
  const workspaceName =
    (mode === "import" ? targetName : workspace.name) ||
    t("workbench.configuration.unnamedWorkspace");
  return (
    <section aria-labelledby={id} className="grid min-w-0 gap-2 text-sm">
      <h3 id={id} className="font-medium">
        {t("workbench.configuration.importContents")}
      </h3>
      <p className="min-w-0 wrap-anywhere">
        {t(
          mode === "import"
            ? "workbench.configuration.destination"
            : "workbench.configuration.source",
          { name: workspaceName },
        )}
      </p>
      <details className="min-w-0 text-xs wrap-anywhere text-muted-foreground">
        <summary className="cursor-pointer">
          {format} v{version} · {t("workbench.tools.layout")}
        </summary>
        <p>
          {t("workbench.tools.sidebarWidth")}{" "}
          {workspaceSidebarWidth(workspace.layout)} px ·{" "}
          {t("workbench.tools.panelHeight")}{" "}
          {panelHeight === undefined
            ? t("workbench.tools.compactPanel")
            : `${panelHeight} px`}
        </p>
        <p>
          {t(
            workspace.layout.sidebarRight
              ? "workbench.dockRight"
              : "workbench.dockLeft",
          )}
        </p>
        <p>
          {t("workbench.panels.send")} ·{" "}
          {t(panelLayoutMessage(workspace.layout, "sendDock"))}
        </p>
        <p>
          {t("workbench.panels.visibility")} ·{" "}
          {t(panelLayoutMessage(workspace.layout, "collapsedPanel"))}
        </p>
        {workspace.layout.fieldColumns && (
          <p>
            {t("workbench.columns.title")} ·{" "}
            <FieldColumnsSummary columns={workspace.layout.fieldColumns} />
          </p>
        )}
      </details>
      {workspace.views.length > 0 && (
        <div className="grid min-w-0 gap-1">
          <h4 className="font-medium">{t("workbench.tools.views")}</h4>
          <ul
            className="grid max-h-32 gap-1 overflow-auto"
            aria-label={t("workbench.tools.views")}
          >
            {workspace.views.map((view) => (
              <li key={view.id} className="min-w-0 wrap-anywhere">
                <span>{view.name}</span> ·{" "}
                {ports.get(view.bindingId) ?? view.bindingId}
                <p className="text-xs text-muted-foreground">
                  {t("workbench.tools.rx")}{" "}
                  {viewFormat(view.receiveMode, view.receiveEncoding)} ·{" "}
                  {t("workbench.tools.tx")}{" "}
                  {viewFormat(view.sendMode, view.sendEncoding)}
                </p>
                {view.chart && (
                  <details className="text-xs">
                    <summary className="cursor-pointer">
                      {t("workbench.chartEditor.summary")} ·{" "}
                      {view.chart.fields.join(", ")} ·{" "}
                      {view.chart.format.toUpperCase()}
                    </summary>
                    <DashboardSummary pages={view.chart.pages} />
                    <pre className="select-text whitespace-pre-wrap wrap-anywhere">
                      {view.chart.definition}
                    </pre>
                  </details>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      {groups.length > 0 && (
        <div className="grid min-w-0 gap-1">
          <h4 className="font-medium">
            {t(
              mode === "import"
                ? "workbench.configuration.commandCount"
                : "workbench.configuration.includedCommandBodies",
              {
                count: commands.length,
              },
            )}
          </h4>
          <ul className="grid max-h-32 gap-1 overflow-auto">
            {commands.length > 0
              ? commands.map(({ summary }) => (
                  <li key={summary.id} className="min-w-0 wrap-anywhere">
                    {summary.name}
                  </li>
                ))
              : groups.map((group) => (
                  <li key={group.id} className="min-w-0 wrap-anywhere">
                    {group.name}
                  </li>
                ))}
          </ul>
        </div>
      )}
      {scripts.length > 0 && (
        <div className="grid min-w-0 gap-1">
          <h4 className="font-medium">
            {t("workbench.configuration.scripts")}
          </h4>
          <ul
            className="grid max-h-36 gap-2 overflow-auto"
            aria-label={t("workbench.configuration.scripts")}
          >
            {scripts.map((script, index) => (
              <li
                key={`${script.packageId}/${script.actionId}`}
                className="min-w-0 wrap-anywhere"
              >
                <span>{script.actionId}</span>
                <details className="text-xs">
                  <summary className="cursor-pointer">
                    {script.packageId} v{script.version} ·{" "}
                    {t("workbench.configuration.archiveDigest")}
                  </summary>
                  <code className="block select-all">
                    {script.archiveSha256}
                  </code>
                </details>
                <p className="text-muted-foreground">
                  {t(
                    `workbench.configuration.script.${preview.scriptStatuses[index] ?? "unavailable"}`,
                  )}
                </p>
              </li>
            ))}
          </ul>
        </div>
      )}
      {credentialRefs.length > 0 && (
        <div className="grid min-w-0 gap-1">
          <h4 className="font-medium">
            {t("workbench.configuration.credentials")}
          </h4>
          <ul className="grid max-h-32 gap-1 overflow-auto">
            {credentialRefs.map((credential) => (
              <li key={credential.slot} className="min-w-0 wrap-anywhere">
                <span>{credential.slot}</span>
                <p className="text-muted-foreground">
                  {t(
                    credential.hostId === hostId
                      ? "workbench.configuration.credential.local"
                      : "workbench.configuration.credential.remote",
                  )}
                </p>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
