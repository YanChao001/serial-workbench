import { useEffect, useId, useRef, useState } from "react";
import { Link } from "react-router-dom";
import type {
  SerialToolRecipeList,
  SerialToolRecipeSummary,
  Target,
} from "@serial-workbench/contracts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { Translate } from "@/i18n/translate";
import { nativeErrorCode } from "@/lib/native-error";
import { hostFirmwareRecipes } from "@/lib/tauri";
import {
  FirmwareConfirmation,
  FirmwareFilePicker,
  formatFlashAddress,
  readFlashAddress,
  useFirmwareFile,
} from "./firmware-fields";
import { UsbDfuForm } from "./usb-dfu-form";
import { OpenOcdForm } from "./openocd-form";
import type { FirmwareTask } from "./use-firmware-task";

export function firmwareRange(
  recipe: SerialToolRecipeSummary,
  address: string,
  bytes: string,
) {
  const offset = recipe.acceptsOffset ? readFlashAddress(address) : 0;
  const length = Number(bytes);
  const end =
    Math.ceil((offset + length) / recipe.sectorSize) * recipe.sectorSize;
  if (
    !Number.isSafeInteger(offset) ||
    !Number.isSafeInteger(length) ||
    length <= 0 ||
    offset % recipe.sectorSize !== 0 ||
    end > recipe.addressLimit
  )
    return;
  return { offset, end };
}

