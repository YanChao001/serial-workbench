import { useId, useRef, useState, type FormEvent } from "react";
import type { OpenParams } from "@serial-workbench/contracts";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/providers/i18n";
import { useUnsavedWork } from "@/providers/unsaved-work";
import { validPipeEndpoint } from "../../../packages/plugin-sdk/examples/reference-pipe/endpoint";

export function PipeConnectionParameters({
  opening,
  error,
  onSubmit,
}: {
  opening: boolean;
  error?: string;
  onSubmit: (params: NonNullable<OpenParams["transportParams"]>) => void;
}) {
  const { t } = useI18n();
  const id = useId();
  const field = useRef<HTMLInputElement>(null);
  const [endpoint, setEndpoint] = useState("");
  const [attempted, setAttempted] = useState(false);
  const [submitted, setSubmitted] = useState<string>();
  const invalid = attempted && !validPipeEndpoint(endpoint);
  const issue = invalid
    ? t("pipeConnection.invalid")
    : !opening && submitted === endpoint
      ? error
      : undefined;
  useUnsavedWork({
    id,
    label: t("pipeConnection.title"),
    dirty: !!endpoint,
    retainAfterUnmount: false,
    discard: () => {
      setEndpoint("");
      setAttempted(false);
      setSubmitted(undefined);
    },
  });
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (opening) return;
    setAttempted(true);
    if (!validPipeEndpoint(endpoint)) {
      field.current?.focus();
      return;
    }
    setSubmitted(endpoint);
    onSubmit({ endpoint });
  }
  return (
    <form className="grid min-w-0 gap-3" aria-busy={opening} onSubmit={submit}>
      <label htmlFor={id} className="text-sm">
        {t("pipeConnection.endpoint")}
      </label>
      <Input
        id={id}
        ref={field}
        autoComplete="off"
        spellCheck={false}
        readOnly={opening}
        className="font-mono"
        value={endpoint}
        onChange={(e) => setEndpoint(e.target.value)}
        aria-invalid={!!issue || undefined}
        aria-describedby={id + "-hint"}
      />
      <p
        id={id + "-hint"}
        className={
          issue
            ? "text-sm text-destructive wrap-anywhere"
            : "text-sm text-muted-foreground"
        }
        role={issue ? "alert" : undefined}
      >
        {issue ?? t("pipeConnection.hint")}
      </p>
      <Button type="submit" disabled={opening} className="justify-self-end">
        {t(opening ? "workbench.opening" : "workbench.open")}
      </Button>
    </form>
  );
}
