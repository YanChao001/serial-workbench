import {
  createContext,
  memo,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type {
  BackgroundFit,
  BackgroundSelection,
} from "@serial-workbench/contracts";
import type { MediaPort, ResolvedMedia } from "@/lib/media";
import { useSettings } from "@/providers/settings";
import { PatternArtwork } from "@/components/skin-artwork";
import { VideoBackground } from "@/components/video-background";
import { getBundledWallpaper } from "@/lib/bundled-wallpapers";
import { reportClientError } from "@/lib/report-error";
export { PatternArtwork } from "@/components/skin-artwork";

function useMediaBackground(
  selection: BackgroundSelection,
  media: MediaPort | undefined,
) {
  const reference =
    selection.kind === "media" ? selection.reference : undefined;
  const { hostId, kind, id, revision } = reference ?? {};
  const requestReference = useMemo(
    () =>
      hostId !== undefined && kind !== undefined && id !== undefined
        ? { hostId, kind, id, ...(revision !== undefined ? { revision } : {}) }
        : undefined,
    [hostId, kind, id, revision],
  );
  const [resolvedState, setResolvedState] = useState<{
    media: MediaPort;
    reference: NonNullable<typeof requestReference>;
    resource: ResolvedMedia;
  }>();
  useEffect(() => {
    if (!media || !requestReference) return;
    const request = new AbortController();
    let resolved: ResolvedMedia | undefined;
    void media
      .resolve(requestReference, request.signal)
      .then((value) => {
        if (request.signal.aborted) {
          value.dispose();
          return;
        }
        resolved = value;
        setResolvedState({
          media,
          reference: requestReference,
          resource: value,
        });
      })
      .catch((error: unknown) => {
        /* Keep the saved reference intact when resolution fails. */
        if (!request.signal.aborted)
          reportClientError(error, "Media background");
      });
    return () => {
      request.abort();
      resolved?.dispose();
    };
  }, [media, requestReference]);
  return resolvedState?.media === media &&
    resolvedState?.reference === requestReference
    ? resolvedState?.resource
    : undefined;
}

type ImageArtwork = { url: string; fit: BackgroundFit; bundled: boolean };

function BackgroundImage({
  artwork,
  source = false,
}: {
  artwork: ImageArtwork;
  source?: boolean;
}) {
  return (
    <img
      className="custom-background-image"
      data-custom-background={source && !artwork.bundled ? true : undefined}
      data-bundled-wallpaper={source && artwork.bundled ? true : undefined}
      src={artwork.url}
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
  const resource = useMediaBackground(selection, media);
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
  const enabled = settings.backgroundIntensity > 0;
  return (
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
          <BackgroundImage artwork={image} source />
        ) : video ? (
          <VideoBackground
            key={video.url}
            resource={video}
            fit={fit}
            enabled={enabled}
          />
        ) : null}
        <div className="window-reading-surface" data-window-reading-surface />
      </div>
      {children}
    </ReadingArtworkContext.Provider>
  );
}
