import { useId, type Ref } from "react";
import { Input } from "@/components/ui/input";
import { useI18n } from "@/providers/i18n";
import { credentialName } from "./credential-name";

export function CredentialNameField({
  label,
  value,
  disabled,
  onChange,
  inputRef,
}: {
  label: string;
  value: string;
  disabled: boolean;
  onChange: (name: string) => void;
  inputRef?: Ref<HTMLInputElement>;
}) {
  const id = useId();
  const { t } = useI18n();
  const invalid = value !== "" && !credentialName.test(value);
  return (
    <div className="grid min-w-0 gap-1 text-sm">
      <label htmlFor={id} className="wrap-anywhere">
        {label}
      </label>
      <Input
        id={id}
        ref={inputRef}
        value={value}
        autoComplete="off"
        spellCheck={false}
        disabled={disabled}
        aria-invalid={invalid || undefined}
        aria-describedby={invalid ? id + "-error" : undefined}
        onChange={(event) => onChange(event.currentTarget.value)}
      />
      {invalid && (
        <p id={id + "-error"} className="text-xs text-destructive" role="alert">
          {t("credential.nameHint")}
        </p>
      )}
    </div>
  );
}
