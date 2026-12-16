import { useId, useRef, useState } from "react";
import {
  formatHex,
  HexInputError,
  parseHex,
} from "@serial-workbench/host-client";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  Table,
  TableHeader,
  TableHead,
  TableBody,
  TableRow,
  TableCell,
} from "@/components/ui/table";
import { useI18n, type DictKey } from "@/providers/i18n";
import { useUnsavedWork } from "@/providers/unsaved-work";
import {
  decodeMidi,
  MidiError,
  midiLimits,
  type MidiMessage,
} from "../../../packages/plugin-sdk/examples/reference-protocol-fields/midi";
import { byteSpan, FrameSamplePicker } from "./frame-sample-picker";
import type { FramingFrame } from "./framing-model";
import { protocolSamples } from "./protocol-samples";

const kinds: Partial<Record<number, DictKey>> = {
  0x80: "workbench.midi.noteOff",
  0x90: "workbench.midi.noteOn",
  0xa0: "workbench.midi.poly",
  0xb0: "workbench.midi.control",
  0xc0: "workbench.midi.program",
  0xd0: "workbench.midi.pressure",
  0xe0: "workbench.midi.pitch",
  0xf0: "workbench.midi.sysex",
  0xf1: "workbench.midi.quarter",
  0xf2: "workbench.midi.position",
  0xf3: "workbench.midi.song",
  0xf6: "workbench.midi.tune",
  0xf8: "workbench.midi.clock",
  0xfa: "workbench.midi.start",
  0xfb: "workbench.midi.continue",
  0xfc: "workbench.midi.stop",
  0xfe: "workbench.midi.sensing",
  0xff: "workbench.midi.reset",
};
const textLimit = midiLimits.bytes * 4;

function MidiRow({
  message,
  locate,
}: {
  message: MidiMessage;
  locate: () => void;
}) {
  const { t } = useI18n();
  const { status, data, start, end, running } = message;
  const key = status < 0xf0 ? status & 0xf0 : status;
  const zeroOff = key === 0x90 && data[1] === 0;
  const label = kinds[zeroOff ? 0x80 : key];
  const values = () => {
    if (key === 0xf0)
      return (
        <details>
          <summary className="cursor-pointer">{data.length} B</summary>
          <code className="block max-w-64 break-all whitespace-normal">
            {formatHex(data)}
          </code>
        </details>
      );
    if (key === 0xe0 || key === 0xf2) {
      const value = data[0]! + 128 * data[1]!;
      return key === 0xe0 ? String(value - 8192) : String(value);
    }
    return data.length ? data.join(" · ") : "—";
  };
  return (
    <TableRow>
      <TableCell>
        <Button type="button" size="sm" variant="outline" onClick={locate}>
          [{start}, {end})
        </Button>
      </TableCell>
      <TableCell>
        <code>{status.toString(16).toUpperCase()}</code>
        {running && <> · {t("workbench.midi.running")}</>}
      </TableCell>
      <TableCell>{status < 0xf0 ? (status & 15) + 1 : "—"}</TableCell>
      <TableCell>{label ? t(label) : "—"}</TableCell>
      <TableCell className="font-mono">{values()}</TableCell>
    </TableRow>
  );
}

export default function MidiTool({
  frames,
}: {
  frames: readonly FramingFrame[];
}) {
  const { t } = useI18n();
  const id = useId();
  const input = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState("");
  const [result, setResult] = useState<MidiMessage[]>();
  const [issue, setIssue] = useState<HexInputError | MidiError | "textLimit">();
  function change(value: string) {
    setResult(undefined);
    setIssue(undefined);
    setText(value);
  }
  useUnsavedWork({
    id,
    label: t("workbench.midi.title"),
    dirty: text !== "",
    discard: () => change(""),
    retainAfterUnmount: false,
  });
  function locate(start: number, end: number) {
    input.current?.focus();
    input.current?.setSelectionRange(start, end);
  }
  function parse() {
    setIssue(undefined);
    setResult(undefined);
    if (text.length > textLimit) {
      setIssue("textLimit");
      return;
    }
    try {
      setResult(decodeMidi(parseHex(text)));
    } catch (error) {
      if (error instanceof HexInputError) locate(error.start, error.end);
      else if (error instanceof MidiError)
        locate(...byteSpan(text, error.offset, error.offset + 1));
      else throw error;
      setIssue(error);
    }
  }
  return (
    <div className="mt-2 space-y-2 text-sm">
      <FrameSamplePicker
        frames={frames}
        limit={midiLimits.bytes}
        text={text}
        change={change}
      />
      <label className="grid gap-1">
        {t("workbench.midi.input")}
        <Textarea
          className="min-h-20 font-mono text-xs"
          value={text}
          ref={input}
          spellCheck={false}
          aria-invalid={!!issue}
          aria-describedby={id + (issue ? "-error" : "-help")}
          onChange={(event) => change(event.target.value)}
        />
      </label>
      <p className="text-xs text-muted-foreground" id={id + "-help"}>
        {t("workbench.midi.help", midiLimits)}
      </p>
      {issue && (
        <p role="alert" id={id + "-error"} className="text-xs text-destructive">
          {issue === "textLimit"
            ? t("workbench.escape.textLimit", { textLimit })
            : issue instanceof HexInputError
              ? t("workbench.escape.hex")
              : t(`workbench.midi.error.${issue.code}`, {
                  offset: issue.offset,
                })}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" onClick={parse}>
          {t("workbench.midi.parse")}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={!!text}
          onClick={() => change(protocolSamples.midi)}
        >
          {t("workbench.midi.example")}
        </Button>
      </div>
      {result && (
        <>
          <p className="text-xs text-muted-foreground">
            {t("workbench.midi.legend")}
          </p>
          <div className="max-h-80 overflow-auto">
            <Table aria-label={t("workbench.midi.results")}>
              <TableHeader>
                <TableRow>
                  {(
                    ["range", "status", "channel", "message", "data"] as const
                  ).map((key) => (
                    <TableHead scope="col" key={key}>
                      {t(`workbench.midi.${key}`)}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {result.map((message) => (
                  <MidiRow
                    key={message.start}
                    message={message}
                    locate={() =>
                      locate(...byteSpan(text, message.start, message.end))
                    }
                  />
                ))}
              </TableBody>
            </Table>
          </div>
        </>
      )}
    </div>
  );
}
