import {
  createContext,
  useLayoutEffect,
  useRef,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import type { TextEncoding } from "@serial-workbench/contracts";
import type { DraftStore } from "./draft-store";

export type FrameDraftGuard = "ready" | "checksum" | "preprocess" | "busy";
type Destination = {
  owner: object;
  name: string;
  loadedHex?: string;
  status: FrameDraftGuard | "occupied" | "restricted" | "loaded";
  load: (hex: string) => void;
};

export const FrameDraftContext = createContext<Destination | undefined>(
  undefined,
);

export function useFrameDraft({
  scope,
  name,
  drafts,
  draftKey,
  encoding,
  allowed,
}: {
  scope?: string;
  name: string;
  drafts: DraftStore;
  draftKey: string;
  encoding: TextEncoding;
  allowed: boolean;
}) {
  const [guard, observe] = useState<FrameDraftGuard>();
  // 切回同名视图也需要重新预览，旧结果不能跟随新目标。
  const owner = useMemo(() => ({ scope, draftKey }), [scope, draftKey]);
  const active = useRef<Destination | undefined>(undefined);
  const [receipt, setReceipt] = useState<{
    owner: object;
    application: symbol;
    hex: string;
  }>();
  if (receipt && receipt.owner !== owner) setReceipt(undefined);
  const body = useSyncExternalStore(drafts.subscribe, () =>
    scope ? drafts.get(draftKey) : undefined,
  );
  const loaded =
    receipt?.owner === owner &&
    receipt.application === drafts.getCommand(draftKey)?.application &&
    receipt.hex === body;
  const status: Destination["status"] = loaded
    ? "loaded"
    : !allowed || !guard
      ? "restricted"
      : body
        ? "occupied"
        : guard;
  const destination = useMemo(() => {
    if (!scope) return;
    const current: Destination = {
      owner,
      name,
      status,
      loadedHex: loaded ? body : undefined,
      load(hex) {
        if (status !== "ready" || active.current !== current) return;
        const application = drafts.loadFrame(draftKey, hex, encoding);
        if (application) setReceipt({ owner, application, hex });
      },
    };
    return current;
  }, [scope, owner, name, status, loaded, body, drafts, draftKey, encoding]);
  // 关闭动画期间对话框仍保留上次渲染，旧入口不得再提交。
  useLayoutEffect(() => {
    active.current = destination;
    return () => {
      active.current = undefined;
    };
  }, [destination]);
  return { destination, observe: scope ? observe : undefined };
}
