import { useState } from "react";
import type { LanSessionClient } from "@serial-workbench/contracts";
import { guardActionEnter } from "@/commands/guard-action-enter";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/providers/i18n";

export function LanClientControls({
  clients,
  disabled,
  writable,
  canTakeOver,
  onConfirm,
}: {
  clients: readonly LanSessionClient[];
  disabled: boolean;
  writable: boolean;
  canTakeOver: boolean;
  onConfirm: (client: LanSessionClient) => void;
}) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const [confirm, setConfirm] = useState<string>();
  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={disabled}
        aria-expanded={expanded}
        onClick={() => {
          setConfirm(undefined);
          setExpanded(!expanded);
        }}
      >
        {t("lanAccess.clients")}
      </Button>
      {expanded && (
        <div className="basis-full space-y-1 border-s ps-3">
          {clients.map((client) => {
            const { actorId, canOperate, restrictionRevision } = client;
            const key = JSON.stringify([
              actorId,
              canOperate,
              restrictionRevision,
            ]);
            const actionable =
              writable && (canOperate ? canTakeOver : !!restrictionRevision);
            const confirming = actionable && confirm === key;
            const suffix = actorId.slice(-10);
            const short =
              actorId.length > 14 &&
              !clients.some(
                (other) =>
                  other.actorId !== actorId && other.actorId.endsWith(suffix),
              );
            return (
              <div
                key={actorId}
                role="group"
                aria-label={actorId}
                onKeyDown={guardActionEnter}
                className="flex flex-wrap items-center gap-2"
              >
                <bdi
                  title={actorId}
                  className="min-w-0 flex-1 font-mono [overflow-wrap:anywhere]"
                >
                  {short && !confirming ? "…" + suffix : actorId}
                </bdi>
                <span>
                  {t(canOperate ? "lanAccess.operate" : "lanAccess.readOnly")}
                </span>
                {confirming && (
                  <p className="basis-full text-muted-foreground">
                    {t(
                      canOperate
                        ? "lanAccess.takeoverHint"
                        : "lanAccess.restoreHint",
                    )}
                  </p>
                )}
                {actionable && (
                  <Button
                    type="button"
                    size="sm"
                    variant={confirming ? "default" : "outline"}
                    disabled={disabled}
                    onClick={() => {
                      if (!confirming) {
                        setConfirm(key);
                        return;
                      }
                      setConfirm(undefined);
                      onConfirm(client);
                    }}
                  >
                    {confirming
                      ? t(
                          canOperate
                            ? "lanAccess.confirmTakeover"
                            : "lanAccess.confirmRestore",
                        )
                      : t(
                          canOperate
                            ? "lanAccess.takeover"
                            : "lanAccess.restore",
                        )}
                  </Button>
                )}
                {confirming && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={disabled}
                    onClick={() => setConfirm(undefined)}
                  >
                    {t("common.cancel")}
                  </Button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}
