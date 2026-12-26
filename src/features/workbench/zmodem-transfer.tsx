import { SingleTokenInput } from "./single-token-input";
import { useId, useRef, useState } from "react";
import {
  KERMIT_FILE_NAME_MAX_BYTES,
  XMODEM_FILE_MAX_BYTES,
} from "@serial-workbench/contracts";
import { Button } from "@/components/ui/button";
import { WorkbenchFileField } from "./workbench-file-field";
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
import {
  FileProtocolForm,
  FileProtocolDirection,
  type ProtocolDirection,
} from "./file-protocol-controls";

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
  const [direction, setDirection] = useState<ProtocolDirection>("send");
  const [source, setSource] = useState<SelectedFileResource>();
  const [name, setName] = useState("");
  const [target, setTarget] = useState<SelectedFileResource>();
  const [prefix, setPrefix] = useState<SelectedFileResource>();
  const task = useFileProtocolTask(props, protocol);
  const { busy } = task;
  const prefixPicker = useRef<HTMLButtonElement>(null);
  const offerWait = !isKermit && direction === "receive" && canArmReceive;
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
    <FileProtocolForm
      props={props}
      task={task}
      label={label}
      disabled={!canStart}
      onStart={() => start()}
      alternate={
        offerWait && (
          <Button
            type="button"
            variant="outline"
            aria-describedby={id + "-wait"}
            onClick={() => start(true)}
            disabled={!canStart}
          >
            {t("workbench.zmodem.waitForPeer")}
          </Button>
        )
      }
      summary={
        offerWait &&
        !task.active && (
          <p className="text-xs text-muted-foreground" id={id + "-wait"}>
            {t("workbench.zmodem.waitHint")}
          </p>
        )
      }
    >
      {disabled && (
        <p role="status">{t(`workbench.${protocol}.unavailable`)}</p>
      )}
      <FileProtocolDirection
        t={t}
        value={direction}
        disabled={busy}
        onChange={setDirection}
      />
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
              <SingleTokenInput
                value={name}

                disabled={busy}
                aria-invalid={invalidName}
                aria-describedby={invalidName ? id + "-name-error" : undefined}
                onValueChange={setName}
              />
            </label>
          )}
          {invalidName && (
            <p
              className="text-destructive wrap-anywhere"
              id={id + "-name-error"}
            >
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
                buttonRef={prefixPicker}
                filename={prefix?.name}
                ariaDisabled={busy}
                onChoose={(event) =>
                  task.chooseFile("source", event.currentTarget, setPrefix)
                }
              />
              {prefix && (
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <span className="text-sm tabular-nums">
                    {prefix.length} B
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={busy}
                    onClick={() => {
                      setPrefix(undefined);
                      prefixPicker.current?.focus();
                    }}
                  >
                    {t("workbench.zmodem.removePrefix")}
                  </Button>
                </div>
              )}
              <p className="text-xs text-muted-foreground">
                {t("workbench.zmodem.prefixHint")}
              </p>
            </div>
          )}
        </>
      )}
      {tooLarge && <p role="status">{t(`workbench.${protocol}.tooLarge`)}</p>}
    </FileProtocolForm>
  );
}
