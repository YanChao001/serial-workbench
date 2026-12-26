import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { OptionsSelect } from "@/components/options-select";
import {
  Table,
  TableHeader,
  TableHead,
  TableBody,
  TableRow,
  TableCell,
} from "@/components/ui/table";
import { useI18n } from "@/providers/i18n";
import {
  ChannelFrameError,
  decodeChannels,
  type ChannelProtocol,
} from "../../../packages/plugin-sdk/examples/reference-protocol-fields/channel-frame";
import { HexSampleTool } from "./hex-sample-tool";
import type { FramingFrame } from "./framing-model";
import { protocolSamples } from "./protocol-samples";

const pageSize = 32;

function Channels({
  report,
  locate,
}: {
  report: ReturnType<typeof decodeChannels>;
  locate: (start: number, end: number) => void;
}) {
  const { t } = useI18n();
  const id = useId();
  const [page, setPage] = useState("0");
  const offset = Number(page) * pageSize;
  const { channels, lost, failsafe } = report;
  return (
    <>
      <div className="flex flex-wrap items-center gap-3 text-xs">
        <span>{t("workbench.channels.count", { count: channels.length })}</span>
        {lost !== undefined && (
          <span className={lost ? "text-destructive" : undefined}>
            {t(lost ? "workbench.channels.lost" : "workbench.channels.noLoss")}
          </span>
        )}
        {failsafe !== undefined && (
          <span className={failsafe ? "text-destructive" : undefined}>
            {t(
              failsafe
                ? "workbench.channels.failsafe"
                : "workbench.channels.noFail",
            )}
          </span>
        )}
        {channels.length > pageSize && (
          <div className="flex items-center gap-2">
            <label htmlFor={id}>{t("workbench.channels.group")}</label>
            <OptionsSelect
              id={id}
              value={page}
              onValueChange={setPage}
              options={Array.from(
                { length: Math.ceil(channels.length / pageSize) },
                (_, i) => ({
                  value: String(i),
                  label: `${i * pageSize + 1}–${Math.min((i + 1) * pageSize, channels.length)}`,
                }),
              )}
            />
          </div>
        )}
      </div>
      <Table
        aria-label={t("workbench.channels.results")}
        containerProps={{ className: "max-h-80 overflow-auto scroll-pt-12" }}
        className="tabular-nums text-xs @md:text-sm [&_th]:whitespace-normal [&_:is(th,td)]:px-1 @md:[&_:is(th,td)]:px-2"
      >
        <TableHeader className="sticky top-0 z-10 bg-card">
          <TableRow>
            {(["channel", "value", "level", "bytes"] as const).map((key) => (
              <TableHead scope="col" key={key}>
                {t(`workbench.channels.${key}`)}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {channels
            .slice(offset, offset + pageSize)
            .map(({ value, max, start, end }, i) => (
              <TableRow key={offset + i}>
                <TableCell>{offset + i + 1}</TableCell>
                <TableCell className="font-mono">{value}</TableCell>
                <TableCell>
                  <div className="flex items-center gap-2">
                    <div
                      aria-hidden="true"
                      className="h-2 min-w-6 grow @md:min-w-12 overflow-hidden rounded-sm bg-muted"
                    >
                      <div
                        className="h-full bg-primary"
                        style={{ width: `${(100 * value) / max}%` }}
                      />
                    </div>
                    <span className="w-[7ch] text-right">
                      {((100 * value) / max).toFixed(1)}%
                    </span>
                  </div>
                </TableCell>
                <TableCell>
                  <Button
                    size="xs"
                    className="px-1"
                    variant="outline"
                    type="button"
                    aria-label={t("workbench.channels.locate", {
                      channel: offset + i + 1,
                      start,
                      end,
                    })}
                    onClick={() => locate(start, end)}
                  >
                    [{start}, {end})
                  </Button>
                </TableCell>
              </TableRow>
            ))}
        </TableBody>
      </Table>
    </>
  );
}

export default function ChannelFrameTool({
  protocol,
  frames,
}: {
  protocol: ChannelProtocol;
  frames: readonly FramingFrame[];
}) {
  const { t } = useI18n();
  return (
    <HexSampleTool
      frames={frames}
      title={t(`workbench.channels.${protocol}`)}
      inputLabel={t("workbench.channels.input")}
      help={t(`workbench.channels.help.${protocol}`)}
      actions={[
        {
          label: t("workbench.channels.parse"),
          run: (bytes) => decodeChannels(protocol, bytes),
        },
      ]}
      example={{
        label: t("workbench.channels.example"),
        text: protocolSamples[protocol],
      }}
      limit={protocol === "sbus" ? 25 : 513}
      describe={(error) =>
        error instanceof ChannelFrameError
          ? {
              offset: error.offset,
              message: t(`workbench.channels.error.${error.code}`, {
                offset: error.offset,
              }),
            }
          : undefined
      }
    >
      {(result, locate) => <Channels report={result} locate={locate} />}
    </HexSampleTool>
  );
}
