import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { formatHex } from "@serial-workbench/host-client";
import { Button } from "@/components/ui/button";
import { base64ToBytes } from "@/lib/base64";
import { useI18n } from "@/providers/i18n";
import {
  compileProtocolFieldDocument,
  type FieldDefinitionFormat,
} from "../../../packages/plugin-sdk/examples/reference-framing/protocol-field-document";
import type { OperationInputReader } from "./operation-input";
import { ProtocolReadingValue } from "./protocol-reading-value";

async function readDraft(
  read: OperationInputReader,
  id: string,
  signal: AbortSignal,
) {
  const input = await read(id, signal);
  signal.throwIfAborted();
  if (input.kind !== "protocol_draft") return;
  const {
    definition,
    definitionFormat: format = "json",
    bytesBase64,
  } = input.value;
  if (format !== "json" && format !== "yaml") return;
  const sample = base64ToBytes(bytesBase64);
  const { codec } = compileProtocolFieldDocument(definition, format);
  return {
    definition,
    format,
    bytesBase64,
    hex: formatHex(sample),
    readings: codec.decode(sample),
  } as const;
}
type Draft = NonNullable<Awaited<ReturnType<typeof readDraft>>>;

export function ProtocolDraftPreview({
  operationId,
  read,
  blocked,
  onApply,
}: {
  operationId: string;
  read: OperationInputReader;
  blocked: boolean;
  onApply: (text: string, format: FieldDefinitionFormat) => void;
}) {
  const { t } = useI18n();
  const [preview, setPreview] = useState<{
    read: OperationInputReader;
    draft?: Draft;
  }>();
  const [retry, setRetry] = useState(0);
  const [applied, setApplied] = useState(false);
  const [checking, setChecking] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    void readDraft(read, operationId, controller.signal)
      .catch(() => undefined)
      .then((draft) => {
        if (!controller.signal.aborted) setPreview({ read, draft });
      });
    return () => controller.abort();
  }, [operationId, read, retry]);
  // Editing or changing the source during revalidation invalidates that click.
  useLayoutEffect(
    () => () => pending.current?.abort(),
    [read, operationId, blocked],
  );
  if (applied) return null;
  if (!preview || preview.read !== read)
    return <p role="status">{t("common.loading")}</p>;
  const { draft } = preview;
  if (!draft)
    return (
      <div className="flex items-center gap-2 text-sm">
        <span role="alert">{t("workbench.fields.draftUnavailable")}</span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            setPreview(undefined);
            setRetry((n) => n + 1);
          }}
        >
          {t("common.retry")}
        </Button>
      </div>
    );
  async function apply(original: Draft) {
    if (blocked || pending.current) return;
    const request = new AbortController();
    pending.current = request;
    setChecking(true);
    try {
      const current = await readDraft(read, operationId, request.signal).catch(
        () => undefined,
      );
      if (request.signal.aborted) return;
      if (
        !current ||
        current.definition !== original.definition ||
        current.format !== original.format ||
        current.bytesBase64 !== original.bytesBase64
      ) {
        setPreview({ read });
        return;
      }
      onApply(current.definition, current.format);
      setApplied(true);
      setPreview(undefined);
    } finally {
      pending.current = null;
      setChecking(false);
    }
  }
  return (
    <section
      aria-label={t("workbench.fields.draft")}
      className="space-y-2 rounded-md border p-3 text-sm"
    >
      <h4 className="font-medium">
        {t("workbench.fields.draft")} · {draft.format.toUpperCase()}
      </h4>
      <pre className="max-h-36 overflow-auto rounded bg-muted p-2 text-xs whitespace-pre-wrap wrap-anywhere">
        {draft.definition}
      </pre>
      <p className="max-h-16 overflow-auto wrap-anywhere font-mono text-xs">
        {t("workbench.fields.draftSample")} · {draft.hex}
      </p>
      <dl className="grid max-h-40 grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-1 overflow-auto wrap-anywhere text-xs">
        {draft.readings.map((reading) => (
          <div className="contents" key={reading.id}>
            <dt>{reading.id}</dt>
            <dd>
              <ProtocolReadingValue reading={reading} />
            </dd>
          </div>
        ))}
      </dl>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="sm"
          disabled={blocked || checking}
          onClick={() => void apply(draft)}
        >
          {t("workbench.fields.applyDraft")}
        </Button>
        <span className="text-xs text-muted-foreground">
          {t(
            blocked
              ? "workbench.fields.draftBlocked"
              : "workbench.fields.draftHint",
          )}
        </span>
      </div>
    </section>
  );
}
