import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { nativeErrorCode, nativeErrorText } from "@/lib/native-error";
import { U64_MAX } from "@/lib/u64";
import {
  guardActionEnter,
  guardControlActivation,
} from "@/commands/guard-action-enter";
import { pasteSeparatedLines } from "./single-line-paste";
import { useDraftInput } from "./use-draft-input";
import {
  clocks,
  fixtureDefinition,
  type FixtureIssue,
} from "./offline-fixture-definition";
import {
  offlineFixture,
  type OfflineFixtureIntent,
  type OfflineFixtureOutcome,
} from "@/lib/tauri";
import { useI18n } from "@/providers/i18n";
import { useUnsavedWork } from "@/providers/unsaved-work";

const initial = {
  startNs: "1000",
  tickNs: "5",
  seed: "42",
  assertions: [
    "{",
    '  "preambleBase64": [],',
    '  "turns": [',
    '    { "requestBase64": "AQID", "responsesBase64": ["T0sK"] }',
    "  ]",
    "}",
  ].join("\n"),
};
const clockLabels = {
  startNs: "fixture.startNs",
  tickNs: "fixture.tickNs",
  seed: "fixture.seed",
} as const;
export default function OfflineFixtureTool() {
  const { t } = useI18n();
  const id = useId();
  const first = useRef<HTMLButtonElement>(null);
  const restore = useRef<HTMLButtonElement | null>(null);
  const active = useRef<symbol | null>(null);
  const [tab, setTab] = useState<"create" | "files">("create");
  const editor = useDraftInput(tab === "create");
  const [issue, setIssue] = useState<FixtureIssue>();
  const [draft, setDraft] = useState(initial);
  const [saved, setSaved] = useState(initial);
  const [busy, setBusy] = useState<OfflineFixtureIntent["kind"]>();
  const [outcome, setOutcome] = useState<OfflineFixtureOutcome>();
  const [error, setError] = useState<string>();
  const [cancelled, setCancelled] = useState(false);

  useEffect(() => {
    first.current?.focus();
    return () => {
      active.current = null;
      restore.current = null;
    };
  }, []);

  useEffect(() => {
    if (busy) return;
    const button = restore.current;
    restore.current = null;
    if (
      button?.isConnected &&
      (document.activeElement === document.body ||
        document.activeElement === button)
    ) {
      button.focus();
    }
  }, [busy]);

  function validation(field: keyof typeof initial) {
    if (issue?.field !== field) return;
    return { "aria-invalid": true, "aria-describedby": id + "-issue" } as const;
  }
  function change(key: keyof typeof initial, value: string) {
    setIssue(undefined);
    if (outcome?.kind === "created") setOutcome(undefined);
    setDraft((previous) => ({ ...previous, [key]: value }));
    setError(undefined);
    setCancelled(false);
  }

  // 禁用触发按钮会让 WebView 在系统窗口返回前丢失焦点。重复提交由 active 拦截。
  function actionState(mode: OfflineFixtureIntent["kind"]) {
    return {
      disabled: !!busy && busy !== mode,
      "aria-disabled": busy === mode || undefined,
    };
  }

  async function submit(
    mode: OfflineFixtureIntent["kind"],
    trigger?: HTMLButtonElement,
  ) {
    if (active.current) return false;
    let intent: OfflineFixtureIntent;
    if (mode === "create") {
      const checked = fixtureDefinition(draft);
      if ("field" in checked) {
        setIssue(checked);
        setTab("create");
        setError(undefined);
        setCancelled(false);
        if (trigger)
          trigger.ownerDocument
            .getElementById(id + "-" + checked.field)
            ?.focus();
        return false;
      }
      intent = { kind: "create", definition: checked.definition };
    } else {
      intent = { kind: mode };
    }

    const job = Symbol();
    active.current = job;
    restore.current = trigger ?? null;
    setIssue(undefined);
    // 导出副本不影响上次运行的定位。上一次导出的成功提示不能沿用。
    if (mode !== "export" || outcome?.kind !== "run") setOutcome(undefined);
    setBusy(mode);
    setError(undefined);
    setCancelled(false);
    try {
      const result = await offlineFixture(intent);
      if (active.current !== job) return false;
      if (result === null) {
        setCancelled(true);
        return false;
      }
      setOutcome(result);
      if (result.kind === "created") setSaved(draft);
      return result.kind === "created";
    } catch (reason: unknown) {
      if (active.current === job) {
        const code = nativeErrorCode(reason);
        setError(
          code === "FIXTURE_PARSER_VERSION"
            ? t("fixture.parserVersion")
            : code === "FIXTURE_SOURCE_CHANGED"
              ? t("fixture.sourceChanged")
              : code === "REQUEST_CONFLICT"
                ? t("fixture.destinationExists")
                : code === "FIXTURE_TIME_LIMIT"
                  ? t("fixture.timeLimit")
                  : nativeErrorText(reason, t),
        );
      }
      return false;
    } finally {
      if (active.current === job) {
        active.current = null;
        setBusy(undefined);
      }
    }
  }

  useUnsavedWork({
    id,
    label: t("fixture.title"),
    dirty:
      Boolean(busy) ||
      draft.assertions !== saved.assertions ||
      clocks.some((key) => draft[key] !== saved[key]),
    retainAfterUnmount: false,
    save: busy
      ? undefined
      : async (signal) => {
          if (signal?.aborted || !(await submit("create"))) {
            throw new Error(t("fixture.draftNotSaved"));
          }
        },
    discard: () => setDraft(saved),
  });

  const validationMessage = issue ? (
    <p
      id={id + "-issue"}
      role="alert"
      className="text-destructive wrap-anywhere"
    >
      {issue.issue === "invalidClock"
        ? t("fixture.invalidClock", {
            min: issue.field === "tickNs" ? 1 : 0,
            max: String(U64_MAX),
          })
        : issue.issue === "invalidFrame"
          ? t("fixture.invalidFrame", { path: issue.path ?? "" })
          : t(`fixture.${issue.issue}`)}
    </p>
  ) : null;
  const notice = (
    <div className="min-w-0 flex-1 basis-28 text-xs">
      {error ? (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      ) : (
        <p role="status">
          {busy
            ? t("fixture.working")
            : cancelled
              ? t("fixture.cancelled")
              : ""}
        </p>
      )}
    </div>
  );

  return (
    <section
      className="grid min-w-0 gap-2"
      data-offline-fixture
      onKeyDownCapture={guardControlActivation}
    >
      <ToggleGroup
        aria-label={t("fixture.title")}
        className="w-fit"
        type="single"
        value={tab}
        onValueChange={(value) => {
          if (value !== "create" && value !== "files") return;
          setTab(value);
          setCancelled(false);
          setError(undefined);
        }}
      >
        <ToggleGroupItem value="create" ref={first} disabled={!!busy}>
          {t("fixture.createTab")}
        </ToggleGroupItem>
        <ToggleGroupItem value="files" disabled={!!busy}>
          {t("fixture.filesTab")}
        </ToggleGroupItem>
      </ToggleGroup>

      {tab === "create" ? (
        <div className="grid gap-2">
          <p className="text-sm">
            <span className="me-2 text-muted-foreground">
              {t("fixture.port")}
            </span>
            {t("fixture.recordedPeer")}
          </p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {clocks.map((key) => (
              <label
                key={key}
                className="grid min-w-0 content-start gap-1 text-sm"
              >
                {t(clockLabels[key])}
                <Input
                  value={draft[key]}
                  onChange={(event) => change(key, event.currentTarget.value)}
                  disabled={!!busy}
                  inputMode="numeric"
                  id={id + "-" + key}
                  {...validation(key)}
                  onPaste={(event) =>
                    pasteSeparatedLines(event, (text) => change(key, text))
                  }
                />
              </label>
            ))}
          </div>
          {issue?.field !== "assertions" && validationMessage}
          <label className="grid gap-1 text-sm">
            {t("fixture.assertions")}
            <Textarea
              className="min-h-36 max-h-64 resize-y font-mono text-sm"
              value={draft.assertions}
              onChange={(event) =>
                change("assertions", event.currentTarget.value)
              }
              disabled={!!busy}
              ref={editor}
              id={id + "-assertions"}
              {...validation("assertions")}
              spellCheck={false}
              wrap="soft"
            />
          </label>
          {issue?.field === "assertions" && validationMessage}
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <Button
              {...actionState("create")}
              onClick={(event) => void submit("create", event.currentTarget)}
            >
              {t("fixture.create")}
            </Button>
            {notice}
          </div>
        </div>
      ) : (
        <div className="grid gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              {...actionState("run")}
              onClick={(event) => void submit("run", event.currentTarget)}
            >
              {t("fixture.run")}
            </Button>
            <Button
              variant="outline"
              {...actionState("export")}
              onClick={(event) => void submit("export", event.currentTarget)}
            >
              {t("fixture.export")}
            </Button>
            {notice}
          </div>
          <p className="text-xs text-muted-foreground">
            {t("fixture.originalData")}
          </p>
        </div>
      )}

      {outcome && (tab === "create") === (outcome.kind === "created") ? (
        <FixtureReceipt key={outcome.kind} outcome={outcome} />
      ) : null}
    </section>
  );
}

