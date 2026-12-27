import { useId, useLayoutEffect, useRef, useState } from "react";
import { formatHex } from "@serial-workbench/host-client";
import { Check, Copy } from "lucide-react";
import { copyText } from "@/lib/clipboard";
import { WorkbenchIconButton } from "./workbench-icon-button";
import { Checkbox } from "@/components/ui/checkbox";
import { encodeTextSend } from "@/lib/text-encoding";
import vectors from "../../../resources/examples/workbench/vectors.json";
import peerSource from "../../../resources/examples/workbench/swb-example-peer.mjs?raw";
import sketchSource from "../../../resources/examples/workbench/SwbExample.ino?raw";
import { Button } from "@/components/ui/button";
import { SingleTokenInput } from "./single-token-input";
import { CodeBlock } from "@/components/code-block";
import { nativeErrorText } from "@/lib/native-error";
import {
  isTauri,
  saveSampleProjectArtifact,
  saveTextExport,
  type SampleProjectArtifact,
} from "@/lib/tauri";
import { useI18n } from "@/providers/i18n";
import { restorePickerFocus } from "./file-picker-focus";
import { parseTcpPort } from "./tcp-port";

type CopyTarget = "request" | "response" | "command";

const defaultPort = 7411;
const artifacts = {
  peer: { name: "swb-example-peer.mjs", source: peerSource },
  arduinoSketch: { name: "SwbExample.ino", source: sketchSource },
} satisfies Record<SampleProjectArtifact, { name: string; source: string }>;

export type ExampleTcp = { key: string; prepare: (port: number) => void };

