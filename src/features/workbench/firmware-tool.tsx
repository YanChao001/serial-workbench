import { useEffect, useId, useRef, useState } from "react";
import { Link } from "react-router-dom";
import type {
  SerialToolRecipeList,
  SerialToolRecipeSummary,
  Target,
} from "@serial-workbench/contracts";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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
  chooseFileResource,
  hostFirmwareRecipes,
  type SelectedFileResource,
} from "@/lib/tauri";
import type { FirmwareTask } from "./use-firmware-task";

function hex(value: number) {
  return "0x" + value.toString(16).toUpperCase();
}

export function firmwareRange(
  recipe: SerialToolRecipeSummary,
  address: string,
  bytes: string,
) {
  const offset =
    recipe.acceptsOffset &&
    /^(?:0[xX][0-9a-fA-F]{1,8}|[0-9]{1,10})$/.test(address)
      ? Number(address)
      : recipe.acceptsOffset
        ? Number.NaN
        : 0;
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
  target,
  deviceName,
  eligible,
  task,
}: {
  t: Translate;
  generation: string;
  target: Target | undefined;
  deviceName: string;
  eligible: boolean;
  task: FirmwareTask;
}) {
  const job = task.job;
  const operation = job?.operation;
  const result =
    operation?.result?.kind === "tool_handoff"
      ? operation.result.value
      : undefined;
  const error = job?.error ?? operation?.error?.code;
  const status = task.running
    ? job?.cancelPending || operation?.state === "cancel_requested"
      ? t("workbench.firmware.cancelPending")
      : operation?.progress?.unit === "percent"
        ? t("workbench.firmware.progress", {
            percent: operation.progress.completed,
          })
        : t("workbench.firmware.preparing")
    : operation?.state === "cancelled"
      ? t("workbench.firmware.cancelled")
      : result?.ownershipUnconfirmed
        ? t("workbench.firmware.unknown")
        : result?.recipe?.writeVerified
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
        </div>
      )}
      {!task.running &&
        (target && eligible ? (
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
        ))}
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
  const cancelButton = useRef<HTMLButtonElement>(null);
  const reviewButton = useRef<HTMLButtonElement>(null);
  const open = useRef(false);
  const picker = useRef(false);
  const [refresh, setRefresh] = useState(0);
  const [list, setList] = useState<SerialToolRecipeList>();
  const [listError, setListError] = useState<string>();
  const [pickError, setPickError] = useState<string>();
  const [picking, setPicking] = useState(false);
  const [recipeId, setRecipeId] = useState("");
  const [address, setAddress] = useState("0x0");
  const [file, setFile] = useState<SelectedFileResource>();
  const [confirming, setConfirming] = useState(false);
  const { hostId, id: sessionId, sessionEpoch } = target;

  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);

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
    ? "[" + hex(range.offset) + ", " + hex(range.end) + ")"
    : "—";

  async function pick() {
    if (picker.current) return;
    picker.current = true;
    setPicking(true);
    setPickError(undefined);
    try {
      const selected = await chooseFileResource("source", generation);
      if (open.current && selected && selected.reference.hostId === hostId)
        setFile(selected);
    } catch (error: unknown) {
      if (open.current) setPickError(nativeErrorCode(error) ?? "INTERNAL");
    } finally {
      picker.current = false;
      if (open.current) setPicking(false);
    }
  }

  function submit() {
    if (!list || !recipe || !range || !file) return;
    setConfirming(false);
    void task.start({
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
      <div className="grid min-w-0 items-end gap-2 @sm:grid-cols-2">
        <div className="min-w-0">
          <span className="text-muted-foreground">
            {t("workbench.firmware.device")}
          </span>
          <p className="wrap-anywhere">{deviceName}</p>
        </div>
        <div className="grid min-w-0 gap-1">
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
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={picking}
          onClick={() => void pick()}
        >
          {t("workbench.firmware.file")}
        </Button>
        {file && <span className="min-w-0 wrap-anywhere">{file.name}</span>}
        {pickError && (
          <p role="alert">
            {t("workbench.firmware.fileFailed")} <code>{pickError}</code>
          </p>
        )}
      </div>
      <div className="grid min-w-0 items-end gap-2 @sm:grid-cols-2">
        {recipe.acceptsOffset && (
          <div className="grid gap-1">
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
        <div>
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
        <Dialog
          open
          onOpenChange={(value) => {
            if (!value) setConfirming(false);
          }}
        >
          <DialogContent
            showCloseButton={false}
            onOpenAutoFocus={(event) => {
              event.preventDefault();
              cancelButton.current?.focus();
            }}
            onCloseAutoFocus={(event) => {
              if (reviewButton.current) {
                event.preventDefault();
                reviewButton.current.focus();
              }
            }}
          >
            <DialogHeader>
              <DialogTitle>{t("workbench.firmware.review")}</DialogTitle>
              <DialogDescription>
                {t("workbench.firmware.warning", { device: deviceName })}
              </DialogDescription>
            </DialogHeader>
            <p className="min-w-0 wrap-anywhere">
              {file.name} <code>{rangeLabel}</code>
            </p>
            <DialogFooter>
              <DialogClose asChild>
                <Button ref={cancelButton} type="button" variant="outline">
                  {t("workbench.cancel")}
                </Button>
              </DialogClose>
              <Button type="button" variant="destructive" onClick={submit}>
                {t("workbench.firmware.start")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
