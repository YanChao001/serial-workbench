import { useId, useState } from "react";
import {
  KERMIT_FILE_NAME_MAX_BYTES,
  XMODEM_FILE_MAX_BYTES,
} from "@serial-workbench/contracts";
import { Button } from "@/components/ui/button";
import { WorkbenchFileField } from "./workbench-file-field";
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
        <div className="workbench-form-fields">
          <WorkbenchFileField
            label={t("workbench.tools.source")}
            actionLabel={t("workbench.tools.selectSource")}
            filename={source?.name}
            ariaDisabled={busy}
            onChoose={(event) =>
              task.chooseFile("source", event.currentTarget, (file) => {
                setSource(file);
                setName(file.name);
              })
            }
          />
          {source && (
            <label>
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
            <p id={id + "-name-error"}>
              {t(`workbench.${protocol}.invalidName`, { max: maximumName })}
            </p>
          )}
        </div>
      ) : (
        <>
          <WorkbenchFileField
            label={t("workbench.xmodem.destination")}
            actionLabel={t("workbench.xmodem.pickDestination")}
            filename={target?.name}
            ariaDisabled={busy}
            onChoose={(event) =>
              task.chooseFile(
                isKermit ? "protocolReadbackTarget" : "protocolTarget",
                event.currentTarget,
                setTarget,
              )
            }
          />
          {!isKermit && (
            <div className="grid min-w-0 gap-1">
              <WorkbenchFileField
                label={t("workbench.zmodem.prefix")}
                actionLabel={t("workbench.zmodem.pickPrefix")}
                filename={prefix?.name}
                ariaDisabled={busy}
                onChoose={(event) =>
                  task.chooseFile("source", event.currentTarget, setPrefix)
                }
              />
              {prefix && (
                <Button
                  type="button"
                  variant="outline"
                  className="justify-self-end"
                  disabled={busy}
                  onClick={() => setPrefix(undefined)}
                >
                  {t("workbench.zmodem.removePrefix")}
                </Button>
              )}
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
