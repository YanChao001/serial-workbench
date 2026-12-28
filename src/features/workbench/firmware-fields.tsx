import {
  useCallback,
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
import { useHost } from "@/providers/host-context";
import type { Translate } from "@/i18n/translate";
import { nativeErrorCode } from "@/lib/native-error";
import { chooseFileResource, type SelectedFileResource } from "@/lib/tauri";
import { WorkbenchWait } from "./workbench-wait";
import { useBeforeWorkbenchLeave } from "./workbench-dialog-exit";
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

export function FirmwareToolSelect({
  id,
  t,
  value,
  options,
  disabled,
  onSelect,
}: {
  id: string;
  t: Translate;
  value: string | undefined;
  options: readonly { value: string; label: string; detail?: string }[];
  disabled?: boolean;
  onSelect: (key: string) => void;
}) {
  const fullLabel = (option: (typeof options)[number]) =>
    option.detail ? `${option.label} · ${option.detail}` : option.label;
  const current = options.find((item) => item.value === value);
  return (
    <>
      <label htmlFor={id}>{t("workbench.firmware.recipe")}</label>
      <Select
        disabled={disabled}
        value={current?.value ?? ""}
        onValueChange={(key) => {
          if (key) onSelect(key);
        }}
      >
        <SelectTrigger
          id={id}
          title={current && fullLabel(current)}
          className="w-full"
          aria-describedby={
            !current
              ? id + "-unavailable"
              : current.detail
                ? id + "-identity"
                : undefined
          }
        >
          <SelectValue placeholder="—">{current?.label}</SelectValue>
        </SelectTrigger>
        <SelectContent className="max-w-(--radix-select-content-available-width)">
          {options.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {fullLabel(item)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {current?.detail && (
        <p
          className="workbench-form-hint min-w-0 select-text text-xs text-muted-foreground wrap-anywhere"
          id={id + "-identity"}
        >
          {current.detail}
        </p>
      )}
    </>
  );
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

  const loading = !profiles;
  const list = profiles && "value" in profiles ? profiles.value : [];
  const error = profiles && "error" in profiles ? profiles.error : undefined;
  const unsupported =
    !!error &&
    ["UNSUPPORTED_CAPABILITY", "UNKNOWN_ACTION", "ACTION_NOT_FOUND"].includes(
      error,
    );
  const current = list.find((item) => profileKey(item.probe) === selected);
  const duplicates = duplicateToolLabels(list);
  const options = list.map((item) => ({
    value: profileKey(item.probe),
    label: toolLabel(item),
    detail: duplicates.has(toolLabel(item))
      ? toolIdentity(item.probe.packageId, item.probe.probeId)
      : undefined,
  }));
  const message = loading
    ? t("workbench.firmware.loading")
    : unsupported
      ? unavailable
      : error
        ? t("workbench.firmware.listFailed")
        : empty;
  return (
    <div className="grid min-w-0 gap-3">
      <div className="grid min-w-0 items-end gap-2 @sm:grid-cols-[minmax(0,1fr)_8.5rem]">
        <div className="grid min-w-0 grid-cols-1 gap-1">
          {options.length ? (
            <FirmwareToolSelect
              id={id}
              t={t}
              options={options}
              value={selected}
              onSelect={setSelected}
            />
          ) : (
            <p role="status">{message}</p>
          )}
        </div>
        {!unsupported && (
          <Button
            type="button"
            variant="outline"
            aria-busy={loading}
            aria-disabled={loading}
            onClick={() => {
              if (!loading) reload();
            }}
            className="justify-self-start @sm:justify-self-stretch"
          >
            {t("workbench.firmware.refresh")}
          </Button>
        )}
      </div>
      {!loading && !error && !list.length && (
        <Button
          asChild
          variant="outline"
          size="sm"
          className="justify-self-start"
        >
          <Link to="/plugins">{t("workbench.firmware.plugins")}</Link>
        </Button>
      )}
      {current
        ? children(current, host)
        : list.length > 0 && (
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
  const { fileMetadata } = useHost();
  const picker = useRef<AbortController | undefined>(undefined);
  const [file, setFile] = useState<
    SelectedFileResource & { fingerprint: string }
  >();
  const [pickError, setPickError] = useState<string>();
  const [phase, setPhase] = useState<"waiting" | "stopped">();
  const stopWaiting = useCallback(() => {
    if (!picker.current) return;
    picker.current.abort();
    picker.current = undefined;
    setPhase("stopped");
  }, []);
  useBeforeWorkbenchLeave(stopWaiting);

  useEffect(
    () => () => {
      picker.current?.abort();
      picker.current = undefined;
    },
    [],
  );

  function reset() {
    if (picker.current) stopWaiting();
    else setPhase(undefined);
    setFile(undefined);
    setPickError(undefined);
  }

  async function pick() {
    if (picker.current) return;
    // 原生窗口和后续文件登记都可能晚于下一次选取。只由本次请求回填和解锁。
    const owner = new AbortController();
    picker.current = owner;
    setPhase("waiting");
    setPickError(undefined);
    try {
      const selected = await chooseFileResource("source", generation);
      if (picker.current !== owner || !selected) return;
      if (selected.reference.hostId !== hostId) throw { code: "HOST_MISMATCH" };
      // 使用宿主登记的文件摘要，确认时不读回镜像，也不把工具包摘要当作固件摘要。
      const metadata = await fileMetadata(selected.reference, owner.signal);
      if (picker.current !== owner) return;
      if (
        metadata.purpose !== "read_file" ||
        metadata.length !== selected.length
      )
        throw { code: "SOURCE_CHANGED" };
      setFile({ ...selected, fingerprint: metadata.fingerprint });
    } catch (error: unknown) {
      const code = nativeErrorCode(error);
      if (picker.current !== owner || code === "USER_CANCELLED") return;
      setFile(undefined);
      setPickError(code ?? "INTERNAL");
    } finally {
      if (picker.current === owner) {
        picker.current = undefined;
        setPhase(undefined);
      }
    }
  }

  return {
    file,
    picking: phase === "waiting",
    stopped: phase === "stopped",
    stopWaiting,
    pickError,
    pick,
    reset,
  };
}

function fileSelectionError(t: Translate, code: string) {
  switch (code) {
    case "SOURCE_CHANGED":
      return t("workbench.firmware.fileChanged");
    case "HOST_MISMATCH":
      return t("workbench.firmware.fileHostMismatch");
    case "PERMISSION_DENIED":
      return t("workbench.firmware.filePermission");
    case "ACCESS_DENIED":
      return t("workbench.firmware.fileAccess");
    default:
      return t("workbench.firmware.fileFailed");
  }
}

export function FirmwareFilePicker({
  t,
  file,
  picking,
  stopped,
  stopWaiting,
  pickError,
  pick,
}: ReturnType<typeof useFirmwareFile> & { t: Translate }) {
  const choose = useRef<HTMLButtonElement>(null);
  const statusId = useId();
  return (
    <div className="workbench-form-fields">
      <WorkbenchFileField
        label={t("workbench.firmware.fileLabel")}
        actionLabel={t("workbench.firmware.file")}
        filename={file?.name}
        buttonRef={choose}
        ariaDisabled={picking}
        onChoose={() => void pick()}
      />
      {picking && (
        <WorkbenchWait
          stopLabel={t("workbench.stopWaiting")}
          id={statusId}
          trigger={choose}
          message={t("workbench.firmware.filePicking")}
          onStop={stopWaiting}
        />
      )}
      {stopped && (
        <p
          className="col-span-full min-w-0 wrap-anywhere whitespace-break-spaces"
          role="status"
        >
          {file
            ? t("workbench.firmware.fileKept", { name: file.name })
            : t("workbench.fileWaitStopped")}
        </p>
      )}
      {pickError && (
        <p role="alert" className="wrap-anywhere">
          {fileSelectionError(t, pickError)} <code>{pickError}</code>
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
  fingerprint,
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
  fingerprint: string;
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
            <details className="text-xs">
              <summary className="cursor-pointer text-muted-foreground">
                {t("workbench.firmware.checkFile")}
              </summary>
              <span>{t("workbench.firmware.imageDigest")}</span>
              <code className="block max-w-[32ch] select-all break-all">
                {fingerprint}
              </code>
            </details>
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
