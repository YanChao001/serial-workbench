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
  return (
    <HexSampleTool
      frames={frames}
      title={t("workbench.midi.title")}
      inputLabel={t("workbench.midi.input")}
      help={t("workbench.midi.help", midiLimits)}
      parseLabel={t("workbench.midi.parse")}
      exampleLabel={t("workbench.midi.example")}
      sample={protocolSamples.midi}
      limit={midiLimits.bytes}
      decode={decodeMidi}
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
                    locate={() => locate(message.start, message.end)}
                  />
                ))}
              </TableBody>
            </Table>
          </div>
        </>
      )}
    </HexSampleTool>
  );
}
