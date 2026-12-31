import { useEffect, useId, type RefObject, useState } from "react";
import { validateNodeSourceApproveParams } from "@serial-workbench/contracts";
import { validateId } from "../../../packages/contracts/src/generated/validators.mjs";
import { guardActionEnter } from "@/commands/guard-action-enter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useI18n } from "@/providers/i18n";
import { useUnsavedWork } from "@/providers/unsaved-work";
import { sha256Hex } from "@/lib/sha256";
import { type Confirmation } from "./node-management";

const fields = [
  { name: "source", label: "plugins.sourceId" },
  { name: "keyId", label: "plugins.keyId" },
  { name: "publicKey", label: "plugins.publicKey" },
] as const;
type Field = (typeof fields)[number]["name"];
const empty = { source: "", keyId: "", publicKey: "" };

export function SourceForm({
  pending,
  revision,
  blocked,
  confirm,
}: {
  pending: RefObject<AbortController | null>;
  revision: string;
  blocked: boolean;
  confirm: (confirmation: Confirmation) => void;
}) {
  const { t } = useI18n();
  const id = useId();
  const [draft, setDraft] = useState(empty);
  const [error, setError] = useState<Field | "form" | null>(null);
  useEffect(() => () => pending.current?.abort(), [pending]);
  function discard() {
    pending.current?.abort();
    setDraft(empty);
    setError(null);
  }
  useUnsavedWork({
    id,
    label: t("plugins.approveSource"),
    // 通过离开确认或成功添加后表单会卸载，旧草稿不再属于新表单。
    retainAfterUnmount: false,
    dirty: fields.some(({ name }) => draft[name] !== ""),
    discard,
  });

  function invalid(field: Field) {
    setError(field);
    document.getElementById(`${id}-${field}`)?.focus();
  }

  async function review() {
    pending.current?.abort();
    const source = draft.source.trim();
    const keyId = draft.keyId.trim();
    const hex = draft.publicKey.trim();
    if (!validateId(source)) return invalid("source");
    if (!validateId(keyId)) return invalid("keyId");
    if (!/^[0-9a-f]{64}$/i.test(hex)) return invalid("publicKey");
    setError(null);
    const controller = new AbortController();
    pending.current = controller;
    const bytes = Uint8Array.from(hex.match(/../g) ?? [], (byte) =>
      Number.parseInt(byte, 16),
    );
    const publicKeySha256 = await sha256Hex(bytes).catch(() => null);
    if (controller.signal.aborted) return;
    const candidate: unknown = {
      source,
      keyId,
      publicKey: Array.from(bytes),
      publicKeySha256,
    };
    if (!validateNodeSourceApproveParams(candidate)) {
      setError("form");
      return;
    }
    confirm({
      label: "plugins.approveSource",
      description: "plugins.approveSourceDescription",
      identity: `${candidate.source} / ${candidate.keyId}`,
      intent: {
        kind: "approveSource",
        expectedRevision: revision,
        params: candidate,
      },
    });
  }

  return (
    <form
      className="max-w-xl space-y-3"
      onKeyDown={guardActionEnter}
      onSubmit={(event) => {
        event.preventDefault();
        if (!blocked) void review();
      }}
    >
      <div className="grid items-start gap-3 sm:grid-cols-2">
        {fields.map(({ name, label }) => {
          const inputId = `${id}-${name}`;
          const isKey = name === "publicKey";
          const problem = error === name;
          const help = problem
            ? t(isKey ? "plugins.invalidPublicKey" : "plugins.invalidSourceId")
            : isKey
              ? t("plugins.publicKeyHint")
              : undefined;
          return (
            <div
              key={name}
              className={isKey ? "grid gap-1.5 sm:col-span-2" : "grid gap-1.5"}
            >
              <Label htmlFor={inputId}>{t(label)}</Label>
              <Input
                id={inputId}
                required
                autoComplete="off"
                spellCheck={false}
                readOnly={blocked}
                value={draft[name]}
                aria-invalid={problem}
                aria-describedby={help ? inputId + "-help" : undefined}
                onChange={(event) => {
                  pending.current?.abort();
                  setDraft({ ...draft, [name]: event.target.value });
                  if (problem || error === "form") setError(null);
                }}
              />
              {help && (
                <p
                  id={inputId + "-help"}
                  role={problem ? "alert" : undefined}
                  className={
                    problem
                      ? "text-xs text-destructive"
                      : "text-xs text-muted-foreground"
                  }
                >
                  {help}
                </p>
              )}
            </div>
          );
        })}
      </div>
      {error === "form" ? (
        <p role="alert" className="text-sm text-destructive">
          {t("plugins.invalidSource")}
        </p>
      ) : null}
      <Button type="submit" variant="outline" disabled={blocked}>
        {t("plugins.reviewSource")}
      </Button>
    </form>
  );
}
