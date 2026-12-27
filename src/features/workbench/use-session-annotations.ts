import { useEffect, useState } from "react";
import type { SessionAnnotation, Target } from "@serial-workbench/contracts";
import { nativeErrorCode } from "@/lib/native-error";
import type { HostContextValue } from "@/providers/host-context";

type AnnotationResult = {
  items: SessionAnnotation[];
  issue?: "annotationDenied" | "annotationFailed";
};

// 两个入口共享读取规则，不共用已授权正文。会话换代或失权时由所属入口卸载。
export function useSessionAnnotations(
  read: HostContextValue["sessionAnnotations"],
  { hostId, id, kind, sessionId, sessionEpoch }: Target,
  initial: "manual" | "onOpen",
) {
  const [revision, setRevision] = useState(initial === "onOpen" ? 1 : 0);
  const [result, setResult] = useState<AnnotationResult>();
  const reading = revision !== 0 && !result;
  useEffect(() => {
    if (!revision) return;
    const controller = new AbortController();
    const { signal } = controller;
    setResult(undefined);
    void read({ hostId, id, kind, sessionId, sessionEpoch }, signal).then(
      (items) => {
        // 主机依次追加，两个入口均先展示最新标注。
        if (!signal.aborted) setResult({ items: items.slice().reverse() });
      },
      (error: unknown) => {
        if (signal.aborted) return;
        setResult({
          items: [],
          issue:
            nativeErrorCode(error) === "PERMISSION_DENIED"
              ? "annotationDenied"
              : "annotationFailed",
        });
      },
    );
    return () => controller.abort();
  }, [read, hostId, id, kind, sessionId, sessionEpoch, revision]);

  function refresh() {
    if (reading) return;
    setResult(undefined);
    setRevision((current) => current + 1);
  }
  function deny() {
    setResult({ items: [], issue: "annotationDenied" });
  }
  return { result, reading, refresh, deny };
}
