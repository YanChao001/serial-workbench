import { useId, useRef, useState } from "react";
import type { OpenParams } from "@serial-workbench/contracts";
import type { NodeRuntimePlatform } from "@/lib/generated/bindings";
import { Input } from "@/components/ui/input";
import { ConnectionForm } from "./connection-form";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/providers/i18n";
import { useUnsavedWork } from "@/providers/unsaved-work";
import {
  pipeEndpointDetails,
  pipeLimits,
  validPipeEndpoint,
} from "../../../packages/plugin-sdk/examples/reference-pipe/endpoint";

export function PipeConnectionParameters({
  opening,
  localHostPlatform,
  error,
  onSubmit,
}: {
  opening: boolean;
  localHostPlatform?: NodeRuntimePlatform;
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
  const valid = validPipeEndpoint(endpoint, localHostPlatform);
  const overLimit =
    details.length > (path ? pipeLimits.linux : pipeLimits.windows);
  const vars = { ...pipeLimits, count: details.length };
  let issue = !opening && submitted === endpoint ? error : undefined;
  let hint = t("pipeConnection.hint");
  if (localHostPlatform === "win32") hint = t("pipeConnection.windows");
  else if (localHostPlatform) hint = t("pipeConnection.unix");
  if (
    endpoint &&
    localHostPlatform &&
    path === (localHostPlatform === "win32")
  ) {
    issue = hint;
  } else if (overLimit) {
    issue = t(
      path ? "pipeConnection.pathLimit" : "pipeConnection.nameLimit",
      vars,
    );
  } else if (attempted && !details.valid) {
    issue = localHostPlatform ? hint : t("pipeConnection.invalid");
  } else if (details.valid && !valid) {
    issue = t("pipeConnection.linuxOnly", vars);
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
  function submit() {
    setAttempted(true);
    if (!valid) {
      field.current?.focus();
      return;
    }
    setSubmitted(endpoint);
    onSubmit({ endpoint });
  }
  return (
    <ConnectionForm
      className="grid min-w-0 gap-3"
      busy={opening}
      onSubmit={submit}
    >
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
      <Button
        type="submit"
        aria-disabled={opening}
        className="justify-self-end"
      >
        {t(opening ? "workbench.opening" : "workbench.open")}
      </Button>
    </ConnectionForm>
  );
}
