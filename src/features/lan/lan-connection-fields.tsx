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

export function LanPeerIdentity({ hostId }: { hostId: string }) {
  const { t } = useI18n();
  return (
    <div className="min-w-0 text-xs text-muted-foreground">
      {t("lanAccess.hostId")}{" "}
      <bdi className="font-mono text-foreground wrap-anywhere">{hostId}</bdi>
    </div>
  );
}
