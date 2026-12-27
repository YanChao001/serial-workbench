import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { ConnectionForm } from "@/features/workbench/connection-form";
import { SingleTokenInput } from "@/features/workbench/single-token-input";
import { Label } from "@/components/ui/label";
import { useI18n } from "@/providers/i18n";
import { HostRequestError } from "@serial-workbench/host-client";

export function BrowserPairingScreen({
  pair,
}: {
  pair: (code: string) => Promise<void>;
}) {
  const { t } = useI18n();
  const input = useRef<HTMLInputElement>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<"format" | "invalid" | "unavailable">();
  const submit = async () => {
    const ticket = code.trim();
    if (!/^[A-Za-z0-9_-]{43}$/.test(ticket)) {
      setError("format");
      input.current?.focus();
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      await pair(ticket);
    } catch (error) {
      setError(
        error instanceof HostRequestError && error.code === "UNAUTHENTICATED"
          ? "invalid"
          : "unavailable",
      );
      setBusy(false);
    }
  };
  return (
    <main className="grid min-h-dvh place-items-center px-4 py-8">
      <ConnectionForm
        busy={busy}
        className="grid w-full max-w-sm gap-4 rounded-lg border bg-card p-5 text-card-foreground sm:p-6"
        onSubmit={() => {
          void submit();
        }}
      >
        <div className="grid gap-2">
          <h1 className="text-lg font-semibold">{t("browserPairing.title")}</h1>
          <p className="text-sm text-muted-foreground">
            {t("browserPairing.instructions")}
          </p>
        </div>
        <div className="grid gap-2">
          <Label htmlFor="browser-pairing-code">
            {t("browserPairing.code")}
          </Label>
          <SingleTokenInput
            ref={input}
            id="browser-pairing-code"
            type="password"
            aria-invalid={error === "format" || error === "invalid"}
            aria-describedby={error ? "browser-pairing-error" : undefined}
            value={code}
            readOnly={busy}
            aria-required="true"
            onValueChange={(value) => {
              setCode(value);
              setError(undefined);
            }}
          />
          {error && (
            <p
              id="browser-pairing-error"
              role="alert"
              className="text-sm text-destructive"
            >
              {t(`browserPairing.${error}`)}
            </p>
          )}
        </div>
        <Button type="submit" aria-disabled={busy}>
          {t(busy ? "browserPairing.connecting" : "browserPairing.connect")}
        </Button>
      </ConnectionForm>
    </main>
  );
}
