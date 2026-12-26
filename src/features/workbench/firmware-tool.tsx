import { useEffect, useId, useState } from "react";
import { Link } from "react-router-dom";
import type {
  SerialToolRecipeList,
  SerialToolRecipeSummary,
  Target,
} from "@serial-workbench/contracts";
import { guardControlActivation } from "@/commands/guard-action-enter";
import { Button } from "@/components/ui/button";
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
  formatFlashAddress,
  readFlashAddress,
  useFirmwareFile,
} from "./firmware-fields";
import {
  firmwareSelectionForTarget,
  duplicateToolLabels,
  refreshedToolKey,
  toolIdentity,
  toolLabel,
  type SerialFirmwareSelection,
} from "./firmware-selection";
import { FirmwareReview } from "./firmware-review";
import { FirmwareReceipt } from "./firmware-receipt";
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
  const selection = firmwareSelectionForTarget(
    job,
    generation,
    mode === "serial" ? target : { hostId, kind: "host", id: hostId },
  );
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
    !job?.observationError && operation?.progress?.unit === "percent"
      ? operation.progress.completed
      : undefined;
  const result =
    operation?.result?.kind === "tool_handoff"
      ? operation.result.value
      : undefined;
  const error = job?.error ?? operation?.error?.code;
  const firmwareFileError =
    error === "FIRMWARE_BINARY_REQUIRED"
      ? t("workbench.firmware.binaryRequired")
      : error === "FIRMWARE_FORMAT_UNSUPPORTED"
        ? t("workbench.firmware.formatUnsupported")
        : undefined;
  const unconfirmed = result?.ownershipUnconfirmed
    ? t("workbench.firmware.portReserved")
    : dfu?.ownershipUnconfirmed
      ? t("workbench.firmware.usbReserved")
      : openOcd?.ownershipUnconfirmed
        ? t("workbench.firmware.probeReserved")
        : operation?.state === "unknown"
          ? t("workbench.firmware.unknown")
          : undefined;
  const status = task.running
    ? job?.cancelPending || operation?.state === "cancel_requested"
      ? t("workbench.firmware.cancelPending")
      : progress !== undefined
        ? t("workbench.firmware.progress", { percent: progress })
        : job?.observationError
          ? undefined
          : t("workbench.firmware.preparing")
    : (unconfirmed ??
      (operation?.state === "cancelled"
        ? t("workbench.firmware.cancelled")
        : result?.recipe?.writeVerified || dfu?.writeVerified || openOcdVerified
          ? t("workbench.firmware.verified")
          : job
            ? t("workbench.firmware.failed")
            : undefined));
  return (
    <section
      className="grid min-w-0 gap-3 @container"
      onKeyDownCapture={guardControlActivation}
      aria-label={t("workbench.firmware.tab")}
    >
      {job && (
        <div className="grid min-w-0 gap-1 rounded-md border p-2">
          <div className="min-w-0 wrap-anywhere">
            <p className="font-medium">
              {job.kind === "serial"
                ? t("workbench.replayTransmit.destination", {
                    device: job.deviceName,
                    session: job.target.sessionId ?? job.target.id,
                    epoch: job.target.sessionEpoch ?? "—",
                  })
                : job.deviceName}
            </p>
            <p className="select-text text-muted-foreground">{job.fileName}</p>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div
              className="min-w-0 flex-1 basis-48 wrap-anywhere"
              role="status"
              aria-live="polite"
            >
              {status && <p>{status}</p>}
              {!unconfirmed && result?.reopened && (
                <p>{t("workbench.firmware.returned")}</p>
              )}
              {!unconfirmed && dfu?.deviceRevalidated && (
                <p>{t("workbench.firmware.dfuReturned")}</p>
              )}
              {!unconfirmed &&
                dfu?.writeVerified &&
                !dfu.deviceRevalidated &&
                !task.running && (
                  <p>{t("workbench.firmware.dfuReturnFailed")}</p>
                )}
              {!unconfirmed && openOcdVerified && (
                <p>{t("workbench.firmware.openOcdReturned")}</p>
              )}
              {!unconfirmed &&
                openOcd?.writeCompleted &&
                !openOcdVerified &&
                !task.running && (
                  <p>
                    {t(
                      openOcd.writeVerified
                        ? "workbench.firmware.openOcdReturnFailed"
                        : "workbench.firmware.openOcdReadbackFailed",
                    )}
                  </p>
                )}
              {!unconfirmed && result?.recipe?.reopenErrorCode && (
                <p>{t("workbench.firmware.returnFailed")}</p>
              )}
              {firmwareFileError ? (
                <p>{firmwareFileError}</p>
              ) : (
                error &&
                operation?.state !== "cancelled" && (
                  <code className="block text-xs wrap-anywhere">{error}</code>
                )
              )}
              {job.cancelUnconfirmed &&
                operation?.state !== "cancel_requested" && (
                  <p className="text-destructive">
                    {t("workbench.firmware.cancelUnconfirmed")}
                  </p>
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
          {!task.running && operation && (
            <FirmwareReceipt
              key={operation.operationId}
              operation={operation}
              t={t}
            />
          )}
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
              initialSelection={
                selection?.kind === "openocd" ? selection : undefined
              }
            />
          ) : mode === "dfu" && ready ? (
            <UsbDfuForm
              key={JSON.stringify([generation, hostId])}
              {...{ t, generation, hostId, task }}
              initialSelection={
                selection?.kind === "dfu" ? selection : undefined
              }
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
              initialSelection={
                selection?.kind === "serial" ? selection : undefined
              }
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

function recipeKey(
  recipe: Pick<
    SerialToolRecipeSummary,
    "packageId" | "recipeId" | "archiveSha256"
  >,
) {
  return JSON.stringify([
    recipe.packageId,
    recipe.recipeId,
    recipe.archiveSha256,
  ]);
}

function recipeName({ packageId, recipeId }: SerialToolRecipeSummary) {
  return toolIdentity(packageId, recipeId);
}

type SerialFormProps = {
  t: Translate;
  generation: string;
  target: Target;
  deviceName: string;
  task: FirmwareTask;
};

function FirmwareForm({
  initialSelection,
  ...form
}: SerialFormProps & { initialSelection?: SerialFirmwareSelection }) {
  const { t, generation, target, deviceName } = form;
  const id = useId();
  const [refresh, setRefresh] = useState(0);
  const [list, setList] = useState<SerialToolRecipeList>();
  const [listError, setListError] = useState<string>();
  const [loading, setLoading] = useState(true);
  const [selection, setSelection] = useState<{ key?: string; offset?: number }>(
    () => ({
      key: initialSelection && recipeKey(initialSelection),
      offset: initialSelection?.offset,
    }),
  );
  const { hostId, id: sessionId, sessionEpoch } = target;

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
        if (ignore) return;
        const keys = value.recipes.map(recipeKey);
        setSelection((previous) => {
          const key = refreshedToolKey(previous.key, keys);
          return key === previous.key ? previous : { key };
        });
        setList(value);
        setLoading(false);
      })
      .catch((error: unknown) => {
        if (ignore) return;
        setListError(nativeErrorCode(error) ?? "INTERNAL");
        setLoading(false);
      });
    return () => {
      ignore = true;
    };
  }, [generation, hostId, refresh, sessionEpoch, sessionId]);

  const recipe = list?.recipes.find(
    (item) => recipeKey(item) === selection.key,
  );
  const refreshButton = (
    <Button
      type="button"
      variant="outline"
      size="sm"
      aria-busy={loading}
      aria-disabled={loading}
      onClick={() => {
        if (loading) return;
        setLoading(true);
        setListError(undefined);
        setRefresh((value) => value + 1);
      }}
    >
      {t(
        list?.recipes.length
          ? "workbench.firmware.refreshTools"
          : "workbench.firmware.refresh",
      )}
    </Button>
  );

  if (!list?.recipes.length && loading)
    return <p role="status">{t("workbench.firmware.loading")}</p>;
  if (!list?.recipes.length || listError === "UNSUPPORTED_CAPABILITY")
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
          {listError !== "UNSUPPORTED_CAPABILITY" && refreshButton}
        </div>
      </div>
    );

  const unavailable = loading || !!listError;
  const duplicates = duplicateToolLabels(list.recipes);
  return (
    <div className="grid min-w-0 gap-3">
      <div className="workbench-form-fields">
        <div className="workbench-form-row">
          <span className="text-muted-foreground">
            {t("workbench.firmware.device")}
          </span>
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
            <p className="wrap-anywhere">{deviceName}</p>
            {refreshButton}
          </div>
        </div>
        <div className="workbench-form-row">
          <label htmlFor={id}>{t("workbench.firmware.recipe")}</label>
          <Select
            disabled={unavailable}
            value={selection.key ?? ""}
            onValueChange={(key) => {
              if (key) setSelection({ key });
            }}
          >
            <SelectTrigger
              id={id}
              className="w-full"
              aria-describedby={!recipe ? id + "-unavailable" : undefined}
            >
              <SelectValue placeholder="—" />
            </SelectTrigger>
            <SelectContent>
              {list.recipes.map((item) => (
                <SelectItem key={recipeKey(item)} value={recipeKey(item)}>
                  {toolLabel(item)}
                  {duplicates.has(toolLabel(item)) && " · " + recipeName(item)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
      {unavailable && (
        <p role="status">
          {t(
            loading
              ? "workbench.firmware.loading"
              : "workbench.firmware.listFailed",
          )}
        </p>
      )}
      {!recipe ? (
        <p role="status" id={id + "-unavailable"}>
          {t("workbench.firmware.reselect")}
        </p>
      ) : (
        <fieldset disabled={unavailable} className="contents">
          <SerialRecipeReview
            key={recipeKey(recipe)}
            {...form}
            recipe={recipe}
            installRevision={list.installRevision}
            initialOffset={selection.offset}
          />
        </fieldset>
      )}
    </div>
  );
}

// Keep the picker, draft and confirmation scoped to a single signed recipe.
function SerialRecipeReview({
  t,
  generation,
  target,
  deviceName,
  task,
  recipe,
  installRevision,
  initialOffset,
}: SerialFormProps & {
  recipe: SerialToolRecipeSummary;
  installRevision: SerialToolRecipeList["installRevision"];
  initialOffset?: number;
}) {
  const [address, setAddress] = useState(
    formatFlashAddress(initialOffset ?? 0),
  );
  const filePicker = useFirmwareFile(generation, target.hostId);
  const { file } = filePicker;
  const range = file ? firmwareRange(recipe, address, file.length) : undefined;

  function submit() {
    if (!range || !file) return;
    void task.start({
      kind: "serial",
      target,
      deviceName,
      fileName: file.name,
      params: {
        packageId: recipe.packageId,
        archiveSha256: recipe.archiveSha256,
        expectedInstallRevision: installRevision,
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

  return (
    <FirmwareReview
      t={t}
      filePicker={filePicker}
      address={
        recipe.acceptsOffset
          ? {
              label: t("workbench.firmware.offset"),
              value: address,
              onChange: setAddress,
            }
          : undefined
      }
      range={range && { start: range.offset, end: range.end }}
      invalidRange={t("workbench.firmware.invalidRange", {
        size: String(recipe.sectorSize),
      })}
      description={t("workbench.firmware.warning")}
      destination={t("workbench.replayTransmit.destination", {
        device: deviceName,
        session: target.sessionId ?? target.id,
        epoch: target.sessionEpoch ?? "—",
      })}
      tool={`${recipe.toolId} ${recipe.toolVersion} · ${recipeName(recipe)}`}
      start={submit}
    />
  );
}
