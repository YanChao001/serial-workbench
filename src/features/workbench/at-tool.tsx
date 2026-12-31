import { useId, useState } from "react";
import { OptionsSelect } from "@/components/options-select";
import { Button } from "@/components/ui/button";
import {
  guardControlActivation,
  preventEditorEnter,
} from "@/commands/guard-action-enter";
import { isInitialShortcutPress } from "@/commands/shortcuts";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { useI18n } from "@/providers/i18n";
import { useUnsavedWork } from "@/providers/unsaved-work";
import { changedDraft, ProtocolDraftButton } from "./protocol-draft-button";
import { useDraftFields, useDraftInput } from "./use-draft-input";
import { ProtocolFieldError } from "../../../packages/plugin-sdk/examples/reference-framing/protocol-fields";
import {
  atLimits,
  parseAtResponse,
  type AtResultFormat,
} from "../../../packages/plugin-sdk/examples/reference-protocol-fields/at-response";

import { protocolSamples } from "./protocol-samples";
const initial = { command: "", text: "", format: "verbose" as AtResultFormat };
const example = {
  command: "AT+CREG?",
  text: protocolSamples.at,
  format: "verbose" as const,
};

export default function AtTool({
  initiallyExpanded,
}: {
  initiallyExpanded?: boolean;
}) {
  const { t } = useI18n();
  const id = useId();
  const transcript = useDraftInput();
  const command = useDraftInput();
  const [draft, setDraft] = useState(initial);
  const [result, setResult] = useState<ReturnType<typeof parseAtResponse>>();
  const [issue, setIssue] = useState<"text" | "command">();
  const fields = useDraftFields<"command" | "text">(draft, (key, value) =>
    change({ [key]: value }),
  );
  const commandInput = fields.textarea("command");
  useUnsavedWork({
    id,
    label: t("workbench.at.title"),
    dirty:
      draft.command !== "" ||
      draft.text !== "" ||
      draft.format !== initial.format,
    discard: () => {
      fields.reset();
      change(initial);
    },
    retainAfterUnmount: false,
  });

  function change(patch: Partial<typeof initial>) {
    setDraft((previous) => ({ ...previous, ...patch }));
    setResult(undefined);
    setIssue(undefined);
  }

  function fail(field: "command" | "text") {
    setResult(undefined);
    setIssue(field);
    const input = field === "command" ? command.current : transcript.current;
    input?.focus();
    if (draft[field].length > atLimits[field])
      input?.setSelectionRange(atLimits[field], draft[field].length);
    else if (field === "command") input?.select();
  }
  function parse() {
    if (draft.command.length > atLimits.command) return fail("command");
    try {
      setResult(
        parseAtResponse(draft.text, draft.command.trim(), draft.format),
      );
      setIssue(undefined);
    } catch (error) {
      if (!(error instanceof ProtocolFieldError)) throw error;
      if (error.path !== "command" && error.path !== "text") throw error;
      fail(error.path);
    }
  }

  return (
    <details
      data-protocol-tool="at"
      onKeyDownCapture={guardControlActivation}
      open={initiallyExpanded}
      className="space-y-3 border-t pt-3"
    >
      <summary className="cursor-pointer text-sm font-medium">
        {t("workbench.at.title")}
      </summary>
      <form
        className="@container space-y-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (!fields.composing) parse();
        }}
      >
        <div className="grid gap-2 @lg:grid-cols-[minmax(10rem,1fr)_auto]">
          <label className="grid gap-1.5 text-sm" htmlFor={id + "-command"}>
            {t("workbench.at.command")}
            <Textarea
              id={id + "-command"}
              ref={command}
              rows={commandInput.value.includes("\n") ? 2 : 1}
              className="min-h-(--control-height) py-1 font-mono text-xs"
              {...commandInput}
              onKeyDown={(event) => {
                if (
                  !fields.composing &&
                  !event.defaultPrevented &&
                  preventEditorEnter(event) &&
                  isInitialShortcutPress(event.nativeEvent) &&
                  draft.text.trim()
                )
                  parse();
              }}
              spellCheck={false}
              aria-invalid={issue === "command"}
              aria-describedby={id + (issue === "command" ? "-error" : "-help")}
            />
          </label>
          <label
            className="grid w-fit gap-1.5 text-sm"
            htmlFor={id + "-format"}
          >
            {t("workbench.at.format")}
            <OptionsSelect<AtResultFormat>
              id={id + "-format"}
              value={draft.format}
              options={[
                { value: "verbose", label: t("workbench.at.verbose") },
                { value: "numeric", label: t("workbench.at.numeric") },
              ]}
              onValueChange={(format) => change({ format })}
            />
          </label>
        </div>
        <label className="grid gap-1.5 text-sm" htmlFor={id + "-text"}>
          {t("workbench.at.text")}
          <Textarea
            ref={transcript}
            id={id + "-text"}
            {...fields.textarea("text")}
            className="min-h-24 font-mono text-xs"
            spellCheck={false}
            aria-invalid={issue === "text"}
            aria-describedby={id + (issue === "text" ? "-error" : "-help")}
          />
        </label>
        <p id={id + "-help"} className="text-xs text-muted-foreground">
          {t("workbench.at.help", { count: atLimits.lines })}
        </p>
        {issue ? (
          <p
            id={id + "-error"}
            role="alert"
            className="text-sm text-destructive"
          >
            {draft[issue].length > atLimits[issue]
              ? t("workbench.escape.textLimit", { textLimit: atLimits[issue] })
              : t(
                  issue === "command"
                    ? "workbench.at.invalidCommand"
                    : "workbench.at.invalidText",
                  { count: atLimits.lines },
                )}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button
            type="submit"
            {...fields.protect}
            disabled={fields.composing || !draft.text.trim()}
          >
            {t("workbench.at.parse")}
          </Button>
          <ProtocolDraftButton
            composing={fields.composing}
            label={t("workbench.at.example")}
            destination={transcript}
            affected={[
              changedDraft(
                t("workbench.at.command"),
                draft.command,
                example.command,
              ),
              changedDraft(t("workbench.at.text"), draft.text, example.text),
              changedDraft(
                t("workbench.at.format"),
                draft.format,
                example.format,
              ),
            ]}
            onApply={() => {
              if (
                draft.command !== example.command ||
                draft.text !== example.text ||
                draft.format !== example.format
              )
                change(example);
            }}
          />
        </div>
      </form>
      {result ? (
        <section className="space-y-2" aria-label={t("workbench.at.results")}>
          <p role="status" className="text-sm">
            {t(`workbench.at.state.${result.state}`)}
          </p>
          <Table
            aria-label={t("workbench.at.results")}
            containerProps={{
              className:
                "max-h-72 overflow-auto scroll-pt-10 rounded-md border",
              role: "group",
              "aria-label": t("workbench.at.source"),
              tabIndex: 0,
            }}
            className="table-fixed text-xs"
          >
            <TableHeader className="sticky top-0 z-10 bg-card">
              <TableRow>
                <TableHead scope="col" className="w-12">
                  {t("workbench.at.line")}
                </TableHead>
                <TableHead scope="col" className="w-28">
                  {t("workbench.at.kind")}
                </TableHead>
                <TableHead scope="col">{t("workbench.at.source")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {result.lines.map((entry) => (
                <TableRow key={entry.line}>
                  <th
                    scope="row"
                    className="p-2 text-left font-mono text-xs font-normal"
                  >
                    {entry.line}
                  </th>
                  <TableCell className="whitespace-normal">
                    {t(`workbench.at.kind.${entry.kind}`)}
                    {"code" in entry ? (
                      <code className="block wrap-anywhere text-xs">
                        {entry.code}
                      </code>
                    ) : null}
                  </TableCell>
                  <TableCell className="wrap-anywhere font-mono text-xs whitespace-pre-wrap">
                    {entry.raw}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </section>
      ) : null}
    </details>
  );
}
