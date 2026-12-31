import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { formatHex } from "@serial-workbench/host-client";
import { Button } from "@/components/ui/button";
import { base64ToBytes } from "@/lib/base64";
import { useI18n } from "@/providers/i18n";
import {
  compileProtocolFieldDocument,
  type FieldDefinitionFormat,
} from "../../../packages/plugin-sdk/examples/reference-framing/protocol-field-document";
import { FieldDefinitionDetails } from "./field-definition-details";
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
      className="min-w-0 space-y-1.5 rounded-md border p-2.5 text-sm"
    >
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <h4 className="font-medium">{t("workbench.fields.draft")}</h4>
        <p className="max-h-16 min-w-0 overflow-auto text-xs wrap-anywhere">
          <span className="text-muted-foreground">
            {t("workbench.fields.draftSample")}
          </span>{" "}
          <code dir="ltr" className="select-text">
            {draft.hex}
          </code>
        </p>
      </div>
      <div className="max-h-40 overflow-auto">
        <table className="w-full table-fixed text-left text-xs wrap-anywhere">
          <thead className="sticky top-0 bg-muted text-muted-foreground">
            <tr>
              <th scope="col" className="w-2/5 px-2 py-1 font-medium">
                {t("workbench.fields.name")}
              </th>
              <th scope="col" className="px-2 py-1 font-medium">
                {t("workbench.fields.value")}
              </th>
            </tr>
          </thead>
          <tbody className="divide-y select-text">
            {draft.readings.map((reading) => (
              <tr key={reading.id} className="align-top">
                <th scope="row" className="px-2 py-1 font-mono font-normal">
                  {reading.id}
                </th>
                <td className="px-2 py-1 tabular-nums">
                  <ProtocolReadingValue reading={reading} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <FieldDefinitionDetails
        format={draft.format}
        definition={draft.definition}
      />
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
