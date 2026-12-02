import { useEffect, useId, useRef, useState } from "react";
import type {
  OpenOcdAdapter,
  OpenOcdAdaptersResult,
  OpenOcdProfileSummary,
  OpenOcdTargetParams,
  OpenOcdTargetResult,
  Target,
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
import {
  hostOpenOcdAdapters,
  hostOpenOcdProfiles,
  hostOpenOcdTarget,
} from "@/lib/tauri";
import {
  FirmwareConfirmation,
  FirmwareFilePicker,
  FirmwareProfiles,
  formatFlashAddress,
  readFlashAddress,
  useFirmwareFile,
} from "./firmware-fields";
import type { FirmwareTask } from "./use-firmware-task";

type Observation<T> =
  | { kind: "waiting" }
  | { kind: "failed"; code: string }
  | { kind: "ready"; value: T };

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
}: {
  t: Translate;
  generation: string;
  hostId: string;
  task: FirmwareTask;
}) {
  return (
    <FirmwareProfiles
      {...{ t, generation, hostId }}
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
  const id = useId();
  const request = useRef(0);
  const [scan, setScan] = useState<Observation<OpenOcdAdaptersResult>>();
  const [selected, setSelected] = useState("");
  const [chip, setChip] = useState<Observation<OpenOcdTargetResult>>();
  useEffect(
    () => () => {
      request.current += 1;
    },
    [],
  );

  const snapshot = scan?.kind === "ready" ? scan.value : undefined;
  const ambiguous =
    snapshot && (snapshot.inaccessible || snapshot.adapters.length > 1);
  const adapter = ambiguous ? undefined : snapshot?.adapters[0];
  const key = adapter ? adapterKey(adapter) : undefined;

  async function scanProbes() {
    const next = ++request.current;
    setSelected("");
    setChip(undefined);
    setScan({ kind: "waiting" });
    try {
      const value = await hostOpenOcdAdapters(generation, host, recipe.probe);
      if (request.current !== next) return;
      setScan(
        value.installRevision === recipe.probe.expectedInstallRevision
          ? { kind: "ready", value }
          : { kind: "failed", code: "REVISION_CONFLICT" },
      );
    } catch (error: unknown) {
      if (request.current === next)
        setScan({ kind: "failed", code: nativeErrorCode(error) ?? "INTERNAL" });
    }
  }

  async function inspect(value: string) {
    if (!adapter || value !== key) return;
    const next = ++request.current;
    setSelected(value);
    setChip({ kind: "waiting" });
    try {
      const result = await hostOpenOcdTarget(generation, host, {
        probe: recipe.probe,
        adapter,
      });
      if (request.current !== next) return;
      const current =
        result.installRevision === recipe.probe.expectedInstallRevision &&
        adapterKey(result.adapter) === value &&
        result.flashByteLength === recipe.profile.flashSizeKib * 1024 &&
        result.flashEnabled;
      setChip(
        current
          ? { kind: "ready", value: result }
          : { kind: "failed", code: "REVISION_CONFLICT" },
      );
    } catch (error: unknown) {
      if (request.current === next)
        setChip({ kind: "failed", code: nativeErrorCode(error) ?? "INTERNAL" });
    }
  }

  const error =
    scan?.kind === "failed"
      ? scan.code
      : chip?.kind === "failed"
        ? chip.code
        : undefined;
  const stale =
    error === "REVISION_CONFLICT" ||
    error === "PERMISSION_DENIED" ||
    error === "UNSUPPORTED_CAPABILITY";

  return (
    <div className="grid min-w-0 gap-3">
      <div className="grid min-w-0 items-end gap-2 @sm:grid-cols-[minmax(0,1fr)_8.5rem]">
        <div className="grid min-w-0 gap-1">
          <label htmlFor={id}>{t("workbench.firmware.openOcdProbe")}</label>
          <Select
            value={selected}
            onValueChange={(value) => void inspect(value)}
            disabled={!adapter}
          >
            <SelectTrigger id={id} className="w-full">
              <SelectValue
                placeholder={t("workbench.firmware.openOcdSelect")}
              />
            </SelectTrigger>
            <SelectContent className="max-w-(--radix-select-content-available-width)">
              {adapter && key && (
                <SelectItem value={key}>
                  <span className="truncate" title={adapter.instanceId}>
                    {adapterName(adapter)}
                  </span>
                </SelectItem>
              )}
            </SelectContent>
          </Select>
        </div>
        <Button
          type="button"
          variant="outline"
          className="justify-self-start @sm:justify-self-stretch"
          disabled={scan?.kind === "waiting" || stale}
          onClick={() => void scanProbes()}
        >
          {t("workbench.firmware.openOcdScan")}
        </Button>
      </div>
      {scan?.kind === "waiting" && (
        <p role="status">{t("workbench.firmware.openOcdScanning")}</p>
      )}
      {ambiguous && (
        <p role="status">{t("workbench.firmware.openOcdAmbiguous")}</p>
      )}
      {snapshot && !ambiguous && !adapter && (
        <p role="status">{t("workbench.firmware.openOcdNoProbe")}</p>
      )}
      {chip?.kind === "waiting" && (
        <p role="status">{t("workbench.firmware.openOcdInspecting")}</p>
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
  target,
  task,
}: {
  t: Translate;
  generation: string;
  host: Target;
  observed: OpenOcdTargetResult;
  target: OpenOcdTargetParams;
  task: FirmwareTask;
}) {
  const id = useId();
  const review = useRef<HTMLButtonElement>(null);
  const [address, setAddress] = useState(() =>
    formatFlashAddress(observed.flashStartAddress, 8),
  );
  const [confirming, setConfirming] = useState(false);
  const filePicker = useFirmwareFile(generation, host.hostId);
  const { file, picking } = filePicker;
  const range = file ? eraseRange(observed, address, file.length) : undefined;
  const rangeLabel = range
    ? "[" +
      formatFlashAddress(range.start, 8) +
      ", " +
      formatFlashAddress(range.end, 8) +
      ")"
    : "—";
  const chipId = formatFlashAddress(observed.deviceIdCode, 8);
  const deviceName = adapterName(target.adapter);
  const location = target.adapter.locationPaths.join(", ");

  function submit() {
    if (!file || !range) return;
    setConfirming(false);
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
      <FirmwareFilePicker t={t} {...filePicker} />
      <div className="grid min-w-0 items-end gap-2 @sm:grid-cols-2">
        <div className="grid gap-1">
          <label htmlFor={id}>{t("workbench.firmware.dfuAddress")}</label>
          <Input
            id={id}
            value={address}
            onChange={(event) => setAddress(event.currentTarget.value)}
            autoComplete="off"
            spellCheck={false}
            aria-invalid={!!file && !range}
          />
        </div>
        <div className="min-w-0">
          <span className="text-muted-foreground">
            {t("workbench.firmware.range")}
          </span>
          <p>
            <code className="wrap-anywhere">{rangeLabel}</code>
          </p>
        </div>
      </div>
      {file && !range && (
        <p role="status">{t("workbench.firmware.openOcdInvalidRange")}</p>
      )}
      <div className="flex justify-end">
        <Button
          type="button"
          ref={review}
          disabled={!range || picking}
          onClick={() => setConfirming(true)}
        >
          {t("workbench.firmware.review")}
        </Button>
      </div>
      {confirming && file && range && (
        <FirmwareConfirmation
          t={t}
          description={t("workbench.firmware.openOcdWarning", {
            device: deviceName,
            location,
            id: chipId,
            uid: observed.siliconUid,
          })}
          fileLabel={t("workbench.firmware.dfuFileLength", {
            name: file.name,
            bytes: file.length,
          })}
          range={rangeLabel}
          trigger={review}
          close={() => setConfirming(false)}
          start={submit}
        />
      )}
    </div>
  );
}
