import { useEffect, useId, useRef, useState } from "react";
import type {
  NodeUsbDfuFlashProfile,
  Target,
  UsbDfuProfileSummary,
  UsbDfuTarget,
  UsbDfuTargetsResult,
} from "@serial-workbench/contracts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { Translate } from "@/i18n/translate";
import { nativeErrorCode } from "@/lib/native-error";
import { hostUsbDfuProfiles, hostUsbDfuTargets } from "@/lib/tauri";
import {
  FirmwareConfirmation,
  FirmwareFilePicker,
  FirmwareProfiles,
  formatFlashAddress,
  readFlashAddress,
  useFirmwareFile,
} from "./firmware-fields";
import type { FirmwareTask } from "./use-firmware-task";

function eraseRange(
  profile: NodeUsbDfuFlashProfile,
  input: string,
  bytes: string,
) {
  const start = readFlashAddress(input);
  const length = Number(bytes);
  const last = start + length - 1;
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(length) ||
    length <= 0 ||
    start < profile.baseAddress ||
    last > 0xffffffff
  )
    return;
  let cursor = profile.baseAddress;
  let aligned = false;
  for (const region of profile.regions) {
    const end = cursor + region.count * region.sectorSize;
    if (start >= cursor && start < end) {
      aligned = (start - cursor) % region.sectorSize === 0;
    }
    if (last >= cursor && last < end) {
      if (aligned) {
        const sectors = Math.floor((last - cursor) / region.sectorSize) + 1;
        return { start, length, end: cursor + sectors * region.sectorSize };
      }
      return;
    }
    cursor = end;
  }
}

function keyOf(target: UsbDfuTarget) {
  return [
    target.path,
    target.deviceAddress,
    target.configuration,
    target.interface,
    target.alternateSetting,
    target.serialNumber,
  ].join(":");
}

function labelOf(target: UsbDfuTarget) {
  const part = (value: number) =>
    value.toString(16).toUpperCase().padStart(4, "0");
  return (
    part(target.vendorId) +
    ":" +
    part(target.productId) +
    " · " +
    target.path +
    " · " +
    target.serialNumber
  );
}

type ScanState =
  { waiting: true } | { value: UsbDfuTargetsResult } | { error: string };

export function UsbDfuForm({
  t,
  generation,
  hostId,
  task,
}: {
  t: Translate;
  generation: string;
  hostId: string;
  task: FirmwareTask;
}) {
  return (
    <FirmwareProfiles
      {...{ t, generation, hostId }}
      load={hostUsbDfuProfiles}
      unavailable={t("workbench.firmware.dfuUnavailable")}
      empty={t("workbench.firmware.dfuEmptyProfiles")}
    >
      {(recipe, host) => (
        <UsbDfuSelection
          key={JSON.stringify(recipe.probe)}
          {...{ t, generation, host, recipe, task }}
        />
      )}
    </FirmwareProfiles>
  );
}

