import { useEffect, useRef, useState } from "react";
import type { Target } from "@serial-workbench/contracts";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { parseU64 } from "@/lib/u64";
import { isRecord } from "@/lib/settings-model";
import { useI18n } from "@/providers/i18n";
import { useHost } from "@/providers/host-context";

import {
  httpPushAction,
  httpPreviewAction,
  httpPushPackage,
  type PushBatch,
  validBatch,
  validEndpoint,
} from "../../../packages/plugin-sdk/examples/reference-http-push/endpoint.ts";
import { readAnalysisReport } from "./analysis-report";

type Props = { hostId: string; archiveSha256: string };
export default function HttpPush({ hostId, archiveSha256 }: Props) {
  const { t } = useI18n();
  const { state } = useHost();
  const [selected, select] = useState("");
  const sessions = state.sessions
    .filter((s) => s.state === "open")
    .map((s) => ({
      key: JSON.stringify([s.sessionId, s.sessionEpoch]),
      name:
        state.devices.find((d) => d.deviceId === s.deviceId)?.systemName ??
        s.deviceId,
      target: {
        kind: "session",
        hostId,
        id: s.sessionId,
        sessionId: s.sessionId,
        sessionEpoch: s.sessionEpoch,
      },
    }));
  const current =
    sessions.find((s) => s.key === selected) ??
    (!selected && sessions.length === 1 ? sessions[0] : undefined);
  if (
    ![httpPushAction, httpPreviewAction].every((id) =>
      state.catalog.some(
        (a) => a.actionId === id && a.targetKinds.includes("session"),
      ),
    )
  )
    return null;
  if (!sessions.length) return <p>{t("plugins.noViewSession")}</p>;
  return (
    <section
      aria-label={t("httpPush.title")}
      className="grid min-w-0 gap-2 text-sm"
    >
      <h3 className="font-medium">{t("httpPush.title")}</h3>
      <Select value={current?.key ?? ""} onValueChange={select}>
        <SelectTrigger
          aria-label={t("plugins.viewSession")}
          className="max-w-full"
        >
          <SelectValue placeholder={t("plugins.selectViewSession")} />
        </SelectTrigger>
        <SelectContent>
          {sessions.map((s) => (
            <SelectItem key={s.key} value={s.key}>
              {s.name} · {s.target.sessionId} / {s.target.sessionEpoch}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {current && (
        <PushForm
          key={current.key}
          target={current.target}
          archiveSha256={archiveSha256}
        />
      )}
    </section>
  );
}

function PushForm({
  target,
  archiveSha256,
}: {
  target: Target;
  archiveSha256: string;
}) {
  const host = useHost();
  const { t } = useI18n();
  const [url, setUrl] = useState("");
  const [cursor, setCursor] = useState("1");
  const [retries, setRetries] = useState("0");
  const [confirmed, confirm] = useState(false);
  const [pendingAction, setPendingAction] = useState<"preview" | "post">();
  const busy = !!pendingAction;
  const [preview, setPreview] = useState<{
    batch: PushBatch;
    rxCount: number;
    hasMore: boolean;
  }>();
  const [message, setMessage] = useState("");
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const ready =
    validEndpoint(url) && !!parseU64(cursor) && /^[0-3]$/.test(retries);
  function reset() {
    setPreview(undefined);
    confirm(false);
    setMessage("");
  }
  async function submit() {
    if (!ready || (preview && !confirmed) || pending.current) return;
    const owner = new AbortController();
    pending.current = owner;
    confirm(false);
    setMessage("");
    setPendingAction(preview ? "post" : "preview");
    try {
      const report = await readAnalysisReport(
        host,
        target,
        archiveSha256,
        preview ? httpPushAction : httpPreviewAction,
        preview
          ? {
              url,
              startEventSeq: cursor,
              retries: Number(retries),
              batch: preview.batch,
            }
          : { url, startEventSeq: cursor },
        owner.signal,
        httpPushPackage,
      );
      if (owner.signal.aborted) return;
      if (!isRecord(report)) throw new Error();
      const { outcome, attempts, status, rxCount, nextEventSeq, hasMore } =
        report;
      const next = parseU64(nextEventSeq);
      if (
        typeof nextEventSeq !== "string" ||
        !next ||
        typeof hasMore !== "boolean" ||
        typeof status !== "number" ||
        !Number.isInteger(status) ||
        status < 0 ||
        status > 599 ||
        typeof attempts !== "number" ||
        !Number.isInteger(attempts) ||
        attempts < 0 ||
        attempts > Number(retries) + 1 ||
        typeof rxCount !== "number" ||
        !Number.isInteger(rxCount) ||
        rxCount < 0 ||
        rxCount > 16
      )
        throw new Error();
      if (outcome === "preview" && !preview) {
        const { batch } = report;
        if (
          !validBatch(batch, cursor) ||
          nextEventSeq !== cursor ||
          attempts ||
          status ||
          !rxCount ||
          BigInt(rxCount) > BigInt(batch.endEventSeq) - BigInt(cursor) ||
          rxCount > batch.byteCount
        )
          throw new Error();
        setPreview({ batch, rxCount, hasMore });
      } else if (outcome === "delivered" || outcome === "empty") {
        const delta = next - BigInt(cursor);
        if (
          delta < BigInt(rxCount) ||
          delta > 16n ||
          (outcome === "delivered"
            ? !preview ||
              preview.batch.endEventSeq !== nextEventSeq ||
              preview.rxCount !== rxCount ||
              !attempts ||
              status < 200 ||
              status >= 300
            : preview || attempts || status || rxCount)
        )
          throw new Error();
        setPreview(undefined);
        setCursor(nextEventSeq);
        setMessage(
          t(outcome === "delivered" ? "httpPush.delivered" : "httpPush.empty", {
            rxCount,
            status,
            attempts,
            next: nextEventSeq,
          }) + (hasMore ? " " + t("httpPush.more") : ""),
        );
      } else if (
        outcome === "failed" &&
        preview &&
        nextEventSeq === cursor &&
        attempts &&
        rxCount === preview.rxCount &&
        (status === 0 || status >= 300 || (status >= 100 && status < 200))
      )
        setMessage(
          status === 0
            ? t("httpPush.noResponse", { attempts })
            : t("httpPush.failed", { status, attempts }),
        );
      else if (outcome === "busy" || outcome === "gap") {
        if (outcome === "gap") setPreview(undefined);
        setMessage(t(outcome === "busy" ? "httpPush.busy" : "httpPush.gap"));
      } else throw new Error();
    } catch {
      if (!owner.signal.aborted)
        setMessage(t(preview ? "httpPush.unknown" : "httpPush.previewError"));
    } finally {
      pending.current = null;
      if (!owner.signal.aborted) setPendingAction(undefined);
    }
  }
  return (
    <>
      <p className="text-xs text-muted-foreground wrap-anywhere">
        {t("httpPush.help")}
      </p>
      <label className="grid gap-1">
        {t("httpPush.url")}
        <Input
          disabled={busy}
          value={url}
          maxLength={2048}
          autoComplete="off"
          onChange={(e) => {
            reset();
            setUrl(e.currentTarget.value);
          }}
        />
      </label>
      <div className="grid grid-cols-2 gap-2">
        <label className="grid min-w-0 gap-1">
          {t("httpPush.first")}
          <Input
            inputMode="numeric"
            maxLength={20}
            disabled={busy}
            value={cursor}
            onChange={(e) => {
              reset();
              setCursor(e.currentTarget.value);
            }}
          />
        </label>
        <label className="grid min-w-0 gap-1">
          {t("httpPush.retries")}
          <Input
            inputMode="numeric"
            maxLength={1}
            disabled={busy}
            value={retries}
            onChange={(e) => {
              confirm(false);
              setRetries(e.currentTarget.value);
            }}
          />
        </label>
      </div>
      {url && !ready && (
        <p role="alert" className="text-destructive">
          {t("httpPush.invalid")}
        </p>
      )}
      {preview ? (
        <div className="grid gap-1 wrap-anywhere">
          <p>
            {t("httpPush.range", {
              start: cursor,
              end: preview.batch.endEventSeq,
              count: preview.rxCount,
              bytes: preview.batch.byteCount,
            })}
          </p>
          {preview.hasMore && (
            <p className="text-xs text-muted-foreground">
              {t("httpPush.backlog")}
            </p>
          )}
          <code className="text-xs">SHA-256 {preview.batch.sha256}</code>
          <Button
            size="sm"
            variant="outline"
            className="justify-self-start"
            disabled={busy}
            onClick={reset}
          >
            {t("httpPush.discard")}
          </Button>
        </div>
      ) : (
        <Button
          size="sm"
          variant="outline"
          className="justify-self-start"
          disabled={!ready || busy}
          onClick={() => void submit()}
        >
          {t("httpPush.preview")}
        </Button>
      )}
      <label className="flex items-start gap-2">
        <Checkbox
          disabled={!ready || busy || !preview}
          checked={confirmed}
          onCheckedChange={(v) => confirm(v === true)}
        />
        {t("httpPush.confirm")}
      </label>
      <Button
        size="sm"
        className="justify-self-start"
        disabled={busy || !ready || !confirmed || !preview}
        onClick={() => void submit()}
      >
        {t("httpPush.send")}
      </Button>
      <p role="status" className="wrap-anywhere">
        {pendingAction === "preview"
          ? t("common.loading")
          : busy
            ? t("httpPush.sending")
            : message}
      </p>
    </>
  );
}
