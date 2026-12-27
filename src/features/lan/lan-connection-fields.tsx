import type { Ref } from "react";
import { useI18n } from "@/providers/i18n";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { pasteSeparatedLines } from "../workbench/single-line-paste";
import { invitationLimit } from "./lan-pairing";

export function LanInvitationField({
  id,
  ref,
  value,
  label,
  invalid,
  disabled,
  onValueChange,
}: {
  id: string;
  ref: Ref<HTMLInputElement>;
  value: string;
  label: string;
  invalid: boolean;
  disabled: boolean;
  onValueChange: (value: string) => void;
}) {
  const { t } = useI18n();
  return (
    <>
      <Label htmlFor={id}>{label}</Label>
      <Input
        autoComplete="off"
        id={id}
        ref={ref}
        type="password"
        value={value}
        disabled={disabled}
        onChange={(event) => onValueChange(event.currentTarget.value)}
        onPaste={(event) => pasteSeparatedLines(event, onValueChange)}
        aria-invalid={invalid}
        aria-describedby={invalid ? id + "-error" : undefined}
      />
      {invalid && (
        <p
          role="alert"
          className="text-xs text-destructive wrap-anywhere"
          id={id + "-error"}
        >
          {value.length > invitationLimit
            ? t("lanAccess.invitationTooLong", { limit: invitationLimit })
            : t("lanAccess.invalidPeer")}
        </p>
      )}
    </>
  );
}

function PeerField({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex min-w-0 flex-wrap items-baseline gap-x-1 text-xs text-muted-foreground">
      <span>{label}</span>
      <bdi className="min-w-0 font-mono text-foreground break-all">{value}</bdi>
    </div>
  );
}

export function LanPeerIdentity({
  hostId,
  address,
}: {
  hostId: string;
  address?: string;
}) {
  const { t } = useI18n();
  return (
    <>
      <PeerField label={t("lanAccess.hostId")} value={hostId} />
      {address && (
        <PeerField label={t("lanConnection.address")} value={address} />
      )}
    </>
  );
}
