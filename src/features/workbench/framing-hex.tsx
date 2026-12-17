import { useState } from "react";
import { useI18n } from "@/providers/i18n";
import { LongRecordNavigation } from "./stream-long-record-view";

const framingPreviewPageBytes = 256;

export function FramingHex({
  hex,
  byteStart = "0",
  length,
}: {
  hex: string;
  byteStart?: string;
  length: number;
}) {
  const { t } = useI18n();
  const [opened, setOpened] = useState(false);
  const [page, setPage] = useState(0);
  const from = page * framingPreviewPageBytes;
  const to = Math.min(from + framingPreviewPageBytes, length);
  if (length <= framingPreviewPageBytes) return <code>{hex}</code>;
  const frameStart = BigInt(byteStart);

  return (
    <details
      className="workbench-long-record"
      open={opened}
      onToggle={(event) => setOpened(event.currentTarget.open)}
    >
      <summary>
        {t("workbench.longRecord")} · {length} B
      </summary>
      {opened && (
        <div className="workbench-long-record-page">
          <LongRecordNavigation
            labels={{
              offset: t("workbench.offset"),
              longRecordPrevious: t("workbench.longRecordPrevious"),
              longRecordNext: t("workbench.longRecordNext"),
            }}
            offset={frameStart + BigInt(from)}
            end={frameStart + BigInt(to)}
            page={page}
            pageCount={Math.ceil(length / framingPreviewPageBytes)}
            onPageChange={setPage}
          />
          <pre
            className="workbench-payload"
            dir="ltr"
            tabIndex={0}
            aria-label={t("workbench.hex")}
          >
            <code>{hex.slice(from * 3, to * 3 - 1)}</code>
          </pre>
        </div>
      )}
    </details>
  );
}
