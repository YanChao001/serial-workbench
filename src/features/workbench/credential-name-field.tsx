import { useId, type ComponentProps, type Ref } from "react";
import { SingleTokenInput } from "./single-token-input";
import { useI18n } from "@/providers/i18n";
import { credentialName } from "./credential-name";

export function CredentialNameField({
  label,
  value,
  disabled,
  onChange,
  inputRef,
  confirmed,
  ...events
}: {
  confirmed: string;
  label: string;
  value: string;
  disabled: boolean;
  onChange: (name: string) => void;
  inputRef?: Ref<HTMLInputElement>;
} & Pick<
  ComponentProps<"input">,
  "onCompositionStart" | "onCompositionEnd" | "onBlur"
>) {
  const id = useId();
  const { t } = useI18n();
  const invalid = confirmed !== "" && !credentialName.test(confirmed);
  return (
    <div className="grid min-w-0 gap-1 text-sm">
      <label htmlFor={id} className="wrap-anywhere">
        {label}
      </label>
      <SingleTokenInput
        {...events}
        id={id}
        ref={inputRef}
        value={value}
        disabled={disabled}
        aria-invalid={invalid || undefined}
        aria-describedby={invalid ? id + "-error" : undefined}
        onValueChange={onChange}
      />
      {invalid && (
        <p id={id + "-error"} className="text-xs text-destructive" role="alert">
          {t("credential.nameHint")}
        </p>
      )}
    </div>
  );
}
