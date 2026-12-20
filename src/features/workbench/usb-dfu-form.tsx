import { Fragment, useState } from "react";
import type {
  NodeUsbDfuFlashProfile,
  Target,
  UsbDfuProfileSummary,
  UsbDfuTarget,
  UsbDfuTargetsResult,
} from "@serial-workbench/contracts";
import type { Translate } from "@/i18n/translate";
import { hostUsbDfuProfiles, hostUsbDfuTargets } from "@/lib/tauri";
import {
  FirmwareProfiles,
  profileLabel,
  formatFlashAddress,
  readFlashAddress,
  useFirmwareFile,
} from "./firmware-fields";
import type { FirmwareTask } from "./use-firmware-task";
import type { FirmwareProfileSelection } from "./firmware-selection";

import { FirmwareProbePicker } from "./firmware-probe-picker";
import { FirmwareReview } from "./firmware-review";
import {
  isStaleFirmwareObservation,
  useFirmwareObservation,
} from "./use-firmware-observation";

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

export function UsbDfuForm({
  t,
  generation,
  hostId,
  task,
  initialSelection,
}: {
  t: Translate;
  generation: string;
  hostId: string;
  task: FirmwareTask;
  initialSelection?: FirmwareProfileSelection;
}) {
  return (
    <FirmwareProfiles
      {...{ t, generation, hostId, initialSelection }}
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
  const { result: scan, observe: scanTargets } =
    useFirmwareObservation<UsbDfuTargetsResult>(
      recipe.probe.expectedInstallRevision,
    );
  const [selected, setSelected] = useState("");
  const [address, setAddress] = useState(() =>
    formatFlashAddress(recipe.profile.baseAddress, 8),
  );
  const filePicker = useFirmwareFile(generation, host.hostId);
  const { file, picking } = filePicker;

  const targets = scan?.kind === "ready" ? scan.value.targets : [];
  const target = targets.find((candidate) => keyOf(candidate) === selected);
  const range =
    target && file
      ? eraseRange(recipe.profile, address, file.length)
      : undefined;

  const duplicateSerial =
    target &&
    targets.some(
      (item) =>
        item.serialNumber === target.serialNumber && item.path !== target.path,
    );
  const identity = target
    ? t("workbench.firmware.dfuIdentity", {
        path: target.path,
        address: target.deviceAddress,
        configuration: target.configuration,
        interface: target.interface,
        alternate: target.alternateSetting,
        memory: recipe.profile.memoryName,
      })
    : "";
  const notice = duplicateSerial
    ? t("workbench.firmware.dfuDuplicateSerial")
    : "";

  function selectTarget(value: string) {
    if (value === selected) return;
    filePicker.reset();
    setAddress(formatFlashAddress(recipe.profile.baseAddress, 8));
    setSelected(value);
  }

  function scanUsb() {
    selectTarget("");
    void scanTargets(() => hostUsbDfuTargets(generation, host, recipe.probe));
  }

  function submit() {
    if (!target || !file || !range) return;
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

  const scanning = scan?.kind === "waiting";
  const error = scan?.kind === "failed" ? scan.code : undefined;
  const stale = isStaleFirmwareObservation(error);
  return (
    <div className="grid min-w-0 gap-3">
      <FirmwareProbePicker
        label={t("workbench.firmware.dfuTarget")}
        placeholder={t("workbench.firmware.dfuSelect")}
        options={targets.map((item) => ({
          value: keyOf(item),
          label: labelOf(item),
        }))}
        value={selected}
        onChange={selectTarget}
        scanLabel={t("workbench.firmware.dfuScan")}
        scanDisabled={scanning || stale || picking}
        onScan={scanUsb}
      />
      {!scan && (
        <p className="text-muted-foreground">
          {t("workbench.firmware.dfuGuide")}
        </p>
      )}
      {scanning && <p role="status">{t("workbench.firmware.dfuScanning")}</p>}
      {error && (
        <p role="alert">
          {t(
            stale
              ? "workbench.firmware.dfuStale"
              : "workbench.firmware.dfuScanFailed",
          )}
          {!stale && (
            <>
              {" "}
              <code>{error}</code>
            </>
          )}
        </p>
      )}
      {scan?.kind === "ready" &&
        (scan.value.inaccessible ? (
          <p role="status">{t("workbench.firmware.dfuAccess")}</p>
        ) : !targets.length ? (
          <p role="status">{t("workbench.firmware.dfuNoTarget")}</p>
        ) : null)}
      {target && (
        <Fragment key={selected}>
          <div className="grid min-w-0 gap-1 wrap-anywhere text-sm">
            <p>{identity}</p>
            {notice && (
              <p role="status" className="font-medium">
                {notice}
              </p>
            )}
            <details>
              <summary className="cursor-pointer">
                {t("workbench.firmware.dfuDescriptor")}
              </summary>
              <code>{target.alternateName}</code>
            </details>
          </div>
          <FirmwareReview
            t={t}
            tool={profileLabel(recipe)}
            filePicker={filePicker}
            address={{
              label: t("workbench.firmware.dfuAddress"),
              value: address,
              onChange: setAddress,
            }}
            range={range}
            addressDigits={8}
            invalidRange={t("workbench.firmware.dfuInvalidRange")}
            description={[
              notice,
              t("workbench.firmware.dfuWarning", {
                device: labelOf(target),
              }),
              identity,
            ]
              .filter(Boolean)
              .join(" ")}
            includeFileLength
            start={submit}
          />
        </Fragment>
      )}
    </div>
  );
}
