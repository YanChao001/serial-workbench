import { lazy, useLayoutEffect, useRef, useState } from "react";
import { ListTreeIcon } from "lucide-react";
import type { CommandDraft } from "@serial-workbench/contracts";
import { useI18n } from "@/providers/i18n";
import type { CommandLibraryAccess } from "@/providers/host-context";
import type { LibrarySession } from "./command-library-panel";
import { WorkbenchDialog } from "./workbench-dialog";
import { WorkbenchIconButton } from "./workbench-icon-button";

const CommandLibraryPanel = lazy(() => import("./command-library-panel"));

export type CommandLibrarySource = {
  access: CommandLibraryAccess;
  workspaceId: string;
  scope: string;
};

export function CommandLibraryButton({
  access,
  workspaceId,
  scope,
  hasDraft,
  onUse,
}: CommandLibrarySource & {
  hasDraft: boolean;
  onUse?: (command: CommandDraft) => void;
}) {
  const { t } = useI18n();
  const [session, setSession] = useState<LibrarySession>();
  const pending = useRef<AbortController | undefined>(undefined);
  const trigger = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => () => pending.current?.abort(), []);
  function close() {
    pending.current?.abort();
    pending.current = undefined;
    setSession(undefined);
  }
  return (
    <>
      <WorkbenchIconButton
        ref={trigger}
        label={t("commandLibrary.title")}
        onClick={() => {
          if (pending.current) return;
          const controller = new AbortController();
          pending.current = controller;
          const initial = access.open(workspaceId, controller.signal);
          void initial.catch(() => {});
          setSession({ controller, initial });
        }}
      >
        <ListTreeIcon aria-hidden="true" />
      </WorkbenchIconButton>
      <WorkbenchDialog
        open={!!session}
        size="large"
        scopeKey={scope}
        title={t("commandLibrary.title")}
        closeLabel={t("common.close")}
        returnFocus={trigger}
        onRequestClose={close}
      >
        {session && (
          <CommandLibraryPanel
            key={scope}
            access={access}
            workspaceId={workspaceId}
            session={session}
            hasDraft={hasDraft}
            onUse={
              onUse
                ? (command) => {
                    if (session.controller.signal.aborted) return;
                    onUse(command);
                    close();
                  }
                : undefined
            }
          />
        )}
      </WorkbenchDialog>
    </>
  );
}
