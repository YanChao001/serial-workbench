import { useState } from "react";
import type {
  OpenOcdAdapter,
  OpenOcdAdaptersResult,
  OpenOcdProfileSummary,
  OpenOcdTargetParams,
  OpenOcdTargetResult,
  Target,
} from "@serial-workbench/contracts";
import type { Translate } from "@/i18n/translate";
import {
  hostOpenOcdAdapters,
  hostOpenOcdProfiles,
  hostOpenOcdTarget,
} from "@/lib/tauri";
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

function adapterKey(adapter: OpenOcdAdapter) {
  return JSON.stringify([
    adapter.vendorId,
    adapter.productId,
    adapter.instanceId,
    adapter.serialNumber,
    adapter.locationPaths,
  ]);
}

function adapterName(adapter: OpenOcdAdapter) {
  return "ST-LINK/V2.1 · " + adapter.serialNumber;
}

function eraseRange(
  target: OpenOcdTargetResult,
  address: string,
  bytes: string,
) {
  const start = readFlashAddress(address);
  const length = Number(bytes);
  const writtenEnd = start + length;
  const flashEnd = target.flashStartAddress + target.flashByteLength;
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(length) ||
    length <= 0 ||
    start < target.flashStartAddress ||
    writtenEnd > flashEnd
  )
    return;
  const first = target.sectors.findIndex((sector) => sector.address === start);
  if (first < 0) return;
  let cursor = start;
  for (const sector of target.sectors.slice(first)) {
    if (
      sector.address !== cursor ||
      sector.writeProtected ||
      sector.byteLength === 0
    )
      return;
    cursor += sector.byteLength;
    if (cursor > flashEnd) return;
    if (cursor >= writtenEnd) return { start, length, end: cursor };
  }
}

export function OpenOcdForm({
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
      load={hostOpenOcdProfiles}
      unavailable={t("workbench.firmware.openOcdUnavailable")}
      empty={t("workbench.firmware.openOcdEmpty")}
    >
      {(recipe, host) => (
        <OpenOcdProbeSelect
          key={JSON.stringify(recipe.probe)}
          {...{ t, generation, host, recipe, task }}
        />
      )}
    </FirmwareProfiles>
  );
}

function OpenOcdProbeSelect({
  t,
  generation,
  host,
  recipe,
  task,
}: {
  t: Translate;
  generation: string;
  host: Target;
  recipe: OpenOcdProfileSummary;
  task: FirmwareTask;
}) {
  const {
    result: scan,
    observe: scanProbes,
    stopWaiting,
  } = useFirmwareObservation<OpenOcdAdaptersResult>(
    recipe.probe.expectedInstallRevision,
  );
  const {
    result: chip,
    observe: inspectChip,
    reset: resetChip,
  } = useFirmwareObservation<OpenOcdTargetResult>(
    recipe.probe.expectedInstallRevision,
  );
  const [selected, setSelected] = useState("");

  const snapshot = scan?.kind === "ready" ? scan.value : undefined;
  const ambiguous =
    snapshot && (snapshot.inaccessible || snapshot.adapters.length > 1);
  const adapter = ambiguous ? undefined : snapshot?.adapters[0];
  const key = adapter ? adapterKey(adapter) : undefined;

  function scanAdapters() {
    setSelected("");
    resetChip();
    void scanProbes(() => hostOpenOcdAdapters(generation, host, recipe.probe));
  }

  function inspect(value: string) {
    if (!adapter || value !== key) return;
    setSelected(value);
    void inspectChip(
      () =>
        hostOpenOcdTarget(generation, host, { probe: recipe.probe, adapter }),
      (result) =>
        adapterKey(result.adapter) === value &&
        result.flashByteLength === recipe.profile.flashSizeKib * 1024 &&
        result.flashEnabled === true,
    );
  }

  const error =
    scan?.kind === "failed"
      ? scan.code
      : chip?.kind === "failed"
        ? chip.code
        : undefined;
  const stale = isStaleFirmwareObservation(error);

  return (
    <div className="grid min-w-0 gap-3">
      <FirmwareProbePicker
        label={t("workbench.firmware.openOcdProbe")}
        placeholder={t("workbench.firmware.openOcdSelect")}
        options={
          adapter && key
            ? [
                {
                  value: key,
                  label: adapterName(adapter),
                  title: adapter.instanceId,
                },
              ]
            : []
        }
        value={selected}
        onChange={inspect}
        scanLabel={t("workbench.firmware.openOcdScan")}
        t={t}
        progress={
          scan?.kind === "waiting"
            ? "openOcdScanning"
            : chip?.kind === "waiting"
              ? "openOcdInspecting"
              : scan?.kind === "stopped"
                ? "stopped"
                : undefined
        }
        onStopWaiting={() => {
          setSelected("");
          resetChip();
          stopWaiting();
        }}
        scanDisabled={stale}
        onScan={scanAdapters}
      />
      {ambiguous && (
        <p role="status">{t("workbench.firmware.openOcdAmbiguous")}</p>
      )}
      {snapshot && !ambiguous && !adapter && (
        <p role="status">{t("workbench.firmware.openOcdNoProbe")}</p>
      )}
      {error && (
        <p role="alert">
          {stale
            ? t("workbench.firmware.openOcdStale")
            : chip?.kind === "failed"
              ? t("workbench.firmware.openOcdInspectFailed")
              : t("workbench.firmware.openOcdScanFailed")}{" "}
          <code className="wrap-anywhere">{error}</code>
        </p>
      )}
      {chip?.kind === "ready" && (
        <OpenOcdConfirmedChip
          {...{ t, generation, host, task }}
          observed={chip.value}
          tool={profileLabel(recipe)}
          target={{ probe: recipe.probe, adapter: chip.value.adapter }}
        />
      )}
    </div>
  );
}

