import {
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { Link } from "react-router-dom";
import type { Target } from "@serial-workbench/contracts";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { guardControlActivation } from "@/commands/guard-action-enter";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogCancel,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { Translate } from "@/i18n/translate";
import { nativeErrorCode } from "@/lib/native-error";
import { chooseFileResource, type SelectedFileResource } from "@/lib/tauri";
import { WorkbenchFileField } from "./workbench-file-field";
import {
  duplicateToolLabels,
  profileKey,
  refreshedToolKey,
  toolIdentity,
  toolLabel,
  type FirmwareProfileSelection,
} from "./firmware-selection";

type FirmwareProfile = {
  probe: FirmwareProfileSelection;
  displayName: string;
  toolVersion: string;
};

export function profileLabel(profile: FirmwareProfile) {
  const { packageId, probeId } = profile.probe;
  return toolLabel(profile) + " · " + toolIdentity(packageId, probeId);
}

export function FirmwareProfiles<Profile extends FirmwareProfile>({
  t,
  generation,
  hostId,
  load,
  unavailable,
  empty,
  children,
  initialSelection,
}: {
  t: Translate;
  generation: string;
  hostId: string;
  load: (
    generation: string,
    target: Target,
  ) => Promise<{ profiles: Profile[] }>;
  unavailable: string;
  empty: string;
  children: (profile: Profile, host: Target) => ReactNode;
  initialSelection?: FirmwareProfileSelection;
}) {
  const id = useId();
  const [revision, setRevision] = useState(0);
  const [profiles, setProfiles] = useState<
    { value: Profile[] } | { error: string }
  >();
  const [selected, setSelected] = useState(
    initialSelection ? profileKey(initialSelection) : undefined,
  );
  const host: Target = { hostId, kind: "host", id: hostId };

  useEffect(() => {
    let expired = false;
    void load(generation, { hostId, kind: "host", id: hostId })
      .then(({ profiles }) => {
        if (expired) return;
        setSelected((previous) =>
          refreshedToolKey(
            previous,
            profiles.map(({ probe }) => profileKey(probe)),
          ),
        );
        setProfiles({ value: profiles });
      })
      .catch((error: unknown) => {
        if (!expired)
          setProfiles({ error: nativeErrorCode(error) ?? "INTERNAL" });
      });
    return () => {
      expired = true;
    };
  }, [generation, hostId, load, revision]);

  function reload() {
    setProfiles(undefined);
    setRevision((value) => value + 1);
  }

  if (!profiles) return <p role="status">{t("workbench.firmware.loading")}</p>;
  const refresh = (
    <Button
      type="button"
      variant="outline"
      onClick={reload}
      className="justify-self-start @sm:justify-self-stretch"
    >
      {t("workbench.firmware.refresh")}
    </Button>
  );
  if ("error" in profiles) {
    const unsupported = [
      "UNSUPPORTED_CAPABILITY",
      "UNKNOWN_ACTION",
      "ACTION_NOT_FOUND",
    ].includes(profiles.error);
    return (
      <div className="grid justify-items-start gap-2">
        <p role="status">
          {unsupported ? unavailable : t("workbench.firmware.listFailed")}
        </p>
        {!unsupported && refresh}
      </div>
    );
  }

  const list = profiles.value;
  const current = list.find((item) => profileKey(item.probe) === selected);
  const duplicates = duplicateToolLabels(list);
  if (!list.length)
    return (
      <div className="grid gap-2">
        <p role="status">{empty}</p>
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline" size="sm">
            <Link to="/plugins">{t("workbench.firmware.plugins")}</Link>
          </Button>
          {refresh}
        </div>
      </div>
    );

  return (
    <div className="grid min-w-0 gap-3">
      <div className="grid min-w-0 items-end gap-2 @sm:grid-cols-[minmax(0,1fr)_8.5rem]">
        <div className="grid min-w-0 gap-1">
          <label htmlFor={id}>{t("workbench.firmware.recipe")}</label>
          <Select
            value={selected ?? ""}
            onValueChange={(key) => {
              if (key) setSelected(key);
            }}
          >
            <SelectTrigger
              id={id}
              className="w-full"
              aria-describedby={!current ? id + "-unavailable" : undefined}
            >
              <SelectValue placeholder="—" />
            </SelectTrigger>
            <SelectContent>
              {list.map((item) => (
                <SelectItem
                  key={profileKey(item.probe)}
                  value={profileKey(item.probe)}
                >
                  {duplicates.has(toolLabel(item))
                    ? profileLabel(item)
                    : toolLabel(item)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {refresh}
      </div>
      {current ? (
        children(current, host)
      ) : (
        <p role="status" id={id + "-unavailable"}>
          {t("workbench.firmware.reselect")}
        </p>
      )}
    </div>
  );
}

export function formatFlashAddress(value: number, digits = 1) {
  return "0x" + value.toString(16).toUpperCase().padStart(digits, "0");
}

export function formatFlashRange(start: number, end: number, digits?: number) {
  return (
    "[" +
    formatFlashAddress(start, digits) +
    ", " +
    formatFlashAddress(end, digits) +
    ")"
  );
}

export function readFlashAddress(value: string) {
  return /^(?:0[xX][0-9a-fA-F]{1,8}|[0-9]{1,10})$/.test(value)
    ? Number(value)
    : Number.NaN;
}

export function useFirmwareFile(generation: string, hostId: string) {
  const picker = useRef<"open" | "discard" | undefined>(undefined);
  const [file, setFile] = useState<SelectedFileResource>();
  const [pickError, setPickError] = useState<string>();
  const [picking, setPicking] = useState(false);

  useEffect(
    () => () => {
      picker.current = undefined;
    },
    [],
  );

  function reset() {
    // A native picker can outlive its target. Keep it exclusive until it settles.
    if (picker.current) picker.current = "discard";
    setFile(undefined);
    setPickError(undefined);
  }

  async function pick() {
    if (picker.current) return;
    picker.current = "open";
    setPicking(true);
    setPickError(undefined);
    try {
      const selected = await chooseFileResource("source", generation);
      if (picker.current !== "open" || !selected) return;
      if (selected.reference.hostId !== hostId) throw { code: "HOST_MISMATCH" };
      setFile(selected);
    } catch (error: unknown) {
      const code = nativeErrorCode(error);
      if (picker.current !== "open" || code === "USER_CANCELLED") return;
      setFile(undefined);
      setPickError(code ?? "INTERNAL");
    } finally {
      if (picker.current) setPicking(false);
      picker.current = undefined;
    }
  }

  return { file, picking, pickError, pick, reset };
}

export function FirmwareFilePicker({
  t,
  file,
  picking,
  pickError,
  pick,
}: ReturnType<typeof useFirmwareFile> & { t: Translate }) {
  return (
    <div className="workbench-form-fields">
      <WorkbenchFileField
        label={t("workbench.firmware.fileLabel")}
        actionLabel={t("workbench.firmware.file")}
        filename={file?.name}
        disabled={picking}
        onChoose={() => void pick()}
      />
      {pickError && (
        <p role="alert">
          {t("workbench.firmware.fileFailed")} <code>{pickError}</code>
        </p>
      )}
    </div>
  );
}

export function FirmwareConfirmation({
  t,
  description,
  tool,
  destination,
  fileName,
  fileBytes,
  eraseBytes,
  range,
  trigger,
  close,
  start,
}: {
  t: Translate;
  description: string;
  tool?: string;
  destination?: string;
  fileName: string;
  fileBytes: string;
  eraseBytes: number;
  range: string;
  trigger: RefObject<HTMLButtonElement | null>;
  close: () => void;
  start: () => void;
}) {
  const cancelButton = useRef<HTMLButtonElement>(null);
  return (
    <Dialog
      open
      onOpenChange={(value) => {
        if (!value) close();
      }}
    >
      <DialogContent
        showCloseButton={false}
        initialFocusRef={cancelButton}
        className="sm:max-w-lg"
        onKeyDownCapture={guardControlActivation}
        returnFocusRef={trigger}
      >
        <DialogHeader>
          <DialogTitle>{t("workbench.firmware.review")}</DialogTitle>
          <DialogDescription className="wrap-anywhere">
            {destination && (
              <span className="block font-medium text-foreground">
                {destination}
              </span>
            )}
            {description}
          </DialogDescription>
        </DialogHeader>
        <dl className="grid min-w-0 grid-cols-[fit-content(34%)_minmax(0,1fr)] items-baseline gap-x-3 gap-y-1 border-t pt-2 wrap-anywhere [&>dt]:text-muted-foreground [&>dd]:select-text">
          {tool && (
            <>
              <dt>{t("workbench.firmware.tool")}</dt>
              <dd>{tool}</dd>
            </>
          )}
          <dt>{t("workbench.firmware.fileLabel")}</dt>
          <dd>
            <p>{fileName}</p>
          </dd>
          <dt>{t("workbench.tools.fileSize")}</dt>
          <dd className="tabular-nums">
            {t("workbench.firmware.byteCount", { bytes: fileBytes })}
          </dd>
          <dt>{t("workbench.firmware.range")}</dt>
          <dd className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <code className="min-w-0">{range}</code>
            <span className="font-medium tabular-nums">
              {t("workbench.firmware.byteCount", { bytes: String(eraseBytes) })}
            </span>
          </dd>
        </dl>
        <DialogFooter>
          <DialogCancel ref={cancelButton}>
            {t("workbench.cancel")}
          </DialogCancel>
          <Button type="button" variant="destructive" onClick={start}>
            {t("workbench.firmware.start")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
