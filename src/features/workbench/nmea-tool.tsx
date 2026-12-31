import { useId, useState, type FormEvent } from "react";
import { guardControlActivation } from "@/commands/guard-action-enter";
import { OptionsSelect } from "@/components/options-select";
import { Button } from "@/components/ui/button";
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
  nmeaLimits,
  parseNmeaText,
} from "../../../packages/plugin-sdk/examples/reference-protocol-fields/nmea";

import { protocolSamples } from "./protocol-samples";

export default function NmeaTool() {
  const { t } = useI18n();
  const id = useId();
  const textarea = useDraftInput();
  const [text, setText] = useState("");
  const [result, setResult] = useState<ReturnType<typeof parseNmeaText>>();
  const [issue, setIssue] = useState(false);
  const [selectedLine, setSelectedLine] = useState("");
  const selected = result?.lines.find(
    (entry) => String(entry.line) === selectedLine,
  );
  const errors = result?.lines.filter((entry) => entry.status === "invalid");
  const limitExceeded = text.length > nmeaLimits.text;
  const fields = useDraftFields({ text }, (_, value) => changeText(value));
  useUnsavedWork({
    id,
    label: t("workbench.nmea.title"),
    dirty: text !== "",
    discard: () => {
      fields.reset();
      changeText("");
    },
    retainAfterUnmount: false,
  });

  function changeText(value: string) {
    setText(value);
    setResult(undefined);
    setIssue(false);
  }

  function parse(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (fields.composing) return;
    try {
      const parsed = parseNmeaText(text);
      setIssue(false);
      setSelectedLine(String(parsed.lines[0]!.line));
      setResult(parsed);
    } catch (error) {
      if (!(error instanceof ProtocolFieldError)) throw error;
      setResult(undefined);
      setIssue(true);
      const input = textarea.current;
      input?.focus();
      if (limitExceeded) input?.setSelectionRange(nmeaLimits.text, text.length);
      else {
        const extra = Array.from(text.matchAll(/[^\n]+/g))[
          nmeaLimits.sentences
        ];
        if (extra)
          input?.setSelectionRange(extra.index, extra.index + extra[0].length);
      }
    }
  }

  function locate(line: number, start: number, end: number) {
    const input = textarea.current;
    if (!input) return;
    const lineStart = input.value
      .split("\n")
      .slice(0, line - 1)
      .reduce((offset, sentence) => offset + sentence.length + 1, 0);
    input.focus();
    input.setSelectionRange(lineStart + start, lineStart + end);
  }

  return (
    <details
      data-protocol-tool="nmea"
      className="@container space-y-3 border-t pt-3"
      onKeyDownCapture={guardControlActivation}
    >
      <summary className="cursor-pointer text-sm font-medium">
        {t("workbench.nmea.title")}
      </summary>
      <form className="space-y-2" onSubmit={parse}>
        <label className="grid gap-1.5 text-sm" htmlFor={id + "-text"}>
          {t("workbench.nmea.input")}
          <Textarea
            ref={textarea}
            id={id + "-text"}
            className="min-h-24 font-mono text-xs"
            aria-describedby={id + (issue ? "-error" : "-help")}
            aria-invalid={issue}
            {...fields.textarea("text")}
            spellCheck={false}
          />
        </label>
        <p id={id + "-help"} className="text-xs text-muted-foreground">
          {t("workbench.nmea.help", { count: nmeaLimits.sentences })}
        </p>
        {issue ? (
          <p
            id={id + "-error"}
            className="text-sm text-destructive"
            role="alert"
          >
            {limitExceeded
              ? t("workbench.escape.textLimit", { textLimit: nmeaLimits.text })
              : t("workbench.nmea.limit", { count: nmeaLimits.sentences })}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button
            type="submit"
            {...fields.protect}
            disabled={fields.composing || !text.trim()}
          >
            {t("workbench.nmea.parse")}
          </Button>
          <ProtocolDraftButton
            composing={fields.composing}
            label={t("workbench.nmea.example")}
            destination={textarea}
            affected={[
              changedDraft(
                t("workbench.nmea.input"),
                text,
                protocolSamples.nmea,
              ),
            ]}
            onApply={() => {
              if (text !== protocolSamples.nmea)
                changeText(protocolSamples.nmea);
            }}
          />
        </div>
      </form>
      {result && selected ? (
        <section className="space-y-2" aria-label={t("workbench.nmea.results")}>
          <div className="flex min-w-0 flex-wrap items-end gap-2">
            <label
              htmlFor={id + "-line"}
              className="grid w-fit max-w-full gap-1.5 text-sm"
            >
              {t("workbench.nmea.resultLine")}
              <OptionsSelect
                id={id + "-line"}
                value={selectedLine}
                onValueChange={setSelectedLine}
                options={result.lines.map((entry) => ({
                  value: String(entry.line),
                  label: t("workbench.nmea.lineOption", {
                    line: entry.line,
                    detail:
                      entry.status === "invalid"
                        ? t("workbench.nmea.invalidLabel")
                        : entry.talker + entry.type,
                  }),
                }))}
              />
            </label>
            {!!errors?.length &&
              (errors.length > 1 || selected.status !== "invalid") && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    const next =
                      errors.find((entry) => entry.line > selected.line) ??
                      errors[0]!;
                    setSelectedLine(String(next.line));
                    locate(next.line, next.start, next.end);
                  }}
                >
                  {t("workbench.nmea.nextInvalid", { count: errors.length })}
                </Button>
              )}
          </div>
          {selected.status === "invalid" ? (
            <div className="space-y-2">
              <p role="status" className="text-sm text-destructive">
                {t("workbench.nmea.invalid", {
                  line: selected.line,
                  path:
                    selected.path === "length"
                      ? t("workbench.nmea.length", {
                          limit: nmeaLimits.sentence,
                        })
                      : selected.path === "checksum"
                        ? t("workbench.nmea.checksum")
                        : selected.path,
                })}
              </p>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() =>
                  locate(selected.line, selected.start, selected.end)
                }
              >
                {t("workbench.nmea.locate")}
              </Button>
            </div>
          ) : selected.status === "unsupported" ? (
            <p role="status" className="text-sm">
              {t("workbench.nmea.unsupported", {
                type: selected.talker + selected.type,
              })}
            </p>
          ) : (
            <>
              <p role="status" className="text-sm">
                {t("workbench.nmea.verified", {
                  type: selected.talker + selected.type,
                  checksum: selected.checksum,
                })}
              </p>
              <Table
                aria-label={t("workbench.nmea.fields")}
                className="table-fixed text-xs tabular-nums @md:text-sm [&_td]:whitespace-normal [&_td]:wrap-anywhere [&_:is(th,td)]:px-1 @md:[&_:is(th,td)]:px-2"
              >
                <TableHeader>
                  <TableRow>
                    <TableHead scope="col" className="w-[32%]">
                      {t("workbench.nmea.field")}
                    </TableHead>
                    <TableHead scope="col" className="w-[39%]">
                      {t("workbench.nmea.value")}
                    </TableHead>
                    <TableHead scope="col">{t("workbench.nmea.raw")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {selected.fields.map((field) => (
                    <TableRow key={field.id}>
                      <th
                        scope="row"
                        className="py-1 text-left font-mono text-xs font-normal wrap-anywhere"
                      >
                        {field.id}
                      </th>
                      <TableCell>
                        {field.value ?? "—"}
                        {"unit" in field && field.value !== null
                          ? " " + field.unit
                          : null}
                      </TableCell>
                      <TableCell>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-auto min-h-6 max-w-full px-1 font-mono text-xs whitespace-normal wrap-anywhere"
                          onClick={() =>
                            locate(selected.line, field.start, field.end)
                          }
                          aria-label={t("workbench.nmea.locateField", {
                            field: field.id,
                            start: field.start,
                            end: field.end,
                          })}
                        >
                          {field.raw || "—"}
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </>
          )}
        </section>
      ) : null}
    </details>
  );
}
