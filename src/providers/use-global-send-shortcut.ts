import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { trackComposition } from "@/commands/shortcuts";
import { notifyMessage } from "@/lib/notifications";
import { useLatestTranslator } from "@/hooks/use-latest-translator";
import type { ShortcutBinding } from "@/lib/generated/bindings";
import { nativeErrorText } from "@/lib/native-error";
import {
  configureGlobalSend,
  isTauri,
  openGlobalSendSettings,
  setGlobalSendTarget,
} from "@/lib/tauri";

const sendBlockingOverlays = [
  '[data-slot="dialog-content"]',
  '[data-slot="popover-content"]',
  '[data-slot="select-content"]',
  '[data-slot="dropdown-menu-content"]',
  '[data-slot="context-menu-content"]',
].join(", ");

type SendTarget = (signal: AbortSignal) => void;

export function useGlobalSendShortcut(suspended: boolean) {
  const t = useLatestTranslator();
  // The shortcut dialog can unmount before the desktop answers.
  const [pending, setPending] = useState(false);
  const paused = suspended || pending;
  const [binding, setBinding] = useState<{
    requested: ShortcutBinding;
    system?: { trigger: string; canConfigure: boolean };
  }>();
  const state = useRef<{
    registration?: string;
    revision: number;
    suspended: boolean;
    bound: boolean;
    composing: boolean;
    target?: SendTarget;
    controller?: AbortController;
  }>({ revision: 0, suspended: paused, bound: false, composing: false });
  const publishTarget = useCallback(() => {
    const current = state.current;
    const { registration, target, suspended, bound } = current;
    const revision = ++current.revision;
    // 热键准备中的发送归当前版本。组字、改绑或撤下目标只取消尚未提交的准备。
    current.controller?.abort();
    const enabled =
      !!registration && bound && !!target && !suspended && !current.composing;
    current.controller = enabled ? new AbortController() : undefined;
    if (registration) {
      void setGlobalSendTarget(registration, revision, enabled).catch(
        (error: unknown) => {
          if (
            current.registration === registration &&
            current.revision === revision
          )
            notifyMessage("error", nativeErrorText(error, t));
        },
      );
    }
  }, [t]);

  useLayoutEffect(
    () =>
      trackComposition(document, (active) => {
        state.current.composing = active;
        if (state.current.target) publishTarget();
      }),
    [publishTarget],
  );

  useLayoutEffect(() => {
    state.current.suspended = paused;
    publishTarget();
  }, [publishTarget, paused]);

  const attachTarget = useCallback(
    (send: SendTarget) => {
      state.current.target = send;
      publishTarget();
      return () => {
        if (state.current.target === send) {
          state.current.target = undefined;
          publishTarget();
        }
      };
    },
    [publishTarget],
  );

  const registerTarget = useCallback(
    (send: SendTarget) => {
      let detach: (() => void) | undefined;
      const sync = () => {
        if (document.querySelector(sendBlockingOverlays)) {
          detach?.();
          detach = undefined;
        } else {
          detach ??= attachTarget(send);
        }
      };
      // 共享弹层通过 Portal 挂到 body。只观察顶层增删，避开接收区的高频更新。
      const observer = new MutationObserver(sync);
      observer.observe(document.body, { childList: true });
      sync();
      return () => {
        observer.disconnect();
        detach?.();
      };
    },
    [attachTarget],
  );

  const changeBinding = useCallback(
    async (next: ShortcutBinding | undefined) => {
      const registration = crypto.randomUUID();
      let liveTrigger: string | null | undefined;
      let canConfigure = false;
      function publishBinding(trigger: string | null | undefined) {
        const active = trigger === null ? undefined : next;
        state.current.registration = next ? registration : undefined;
        state.current.bound = active !== undefined;
        setBinding(
          active
            ? {
                requested: active,
                system: trigger ? { trigger, canConfigure } : undefined,
              }
            : undefined,
        );
      }
      setPending(true);
      try {
        const response = await configureGlobalSend(
          next,
          registration,
          t("commands.globalSend"),
          (event) => {
            const current = state.current;
            if (event.kind === "binding") {
              liveTrigger = event.trigger;
              if (current.registration === registration) {
                publishBinding(liveTrigger);
                publishTarget();
              }
            } else if (
              current.controller &&
              current.registration === registration &&
              current.revision === event.revision
            ) {
              current.target?.(current.controller.signal);
            }
          },
        );
        // 系统撤回可能比命令回执更早到达，保留信道中的最新状态。
        canConfigure = response.canConfigure;
        publishBinding(
          liveTrigger === undefined
            ? (response.trigger ?? undefined)
            : liveTrigger,
        );
        publishTarget();
      } finally {
        setPending(false);
      }
    },
    [publishTarget, t],
  );

  const openSystemSettings = useCallback(async () => {
    const registration = state.current.registration;
    if (registration) await openGlobalSendSettings(registration);
  }, []);

  return useMemo(
    () =>
      isTauri()
        ? {
            pending,
            binding: binding?.requested,
            system: binding?.system,
            changeBinding,
            openSystemSettings,
            registerTarget: binding ? registerTarget : undefined,
          }
        : undefined,
    [binding, changeBinding, openSystemSettings, pending, registerTarget],
  );
}
