import { useState } from "react";
import { formatHex } from "@serial-workbench/host-client";
import { Button } from "@/components/ui/button";
import { copyText } from "@/lib/clipboard";
import { notifyMessage } from "@/lib/notifications";
import { nativeErrorText } from "@/lib/native-error";
import { useI18n } from "@/providers/i18n";
import {
  convertFrame,
  type CodecAccess,
  type Direction,
} from "./frame-codec-model";
import { useToolAction } from "./transfer-capture-actions";
import { FramingHex } from "./framing-hex";

export default function FrameCodec({ access }: { access: CodecAccess }) {
  const { t } = useI18n();
  const action = useToolAction((reason) => nativeErrorText(reason, t));
  const [output, setOutput] = useState<{
    direction: Direction;
    hex: string;
    ascii?: string;
    length: number;
  }>();
  const [issue, setIssue] = useState<
    "scriptError" | "timeout" | "invalid" | "unavailable" | "expired"
  >();
  function submit(direction: Direction) {
    void action.run(async (signal) => {
      setOutput(undefined);
      setIssue(undefined);
      const value = await convertFrame(access, direction, signal);
      signal.throwIfAborted();
      if (typeof value === "string") setIssue(value);
      else
        setOutput({
          direction,
          hex: formatHex(value),
          length: value.length,
          ascii:
            direction === "decode" &&
            value.every((byte) => byte >= 32 && byte <= 126)
              ? new TextDecoder().decode(value)
              : undefined,
        });
    });
  }
  return (
    <section
      role="group"
      aria-label={t("frameCodec.title", { language: access.codec.language })}
      className="grid min-w-0 gap-2 border-t pt-2 text-sm"
    >
      <p className="text-muted-foreground">
        {t("frameCodec.hint", {
          runtime: access.codec.language === "Python" ? "MicroPython" : "Lua",
        })}
      </p>
      <div className="flex flex-wrap gap-2">
        {(["decode", "encode"] as const).map((direction) => (
          <Button
            type="button"
            variant="outline"
            size="sm"
            key={direction}
            aria-disabled={action.busy || undefined}
            onClick={() => submit(direction)}
          >
            {t(`frameCodec.${direction}`)}
          </Button>
        ))}
        {output?.hex && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() =>
              void copyText(output.hex).then(
                () => notifyMessage("info", t("common.copied")),
                () => notifyMessage("error", t("workbench.copyFailed")),
              )
            }
          >
            {t("frameCodec.copy")}
          </Button>
        )}
      </div>
      {(action.error || issue) && (
        <p role="alert" className="text-destructive">
          {action.error ?? (issue && t(`frameCodec.${issue}`))}
        </p>
      )}
      <div role="status" className="min-w-0">
        {action.busy
          ? t("frameCodec.busy")
          : output && (
              <>
                <p>
                  {t(
                    output.direction === "encode"
                      ? "frameCodec.encoded"
                      : "frameCodec.decoded",
                  )}{" "}
                  · {output.length} B
                </p>
                {output.ascii && (
                  <p className="select-text whitespace-pre-wrap wrap-anywhere font-mono">
                    ASCII · {output.ascii}
                  </p>
                )}
                <FramingHex hex={output.hex} length={output.length} />
              </>
            )}
      </div>
    </section>
  );
}
