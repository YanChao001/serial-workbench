import {
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  guardActionEnter,
  guardControlActivation,
} from "@/commands/guard-action-enter";
import { isInitialShortcutPress } from "@/commands/shortcuts";
import { GALLERY_MAX_COUNT, validGalleryName } from "@/lib/client-settings";
import { distinctLabels } from "@/lib/distinct-labels";
import { settingsErrorCode } from "@/lib/settings-sync";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useI18n } from "@/providers/i18n";
import { useSettings } from "@/providers/settings";
import type { MediaPort } from "@/lib/media";
import { ActiveWallpaperContext } from "@/hooks/use-wallpaper-media";
import { WallpaperChoice } from "./wallpaper-choice";
import {
  createClientGallery,
  sameGalleryReference,
  type GalleryEntry,
} from "@/lib/client-gallery";

type WallpaperImport = { entry: GalleryEntry; version: number };
type ImportResult = { port: MediaPort } & (
  { kind: "pick" | "kept" } | ({ kind: "save" } & WallpaperImport)
);

/** Gallery metadata stays in ClientState; applying a selection changes Host preferences. */
export function CustomBackgroundPicker() {
  const { settings, update, persistence, media } = useSettings();
  const { t } = useI18n();
  const id = useId();
  const [gallery] = useState(createClientGallery);
  const [entries, setEntries] = useState<GalleryEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [failed, setFailed] = useState<"conflict" | "error" | false>(false);
  const [retry, setRetry] = useState(0);
  const [action, setAction] = useState<{
    kind: "rename" | "remove";
    entry: GalleryEntry;
    label: string;
  }>();
  const renaming = action?.kind === "rename";
  const cancelButton = useRef<HTMLButtonElement>(null);
  const [name, setName] = useState("");
  const importButton = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const restoreIndex = useRef<number | null>(null);
  const request = useRef<AbortController | null>(null);
  const [pending, setPending] = useState<{ port: MediaPort | undefined }>();
  const [importResult, setImportResult] = useState<ImportResult>();
  const result = importResult?.port === media ? importResult : undefined;
  useLayoutEffect(() => () => request.current?.abort(), [media]);
  // 只跟踪背景选择本身。切换后再切回也不允许旧导入接管背景。
  const backgroundVersion = useRef(0);
  const { kind, value, id: backgroundId, reference, fit } = settings.background;
  useLayoutEffect(() => {
    backgroundVersion.current++;
  }, [
    kind,
    value,
    backgroundId,
    reference?.hostId,
    reference?.kind,
    reference?.id,
    reference?.revision,
    fit,
  ]);
  useEffect(() => {
    const controller = new AbortController();
    void gallery
      .read(controller.signal)
      .then((value) => {
        if (controller.signal.aborted) return;
        setEntries(value);
        setLoadFailed(false);
        setFailed(false);
      })
      .catch(() => {
        if (!controller.signal.aborted) setLoadFailed(true);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [gallery, retry]);
  const selected =
    settings.background.kind === "media" ? settings.background : null;
  const preview = useContext(ActiveWallpaperContext);
  const currentEntry = selected
    ? entries.find((entry) =>
        sameGalleryReference(selected.reference, entry.reference),
      )
    : undefined;
  const choices = distinctLabels(
    entries.map((entry) => ({ value: entry, label: entry.name })),
  );
  const busy = pending !== undefined && pending.port === media;
  const validName = validGalleryName(name);
  function closeAction() {
    setAction(undefined);
    setFailed(false);
  }
  function openAction(
    kind: "rename" | "remove",
    entry: GalleryEntry,
    label: string,
  ) {
    setFailed(false);
    setImportResult(undefined);
    setName(entry.name);
    setAction({ kind, entry, label });
  }
  const disabled = busy || loading || loadFailed;
  const full = !loading && !loadFailed && entries.length >= GALLERY_MAX_COUNT;
  async function perform(
    action: (signal: AbortSignal) => Promise<GalleryEntry[]>,
    complete?: () => void,
    onError?: (error: unknown) => void,
  ) {
    if (disabled || (request.current && !request.current.signal.aborted))
      return;
    const controller = new AbortController();
    request.current = controller;
    setPending({ port: media });
    setImportResult(undefined);
    setFailed(false);
    try {
      const value = await action(controller.signal);
      if (controller.signal.aborted) return;
      setEntries(value);
      complete?.();
    } catch (error) {
      if (controller.signal.aborted) return;
      if (onError) onError(error);
      else
        setFailed(
          settingsErrorCode(error) === "CONFLICT" ? "conflict" : "error",
        );
    } finally {
      if (!controller.signal.aborted) {
        setPending(undefined);
        request.current = null;
      }
    }
  }
  function apply(entry: GalleryEntry) {
    setImportResult(undefined);
    if (selected && sameGalleryReference(selected.reference, entry.reference))
      return;
    update({
      background: {
        kind: "media",
        reference: entry.reference,
        fit: selected?.fit ?? "cover",
      },
    });
  }
  function choose(retryImport?: WallpaperImport) {
    // 原生文件选取会授权新资源。图库已满时不打开选取器。
    if (!media || persistence === "loading" || disabled || full) return;
    const version = retryImport?.version ?? backgroundVersion.current;
    let entry = retryImport?.entry;
    void perform(
      async (signal) => {
        if (!entry) {
          const chosen = await media.choose(signal);
          signal.throwIfAborted();
          if (!chosen) return entries;
          const name = Array.from(
            chosen.name.replace(/\p{Cc}/gu, "").trim() || chosen.reference.id,
          )
            .slice(0, 120)
            .join("");
          entry = { reference: chosen.reference, name };
        }
        const value = await gallery.upsert(entry, signal);
        signal.throwIfAborted();
        if (backgroundVersion.current === version) apply(entry);
        else setImportResult({ port: media, kind: "kept" });
        return value;
      },
      undefined,
      (error) => {
        if (!entry) setImportResult({ port: media, kind: "pick" });
        else if (settingsErrorCode(error) === "GALLERY_FULL") reload();
        else setImportResult({ port: media, kind: "save", entry, version });
      },
    );
  }
  function reload() {
    setLoading(true);
    setRetry((value) => value + 1);
  }
  return (
    <section
      aria-label={t("settings.bgCustom")}
      className="space-y-3"
      onKeyDownCapture={guardControlActivation}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <h3 ref={heading} tabIndex={-1} className="text-sm font-medium">
            {t("settings.bgCustom")}
          </h3>
          {!loading && !loadFailed && (
            <span className="text-xs tabular-nums text-muted-foreground">
              {t("settings.libraryCount", {
                count: entries.length,
                max: GALLERY_MAX_COUNT,
              })}
            </span>
          )}
        </div>
        <Button
          ref={importButton}
          type="button"
          onClick={() => choose()}
          disabled={
            !media || loading || loadFailed || persistence === "loading"
          }
          aria-disabled={busy || full || undefined}
          aria-describedby={full ? `${id}-full` : undefined}
          size="sm"
        >
          {t("settings.importBackground")}
        </Button>
      </div>
      {!media ? (
        <p role="status" className="text-sm text-muted-foreground">
          {t("settings.mediaUnavailable")}
        </p>
      ) : null}
      {busy && !action ? (
        <p role="status" className="text-sm text-muted-foreground">
          {t("settings.wallpaperAdding")}
        </p>
      ) : result?.kind === "kept" ? (
        <p role="status" className="text-sm text-muted-foreground">
          {t("settings.wallpaperKept")}
        </p>
      ) : result?.kind === "pick" ? (
        <p role="alert" className="text-sm text-destructive">
          {t("settings.wallpaperPickError")}
        </p>
      ) : null}
      {full && (
        <p
          id={`${id}-full`}
          role="status"
          className="text-sm text-muted-foreground"
        >
          {t("settings.libraryFull")}
        </p>
      )}
      {loadFailed || result?.kind === "save" ? (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-2 text-sm text-destructive"
        >
          <span className="min-w-0 flex-1 basis-40 wrap-anywhere">
            {result?.kind === "save"
              ? t("settings.wallpaperSaveError", { name: result.entry.name })
              : t("settings.galleryLoadError")}
          </span>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              if (result?.kind === "save") {
                importButton.current?.focus();
                choose(result);
              } else reload();
            }}
            disabled={
              busy || loading || (!loadFailed && persistence === "loading")
            }
          >
            {t("common.retry")}
          </Button>
        </div>
      ) : null}
      {preview?.failed && !loading && !currentEntry && (
        <div
          role="status"
          className="flex flex-wrap items-center gap-2 text-sm"
        >
          <span>{t("settings.currentWallpaperUnavailable")}</span>
          <Button
            variant="outline"
            type="button"
            disabled={busy}
            onClick={() => {
              heading.current?.focus();
              preview.retry();
            }}
          >
            {t("common.retry")}
          </Button>
        </div>
      )}
      {loading ? (
        <p className="sr-only" aria-live="polite">
          {t("common.loading")}
        </p>
      ) : entries.length ? (
        <ul ref={list} className="wallpaper-grid">
          {choices.map(({ value: entry, label }) => (
            <li
              key={JSON.stringify([entry.reference.hostId, entry.reference.id])}
              className="min-w-0 overflow-hidden rounded-lg border bg-background"
            >
              <WallpaperChoice
                entry={entry}
                label={label}
                active={currentEntry === entry}
                shared={currentEntry === entry ? preview : null}
                media={media}
                disabled={disabled || persistence === "loading"}
                onApply={() => apply(entry)}
              />
              <div className="flex flex-wrap items-center justify-between gap-1 p-1">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  aria-label={t("settings.renameWallpaper", {
                    name: label,
                  })}
                  disabled={disabled}
                  onClick={() => openAction("rename", entry, label)}
                >
                  {t("settings.renameWallpaperAction")}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  aria-label={t("settings.deleteWallpaper", {
                    name: label,
                  })}
                  disabled={disabled}
                  onClick={() => openAction("remove", entry, label)}
                >
                  {t("settings.removeWallpaperAction")}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      ) : !loadFailed && !busy && !result && media ? (
        <p className="text-sm text-muted-foreground">
          {t("settings.libraryEmpty")}
        </p>
      ) : null}
      {selected ? (
        <fieldset className="flex flex-wrap gap-3">
          <legend className="mb-2 text-sm">
            {t("settings.backgroundFit")}
          </legend>
          {(["cover", "contain"] as const).map((fit) => (
            <label key={fit} className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                name={`${id}-fit`}
                checked={selected.fit === fit}
                onChange={() => update({ background: { ...selected, fit } })}
              />
              {t(
                fit === "cover"
                  ? "settings.backgroundCover"
                  : "settings.backgroundContain",
              )}
            </label>
          ))}
        </fieldset>
      ) : null}
      {action && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open && !busy) closeAction();
          }}
        >
          <DialogContent
            initialFocusRef={renaming ? undefined : cancelButton}
            onEscapeKeyDown={(event) => {
              if (!isInitialShortcutPress(event) || busy)
                event.preventDefault();
            }}
            onCloseAutoFocus={(event) => {
              const index = restoreIndex.current;
              if (index === null) return;
              restoreIndex.current = null;
              event.preventDefault();
              // 移除后落在相邻预览上，避免继续确认时指向另一个移除按钮。
              const cards = list.current?.children;
              if (index >= 0 && cards?.length) {
                const next =
                  cards[Math.min(index, cards.length - 1)]?.querySelector(
                    "button",
                  );
                if (next && !next.disabled) {
                  next.focus();
                  return;
                }
              }
              (importButton.current?.disabled
                ? heading.current
                : importButton.current
              )?.focus();
            }}
            showCloseButton={!busy}
          >
            <DialogHeader>
              <DialogTitle>
                {t(
                  renaming
                    ? "settings.renameWallpaperTitle"
                    : "settings.deleteWallpaperTitle",
                )}
              </DialogTitle>
              <DialogDescription className="wrap-anywhere">
                {renaming ? (
                  <>
                    {action.label !== action.entry.name && (
                      <bdi className="block font-medium text-foreground">
                        {action.label}
                      </bdi>
                    )}
                    {t("settings.renameWallpaperHint")}
                  </>
                ) : (
                  t("settings.deleteWallpaperDescription", {
                    name: action.label,
                  })
                )}
              </DialogDescription>
            </DialogHeader>
            <form
              className="min-w-0 space-y-3"
              onSubmit={(event) => {
                event.preventDefault();
                if (
                  busy ||
                  failed === "conflict" ||
                  (renaming && (!validName || name === action.entry.name))
                )
                  return;
                void perform(
                  (signal) =>
                    renaming
                      ? gallery.rename(action.entry, name, signal)
                      : gallery.remove(action.entry, signal),
                  () => {
                    if (!renaming)
                      restoreIndex.current = entries.indexOf(action.entry);
                    closeAction();
                  },
                );
              }}
            >
              {renaming && (
                <div className="space-y-1">
                  <Label htmlFor={`${id}-name`}>
                    {t("settings.wallpaperName")}
                  </Label>
                  <Input
                    id={`${id}-name`}
                    value={name}
                    onKeyDown={guardActionEnter}
                    onChange={(event) => setName(event.target.value)}
                    aria-invalid={!validName}
                    aria-describedby={validName ? undefined : `${id}-invalid`}
                    required
                    readOnly={busy}
                  />
                  {!validName && (
                    <p
                      id={`${id}-invalid`}
                      className="text-sm text-destructive"
                      role="alert"
                    >
                      {t("settings.wallpaperNameInvalid")}
                    </p>
                  )}
                </div>
              )}
              {failed && (
                <p role="alert" className="text-sm text-destructive">
                  {t(
                    failed === "conflict"
                      ? "settings.wallpaperChanged"
                      : "settings.libraryError",
                  )}
                </p>
              )}
              <DialogFooter>
                <Button
                  ref={cancelButton}
                  type="button"
                  variant="outline"
                  onClick={closeAction}
                  disabled={busy}
                >
                  {t("common.cancel")}
                </Button>
                {failed === "conflict" ? (
                  <Button
                    type="button"
                    onClick={() => {
                      restoreIndex.current = -1;
                      closeAction();
                      reload();
                    }}
                  >
                    {t("settings.reloadGallery")}
                  </Button>
                ) : (
                  <Button
                    type="submit"
                    variant={renaming ? "default" : "destructive"}
                    disabled={
                      busy ||
                      (renaming && (!validName || name === action.entry.name))
                    }
                  >
                    {t(renaming ? "common.save" : "settings.removeWallpaper")}
                  </Button>
                )}
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      )}
    </section>
  );
}