function OpenOcdConfirmedChip({
  t,
  generation,
  host,
  observed,
  tool,
  target,
  task,
}: {
  t: Translate;
  generation: string;
  host: Target;
  observed: OpenOcdTargetResult;
  tool: string;
  target: OpenOcdTargetParams;
  task: FirmwareTask;
}) {
  const [address, setAddress] = useState(() =>
    formatFlashAddress(observed.flashStartAddress, 8),
  );
  const filePicker = useFirmwareFile(generation, host.hostId);
  const { file } = filePicker;
  const range = file ? eraseRange(observed, address, file.length) : undefined;
  const chipId = formatFlashAddress(observed.deviceIdCode, 8);
  const deviceName = adapterName(target.adapter);
  const location = target.adapter.locationPaths.join(", ");

  function submit() {
    if (!file || !range) return;
    void task.start({
      kind: "openocd",
      target: host,
      deviceName,
      fileName: file.name,
      params: {
        selection: {
          target,
          deviceIdCode: observed.deviceIdCode,
          siliconUid: observed.siliconUid,
          address: range.start,
          confirmedByteLength: range.length,
          confirmedEraseEnd: range.end,
          timeoutMs: "300000",
        },
        sourceRef: file.reference,
      },
    });
  }

  return (
    <div className="grid min-w-0 gap-3">
      <div className="grid min-w-0 gap-1 text-sm wrap-anywhere">
        <p>
          {t("workbench.firmware.openOcdChip", {
            id: chipId,
            size: String(observed.flashByteLength / 1024),
          })}
        </p>
        <p className="text-muted-foreground">
          UID <code>{observed.siliconUid}</code>
        </p>
      </div>
      <FirmwareReview
        t={t}
        tool={tool}
        filePicker={filePicker}
        address={{
          label: t("workbench.firmware.dfuAddress"),
          value: address,
          onChange: setAddress,
        }}
        range={range}
        addressDigits={8}
        invalidRange={t("workbench.firmware.openOcdInvalidRange")}
        description={t("workbench.firmware.openOcdWarning", {
          device: deviceName,
          location,
          id: chipId,
          uid: observed.siliconUid,
        })}
        start={submit}
      />
    </div>
  );
}
