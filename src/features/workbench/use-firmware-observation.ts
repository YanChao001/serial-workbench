import { useEffect, useRef, useState } from "react";
import { nativeErrorCode } from "@/lib/native-error";

type Observation<T> =
  | { kind: "waiting" }
  | { kind: "failed"; code: string }
  | { kind: "ready"; value: T };

export function isStaleFirmwareObservation(code?: string) {
  return (
    code === "REVISION_CONFLICT" ||
    code === "PERMISSION_DENIED" ||
    code === "UNSUPPORTED_CAPABILITY"
  );
}

export function useFirmwareObservation<T extends { installRevision: string }>(
  expectedRevision: string,
) {
  const request = useRef(0);
  const [result, setResult] = useState<Observation<T>>();
  useEffect(
    () => () => {
      request.current += 1;
    },
    [],
  );

  function reset() {
    request.current += 1;
    setResult(undefined);
  }

  async function observe(
    load: () => Promise<T>,
    matches?: (value: T) => boolean,
  ) {
    const owner = ++request.current;
    setResult({ kind: "waiting" });
    try {
      const value = await load();
      if (request.current !== owner) return;
      setResult(
        value.installRevision === expectedRevision &&
          (!matches || matches(value))
          ? { kind: "ready", value }
          : { kind: "failed", code: "REVISION_CONFLICT" },
      );
    } catch (error: unknown) {
      if (request.current === owner)
        setResult({
          kind: "failed",
          code: nativeErrorCode(error) ?? "INTERNAL",
        });
    }
  }

  return { result, observe, reset };
}