function UsbDfuSelection({
  t,
  generation,
  host,
  recipe,
  task,
}: {
  t: Translate;
  generation: string;
  host: Target;
  recipe: UsbDfuProfileSummary;
  task: FirmwareTask;
}) {
  const id = useId();
  const reviewButton = useRef<HTMLButtonElement>(null);
  const scanId = useRef(0);
  const [scan, setScan] = useState<ScanState>();
  const [selected, setSelected] = useState("");
  const [address, setAddress] = useState(() =>
    formatFlashAddress(recipe.profile.baseAddress, 8),
  );
  const [confirming, setConfirming] = useState(false);
  const filePicker = useFirmwareFile(generation, host.hostId);
  const { file, picking } = filePicker;

  useEffect(
    () => () => {
      scanId.current += 1;
    },
    [],
  );
  const targets = scan && "value" in scan ? scan.value.targets : [];
  const target = targets.find((candidate) => keyOf(candidate) === selected);
  const range =
    target && file
      ? eraseRange(recipe.profile, address, file.length)
      : undefined;
  const rangeLabel = range
    ? "[" +
      formatFlashAddress(range.start, 8) +
      ", " +
      formatFlashAddress(range.end, 8) +
      ")"
    : "—";

  async function scanUsb() {
    const scanRequest = ++scanId.current;
    setSelected("");
    setConfirming(false);
    setScan({ waiting: true });
    try {
      const value = await hostUsbDfuTargets(generation, host, recipe.probe);
      if (scanId.current !== scanRequest) return;
      setScan(
        value.installRevision === recipe.probe.expectedInstallRevision
          ? { value }
          : { error: "REVISION_CONFLICT" },
      );
    } catch (error: unknown) {
      if (scanId.current === scanRequest)
        setScan({ error: nativeErrorCode(error) ?? "INTERNAL" });
    }
  }

  function submit() {
    if (!target || !file || !range) return;
    setConfirming(false);
    void task.start({
      kind: "dfu",
      target: host,
      deviceName: labelOf(target),
      fileName: file.name,
      params: {
        selection: {
          probe: recipe.probe,
          target,
          address: range.start,
          confirmedByteLength: range.length,
          confirmedEraseEnd: range.end,
          timeoutMs: "300000",
        },
        sourceRef: file.reference,
      },
    });
  }

  const scanning = scan && "waiting" in scan;
  const stale =
    scan &&
    "error" in scan &&
    [
      "REVISION_CONFLICT",
      "PERMISSION_DENIED",
      "UNSUPPORTED_CAPABILITY",
    ].includes(scan.error);
  return (
    <div className="grid min-w-0 gap-3">
      <div className="grid min-w-0 items-end gap-2 @sm:grid-cols-[minmax(0,1fr)_8.5rem]">
        <div className="grid min-w-0 gap-1">
          <label htmlFor={id}>{t("workbench.firmware.dfuTarget")}</label>
          <Select
            value={selected}
            onValueChange={setSelected}
            disabled={!targets.length}
          >
            <SelectTrigger id={id} className="w-full">
              <SelectValue placeholder={t("workbench.firmware.dfuSelect")} />
            </SelectTrigger>
            <SelectContent className="max-w-(--radix-select-content-available-width)">
              {targets.map((item) => {
                const label = labelOf(item);
                return (
                  <SelectItem key={keyOf(item)} value={keyOf(item)}>
                    <span className="truncate" title={label}>
                      {label}
                    </span>
                  </SelectItem>
                );
              })}
            </SelectContent>
          </Select>
        </div>
        <Button
          type="button"
          variant="outline"
          className="justify-self-start @sm:justify-self-stretch"
          disabled={scanning || stale || picking}
          onClick={() => void scanUsb()}
        >
          {t("workbench.firmware.dfuScan")}
        </Button>
      </div>
      {!scan && (
        <p className="text-muted-foreground">
          {t("workbench.firmware.dfuGuide")}
        </p>
      )}
      {scanning && <p role="status">{t("workbench.firmware.dfuScanning")}</p>}
      {scan && "error" in scan && (
        <p role="alert">
          {t(
            stale
              ? "workbench.firmware.dfuStale"
              : "workbench.firmware.dfuScanFailed",
          )}
          {!stale && (
            <>
              {" "}
              <code>{scan.error}</code>
            </>
          )}
        </p>
      )}
      {scan &&
        "value" in scan &&
        (scan.value.inaccessible ? (
          <p role="status">{t("workbench.firmware.dfuAccess")}</p>
        ) : !targets.length ? (
          <p role="status">{t("workbench.firmware.dfuNoTarget")}</p>
        ) : null)}
      {target && (
        <>
          <FirmwareFilePicker t={t} {...filePicker} />
          <div className="workbench-form-fields">
            <div className="workbench-form-row">
              <label htmlFor={id + "-address"}>
                {t("workbench.firmware.dfuAddress")}
              </label>
              <Input
                id={id + "-address"}
                value={address}
                onChange={(event) => setAddress(event.currentTarget.value)}
                autoComplete="off"
                spellCheck={false}
                aria-invalid={!!file && !range}
              />
            </div>
            <div className="workbench-form-row">
              <span className="text-muted-foreground">
                {t("workbench.firmware.range")}
              </span>
              <p>
                <code>{rangeLabel}</code>
              </p>
            </div>
          </div>
          {file && !range && (
            <p role="status">{t("workbench.firmware.dfuInvalidRange")}</p>
          )}
          <div className="flex justify-end">
            <Button
              type="button"
              ref={reviewButton}
              disabled={!range || picking}
              onClick={() => setConfirming(true)}
            >
              {t("workbench.firmware.review")}
            </Button>
          </div>
          {confirming && file && range && (
            <FirmwareConfirmation
              t={t}
              description={t("workbench.firmware.dfuWarning", {
                device: labelOf(target),
              })}
              fileLabel={t("workbench.firmware.dfuFileLength", {
                name: file.name,
                bytes: file.length,
              })}
              range={rangeLabel}
              trigger={reviewButton}
              close={() => setConfirming(false)}
              start={submit}
            />
          )}
        </>
      )}
    </div>
  );
}
