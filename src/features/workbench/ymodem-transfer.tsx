import { SingleTokenInput } from "./single-token-input";
import { useId, useRef, useState } from "react";
import {
  XMODEM_FILE_MAX_BYTES,
  YMODEM_BATCH_MAX_BYTES,
  YMODEM_BATCH_MAX_FILES,
} from "@serial-workbench/contracts";
import { Button } from "@/components/ui/button";
import { WorkbenchFileField } from "./workbench-file-field";
import type { SelectedFileResource } from "@/lib/tauri";
import { isYmodemFileName } from "../../../packages/plugin-sdk/examples/reference-file-protocol/ymodem.ts";
import { parseU64 } from "@/lib/u64";
import {
  type FileProtocolProps,
  useFileProtocolTask,
  ymodemReceive,
  ymodemSend,
} from "./file-protocol-actions";
import {
  FileProtocolBlockSize,
  FileProtocolForm,
  FileProtocolDirection,
  type ProtocolDirection,
  type ProtocolBlockBytes,
} from "./file-protocol-controls";

const groupedBytes = new Intl.NumberFormat("en-US");
const fileLimit = BigInt(XMODEM_FILE_MAX_BYTES);
const batchLimit = BigInt(YMODEM_BATCH_MAX_BYTES);

type Source = { file: SelectedFileResource; name: string };

export function YmodemTransfer(props: FileProtocolProps) {
  const { t } = props;
  const id = useId();
  const addSource = useRef<HTMLButtonElement>(null);
  const [direction, setDirection] = useState<ProtocolDirection>("send");
  const [blockBytes, setBlockBytes] = useState<ProtocolBlockBytes>("1024");
  const [sources, setSources] = useState<Source[]>([]);
  const [directory, setDirectory] = useState<SelectedFileResource>();
  const task = useFileProtocolTask(props, "ymodem");
  const { busy } = task;
  const sending = direction === "send";
  const names = sources.map(({ name }) => name.toLowerCase());
  const invalidNames = sources.map(({ name }) => {
    const key = name.toLowerCase();
    return (
      !isYmodemFileName(name) || names.indexOf(key) !== names.lastIndexOf(key)
    );
  });
  const sizes = sources.map(({ file }) => parseU64(file.length));
  const total = sizes.reduce<bigint | undefined>(
    (sum, size) =>
      sum === undefined || size === undefined ? undefined : sum + size,
    0n,
  );
  const sizesValid =
    total !== undefined &&
    total <= batchLimit &&
    sizes.every((size) => size !== undefined && size <= fileLimit);

  function sizeLabel(size: bigint | undefined, limit: bigint) {
    if (size === undefined) return t("workbench.ymodem.unknownSize");
    const bytes = groupedBytes.format(size) + " B";
    return size > limit
      ? t("workbench.ymodem.excess", {
          bytes,
          excess: groupedBytes.format(size - limit),
        })
      : bytes;
  }
  const canStart =
    !busy &&
    (sending
      ? sources.length > 0 && !invalidNames.some(Boolean) && sizesValid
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
    <FileProtocolForm
      props={props}
      task={task}
      label={label}
      parameters={[direction, blockBytes, ...sources.map(({ name }) => name)]}
      onStart={start}
      disabled={!canStart}
      summary={
        sending && (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              ref={addSource}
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
              aria-describedby={task.noticeId}
              disabled={sources.length >= YMODEM_BATCH_MAX_FILES}
            >
              {t("workbench.ymodem.addSource")}
            </Button>
            <span role="status" className="tabular-nums">
              {t("workbench.ymodem.selected", {
                count: sources.length,
                limit: YMODEM_BATCH_MAX_FILES,
                total: sizeLabel(total, batchLimit),
              })}
            </span>
          </div>
        )
      }
    >
      <FileProtocolDirection
        t={t}
        value={direction}
        disabled={busy}
        onChange={setDirection}
      />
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
                  <div className="min-w-0">
                    <span className="break-all">{file.name}</span>
                    <span className="block text-xs tabular-nums text-muted-foreground">
                      {sizeLabel(sizes[index], fileLimit)}
                    </span>
                  </div>
                  <label className="grid min-w-0 gap-1">
                    <span>{t("workbench.ymodem.name")}</span>
                    <SingleTokenInput
                      value={name}

                      disabled={busy}
                      aria-invalid={invalidNames[index]}
                      aria-describedby={
                        invalidNames[index] ? invalidNameHint : undefined
                      }
                      onValueChange={(name) => {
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
                    onClick={(event) => {
                      const row = event.currentTarget.closest("li");
                      const adjacent =
                        row?.nextElementSibling ?? row?.previousElementSibling;
                      const focus =
                        adjacent?.querySelector("input") ?? addSource.current;
                      setSources((previous) =>
                        previous.filter((_, entry) => entry !== index),
                      );
                      focus?.focus();
                    }}
                  >
                    {t("workbench.ymodem.remove")}
                  </Button>
                </li>
              ))}
            </ol>
          )}
          {invalidNames.some(Boolean) && (
            <p
              className="text-destructive wrap-anywhere"
              id={invalidNameHint}
              role="status"
            >
              {t("workbench.ymodem.invalidName")}
            </p>
          )}
          {total !== undefined && !sizesValid && (
            <p>{t("workbench.ymodem.tooLarge")}</p>
          )}
          <FileProtocolBlockSize
            t={t}
            value={blockBytes}
            disabled={busy}
            onChange={setBlockBytes}
          />
        </>
      ) : (
        <>
          <WorkbenchFileField
            label={t("workbench.xmodem.destination")}
            actionLabel={t("workbench.ymodem.pickDirectory")}
            filename={directory?.name}
            ariaDisabled={busy}
            onChoose={(event) =>
              task.chooseFile(
                "protocolDirectory",
                event.currentTarget,
                setDirectory,
              )
            }
          />
          <p>{t("workbench.ymodem.directoryRules")}</p>
        </>
      )}
    </FileProtocolForm>
  );
}
