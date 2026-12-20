import { useState } from "react";
import type { NodePackageManifest } from "@serial-workbench/contracts";
import { LicenseExportButton } from "@/components/license-export-button";
import { useI18n } from "@/providers/i18n";

function declarations(
  { id, version, license, notices, dependencies }: NodePackageManifest,
  archiveSha256: string,
) {
  return (
    JSON.stringify(
      {
        schemaVersion: 1,
        kind: "plugin-license-declarations",
        id,
        version,
        archiveSha256,
        license,
        notices,
        dependencies: dependencies.map(({ name, version, path, license }) => ({
          name,
          version,
          path,
          license,
        })),
      },
      null,
      2,
    ) + "\n"
  );
}

type Props = { archiveSha256: string; installedSha256?: string } & (
  | { manifest: NodePackageManifest; catalogLicense?: never }
  | { manifest?: never; catalogLicense: string }
);

export function PluginMaterials({
  archiveSha256,
  installedSha256,
  manifest,
  catalogLicense,
}: Props) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return (
    <details
      className="min-w-0 text-xs wrap-anywhere"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="cursor-pointer rounded-sm text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring">
        {manifest ? t("plugins.packageLicense") : t("plugins.market.license")} ·{" "}
        <bdi>{manifest ? manifest.license : catalogLicense}</bdi>
      </summary>
      {open && (
        <dl className="mt-2 space-y-2 rounded-md bg-muted/50 p-2">
          <div>
            <dt className="font-medium">{t("plugins.archiveDigest")}</dt>
            <dd>
              <code dir="ltr" className="select-all">
                {archiveSha256}
              </code>
            </dd>
          </div>
          {installedSha256 && (
            <div>
              <dt className="font-medium">
                {t("plugins.market.installedDigest")}
              </dt>
              <dd>
                <code dir="ltr" className="select-all">
                  {installedSha256}
                </code>
              </dd>
            </div>
          )}
          {manifest && (
            <>
              <div>
                <dt className="font-medium">{t("plugins.noticeFiles")}</dt>
                {manifest.notices.length ? (
                  manifest.notices.map((path) => (
                    <dd key={path}>
                      <code dir="ltr">{path}</code>
                    </dd>
                  ))
                ) : (
                  <dd>{t("plugins.noneDeclared")}</dd>
                )}
              </div>
              <div>
                <dt className="font-medium">
                  {t("plugins.dependencyLicenses")}
                </dt>
                {manifest.dependencies.length ? (
                  manifest.dependencies.map(
                    ({ path, name, version, license }) => (
                      <dd key={path} className="mt-1">
                        <code dir="ltr">
                          {name}@{version}
                        </code>{" "}
                        · <bdi>{license}</bdi>
                        <code className="block text-muted-foreground" dir="ltr">
                          {path}
                        </code>
                      </dd>
                    ),
                  )
                ) : (
                  <dd>{t("plugins.noneDeclared")}</dd>
                )}
              </div>
            </>
          )}
        </dl>
      )}
      {manifest && (
        <div className="mt-2 grid gap-1">
          <p className="text-muted-foreground">
            {t("plugins.declarationsHelp")}
          </p>
          <LicenseExportButton
            key={archiveSha256}
            label={t("plugins.exportDeclarations")}
            name={`plugin-licenses-${archiveSha256.slice(0, 12)}.json`}
            getContent={() => declarations(manifest, archiveSha256)}
          />
        </div>
      )}
    </details>
  );
}
