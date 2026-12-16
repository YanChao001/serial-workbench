import type { WorkspaceChartBinding } from "@serial-workbench/contracts";
import { lazy, Suspense, useState } from "react";
import { useI18n } from "@/providers/i18n";
import type { FramingFrame } from "./framing-model";
import type { LiveFieldInput } from "./live-field-table";
import type { FramingInspection } from "./framing-anomalies-model";
import type { ModbusTransactionAccess } from "./modbus-transaction";
import type { ModbusSlaveAccess } from "./modbus-server-tool";
import type { OperationInputReader } from "./operation-input";
import type { ProtocolDefinitionFileAccess } from "./protocol-definition-file";
import type {
  ChartSourceReveal,
  ChartSourceSelection,
} from "./stream-chart-selection";

const ProtocolFieldPreview = lazy(() => import("./protocol-field-preview"));
const FrameTemplateTool = lazy(() => import("./frame-template-tool"));
const CrcRecognitionTool = lazy(() => import("./crc-recognition-tool"));
const ModbusFrameTool = lazy(() => import("./modbus-frame-tool"));
const ModbusServerTool = lazy(() => import("./modbus-server-tool"));
const ModbusTraceTool = lazy(() => import("./modbus-trace-tool"));
const ModbusTimelineTool = lazy(() => import("./modbus-timeline-tool"));
const ModbusRegisterTool = lazy(() => import("./modbus-register-tool"));
const EscapedFrameTool = lazy(() => import("./escaped-frame-tool"));
const ProtocolCatalog = lazy(() => import("./protocol-catalog"));
const ChannelFrameTool = lazy(() => import("./channel-frame-tool"));
const MidiTool = lazy(() => import("./midi-tool"));
const NmeaTool = lazy(() => import("./nmea-tool"));
const AtTool = lazy(() => import("./at-tool"));

function ChannelPanel({
  protocol,
  frames,
}: {
  protocol: "dmx" | "sbus";
  frames: readonly FramingFrame[];
}) {
  const { t } = useI18n();
  const [loaded, setLoaded] = useState(false);
  return (
    <details
      data-protocol-tool={protocol}
      className="border-t pt-3"
      onToggle={(event) => {
        if (event.currentTarget.open) setLoaded(true);
      }}
    >
      <summary className="cursor-pointer text-sm font-medium">
        {t(`workbench.channels.${protocol}`)}
      </summary>
      {loaded && (
        <Suspense fallback={<p role="status">{t("common.loading")}</p>}>
          <ChannelFrameTool protocol={protocol} frames={frames} />
        </Suspense>
      )}
    </details>
  );
}

export function ProtocolFieldsTool({
  frames,
  inspection,
  liveFields,
  workspaceChart,
  draftOperationId,
  readOperationInput,
  fileAccess,
  modbusTimeline,
  modbusSlave,
  sourceSelection,
  onRevealSource,
}: {
  frames: readonly FramingFrame[];
  inspection?: FramingInspection;
  liveFields?: LiveFieldInput;
  workspaceChart?: WorkspaceChartBinding;
  draftOperationId?: string;
  readOperationInput?: OperationInputReader;
  fileAccess?: ProtocolDefinitionFileAccess;
  modbusTimeline?: ModbusTransactionAccess;
  modbusSlave?: ModbusSlaveAccess;
  sourceSelection?: ChartSourceSelection;
  onRevealSource?: ChartSourceReveal;
}) {
  const { t } = useI18n();
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [loadedMidi, loadMidi] = useState(false);
  const [loadedEscapes, loadEscapes] = useState(false);
  const [traceOpen, setTraceOpen] = useState(false);
  return (
    <Suspense fallback={<p role="status">{t("common.loading")}</p>}>
      <details
        className="rounded-md border p-3"
        onToggle={(event) => setCatalogOpen(event.currentTarget.open)}
      >
        <summary className="cursor-pointer text-sm font-medium">
          {t("workbench.catalog.title")}
        </summary>
        {catalogOpen && (
          <Suspense fallback={<p role="status">{t("common.loading")}</p>}>
            <ProtocolCatalog
              access={{
                session: !!modbusTimeline,
                readOnly: !!modbusTimeline?.followOnly,
                raw: !!modbusTimeline?.feed?.sourceKey,
                master: !!modbusTimeline?.available,
                slave: !!modbusSlave?.available,
              }}
            />
          </Suspense>
        )}
      </details>
      <ProtocolFieldPreview
        draftOperationId={draftOperationId}
        readOperationInput={readOperationInput}
        frames={frames}
        workspaceChart={workspaceChart}
        fileAccess={fileAccess}
        inspection={inspection}
        liveFields={liveFields}
        sourceSelection={sourceSelection}
        onRevealSource={onRevealSource}
      />
      <FrameTemplateTool />
      <CrcRecognitionTool />
      <ModbusFrameTool />
      {modbusTimeline?.feed?.sourceKey && (
        <details
          className="rounded-md border p-3"
          data-protocol-tool="trace"
          key={modbusTimeline.feed.sourceKey}
          onToggle={(event) => setTraceOpen(event.currentTarget.open)}
        >
          <summary className="cursor-pointer text-sm font-medium">
            {t("workbench.trace.title")}
          </summary>
          {traceOpen && (
            <Suspense fallback={<p role="status">{t("common.loading")}</p>}>
              <ModbusTraceTool
                source={{
                  items: modbusTimeline.feed.items,
                  target: modbusTimeline.target,
                  configurationRevision: modbusTimeline.configurationRevision,
                  instanceEpoch: modbusTimeline.feed.instanceEpoch,
                }}
              />
            </Suspense>
          )}
        </details>
      )}
      {modbusTimeline && !modbusTimeline.followOnly ? (
        <ModbusTimelineTool access={modbusTimeline} />
      ) : null}
      {modbusTimeline ? (
        <ModbusRegisterTool
          key={modbusTimeline.followOnly ? "follow" : "control"}
          access={modbusTimeline}
        />
      ) : null}
      <ModbusServerTool access={modbusSlave} />
      <details
        data-protocol-tool="escape"
        className="border-t pt-3"
        onToggle={(event) => {
          if (event.currentTarget.open) loadEscapes(true);
        }}
      >
        <summary className="cursor-pointer text-sm font-medium">
          {t("workbench.escape.title")}
        </summary>
        {loadedEscapes && (
          <Suspense fallback={<p role="status">{t("common.loading")}</p>}>
            <EscapedFrameTool frames={frames} />
          </Suspense>
        )}
      </details>
      <details
        data-protocol-tool="midi"
        className="border-t pt-3"
        onToggle={(event) => {
          if (event.currentTarget.open) loadMidi(true);
        }}
      >
        <summary className="cursor-pointer text-sm font-medium">
          {t("workbench.midi.title")}
        </summary>
        {loadedMidi && (
          <Suspense fallback={<p role="status">{t("common.loading")}</p>}>
            <MidiTool frames={frames} />
          </Suspense>
        )}
      </details>
      <ChannelPanel protocol="dmx" frames={frames} />
      <ChannelPanel protocol="sbus" frames={frames} />
      <NmeaTool />
      <AtTool />
    </Suspense>
  );
}
