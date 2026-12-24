import { useRef, useState } from "react";
import type {
  LanPairingVersion,
  LanSessionClient,
} from "@serial-workbench/contracts";
import { guardActionEnter } from "@/commands/guard-action-enter";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/providers/i18n";
import { matchingClient, samePairingVersion } from "./lan-pairing";

export function LanClientControls({
  clients,
  version,
  disabled,
  writable,
  canTakeOver,
  onConfirm,
}: {
  clients: readonly LanSessionClient[];
  version: LanPairingVersion;
  disabled: boolean;
  writable: boolean;
  canTakeOver: boolean;
  onConfirm: (client: LanSessionClient) => void;
}) {
  const { t } = useI18n();
  const activeAction = useRef<HTMLButtonElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [confirm, setConfirm] = useState<{
    client: LanSessionClient;
    version: LanPairingVersion;
  }>();
  // 离线、撤权或重新配对会终止本次确认，原标识重新出现也不能续用。
  const current =
    confirm &&
    writable &&
    samePairingVersion(confirm.version, version) &&
    (!confirm.client.canOperate || canTakeOver) &&
    matchingClient(clients, confirm.client);
  if (confirm && !current) setConfirm(undefined);
  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={disabled}
        data-lan-clients=""
        onKeyDown={guardActionEnter}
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
            const actionable =
              writable && (canOperate ? canTakeOver : !!restrictionRevision);
            const confirming = client === current;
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
                data-lan-confirming={confirming || undefined}
                aria-label={actorId}
                onKeyDown={guardActionEnter}
                className="flex flex-wrap items-center gap-2"
              >
                <bdi
                  title={actorId}
                  className="min-w-0 flex-[1_0_6rem] font-mono [overflow-wrap:anywhere]"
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
                    ref={confirming ? activeAction : undefined}
                    aria-disabled={disabled}
                    className="aria-disabled:opacity-50"
                    onClick={() => {
                      if (disabled) return;
                      if (!confirming) {
                        setConfirm({ client, version });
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
                    data-lan-cancel=""
                    disabled={disabled}
                    onClick={() => {
                      activeAction.current?.focus();
                      setConfirm(undefined);
                    }}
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