export function FirmwareTool({
  t,
  generation,
  hostId,
  ready,
  target,
  deviceName,
  eligible,
  task,
}: {
  t: Translate;
  generation: string;
  hostId: string;
  ready: boolean;
  target: Target | undefined;
  deviceName: string;
  eligible: boolean;
  task: FirmwareTask;
}) {
  const [choice, setChoice] = useState<"serial" | "dfu" | "openocd">();
  const job = task.job;
  const mode =
    choice ??
    (job?.kind === "openocd"
      ? "openocd"
      : job?.target.kind === "host" || !eligible
        ? "dfu"
        : "serial");
  const operation = job?.operation;
  const dfu =
    operation?.result?.kind === "usb_dfu_flash"
      ? operation.result.value
      : undefined;
  const openOcd =
    operation?.result?.kind === "open_ocd_flash"
      ? operation.result.value
      : undefined;
  const openOcdVerified =
    operation?.state === "succeeded" &&
    openOcd?.writeVerified &&
    openOcd.deviceRevalidated;
  const progress =
    operation?.progress?.unit === "percent"
      ? operation.progress.completed
      : undefined;
  const result =
    operation?.result?.kind === "tool_handoff"
      ? operation.result.value
      : undefined;
  const error = job?.error ?? operation?.error?.code;
  const status = task.running
    ? job?.cancelPending || operation?.state === "cancel_requested"
      ? t("workbench.firmware.cancelPending")
      : progress !== undefined
        ? t("workbench.firmware.progress", { percent: progress })
        : t("workbench.firmware.preparing")
    : operation?.state === "cancelled"
      ? t("workbench.firmware.cancelled")
      : operation?.state === "unknown" ||
          result?.ownershipUnconfirmed ||
          dfu?.ownershipUnconfirmed ||
          openOcd?.ownershipUnconfirmed
        ? t("workbench.firmware.unknown")
        : result?.recipe?.writeVerified || dfu?.writeVerified || openOcdVerified
          ? t("workbench.firmware.verified")
          : job
            ? t("workbench.firmware.failed")
            : undefined;
  return (
    <section
      className="grid min-w-0 gap-3 @container"
      aria-label={t("workbench.firmware.tab")}
    >
      {job && (
        <div className="grid min-w-0 gap-1 rounded-md border p-2">
          <p className="wrap-anywhere text-muted-foreground">
            {job.deviceName} · {job.fileName}
          </p>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0" role="status" aria-live="polite">
              {status}
              {result?.reopened && <p>{t("workbench.firmware.returned")}</p>}
              {dfu?.deviceRevalidated && (
                <p>{t("workbench.firmware.dfuReturned")}</p>
              )}
              {dfu?.writeVerified &&
                !dfu.deviceRevalidated &&
                !task.running && (
                  <p>{t("workbench.firmware.dfuReturnFailed")}</p>
                )}
              {openOcdVerified && (
                <p>{t("workbench.firmware.openOcdReturned")}</p>
              )}
              {openOcd?.writeCompleted && !openOcdVerified && !task.running && (
                <p>
                  {t(
                    openOcd.writeVerified
                      ? "workbench.firmware.openOcdReturnFailed"
                      : "workbench.firmware.openOcdReadbackFailed",
                  )}
                </p>
              )}
              {openOcd?.readbackSha256 && (
                <p className="text-xs wrap-anywhere">
                  {t("workbench.firmware.openOcdDigest")}{" "}
                  <code>{openOcd.readbackSha256}</code>
                </p>
              )}
              {result?.recipe?.reopenErrorCode && (
                <p>{t("workbench.firmware.returnFailed")}</p>
              )}
              {error && operation?.state !== "cancelled" && (
                <code className="block text-xs wrap-anywhere">{error}</code>
              )}
              {job.observationError && (
                <p>{t("workbench.firmware.observeFailed")}</p>
              )}
            </div>
            {task.running && operation && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={
                  job.cancelPending || operation.state === "cancel_requested"
                }
                onClick={() => void task.cancel()}
              >
                {t("workbench.firmware.cancelFlash")}
              </Button>
            )}
          </div>
          {task.running && progress !== undefined && (
            <Progress
              aria-label={t("workbench.firmware.tab")}
              value={Number(progress)}
              className="mt-1 h-1"
            />
          )}
        </div>
      )}
      {!task.running && (
        <>
          <ToggleGroup
            type="single"
            value={mode}
            aria-label={t("workbench.firmware.mode")}
            onValueChange={(value) => {
              if (value === "serial" || value === "dfu" || value === "openocd")
                setChoice(value);
            }}
          >
            <ToggleGroupItem value="serial">
              {t("workbench.firmware.serial")}
            </ToggleGroupItem>
            <ToggleGroupItem value="dfu">USB DFU</ToggleGroupItem>
            <ToggleGroupItem value="openocd">OpenOCD</ToggleGroupItem>
          </ToggleGroup>
          {mode === "openocd" && ready ? (
            <OpenOcdForm
              key={JSON.stringify([generation, hostId])}
              {...{ t, generation, hostId, task }}
            />
          ) : mode === "dfu" && ready ? (
            <UsbDfuForm
              key={JSON.stringify([generation, hostId])}
              {...{ t, generation, hostId, task }}
            />
          ) : mode === "serial" && target && eligible ? (
            <FirmwareForm
              key={JSON.stringify([
                generation,
                target.hostId,
                target.id,
                target.sessionEpoch,
              ])}
              {...{ t, generation, target, deviceName, task }}
            />
          ) : (
            <p role="status" className="text-muted-foreground">
              {t("workbench.firmware.unavailable")}
            </p>
          )}
        </>
      )}
    </section>
  );
}

