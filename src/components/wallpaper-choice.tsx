import { CompactLabel } from "@/components/compact-label";
import { useId } from "react";
import { useWallpaperMedia } from "@/hooks/use-wallpaper-media";
import type { MediaPort } from "@/lib/media";
import type { GalleryEntry } from "@/lib/client-gallery";
import { useI18n } from "@/providers/i18n";

export function WallpaperChoice({
  entry,
  label,
  media,
  active,
  shared,
  disabled,
  onApply,
}: {
  entry: GalleryEntry;
  label: string;
  media?: MediaPort;
  active: boolean;
  shared: ReturnType<typeof useWallpaperMedia> | null;
  disabled: boolean;
  onApply: () => void;
}) {
  const { t } = useI18n();
  const hint = useId();
  const own = useWallpaperMedia(media, shared ? undefined : entry.reference);
  const { resource, failed, retry, onError } = shared ?? own;
  const loading = !!media && !failed && !resource;
  return (
    <button
      type="button"
      data-surface="artwork"
      className="block w-full rounded-md text-left transition-shadow hover:ring-2 hover:ring-ring/60 aria-pressed:ring-2 aria-pressed:ring-primary aria-pressed:ring-inset focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed"
      aria-label={t(
        failed ? "settings.retryWallpaperPreview" : "settings.chooseWallpaper",
        { name: label },
      )}
      aria-pressed={failed ? undefined : active}
      aria-describedby={failed ? hint : undefined}
      aria-busy={loading || undefined}
      aria-disabled={loading || undefined}
      disabled={!media || disabled}
      onClick={() => {
        if (failed) retry();
        else if (resource) onApply();
      }}
    >
      {failed ? (
        <span className="flex aspect-video flex-col items-center justify-center gap-1 bg-muted p-2 text-center text-sm">
          <span id={hint} className="text-muted-foreground">
            {t(
              active
                ? "settings.currentWallpaperUnavailable"
                : "settings.previewUnavailable",
            )}
          </span>
          <span className="font-medium underline underline-offset-2">
            {t("common.retry")}
          </span>
        </span>
      ) : !resource ? (
        media ? (
          <span className="grid aspect-video place-items-center bg-muted text-xs text-muted-foreground">
            {t("common.loading")}
          </span>
        ) : null
      ) : resource.mime.startsWith("video/") ? (
        <video
          key={resource.url}
          src={resource.url}
          onError={onError}
          className="aspect-video w-full object-cover"
          muted
          preload="metadata"
          tabIndex={-1}
          aria-hidden="true"
        />
      ) : (
        <img
          key={resource.url}
          src={resource.url}
          onError={onError}
          alt=""
          draggable={false}
          className="aspect-video w-full object-cover"
        />
      )}
      <span title={label} className="block truncate px-2 py-1 text-sm">
        <CompactLabel name={label} />
      </span>
    </button>
  );
}
