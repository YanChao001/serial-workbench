import { FolderOpenIcon, PlusIcon } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { NodePackageSourceKey } from "@serial-workbench/contracts";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogCancel,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { LocalNodeIntent, SelectedFileResource } from "@/lib/tauri";
import type { HostContextValue } from "@/providers/host-context";
import { useI18n } from "@/providers/i18n";
import { formatByteSize } from "@/features/workbench/metric-format";
import { WorkbenchNotice } from "@/features/workbench/workbench-notice";
import { sourceIdentity, sourceLabel } from "./node-management";

type Failure = { message: string; eventKey?: string };
export type InstallReview = {
  fileName: string;
  signal: AbortSignal;
  close: () => void;
  fail: (failure: Failure) => void;
};

export function LocalPluginInstaller({
  sources,
  revision,
  blocked,
  installing,
  recovery,
  pickFile,
  submit,
}: Pick<HostContextValue, "pickFile"> & {
  sources: NodePackageSourceKey[];
  revision: string;
  blocked: boolean;
  installing: boolean;
  recovery: ReactNode;
  submit: (
    intent: Extract<LocalNodeIntent, { kind: "install" }>,
    review: InstallReview,
  ) => void;
}) {
  const { t } = useI18n();
  const id = useId();
  const browse = useRef<HTMLButtonElement>(null);
  const owner = useRef<AbortController | null>(null);
  const [open, setOpen] = useState(false);
  const [picking, setPicking] = useState(false);
  const [selection, setSelection] = useState<{
    file: SelectedFileResource;
    revision: string;
  }>();
  const file = selection?.file;
  const stale =
    selection !== undefined && selection.revision !== revision && !installing;
  const [choice, setChoice] = useState("local");
  const [error, setError] = useState<Failure>();
  const approved = sources.filter((key) => key.approved);
  const selected = approved.find((key) => sourceIdentity(key) === choice);
  const unavailable = choice !== "local" && !selected;
  const locked = picking || blocked;

  // 关闭只结束本次选取与弹窗反馈。已提交的安装由页面继续等待。
  function close() {
    owner.current?.abort();
    owner.current = null;
    setOpen(false);
    setPicking(false);
    setChoice("local");
    setSelection(undefined);
    setError(undefined);
  }
  useEffect(() => {
    if (owner.current?.signal.aborted) close();
    return () => owner.current?.abort();
  }, []);

  async function choose() {
    const signal = owner.current?.signal;
    if (!signal || signal.aborted || locked) return;
    setPicking(true);
    setError(undefined);
    try {
      const next = await pickFile("source", signal);
      if (next && !signal.aborted) setSelection({ file: next, revision });
    } catch {
      if (!signal.aborted) setError({ message: t("plugins.pickError") });
    } finally {
      if (!signal.aborted) setPicking(false);
    }
  }

  function install() {
    const signal = owner.current?.signal;
    if (!signal || signal.aborted || locked || !file || stale || unavailable)
      return;
    setError(undefined);
    submit(
      {
        kind: "install",
        expectedRevision: revision,
        params: {
          archiveRef: file.reference,
          source: selected
            ? {
                kind: "trusted",
                source: selected.source,
                keyId: selected.keyId,
              }
            : { kind: "local" },
        },
      },
      {
        fileName: file.name,
        signal,
        close,
        fail: (failure) => {
          setError(failure);
          setSelection(undefined);
          browse.current?.focus();
        },
      },
    );
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (!value) return close();
        if (blocked) return;
        owner.current = new AbortController();
        setOpen(true);
      }}
    >
      <DialogTrigger asChild>
        <Button aria-disabled={blocked}>
          <PlusIcon aria-hidden="true" />
          {t(installing ? "plugins.installing" : "plugins.install")}
        </Button>
      </DialogTrigger>
      <DialogContent
        className="grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden sm:max-w-md"
        initialFocusRef={browse}
      >
        <DialogHeader className="max-h-[32dvh] overflow-y-auto">
          <DialogTitle>{t("plugins.install")}</DialogTitle>
          <DialogDescription>
            {t("plugins.installDescription")}
          </DialogDescription>
        </DialogHeader>
        <div className="app-scroll-dialog-body space-y-3 px-0.5 py-0.5">
          {recovery}
          <div className="grid min-w-0 gap-1.5">
            <Label htmlFor={id}>{t("plugins.installSource")}</Label>
            <Select
              value={unavailable ? "" : choice}
              onValueChange={setChoice}
              disabled={locked || (!approved.length && !unavailable)}
            >
              <SelectTrigger id={id} className="w-full">
                <SelectValue placeholder={t("plugins.installSource")} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="local">{t("plugins.localFile")}</SelectItem>
                {approved.map((key) => (
                  <SelectItem
                    key={sourceIdentity(key)}
                    value={sourceIdentity(key)}
                  >
                    {sourceLabel(key, approved)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {unavailable && (
              <p role="alert" className="text-sm text-destructive">
                {t("plugins.sourceUnavailable")}
              </p>
            )}
          </div>
          <div className="flex min-w-0 flex-wrap items-start gap-2">
            <Button
              ref={browse}
              variant="outline"
              onClick={() => void choose()}
              aria-disabled={locked}
              aria-busy={picking}
            >
              <FolderOpenIcon aria-hidden="true" />
              {t(
                picking
                  ? "plugins.picking"
                  : file
                    ? "plugins.repick"
                    : "plugins.chooseFile",
              )}
            </Button>
            <div
              className="min-w-0 flex-1 basis-40 wrap-anywhere"
              role="status"
            >
              {file && (
                <>
                  <bdi className="block font-medium">{file.name}</bdi>
                  <span className="text-xs text-muted-foreground">
                    {formatByteSize(file.length)}
                  </span>
                </>
              )}
            </div>
          </div>
          {stale && (
            <p role="alert" className="text-sm text-destructive">
              {t("plugins.installListChanged")}
            </p>
          )}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error.eventKey && (
                <WorkbenchNotice
                  inline
                  eventKey={error.eventKey}
                  noticeKey={error.eventKey}
                  log={{
                    level: "error",
                    module: "application",
                    message: error.message,
                  }}
                >
                  {error.message}
                </WorkbenchNotice>
              )}
              {error.message}
            </p>
          )}
        </div>
        <DialogFooter className="flex-row flex-wrap justify-end">
          <DialogCancel>
            {t(installing ? "common.close" : "common.cancel")}
          </DialogCancel>
          <Button
            disabled={!installing && (!file || locked || stale || unavailable)}
            aria-disabled={installing || undefined}
            aria-busy={installing}
            onClick={install}
          >
            {t(installing ? "plugins.installing" : "plugins.install")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
