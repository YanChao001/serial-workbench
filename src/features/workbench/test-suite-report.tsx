import { compactStreamTime } from "./stream-presentation";
import { Button } from "@/components/ui/button";
import { useI18n, type DictKey } from "@/providers/i18n";
import {
  suiteCounts,
  suiteHtml,
  suiteJUnit,
  type Suite,
  type TestSuiteReport,
} from "./test-suite";

const reasonLabels = new Map<string, DictKey>([
  ["configured_skip", "testSuite.configuredSkip"],
  ["previous_case_incomplete", "testSuite.previousIncomplete"],
  ["previous_case_unresolved_replies", "testSuite.previousReplies"],
  ["scope_changed", "testSuite.caseInterrupted"],
  ["scope_unverified", "testSuite.scopeUnverified"],
  ["stop_requested", "testSuite.stopRequested"],
  ["admission_unverified", "testSuite.admissionUnverified"],
  ["result_unverified", "testSuite.resultUnverified"],
  ["operation_failed", "testSuite.operationFailed"],
  ["FILE_PROTOCOL_CONFLICT", "nativeError.fileProtocolConflict"],
  ["response_timeout", "repeatSend.outcome.response_timeout"],
  ["response_ambiguous", "repeatSend.outcome.response_ambiguous"],
  ["unexpected_response", "repeatSend.outcome.unexpected_response"],
  ["source_changed", "repeatSend.outcome.source_changed"],
  ["transmit_unconfirmed", "repeatSend.outcome.transmit_unconfirmed"],
  ["stop_condition", "repeatSend.outcome.stop_condition"],
]);

function PendingCaseStatus({
  current,
  skip,
  settling,
}: {
  current: boolean;
  skip: boolean;
  settling: boolean;
}) {
  const { t } = useI18n();
  if (current)
    return (
      <span className="font-medium">
        {t(settling ? "testSuite.awaitingResult" : "testSuite.inProgress")}
      </span>
    );
  const label = skip
    ? "testSuite.configuredSkip"
    : settling
      ? "testSuite.notStarting"
      : "testSuite.pending";
  return <span className="text-muted-foreground">{t(label)}</span>;
}
export function TestSuiteResults({
  report,
  history,
  live,
  fileBusy,
  onSave,
}: {
  report?: TestSuiteReport;
  history: readonly TestSuiteReport[];
  live?: { suite: Suite; settling: boolean };
  fileBusy: boolean;
  onSave: (name: string, content: string) => void;
}) {
  const { t } = useI18n();
  const rows = live?.suite.cases ?? report?.cases ?? [];
  const settled = report?.cases.length ?? 0;
  const title = t(live ? "testSuite.progress" : "testSuite.results");
  return (
    <div
      className={
        live
          ? "grid min-w-0 gap-2 text-sm"
          : "grid min-w-0 gap-3 border-t pt-2 text-sm"
      }
    >
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="me-auto min-w-0 font-medium wrap-anywhere">
          {live ? <bdi>{live.suite.name}</bdi> : title}
        </h3>
        {!live && report && (
          <>
            <Button
              size="sm"
              variant="outline"
              disabled={fileBusy}
              onClick={() =>
                onSave("test-suite-report.xml", suiteJUnit(report))
              }
            >
              {t("testSuite.junit")}
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={fileBusy}
              onClick={() =>
                onSave("test-suite-report.html", suiteHtml(report, history))
              }
            >
              {t("testSuite.html")}
            </Button>
          </>
        )}
      </div>
      <table
        aria-label={title}
        className="w-full table-fixed select-text text-start"
      >
        <thead>
          <tr>
            <th scope="col" className="w-1/3 text-start">
              {t("testSuite.case")}
            </th>
            <th scope="col" className="text-start">
              {t("testSuite.status")}
            </th>
            <th scope="col" className="w-20 text-end">
              {t("testSuite.elapsed")}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((entry, index) => {
            const item = report?.cases[index];
            const current = !!live && index === settled;
            const label = item?.reason && reasonLabels.get(item.reason);
            const problem =
              item?.status === "failed" || item?.status === "unverified";
            return (
              <tr
                key={JSON.stringify([entry.name, entry.source])}
                aria-current={current ? "step" : undefined}
                className="align-top aria-[current=step]:bg-accent aria-[current=step]:text-accent-foreground"
              >
                <td className="py-1 wrap-anywhere">
                  {entry.name}
                  {entry.source && (
                    <span className="block text-xs text-muted-foreground">
                      {t(
                        entry.source.kind === "csv"
                          ? "testSuite.csvLine"
                          : "testSuite.tableRow",
                        { row: entry.source.row },
                      )}
                    </span>
                  )}
                </td>
                <td className="py-1 wrap-anywhere">
                  {item ? (
                    <>
                      <span
                        className={
                          problem
                            ? "font-medium text-destructive"
                            : "font-medium"
                        }
                      >
                        {t(`testSuite.status.${item.status}`)}
                      </span>
                      {item.reason &&
                        (label ? (
                          <span title={item.reason} className="block text-xs">
                            {t(label)}
                          </span>
                        ) : (
                          <code className="block text-xs">{item.reason}</code>
                        ))}
                      {item.operationId && (
                        <span className="block font-mono text-xs text-muted-foreground">
                          {item.operationId}
                        </span>
                      )}
                    </>
                  ) : (
                    <PendingCaseStatus
                      current={current}
                      skip={"skip" in entry && entry.skip}
                      settling={!!live?.settling}
                    />
                  )}
                </td>
                <td className="py-1 text-end tabular-nums wrap-anywhere">
                  {!item || (item.status === "skipped" && !item.elapsedMs)
                    ? "—"
                    : item.elapsedMs + " ms"}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {!live && history.length > 1 && (
        <section className="grid gap-1">
          <h3 className="font-medium">{t("testSuite.history")}</h3>
          <ol aria-label={t("testSuite.history")} className="divide-y">
            {history
              .slice()
              .reverse()
              .map((sample, index) => {
                const counts = suiteCounts(sample);
                return (
                  <li
                    key={sample.startedAt + index}
                    className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-1 tabular-nums"
                  >
                    <time
                      className="text-xs text-muted-foreground"
                      dateTime={sample.startedAt}
                      title={sample.startedAt}
                    >
                      {compactStreamTime(sample.startedAt)}
                    </time>
                    <span>
                      {t("testSuite.sample", {
                        passed: counts.passed,
                        total: sample.cases.length,
                      })}
                    </span>
                    <span className="ms-auto">{counts.elapsedMs} ms</span>
                  </li>
                );
              })}
          </ol>
        </section>
      )}
    </div>
  );
}