function FirmwareForm({
  t,
  generation,
  target,
  deviceName,
  task,
}: {
  t: Translate;
  generation: string;
  target: Target;
  deviceName: string;
  task: FirmwareTask;
}) {
  const id = useId();
  const reviewButton = useRef<HTMLButtonElement>(null);
  const [refresh, setRefresh] = useState(0);
  const [list, setList] = useState<SerialToolRecipeList>();
  const [listError, setListError] = useState<string>();
  const [recipeId, setRecipeId] = useState("");
  const [address, setAddress] = useState("0x0");
  const [confirming, setConfirming] = useState(false);
  const { hostId, id: sessionId, sessionEpoch } = target;

  const filePicker = useFirmwareFile(generation, hostId);
  const { file, picking } = filePicker;

  useEffect(() => {
    let ignore = false;
    void hostFirmwareRecipes(generation, {
      hostId,
      kind: "session",
      id: sessionId,
      sessionId,
      sessionEpoch,
    })
      .then((value) => {
        if (!ignore) setList(value);
      })
      .catch((error: unknown) => {
        if (!ignore) setListError(nativeErrorCode(error) ?? "INTERNAL");
      });
    return () => {
      ignore = true;
    };
  }, [generation, hostId, refresh, sessionEpoch, sessionId]);

  const recipe =
    list?.recipes.find((item) => item.recipeId === recipeId) ??
    list?.recipes[0];
  const range =
    recipe && file ? firmwareRange(recipe, address, file.length) : undefined;
  const rangeLabel = range
    ? "[" +
      formatFlashAddress(range.offset) +
      ", " +
      formatFlashAddress(range.end) +
      ")"
    : "—";

  function submit() {
    if (!list || !recipe || !range || !file) return;
    setConfirming(false);
    void task.start({
      kind: "serial",
      target,
      deviceName,
      fileName: file.name,
      params: {
        packageId: recipe.packageId,
        archiveSha256: recipe.archiveSha256,
        expectedInstallRevision: list.installRevision,
        toolId: recipe.toolId,
        // 为准备和低速串口留出时间，文件长度已由配方范围限制。
        timeoutMs: String(120_000 + Number(file.length) * 2),
        recipe: {
          recipeId: recipe.recipeId,
          sourceRef: file.reference,
          offset: range.offset,
          confirmedEraseStart: range.offset,
          confirmedEraseEnd: range.end,
        },
      },
    });
  }

  function reload() {
    setList(undefined);
    setListError(undefined);
    setRefresh((value) => value + 1);
  }

  if (!list && !listError)
    return <p role="status">{t("workbench.firmware.loading")}</p>;
  if (!recipe || listError)
    return (
      <div className="grid gap-2">
        <p role="status">
          {t(
            listError === "UNSUPPORTED_CAPABILITY"
              ? "workbench.firmware.unavailable"
              : listError
                ? "workbench.firmware.listFailed"
                : "workbench.firmware.empty",
          )}
        </p>
        <div className="flex flex-wrap gap-2">
          {!listError && (
            <Button asChild variant="outline" size="sm">
              <Link to="/plugins">{t("workbench.firmware.plugins")}</Link>
            </Button>
          )}
          {listError !== "UNSUPPORTED_CAPABILITY" && (
            <Button type="button" variant="outline" size="sm" onClick={reload}>
              {t("workbench.firmware.refresh")}
            </Button>
          )}
        </div>
      </div>
    );

  return (
    <div className="grid min-w-0 gap-3">
      <div className="workbench-form-fields">
        <div className="workbench-form-row">
          <span className="text-muted-foreground">
            {t("workbench.firmware.device")}
          </span>
          <p className="wrap-anywhere">{deviceName}</p>
        </div>
        <div className="workbench-form-row">
          <label htmlFor={id}>{t("workbench.firmware.recipe")}</label>
          <Select value={recipe.recipeId} onValueChange={setRecipeId}>
            <SelectTrigger id={id} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {list?.recipes.map((item) => (
                <SelectItem key={item.recipeId} value={item.recipeId}>
                  {item.displayName} {item.toolVersion}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
      <p className="wrap-anywhere text-xs text-muted-foreground">
        {recipe.toolId} {recipe.toolVersion} · {recipe.source} ·{" "}
        {recipe.licenses.join(", ")}
      </p>
      <FirmwareFilePicker t={t} {...filePicker} />
      <div className="workbench-form-fields">
        {recipe.acceptsOffset && (
          <div className="workbench-form-row">
            <label htmlFor={id + "-offset"}>
              {t("workbench.firmware.offset")}
            </label>
            <Input
              id={id + "-offset"}
              value={address}
              onChange={(event) => setAddress(event.currentTarget.value)}
              autoComplete="off"
              spellCheck={false}
              aria-invalid={!!file && !range}
            />
          </div>
        )}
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
        <p role="status">
          {t("workbench.firmware.invalidRange", {
            size: String(recipe.sectorSize),
          })}
        </p>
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
          description={t("workbench.firmware.warning", { device: deviceName })}
          fileLabel={file.name}
          range={rangeLabel}
          trigger={reviewButton}
          close={() => setConfirming(false)}
          start={submit}
        />
      )}
    </div>
  );
}
