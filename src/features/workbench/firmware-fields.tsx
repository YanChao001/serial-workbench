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
import type { Translate } from "@/i18n/translate";
import { nativeErrorCode } from "@/lib/native-error";
import { chooseFileResource, type SelectedFileResource } from "@/lib/tauri";

type FirmwareProfile = {
  probe: { packageId: string; probeId: string; toolId: string };
  displayName: string;
  toolVersion: string;
  source: string;
  licenses: string[];
};

function profileKey(profile: FirmwareProfile) {
  return JSON.stringify([profile.probe.packageId, profile.probe.probeId]);
}

export function FirmwareProfiles<Profile extends FirmwareProfile>({
  t,
  generation,
  hostId,
  load,
  unavailable,
  empty,
  children,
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
}) {
  const id = useId();
  const [revision, setRevision] = useState(0);
  const [profiles, setProfiles] = useState<
    { value: Profile[] } | { error: string }
  >();
  const [selected, setSelected] = useState("");
  const host: Target = { hostId, kind: "host", id: hostId };

  useEffect(() => {
    let expired = false;
    void load(generation, { hostId, kind: "host", id: hostId })
      .then(({ profiles }) => {
        if (!expired) setProfiles({ value: profiles });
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
  const current = list.find((item) => profileKey(item) === selected) ?? list[0];
  if (!current)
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
          <Select value={profileKey(current)} onValueChange={setSelected}>
            <SelectTrigger id={id} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {list.map((item) => (
                <SelectItem key={profileKey(item)} value={profileKey(item)}>
                  {item.displayName} {item.toolVersion}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {refresh}
      </div>
      <p className="wrap-anywhere text-xs text-muted-foreground">
        {current.probe.toolId} {current.toolVersion} · {current.source} ·{" "}
        {current.licenses.join(", ")}
      </p>
      {children(current, host)}
    </div>
  );
}

export function formatFlashAddress(value: number, digits = 1) {
  return "0x" + value.toString(16).toUpperCase().padStart(digits, "0");
}

export function readFlashAddress(value: string) {
  return /^(?:0[xX][0-9a-fA-F]{1,8}|[0-9]{1,10})$/.test(value)
    ? Number(value)
    : Number.NaN;
}

export function useFirmwareFile(generation: string, hostId: string) {
  const open = useRef(false);
  const picker = useRef(false);
  const [file, setFile] = useState<SelectedFileResource>();
  const [pickError, setPickError] = useState<string>();
  const [picking, setPicking] = useState(false);

  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);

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

  return { file, picking, pickError, pick };
}

export function FirmwareFilePicker({
  t,
  file,
  picking,
  pickError,
  pick,
}: ReturnType<typeof useFirmwareFile> & { t: Translate }) {
  return (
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
  );
}

export function FirmwareConfirmation({
  t,
  description,
  fileLabel,
  range,
  trigger,
  close,
  start,
}: {
  t: Translate;
  description: string;
  fileLabel: string;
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
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          cancelButton.current?.focus();
        }}
        onCloseAutoFocus={(event) => {
          if (trigger.current) {
            event.preventDefault();
            trigger.current.focus();
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>{t("workbench.firmware.review")}</DialogTitle>
          <DialogDescription className="wrap-anywhere">
            {description}
          </DialogDescription>
        </DialogHeader>
        <div className="grid min-w-0 gap-1 wrap-anywhere">
          <p>{fileLabel}</p>
          <p>
            <code>{range}</code>
          </p>
        </div>
        <DialogFooter>
          <DialogClose asChild>
            <Button ref={cancelButton} type="button" variant="outline">
              {t("workbench.cancel")}
            </Button>
          </DialogClose>
          <Button type="button" variant="destructive" onClick={start}>
            {t("workbench.firmware.start")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