export function SampleProject({
  project,
  exampleTcp,
  beforeReplace,
}: {
  project: keyof typeof vectors;
  exampleTcp?: ExampleTcp;
  beforeReplace: () => Promise<boolean>;
}) {
  const { t } = useI18n();
  const headingId = useId();
  const portId = useId();
  const [portText, setPortText] = useState(String(defaultPort));
  const port = parseTcpPort(portText);
  const example = vectors[project];
  const [wire, setWire] = useState(false);
  const command = `node swb-example-peer.mjs ${project}${port === defaultPort ? "" : " " + port}`;
  const [copying, setCopying] = useState(false);
  const [copied, setCopied] = useState<CopyTarget | "failed">();
  const copyFailed = copied === "failed";

  const format =
    example.format === "hex" || wire
      ? t("sessionProject.hex")
      : t("sessionProject.crlf");
  const saveInFlight = useRef(false);
  const [saving, setSaving] = useState(false);
  const [saveOutcome, setSaveOutcome] = useState<"saved" | "downloading">();
  const [error, setError] = useState<string>();

  const revision = useRef(0);
  useLayoutEffect(
    () => () => {
      revision.current++;
    },
    [portText, exampleTcp?.key, saving],
  );

  function wireHex(field: "request" | "response") {
    const text = example[field];
    return example.format === "hex"
      ? text
      : formatHex(encodeTextSend(text, "text", { kind: "crlf" }, "utf-8"));
  }

  async function copy(target: CopyTarget) {
    if (copying) return;
    setCopied(undefined);
    setCopying(true);
    const current = revision.current;
    try {
      await copyText(target === "command" ? command : wireHex(target));
      if (revision.current === current) setCopied(target);
    } catch {
      if (revision.current === current) setCopied("failed");
    } finally {
      setCopying(false);
    }
  }

  function copyButton(target: CopyTarget, label: string) {
    return (
      <WorkbenchIconButton
        label={label}
        aria-disabled={copying}
        onClick={() => void copy(target)}
      >
        {copied === target ? (
          <Check aria-hidden="true" />
        ) : (
          <Copy aria-hidden="true" />
        )}
      </WorkbenchIconButton>
    );
  }

  async function prepareTcp() {
    if (!exampleTcp || port === undefined || saveInFlight.current) return;
    const current = revision.current;
    if ((await beforeReplace()) && revision.current === current) {
      revision.current++;
      exampleTcp.prepare(port);
    }
  }

  async function save(
    artifact: SampleProjectArtifact,
    trigger: HTMLButtonElement,
  ) {
    if (saveInFlight.current) return;
    // WebKit 点击按钮时可能保留上一控件的焦点。打开系统窗口前先确定返回位置。
    trigger.focus({ preventScroll: true });
    saveInFlight.current = true;
    setSaving(true);
    setSaveOutcome(undefined);
    setError(undefined);
    try {
      const { name, source } = artifacts[artifact];
      if (isTauri()) {
        const result = await saveSampleProjectArtifact(artifact);
        if (result !== null) setSaveOutcome("saved");
      } else {
        await saveTextExport(name, source);
        setSaveOutcome("downloading");
      }
    } catch (reason) {
      setError(nativeErrorText(reason, t));
    } finally {
      saveInFlight.current = false;
      setSaving(false);
      restorePickerFocus(trigger);
    }
  }

  return (
    <section
      aria-labelledby={headingId}
      className="grid min-w-0 gap-3 border-t pt-3 text-sm"
    >
      <h3 id={headingId} className="font-medium">
        {t("sessionProject.title")}
      </h3>
      {example.format === "text" && (
        <label className="flex items-center gap-2">
          <Checkbox
            checked={wire}
            onCheckedChange={(value) => setWire(value === true)}
          />
          {t("sessionProject.wire")}
        </label>
      )}
      <dl className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,15rem),1fr))] gap-2">
        {(["request", "response"] as const).map((field) => (
          <div
            key={field}
            data-surface="reading"
            className="grid min-w-0 content-start gap-1 rounded-md border p-3"
          >
            <dt className="flex items-center justify-between gap-2 font-medium">
              {t(`sessionProject.${field}`)}
              {copyButton(
                field,
                field === "request"
                  ? t("sessionProject.copyRequest")
                  : t("sessionProject.copyResponse"),
              )}
            </dt>
            <dd className="grid min-w-0 gap-1">
              <span className="text-muted-foreground">{format}</span>
              <CodeBlock
                code={wire ? wireHex(field) : example[field]}
                language="text"
                className="min-w-0 whitespace-pre-wrap wrap-anywhere p-1"
              />
            </dd>
          </div>
        ))}
      </dl>
      <span
        aria-live="polite"
        className={copyFailed ? "text-destructive" : "sr-only"}
      >
        {copyFailed
          ? t("workbench.copyFailed")
          : copied
            ? t("common.copied")
            : ""}
      </span>
      <div className="grid gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor={portId}>{t("sessionProject.port")}</label>
          <SingleTokenInput
            id={portId}
            className="w-24"
            inputMode="numeric"
            value={portText}
            onValueChange={(nextText) => {
              setPortText(nextText);
              setCopied(undefined);
            }}
            aria-invalid={port === undefined}
            aria-describedby={
              port === undefined ? portId + "-error" : undefined
            }
          />
          {exampleTcp && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="w-fit max-w-full"
              disabled={saving || port === undefined}
              aria-describedby={
                port === undefined ? portId + "-error" : undefined
              }
              onClick={() => void prepareTcp()}
            >
              {t("sessionProject.prepareTcp")}
            </Button>
          )}
        </div>
        {port === undefined ? (
          <p role="alert" id={portId + "-error"} className="text-destructive">
            {t("tcpConnection.invalidPort")}
          </p>
        ) : (
          <>
            <p>{t("sessionProject.simulator", { port: String(port) })}</p>
            <div className="flex min-w-0 items-center gap-2">
              <CodeBlock
                code={command}
                language="text"
                className="min-w-0 flex-1 whitespace-pre-wrap wrap-anywhere p-1"
              />
              {copyButton("command", t("sessionProject.copyCommand"))}
            </div>
          </>
        )}
        <p className="text-muted-foreground">{t("sessionProject.runtime")}</p>
        <p className="text-muted-foreground">
          {t(`sessionProject.device.${project}`)}
        </p>
      </div>
      <div className="flex flex-wrap gap-2 [&>button]:h-auto [&>button]:min-h-(--control-height) [&>button]:max-w-full [&>button]:py-1 [&>button]:whitespace-normal">
        <Button
          type="button"
          size="sm"
          variant="outline"
          aria-disabled={saving}
          className="aria-disabled:opacity-50"
          onClick={(event) => void save("peer", event.currentTarget)}
        >
          {t("sessionProject.savePeer")}
        </Button>
        {project === "arduino" && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            aria-disabled={saving}
            className="aria-disabled:opacity-50"
            onClick={(event) => void save("arduinoSketch", event.currentTarget)}
          >
            {t("sessionProject.saveArduino")}
          </Button>
        )}
      </div>
      {saveOutcome && <p role="status">{t(`sessionProject.${saveOutcome}`)}</p>}
      {error && (
        <p role="alert" className="text-destructive wrap-anywhere">
          {error}
        </p>
      )}
    </section>
  );
}
