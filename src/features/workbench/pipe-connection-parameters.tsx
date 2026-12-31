import { useId, useRef, useState } from "react";
import type { OpenParams } from "@serial-workbench/contracts";
import type { NodeRuntimePlatform } from "@/lib/generated/bindings";
import { Input } from "@/components/ui/input";
import { ConnectionActions, ConnectionForm } from "./connection-form";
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
  const [attempt, setAttempt] = useState<
    "invalid" | { platform?: NodeRuntimePlatform }
  >();
  const details = pipeEndpointDetails(endpoint);
  const path = details.kind === "unix";
  const valid = validPipeEndpoint(endpoint, localHostPlatform);
  const vars = { ...pipeLimits, count: details.length };
  let hint = t("pipeConnection.hint");
  if (localHostPlatform === "win32") hint = t("pipeConnection.windows");
  else if (localHostPlatform) hint = t("pipeConnection.unix");
  let issue: string | undefined;
  if (
    endpoint &&
    localHostPlatform &&
    path === (localHostPlatform === "win32")
  ) {
    issue = hint;
  } else if (path && localHostPlatform && localHostPlatform !== "win32") {
    const mac = localHostPlatform === "darwin";
    const limit = mac ? pipeLimits.macos : pipeLimits.linux;
    const usage = t("pipeConnection.hostLimit", {
      count: details.length,
      platform: mac ? "macOS" : "Linux",
      limit,
    });
    if (valid) hint = usage;
    else if (details.length > limit) issue = usage;
    else if (attempt === "invalid") issue = hint;
  } else if (details.length > (path ? pipeLimits.linux : pipeLimits.windows)) {
    issue = t(
      path ? "pipeConnection.pathLimit" : "pipeConnection.nameLimit",
      vars,
    );
  } else if (attempt === "invalid" && !details.valid) {
    issue = localHostPlatform ? hint : t("pipeConnection.invalid");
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
      setAttempt(undefined);
    },
  });
  function submit() {
    if (!valid) {
      setAttempt("invalid");
      field.current?.focus();
      return;
    }
    setAttempt({ platform: localHostPlatform });
    onSubmit({ endpoint });
  }
  return (
    <ConnectionForm
      className="workbench-network-connection workbench-pipe-connection"
      busy={opening}
      onSubmit={submit}
    >
      <div className="workbench-network-fields grid content-start gap-1.5">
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
          onChange={(e) => {
            setEndpoint(e.target.value);
            if (attempt !== "invalid") setAttempt(undefined);
          }}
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
      </div>
      <ConnectionActions
        inputs={[endpoint, localHostPlatform]}
        button={t(opening ? "workbench.opening" : "workbench.open")}
        opening={opening}
        endpoint={valid ? endpoint : undefined}
        error={
          valid &&
          attempt &&
          attempt !== "invalid" &&
          attempt.platform === localHostPlatform
            ? error
            : undefined
        }
      />
    </ConnectionForm>
  );
}
