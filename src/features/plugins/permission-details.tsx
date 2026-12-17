import { useState } from "react";
import type { NodePackagePermissions } from "@serial-workbench/contracts";
import { useI18n } from "@/providers/i18n";
import { permissionLabels } from "./node-management";

export function PermissionDetails({
  permissions,
}: {
  permissions: NodePackagePermissions;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const { executionPurposes, hostApi, externalTools } = permissions;
  return (
    <details
      className="min-w-0 text-xs"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="cursor-pointer rounded-sm text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring">
        {t("plugins.permissionDetails")}
      </summary>
      {open ? (
        <dl className="mt-2 space-y-1.5 rounded-md bg-muted/50 p-2 wrap-anywhere">
          <div>
            <dt className="font-medium">{t("plugins.executionPurposes")}</dt>
            <dd>
              <code dir="ltr">{executionPurposes.join(", ")}</code>
            </dd>
          </div>
          <div>
            <dt className="font-medium">{t("plugins.hostScopes")}</dt>
            {hostApi.length ? (
              hostApi.map(({ targetKinds, permissions: rights }, index) => (
                <dd key={index}>
                  <code dir="ltr">{targetKinds.join(", ")}</code>
                  {" → "}
                  <code dir="ltr">
                    {rights.join(", ") || t("plugins.noneDeclared")}
                  </code>
                </dd>
              ))
            ) : (
              <dd>{t("plugins.noneDeclared")}</dd>
            )}
          </div>
          <div>
            <dt className="font-medium">{t("plugins.declaredTools")}</dt>
            <dd>
              <code dir="ltr">
                {externalTools.join(", ") || t("plugins.noneDeclared")}
              </code>
            </dd>
          </div>
        </dl>
      ) : null}
    </details>
  );
}

export function PermissionReview({
  permissions,
}: {
  permissions: NodePackagePermissions;
}) {
  const { t } = useI18n();
  const labels = permissionLabels(permissions);
  return (
    <div className="min-w-0 space-y-2 rounded-lg bg-muted/60 p-3 text-sm">
      {labels.length ? (
        <>
          <p className="font-medium">{t("plugins.permissions")}</p>
          <ul className="list-disc space-y-1 ps-4 text-muted-foreground">
            {labels.map((key) => (
              <li key={key}>{t(key)}</li>
            ))}
          </ul>
        </>
      ) : null}
      <PermissionDetails permissions={permissions} />
    </div>
  );
}
