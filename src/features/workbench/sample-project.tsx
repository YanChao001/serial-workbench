import { useId, useLayoutEffect, useRef, useState } from "react";
import { formatHex } from "@serial-workbench/host-client";
import { Checkbox } from "@/components/ui/checkbox";
import { encodeTextSend } from "@/lib/text-encoding";
import vectors from "../../../resources/examples/workbench/vectors.json";
import peerSource from "../../../resources/examples/workbench/swb-example-peer.mjs?raw";
import sketchSource from "../../../resources/examples/workbench/SwbExample.ino?raw";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { CodeBlock } from "@/components/code-block";
import { nativeErrorText } from "@/lib/native-error";
import {
  isTauri,
  saveSampleProjectArtifact,
  saveTextExport,
  type SampleProjectArtifact,
} from "@/lib/tauri";
import { useI18n } from "@/providers/i18n";
import { parseTcpPort } from "./tcp-port";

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
      if (trigger.isConnected && document.activeElement === document.body) {
        trigger.focus({ preventScroll: true });
      }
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
            <dt className="font-medium">{t(`sessionProject.${field}`)}</dt>
            <dd className="grid min-w-0 gap-1">
              <span className="text-muted-foreground">{format}</span>
              <CodeBlock
                code={
                  wire && example.format === "text"
                    ? formatHex(
                        encodeTextSend(
                          example[field],
                          "text",
                          { kind: "crlf" },
                          "utf-8",
                        ),
                      )
                    : example[field]
                }
                language="text"
                className="min-w-0 whitespace-pre-wrap wrap-anywhere p-1"
              />
            </dd>
          </div>
        ))}
      </dl>
      <div className="grid gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor={portId}>{t("sessionProject.port")}</label>
          <Input
            id={portId}
            className="w-24"
            inputMode="numeric"
            autoComplete="off"
            value={portText}
            onChange={(event) => setPortText(event.target.value)}
            aria-invalid={port === undefined}
            aria-describedby={
              port === undefined ? portId + "-error" : undefined
            }
          />
        </div>
        {port === undefined ? (
          <p role="alert" id={portId + "-error"} className="text-destructive">
            {t("tcpConnection.invalidPort")}
          </p>
        ) : (
          <>
            <p>{t("sessionProject.simulator", { port: String(port) })}</p>
            {exampleTcp && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="w-fit max-w-full"
                disabled={saving}
                onClick={() => void prepareTcp()}
              >
                {t("sessionProject.prepareTcp")}
              </Button>
            )}
            <CodeBlock
              code={`node swb-example-peer.mjs ${project}${port === defaultPort ? "" : " " + port}`}
              language="text"
              className="min-w-0 whitespace-pre-wrap wrap-anywhere p-1"
            />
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
