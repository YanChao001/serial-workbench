import { useId, useState } from "react";
import {
  KERMIT_FILE_NAME_MAX_BYTES,
  XMODEM_FILE_MAX_BYTES,
} from "@serial-workbench/contracts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { SelectedFileResource } from "@/lib/tauri";
import { parseU64 } from "@/lib/u64";
import { isYmodemFileName } from "../../../packages/plugin-sdk/examples/reference-file-protocol/ymodem.ts";
import {
  kermitReceive,
  kermitSend,
  type FileProtocolProps,
  useFileProtocolTask,
  zmodemArmReceive,
  zmodemReceive,
  zmodemSend,
} from "./file-protocol-actions";
import { FileProtocolCancel, FileProtocolStatus } from "./xmodem-transfer";

export function ZmodemTransfer(
  props: FileProtocolProps & { canArmReceive?: boolean },
) {
  return <NamedFileTransfer {...props} protocol="zmodem" />;
}

export function KermitTransfer(props: FileProtocolProps) {
  return <NamedFileTransfer {...props} protocol="kermit" />;
}

function NamedFileTransfer(
  props: FileProtocolProps & {
    protocol: "kermit" | "zmodem";
    canArmReceive?: boolean;
  },
) {
  const { t, disabled, canArmReceive, protocol } = props;
  const isKermit = protocol === "kermit";
  const maximumName = isKermit ? KERMIT_FILE_NAME_MAX_BYTES : 255;
  const id = useId();
  const [direction, setDirection] = useState<"send" | "receive">("send");
  const [source, setSource] = useState<SelectedFileResource>();
  const [name, setName] = useState("");
  const [target, setTarget] = useState<SelectedFileResource>();
  const [prefix, setPrefix] = useState<SelectedFileResource>();
  const task = useFileProtocolTask(props, protocol);
  const { busy, work } = task;
  const sending = direction === "send";
  const input = sending ? source : prefix;
  const maximum = BigInt(XMODEM_FILE_MAX_BYTES);
  const tooLarge = input && (parseU64(input.length) ?? maximum + 1n) > maximum;
  const invalidName =
    sending && source && (name.length > maximumName || !isYmodemFileName(name));
  const canStart =
    !busy &&
    !tooLarge &&
    (sending ? source && !invalidName : target !== undefined);
  const label = t(
    `workbench.${protocol}.${sending ? "startSend" : "startReceive"}`,
  );

  function start(arm = false) {
    if (!canStart) return;
    if (sending && source) {
      task.start(isKermit ? kermitSend : zmodemSend, {
        sourceRef: source.reference,
        name,
      });
    } else if (target) {
      const receive = isKermit
        ? kermitReceive
        : arm
          ? zmodemArmReceive
          : zmodemReceive;
      task.start(receive, {
        targetRef: target.reference,
        ...(!isKermit && prefix ? { prefixRef: prefix.reference } : {}),
      });
    }
  }

  return (
    <div className="workbench-file-protocol grid min-w-0 gap-3">
      {disabled && (
        <p role="status">{t(`workbench.${protocol}.unavailable`)}</p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <span id={id + "-direction"}>{t("workbench.xmodem.direction")}</span>
        <ToggleGroup
          type="single"
          aria-labelledby={id + "-direction"}
          value={direction}
          disabled={busy}
          onValueChange={(value) => {
            if (value === "send" || value === "receive") setDirection(value);
          }}
        >
          <ToggleGroupItem value="send">
            {t("workbench.xmodem.send")}
          </ToggleGroupItem>
          <ToggleGroupItem value="receive">
            {t("workbench.xmodem.receive")}
          </ToggleGroupItem>
        </ToggleGroup>
      </div>
      {sending ? (
        <div
          className={
            isKermit
              ? "grid min-w-0 items-start gap-2 sm:grid-cols-2"
              : "contents"
          }
        >
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            {source && <span className="min-w-0 break-all">{source.name}</span>}
            <Button
              type="button"
              variant="outline"
              className="aria-disabled:opacity-50"
              aria-disabled={busy}
              onClick={(event) =>
                task.chooseFile("source", event.currentTarget, (file) => {
                  setSource(file);
                  setName(file.name);
                })
              }
            >
              {t("workbench.tools.selectSource")}
            </Button>
          </div>
          {source && (
            <label className="grid min-w-0 gap-1">
              <span>{t("workbench.ymodem.name")}</span>
              <Input
                value={name}
                maxLength={maximumName}
                disabled={busy}
                aria-invalid={invalidName}
                aria-describedby={invalidName ? id + "-name-error" : undefined}
                onChange={(event) => setName(event.target.value)}
              />
            </label>
          )}
          {invalidName && (
            <p
              id={id + "-name-error"}
              className={isKermit ? "sm:col-span-2" : undefined}
            >
              {t(`workbench.${protocol}.invalidName`, { max: maximumName })}
            </p>
          )}
        </div>
      ) : (
        <>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            {target && <span className="min-w-0 break-all">{target.name}</span>}
            <Button
              type="button"
              variant="outline"
              className="aria-disabled:opacity-50"
              aria-disabled={busy}
              onClick={(event) =>
                task.chooseFile(
                  isKermit ? "protocolReadbackTarget" : "protocolTarget",
                  event.currentTarget,
                  setTarget,
                )
              }
            >
              {t("workbench.xmodem.pickDestination")}
            </Button>
          </div>
          {!isKermit && (
            <div className="grid min-w-0 gap-1">
              <span>{t("workbench.zmodem.prefix")}</span>
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                {prefix && (
                  <span className="min-w-0 break-all">{prefix.name}</span>
                )}
                <Button
                  type="button"
                  variant="outline"
                  className="aria-disabled:opacity-50"
                  aria-disabled={busy}
                  onClick={(event) =>
                    task.chooseFile("source", event.currentTarget, setPrefix)
                  }
                >
                  {t("workbench.zmodem.pickPrefix")}
                </Button>
                {prefix && (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy}
                    onClick={() => setPrefix(undefined)}
                  >
                    {t("workbench.zmodem.removePrefix")}
                  </Button>
                )}
              </div>
              <p>{t("workbench.zmodem.prefixHint")}</p>
            </div>
          )}
        </>
      )}
      {tooLarge && <p role="status">{t(`workbench.${protocol}.tooLarge`)}</p>}
      {work.error && <p role="alert">{work.error}</p>}
      <FileProtocolStatus task={task} props={props} />
      <div className="workbench-tool-footer flex flex-wrap items-center gap-2">
        {!sending && canArmReceive && (
          <Button
            type="button"
            variant="outline"
            onClick={() => start(true)}
            disabled={!canStart}
          >
            {t("workbench.zmodem.waitForPeer")}
          </Button>
        )}
        <Button type="button" onClick={() => start()} disabled={!canStart}>
          {label}
        </Button>
        <FileProtocolCancel
          task={task}
          props={props}
          label={
            task.operation?.actionId === zmodemArmReceive
              ? t("workbench.zmodem.waitForPeer")
              : label
          }
        />
      </div>
    </div>
  );
}
