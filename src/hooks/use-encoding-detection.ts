import { useEffect, useMemo, useState } from "react";
import { encodingSignature } from "@/lib/encoding-signature";

type Detector = typeof import("@/lib/encoding-detection");

export function useEncodingDetection(sample: string | undefined) {
  const [detector, setDetector] = useState<Detector | null>();
  const signature = useMemo(
    () => (sample === undefined ? undefined : encodingSignature(sample)),
    [sample],
  );
  const needsModule = sample !== undefined && !signature;
  const loaded = !!detector;
  useEffect(() => {
    if (!needsModule || loaded) return;
    let active = true;
    // 只等待模块，不在回调里捕获样本。等待期间可能已切换会话或编码。
    void import("@/lib/encoding-detection").then(
      (module) => {
        if (active) setDetector(module);
      },
      () => {
        if (active) setDetector(null);
      },
    );
    return () => {
      active = false;
    };
  }, [needsModule, loaded]);
  const detection = useMemo(
    () =>
      signature ??
      (sample === undefined ? undefined : detector?.detectTextEncoding(sample)),
    [sample, signature, detector],
  );
  return {
    detection,
    loading: needsModule && detector === undefined,
    failed: needsModule && detector === null,
  };
}
