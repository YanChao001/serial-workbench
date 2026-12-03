import { useId, useState } from "react";
import {
  XMODEM_FILE_MAX_BYTES,
  YMODEM_BATCH_MAX_BYTES,
  YMODEM_BATCH_MAX_FILES,
} from "@serial-workbench/contracts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { SelectedFileResource } from "@/lib/tauri";
import { isYmodemFileName } from "../../../packages/plugin-sdk/examples/reference-file-protocol/ymodem.ts";
import { parseU64 } from "@/lib/u64";
import {
  type FileProtocolProps,
  useFileProtocolTask,
  ymodemReceive,
  ymodemSend,
} from "./file-protocol-actions";
import { FileProtocolCancel, FileProtocolStatus } from "./xmodem-transfer";

type Source = { file: SelectedFileResource; name: string };

export function YmodemTransfer(props: FileProtocolProps) {
  const { t, disabled } = props;
  const id = useId();
  const [direction, setDirection] = useState<"send" | "receive">("send");
  const [blockBytes, setBlockBytes] = useState<"128" | "1024">("1024");
  const [sources, setSources] = useState<Source[]>([]);
  const [directory, setDirectory] = useState<SelectedFileResource>();
  const task = useFileProtocolTask(props, "ymodem");
  const { busy, work } = task;
  const sending = direction === "send";
  const names = sources.map(({ name }) => name.toLowerCase());
  const invalidNames = sources.map(({ name }) => {
    const key = name.toLowerCase();
    return (
      !isYmodemFileName(name) || names.indexOf(key) !== names.lastIndexOf(key)
    );
  });
  const sizes = sources.map(({ file }) => parseU64(file.length));
  const tooLarge =
    sizes.some(
      (size) => size === undefined || size > BigInt(XMODEM_FILE_MAX_BYTES),
    ) ||
    sizes.reduce<bigint>((total, size) => total + (size ?? 0n), 0n) >
      BigInt(YMODEM_BATCH_MAX_BYTES);
  const canStart =
    !busy &&
    (sending
      ? sources.length > 0 && !invalidNames.some(Boolean) && !tooLarge
      : directory !== undefined);
  const label = t(
    sending ? "workbench.ymodem.startSend" : "workbench.ymodem.startReceive",
  );
  const invalidNameHint = id + "-names";

  function start() {
    if (!canStart) return;
    if (sending) {
      task.start(ymodemSend, {
        sources: sources.map(({ file, name }) => ({
          sourceRef: file.reference,
          name,
        })),
        blockBytes,
      });
    } else if (directory) {
      task.start(ymodemReceive, { directoryRef: directory.reference });
    }
  }

  return (
    <div className="workbench-file-protocol grid min-w-0 gap-2">
      {disabled && <p role="status">{t("workbench.ymodem.unavailable")}</p>}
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
        <>
          {sources.length > 0 && (
            <ol
              aria-label={t("workbench.ymodem.sources")}
              className="grid min-w-0 gap-1"
            >
              {sources.map(({ file, name }, index) => (
                <li
                  key={file.reference.id}
                  className="workbench-batch-file grid min-w-0 items-end gap-1"
                >
                  <span className="min-w-0 break-all">{file.name}</span>
                  <label className="grid min-w-0 gap-1">
                    <span>{t("workbench.ymodem.name")}</span>
                    <Input
                      value={name}
                      maxLength={255}
                      disabled={busy}
                      aria-invalid={invalidNames[index]}
                      aria-describedby={
                        invalidNames[index] ? invalidNameHint : undefined
                      }
                      onChange={(event) => {
                        const name = event.target.value;
                        setSources((previous) =>
                          previous.map((source, entry) =>
                            entry === index ? { ...source, name } : source,
                          ),
                        );
                      }}
                    />
                  </label>
                  <Button
                    type="button"
                    className="w-fit"
                    variant="outline"
                    disabled={busy}
                    aria-label={t("workbench.ymodem.removeSource", {
                      name: file.name,
                    })}
                    onClick={() =>
                      setSources((previous) =>
                        previous.filter((_, entry) => entry !== index),
                      )
                    }
                  >
                    {t("workbench.ymodem.remove")}
                  </Button>
                </li>
              ))}
            </ol>
          )}
          {invalidNames.some(Boolean) && (
            <p id={invalidNameHint} role="status">
              {t("workbench.ymodem.invalidName")}
            </p>
          )}
          {tooLarge && <p role="status">{t("workbench.ymodem.tooLarge")}</p>}
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={(event) =>
                task.chooseFile("source", event.currentTarget, (file) =>
                  setSources((previous) => [
                    ...previous,
                    { file, name: file.name },
                  ]),
                )
              }
              className="aria-disabled:opacity-50"
              aria-disabled={busy}
              disabled={sources.length >= YMODEM_BATCH_MAX_FILES}
            >
              {t("workbench.ymodem.addSource")}
            </Button>
            <span>
              {t("workbench.ymodem.selected", { count: sources.length })}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span id={id + "-block"}>{t("workbench.xmodem.blockBytes")}</span>
            <ToggleGroup
              type="single"
              aria-labelledby={id + "-block"}
              value={blockBytes}
              disabled={busy}
              onValueChange={(value) => {
                if (value === "128" || value === "1024") setBlockBytes(value);
              }}
            >
              <ToggleGroupItem value="128">
                {t("workbench.xmodem.block128")}
              </ToggleGroupItem>
              <ToggleGroupItem value="1024">
                {t("workbench.xmodem.block1024")}
              </ToggleGroupItem>
            </ToggleGroup>
          </div>
        </>
      ) : (
        <>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            {directory && (
              <span className="min-w-0 break-all">{directory.name}</span>
            )}
            <Button
              type="button"
              variant="outline"
              onClick={(event) =>
                task.chooseFile(
                  "protocolDirectory",
                  event.currentTarget,
                  setDirectory,
                )
              }
              className="aria-disabled:opacity-50"
              aria-disabled={busy}
            >
              {t("workbench.ymodem.pickDirectory")}
            </Button>
          </div>
          <p>{t("workbench.ymodem.directoryRules")}</p>
        </>
      )}
      {work.error && <p role="alert">{work.error}</p>}
      <FileProtocolStatus task={task} props={props} />
      <div className="workbench-tool-footer flex flex-wrap items-center gap-2">
        <Button type="button" onClick={start} disabled={!canStart}>
          {label}
        </Button>
        <FileProtocolCancel task={task} props={props} label={label} />
      </div>
    </div>
  );
}