function FixtureReceipt({ outcome }: { outcome: OfflineFixtureOutcome }) {
  const { t } = useI18n();
  const { name, receipt } = outcome;
  const report = outcome.kind === "run" ? outcome.receipt : undefined;
  const failure = report?.failure;
  const status =
    outcome.kind === "created"
      ? t("fixture.created")
      : outcome.kind === "exported"
        ? t("fixture.exported")
        : outcome.receipt.ok
          ? t("fixture.passed")
          : t("fixture.failed");
  return (
    <div
      className="grid min-w-0 gap-2 border-t border-border pt-2 text-sm"
      data-fixture-receipt
    >
      <p role="status" className="min-w-0 break-words">
        <span
          className={failure ? "font-medium text-destructive" : "font-medium"}
        >
          {status}
        </span>
        <span className="ms-2">{name}</span>
      </p>
      {failure ? (
        <div className="grid min-w-0 gap-1">
          <code className="break-all text-xs">{failure.path}</code>
          <p className="text-xs text-muted-foreground">
            {failure.recordOrdinal == null
              ? null
              : t("fixture.record", { ordinal: failure.recordOrdinal })}
            {failure.requestByteOffset == null
              ? null
              : t("fixture.offset", { offset: failure.requestByteOffset })}
          </p>
        </div>
      ) : null}
      {report ? (
        <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <span>{t("fixture.turns", { count: report.completedTurns })}</span>
          <span>
            {t("fixture.responses", { count: report.comparedResponseRecords })}
          </span>
          {report.comparedFrames == null ? null : (
            <span>{t("fixture.frames", { count: report.comparedFrames })}</span>
          )}
          <span>{t("fixture.virtualEnd", { time: report.virtualTimeNs })}</span>
        </div>
      ) : null}
      <details className="min-w-0">
        <summary className="cursor-pointer" onKeyDown={guardActionEnter}>
          {t("fixture.identity")}
        </summary>
        <ul className="mt-1 grid min-w-0 gap-1 text-xs text-muted-foreground">
          <li>{t("fixture.version", { version: receipt.engineVersion })}</li>
          <li className="break-all font-mono">{receipt.sourceSha256}</li>
          {receipt.parserPins ? (
            <>
              <li>Node {receipt.parserPins.nodeVersion}</li>
              <ParserIdentity pin={receipt.parserPins.framing} />
              {receipt.parserPins.fields ? (
                <ParserIdentity pin={receipt.parserPins.fields} />
              ) : null}
            </>
          ) : null}
        </ul>
      </details>
    </div>
  );
}

function ParserIdentity({
  pin,
}: {
  pin: { id: string; version: string; archiveSha256: string };
}) {
  return (
    <li className="grid min-w-0 gap-1">
      <span className="break-all">
        {pin.id} {pin.version}
      </span>
      <code className="break-all">{pin.archiveSha256}</code>
    </li>
  );
}
