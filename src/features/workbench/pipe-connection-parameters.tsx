import { useId, useRef, useState, type FormEvent } from "react";
import type { OpenParams } from "@serial-workbench/contracts";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/providers/i18n";
import { useUnsavedWork } from "@/providers/unsaved-work";
import {
  pipeEndpointDetails,
  pipeLimits,
} from "../../../packages/plugin-sdk/examples/reference-pipe/endpoint";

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
  const details = pipeEndpointDetails(endpoint);
  const path = details.kind === "unix";
  const overLimit =
    details.length > (path ? pipeLimits.linux : pipeLimits.windows);
  const vars = { ...pipeLimits, count: details.length };
  let issue = !opening && submitted === endpoint ? error : undefined;
  let hint = t("pipeConnection.hint");
  if (overLimit) {
    issue = t(
      path ? "pipeConnection.pathLimit" : "pipeConnection.nameLimit",
      vars,
    );
  } else if (attempted && !details.valid) {
    issue = t("pipeConnection.invalid");
  } else if (path && details.valid) {
    hint = t(
      details.length > pipeLimits.macos
        ? "pipeConnection.linuxOnly"
        : "pipeConnection.pathLimit",
      vars,
    );
  }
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
    if (!details.valid) {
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
        {issue ?? hint}
      </p>
      <Button type="submit" disabled={opening} className="justify-self-end">
        {t(opening ? "workbench.opening" : "workbench.open")}
      </Button>
    </form>
  );
}
