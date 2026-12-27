import {
  createContext,
  memo,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  type ReactNode,
} from "react";
import type { BackgroundFit } from "@serial-workbench/contracts";
import {
  ActiveWallpaperContext,
  useWallpaperMedia,
} from "@/hooks/use-wallpaper-media";
import { useSettings } from "@/providers/settings";
import { WallpaperPreviewContext } from "@/providers/settings-context";
import { PatternArtwork } from "@/components/skin-artwork";
import { VideoBackground } from "@/components/video-background";
import { getBundledWallpaper } from "@/lib/bundled-wallpapers";
export { PatternArtwork } from "@/components/skin-artwork";

type ImageArtwork = { url: string; fit: BackgroundFit; bundled: boolean };

function BackgroundImage({
  artwork,
  source = false,
  onError,
}: {
  artwork: ImageArtwork;
  source?: boolean;
  onError?: () => void;
}) {
  return (
    <img
      className="custom-background-image"
      data-custom-background={source && !artwork.bundled ? true : undefined}
      data-bundled-wallpaper={source && artwork.bundled ? true : undefined}
      src={artwork.url}
      onError={onError}
      alt=""
      aria-hidden="true"
      draggable={false}
      style={{ objectFit: artwork.fit }}
    />
  );
}

const ReadingArtworkContext = createContext<ReactNode>(null);

/** The receive pane reuses the static scene without filtering the live window behind it. */
export const WindowReadingFrost = memo(function WindowReadingFrost() {
  const artwork = useContext(ReadingArtworkContext);
  if (!artwork) return null;
  return (
    <div className="window-reading-frost" aria-hidden="true">
      <div className="window-reading-frost-scene">{artwork}</div>
    </div>
  );
});

/** Decorative resources never participate in focus, drag or the reading surface. */
export function WindowBackground({ children }: { children?: ReactNode }) {
  const { settings, media } = useSettings();
  const background = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const layer = background.current;
    if (!layer) return;
    // Older engines anchor fixed descendants to an inline-size container.
    const container = layer.ownerDocument.createElement("div");
    const fixed = layer.ownerDocument.createElement("div");
    container.style.cssText =
      "position:absolute;left:1px;container-type:inline-size;visibility:hidden";
    fixed.style.cssText = "position:fixed;left:0";
    container.append(fixed);
    layer.before(container);
    layer.toggleAttribute(
      "data-viewport-frost",
      fixed.getBoundingClientRect().left !==
        container.getBoundingClientRect().left,
    );
    container.remove();
  }, []);
  const selection = settings.background;
  const preview = useWallpaperMedia(media, selection.reference);
  const resource = preview.resource;
  const bundled =
    selection.kind === "bundled"
      ? getBundledWallpaper(selection.id)
      : undefined;
  const pattern = selection.kind === "preset" ? selection.value : undefined;
  const video = resource?.mime.startsWith("video/") ? resource : undefined;
  const imageUrl = bundled?.url ?? (video ? undefined : resource?.url);
  const fit = selection.kind === "media" ? selection.fit : "cover";
  const image = useMemo<ImageArtwork | undefined>(
    () =>
      imageUrl
        ? { url: imageUrl, fit, bundled: bundled !== undefined }
        : undefined,
    [imageUrl, fit, bundled],
  );
  const artwork = useMemo(() => {
    if (pattern && pattern !== "plain")
      return <PatternArtwork kind={pattern} />;
    if (image) return <BackgroundImage artwork={image} />;
    return null;
  }, [image, pattern]);
  const { intensity } = useContext(WallpaperPreviewContext);
  const enabled = (intensity ?? settings.backgroundIntensity) > 0;
  return (
    <ActiveWallpaperContext.Provider
      value={selection.kind === "media" ? preview : null}
    >
      <ReadingArtworkContext.Provider value={enabled ? artwork : null}>
        <div
          ref={background}
          className="window-background"
          data-window-background
          aria-hidden="true"
        >
          {pattern ? (
            <PatternArtwork kind={pattern} />
          ) : image ? (
            <BackgroundImage
              key={image.url}
              artwork={image}
              source
              onError={preview.onError}
            />
          ) : video ? (
            <VideoBackground
              key={video.url}
              resource={video}
              onError={preview.onError}
              fit={fit}
              enabled={enabled}
            />
          ) : null}
          <div className="window-reading-surface" data-window-reading-surface />
        </div>
        {children}
      </ReadingArtworkContext.Provider>
    </ActiveWallpaperContext.Provider>
  );
}
