import { createContext, useEffect, useMemo, useState } from "react";
import type { ObjectRef } from "@serial-workbench/contracts";
import type { MediaPort, ResolvedMedia } from "@/lib/media";
import { reportClientError } from "@/lib/report-error";

type Preview = {
  resource?: ResolvedMedia;
  failed: boolean;
  retry: () => void;
  onError?: () => void;
};

// 当前背景和它的缩略图在同一窗口共享一次解析。其余缩略图独立释放。
export const ActiveWallpaperContext = createContext<Preview | null>(null);

export function useWallpaperMedia(
  media: MediaPort | undefined,
  reference: ObjectRef | undefined,
): Preview {
  const [attempt, setAttempt] = useState(0);
  const { hostId, kind, id, revision } = reference ?? {};
  const request = useMemo(
    () =>
      media && hostId !== undefined && kind !== undefined && id !== undefined
        ? {
            media,
            attempt,
            reference: {
              hostId,
              kind,
              id,
              ...(revision !== undefined ? { revision } : {}),
            },
          }
        : undefined,
    [media, hostId, kind, id, revision, attempt],
  );
  const [result, setResult] = useState<{
    request: NonNullable<typeof request>;
    resource?: ResolvedMedia;
    onError?: () => void;
  }>();
  useEffect(() => {
    if (!request) return;
    const controller = new AbortController();
    let resource: ResolvedMedia | undefined;
    function release() {
      resource?.dispose();
      resource = undefined;
    }
    const fail = () => {
      if (controller.signal.aborted) return;
      release();
      setResult({ request });
    };
    void request.media
      .resolve(request.reference, controller.signal)
      .then((value) => {
        if (controller.signal.aborted) {
          value.dispose();
          return;
        }
        resource = value;
        setResult({ request, resource: value, onError: fail });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        reportClientError(error, "Wallpaper preview");
        fail();
      });
    return () => {
      controller.abort();
      release();
    };
  }, [request]);
  const current = result?.request === request ? result : undefined;
  return useMemo(
    () => ({
      resource: current?.resource,
      failed: !!current && !current.resource,
      onError: current?.onError,
      retry: () => setAttempt((value) => value + 1),
    }),
    [current],
  );
}
