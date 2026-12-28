import { useI18n } from "@/providers/i18n";
import type { SubmittedRule } from "./rule-definition";

export function RulePreview({
  rule,
  invalid,
  submitted = false,
}: {
  rule: SubmittedRule | undefined;
  submitted?: boolean;
  invalid: boolean;
}) {
  const { t } = useI18n();
  const title = t(submitted ? "ruleTrigger.submitted" : "ruleTrigger.preview");
  return (
    <section
      aria-label={title}
      className="min-w-0 rounded-md border p-2 text-sm"
    >
      <h3 className="mb-2 font-medium">{title}</h3>
      {!rule ? (
        <p className="text-muted-foreground">
          {t(
            submitted
              ? "ruleTrigger.notRecorded"
              : invalid
                ? "ruleTrigger.invalidPreview"
                : "ruleTrigger.empty",
          )}
        </p>
      ) : (
        <>
          <dl className="workbench-sequence-preview grid min-w-0 grid-cols-[minmax(0,max-content)_minmax(0,1fr)] gap-x-3 gap-y-1 overflow-auto wrap-anywhere focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&>dt]:text-muted-foreground">
            <dt>{t("ruleTrigger.condition")}</dt>
            <dd>{t(`ruleTrigger.${rule.kind}`)}</dd>
            {rule.pattern && (
              <>
                <dt>{t("ruleTrigger.pattern")}</dt>
                <dd>
                  <bdi className="font-mono whitespace-pre-wrap">
                    {rule.pattern}
                  </bdi>
                  {rule.ignoreCase && <> · {t("ruleTrigger.ignoreCase")}</>}
                </dd>
              </>
            )}
            {rule.field && (
              <>
                <dt>
                  {t(
                    rule.field.compare === "raw"
                      ? "ruleTrigger.raw"
                      : "ruleTrigger.decoded",
                  )}
                </dt>
                <dd className="font-mono">
                  <bdi>{rule.field.fieldId}</bdi> {rule.field.operator}{" "}
                  <bdi>{rule.field.threshold}</bdi>
                </dd>
              </>
            )}
            {rule.requestHex && (
              <>
                <dt>{t("ruleTrigger.requestHex")}</dt>
                <dd className="font-mono">{rule.requestHex}</dd>
              </>
            )}
            <dt>{t("ruleTrigger.observe")}</dt>
            <dd className="tabular-nums">
              {t("ruleTrigger.delayValue", { ms: rule.observationMs })}
            </dd>
            <dt>{t("ruleTrigger.effect")}</dt>
            <dd>
              {t(`ruleTrigger.${rule.effect}`)}
              {rule.effect === "action" && (
                <bdi className="block font-mono">{rule.action.actionId}</bdi>
              )}
            </dd>
            {rule.effect === "notify" && (
              <>
                <dt>{t("ruleTrigger.message")}</dt>
                <dd className="whitespace-pre-wrap">
                  <bdi>{rule.message}</bdi>
                </dd>
              </>
            )}
            {rule.effect === "send" && (
              <>
                <dt>{t("ruleTrigger.responseHex")}</dt>
                <dd className="font-mono">{rule.responseHex}</dd>
                <dt>{t("ruleTrigger.responseDelay")}</dt>
                <dd className="tabular-nums">
                  {t("ruleTrigger.delayValue", { ms: rule.responseDelayMs })}
                </dd>
              </>
            )}
          </dl>
          {rule.kind === "hex" && (
            <p className="mt-2 text-xs text-muted-foreground">
              {t("ruleTrigger.hexBoundary")}
            </p>
          )}
        </>
      )}
    </section>
  );
}
