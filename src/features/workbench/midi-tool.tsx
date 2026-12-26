import { useState } from "react";
import { ChevronRight } from "lucide-react";
import { Textarea } from "@/components/ui/textarea";
import { formatHex } from "@serial-workbench/host-client";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableHeader,
  TableHead,
  TableBody,
  TableRow,
  TableCell,
} from "@/components/ui/table";
import { useI18n, type DictKey } from "@/providers/i18n";
import {
  decodeMidi,
  MidiError,
  midiLimits,
  type MidiMessage,
} from "../../../packages/plugin-sdk/examples/reference-protocol-fields/midi";
import { HexSampleTool } from "./hex-sample-tool";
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

function MidiRow({
  message,
  locate,
}: {
  message: MidiMessage;
  locate: () => void;
}) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const { status, data, start, end, running } = message;
  const key = status < 0xf0 ? status & 0xf0 : status;
  const zeroOff = key === 0x90 && data[1] === 0;
  const label = kinds[zeroOff ? 0x80 : key];
  const values = () => {
    if (key === 0xf0)
      return data.length ? (
        <Button
          type="button"
          variant="outline"
          size="xs"
          aria-expanded={expanded}
          className="h-auto min-h-6 max-w-full gap-1 px-1 whitespace-normal"
          onClick={() => setExpanded(!expanded)}
        >
          <ChevronRight
            aria-hidden
            className={expanded ? "size-3 rotate-90" : "size-3"}
          />
          {data.length} B
        </Button>
      ) : (
        "0 B"
      );
    if (key === 0xe0 || key === 0xf2) {
      const value = data[0]! + 128 * data[1]!;
      return key === 0xe0 ? String(value - 8192) : String(value);
    }
    return data.length ? data.join(" · ") : "—";
  };
  return (
    <>
      <TableRow>
        <TableCell>
          <Button
            type="button"
            size="xs"
            className="h-auto min-h-6 max-w-full px-1 whitespace-normal"
            variant="outline"
            onClick={locate}
          >
            [{start}, {end})
          </Button>
        </TableCell>
        <TableCell>
          <code>{status.toString(16).toUpperCase()}</code>
          {running && (
            <span className="block text-xs text-muted-foreground">
              {t("workbench.midi.running")}
            </span>
          )}
        </TableCell>
        <TableCell>{status < 0xf0 ? (status & 15) + 1 : "—"}</TableCell>
        <TableCell>{label ? t(label) : "—"}</TableCell>
        <TableCell className="font-mono">{values()}</TableCell>
      </TableRow>
      {expanded && key === 0xf0 && (
        <TableRow>
          <TableCell colSpan={5}>
            <Textarea
              readOnly
              spellCheck={false}
              aria-label={t("workbench.midi.sysex") + " · HEX"}
              className="h-28 w-full resize-none font-mono text-xs"
              value={formatHex(data)}
            />
          </TableCell>
        </TableRow>
      )}
    </>
  );
}

export default function MidiTool({
  frames,
}: {
  frames: readonly FramingFrame[];
}) {
  const { t } = useI18n();
  return (
    <HexSampleTool
      frames={frames}
      title={t("workbench.midi.title")}
      inputLabel={t("workbench.midi.input")}
      help={t("workbench.midi.help", midiLimits)}
      actions={[{ label: t("workbench.midi.parse"), run: decodeMidi }]}
      example={{
        label: t("workbench.midi.example"),
        text: protocolSamples.midi,
      }}
      limit={midiLimits.bytes}
      describe={(error) =>
        error instanceof MidiError
          ? {
              offset: error.offset,
              message: t(`workbench.midi.error.${error.code}`, {
                offset: error.offset,
              }),
            }
          : undefined
      }
    >
      {(result, locate) => (
        <>
          <p className="text-xs text-muted-foreground">
            {t("workbench.midi.legend")}
          </p>
          <Table
            aria-label={t("workbench.midi.results")}
            containerProps={{
              className: "max-h-80 overflow-auto scroll-pt-12",
            }}
            className="tabular-nums text-xs @md:text-sm [&_td]:whitespace-normal [&_td]:wrap-anywhere [&_th]:whitespace-normal [&_:is(th,td)]:px-1 @md:[&_:is(th,td)]:px-2"
          >
            <TableHeader className="sticky top-0 z-10 bg-card">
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
                  locate={() => locate(message.start, message.end)}
                />
              ))}
            </TableBody>
          </Table>
        </>
      )}
    </HexSampleTool>
  );
}
