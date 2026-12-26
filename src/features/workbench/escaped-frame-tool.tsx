import { useId, useState } from "react";
import { formatHex } from "@serial-workbench/host-client";
import { OptionsSelect } from "@/components/options-select";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useI18n } from "@/providers/i18n";
import {
  decodeEscaped,
  encodeEscaped,
  EscapeError,
  type EscapeProtocol,
  wireLimit,
  payloadLimit,
  frameLimit,
} from "../../../packages/plugin-sdk/examples/reference-protocol-fields/escaped-frame";
import type { FramingFrame } from "./framing-model";
import { HexSampleTool } from "./hex-sample-tool";

type Result =
  { encoded: string } | { decoded: ReturnType<typeof decodeEscaped> };

export default function EscapedFrameTool({
  frames,
}: {
  frames: readonly FramingFrame[];
}) {
  const { t } = useI18n();
  const id = useId();
  const [protocol, setProtocol] = useState<EscapeProtocol>("slip");
  const [selected, setSelected] = useState("0");
  return (
    <HexSampleTool<Result>
      frames={frames}
      title={t("workbench.escape.title")}
      inputLabel={t("workbench.escape.input")}
      limit={wireLimit}
      help={
        t(`workbench.escape.${protocol}`) +
        " " +
        t("workbench.escape.help", { payloadLimit, wireLimit, frameLimit })
      }
      actions={[
        {
          label: t("workbench.escape.decode"),
          run: (bytes) => {
            setSelected("0");
            return { decoded: decodeEscaped(protocol, bytes) };
          },
        },
        {
          label: t("workbench.escape.encode"),
          run: (bytes) => ({
            encoded: formatHex(encodeEscaped(protocol, bytes)),
          }),
        },
      ]}
      describe={(error) =>
        error instanceof EscapeError
          ? {
              offset: error.offset,
              message: t(`workbench.escape.${error.code}`, {
                offset: error.offset,
              }),
            }
          : undefined
      }
      settings={(clearResult) => (
        <div className="grid gap-1">
          <label htmlFor={id + "-protocol"}>
            {t("workbench.escape.protocol")}
          </label>
          <OptionsSelect<EscapeProtocol>
            id={id + "-protocol"}
            value={protocol}
            onValueChange={(value) => {
              clearResult();
              setProtocol(value);
            }}
            options={[
              { value: "slip", label: "SLIP" },
              { value: "dle", label: "DLE STX/ETX" },
            ]}
          />
        </div>
      )}
    >
      {(result, locate) => {
        const decoded = "decoded" in result ? result.decoded : undefined;
        const frame = decoded?.[Number(selected)];
        const output =
          "encoded" in result
            ? result.encoded
            : frame && formatHex(frame.payload);
        return (
          <>
            {frame && decoded && (
              <div className="flex flex-wrap items-end gap-2">
                <div className="grid gap-1">
                  <label htmlFor={id + "-frame"}>
                    {t("workbench.escape.frame")}
                  </label>
                  <OptionsSelect
                    id={id + "-frame"}
                    value={selected}
                    onValueChange={setSelected}
                    options={decoded.map((entry, i) => ({
                      value: String(i),
                      label: t("workbench.escape.range", {
                        number: i + 1,
                        start: entry.start,
                        end: entry.end,
                      }),
                    }))}
                  />
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => locate(frame.start, frame.end)}
                >
                  {t("workbench.escape.locate")}
                </Button>
              </div>
            )}
            {output && (
              <label className="grid gap-1">
                {t("workbench.escape.output")}
                <Textarea
                  readOnly
                  spellCheck={false}
                  value={output}
                  className="min-h-16 font-mono text-xs"
                  onFocus={(event) => event.currentTarget.select()}
                />
              </label>
            )}
          </>
        );
      }}
    </HexSampleTool>
  );
}
