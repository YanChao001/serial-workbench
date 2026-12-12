use super::format::{
    CaptureSource, MessageIdentity, SettlementKey, SourceIdentity, corrupt, io_error,
};
use base64::Engine as _;
use serial_workbench_core::*;
use std::{collections::HashSet, fmt::Write as _, io::Write};

const LINE_BUDGET: usize = 8 * 1024;

pub(super) struct PlainLog {
    options: PlainTextExportOptions,
    streams: Vec<LineStream>,
    intents: HashSet<SettlementKey>,
}

struct LineStream {
    source: SourceIdentity,
    label: String,
    direction: Direction,
    receipt_only: bool,
    continuity: Option<(U64, Id, U64)>,
    message: Option<MessageIdentity>,
    pending: Option<LogLine>,
}

struct LogLine {
    time: Timestamp,
    time_basis: &'static str,
    first_record: U64,
    last_record: U64,
    start: u64,
    bytes: Vec<u8>,
}

pub(super) struct Data<'a> {
    pub(super) direction: Direction,
    encoded: &'a Bytes,
    pub(super) start: U64,
    pub(super) end: U64,
    message: Option<&'a MessageFragment>,
    receipt_only: bool,
}

impl Data<'_> {
    pub(super) fn decode(&self) -> HostResult<(Vec<u8>, Option<MessageIdentity>)> {
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(self.encoded.as_str())
            .map_err(|_| corrupt())?;
        if self.end.get().checked_sub(self.start.get()) != Some(bytes.len() as u64) {
            return Err(corrupt());
        }
        let message = self
            .message
            .cloned()
            .map(|fragment| MessageIdentity::from_fragment(fragment, self.start.get(), bytes.len()))
            .transpose()?;
        Ok((bytes, message))
    }
}

impl PlainLog {
    pub(super) fn start(
        output: &mut impl Write,
        options: PlainTextExportOptions,
        fingerprint: &Digest,
        sources: &[CaptureSource],
    ) -> HostResult<Self> {
        let encoding = match options.encoding {
            PlainTextEncoding::Utf8 => "UTF-8",
            PlainTextEncoding::Ascii => "ASCII",
            PlainTextEncoding::Latin1 => "ISO-8859-1",
        };
        writeln!(
            output,
            "# Serial Workbench text log v1 source={fingerprint} encoding={encoding}"
        )
        .map_err(io_error)?;
        for source in sources {
            if let Some(device_id) = &source.device_id {
                let declaration = serde_json::json!({
                    "deviceId": device_id,
                    "hostId": source.host_id,
                    "instanceEpoch": source.instance_epoch,
                    "sessionId": source.session_id,
                    "sessionEpoch": source.session_epoch,
                });
                writeln!(output, "# source {declaration}").map_err(io_error)?;
            }
        }
        Ok(Self {
            options,
            streams: Vec::new(),
            intents: HashSet::new(),
        })
    }

    pub(super) fn push(
        &mut self,
        output: &mut impl Write,
        record: &CaptureRecord,
    ) -> HostResult<()> {
        let source = SourceIdentity::entry(&record.entry);
        let ordinal = record.record_ordinal;
        match &record.entry {
            CaptureEntry::Event(event) => {
                if let Some(data) = event_bytes(event) {
                    if self.includes(Some(data.direction)) {
                        if let RawPayload::TxIntent(intent) = &event.payload {
                            self.intents
                                .insert(SettlementKey::intent(source.clone(), intent));
                        }
                        self.push_bytes(output, source, event, ordinal, data)?;
                    }
                } else {
                    self.event_boundary(output, &source, event, ordinal)?;
                }
            }
            CaptureEntry::ReaderGap(gap) => {
                self.flush_source(output, &source, None)?;
                writeln!(
                    output,
                    "# record={ordinal} session={}/{} reader-gap={:?} events=[{}, {})",
                    gap.session_id,
                    gap.session_epoch,
                    gap.reason,
                    gap.missing_event_range.start,
                    gap.missing_event_range.end
                )
                .map_err(io_error)?;
            }
            CaptureEntry::Redacted(record) => {
                let direction = record.byte_range.as_ref().map(|range| range.direction);
                if self.includes(direction) {
                    write_redacted(output, ordinal, record, direction)?;
                }
            }
            CaptureEntry::TxSettlement(settlement) if self.includes(Some(Direction::Tx)) => {
                self.intents
                    .remove(&SettlementKey::receipt(source, &settlement.receipt));
                write_settlement(output, ordinal, &settlement.receipt)?;
            }
            CaptureEntry::TxSettlement(_) => {}
        }
        Ok(())
    }

    fn includes(&self, direction: Option<Direction>) -> bool {
        direction.is_none_or(|direction| {
            self.options
                .direction
                .is_none_or(|selected| direction == selected)
        })
    }

    fn event_boundary(
        &mut self,
        output: &mut impl Write,
        source: &SourceIdentity,
        event: &RawEvent,
        ordinal: U64,
    ) -> HostResult<()> {
        match &event.payload {
            RawPayload::Gap(gap) => {
                self.flush_source(output, source, gap.direction)?;
                if self.includes(gap.direction) {
                    writeln!(
                        output,
                        "{} {} session={}/{} record={ordinal} source-gap={:?}",
                        event.time.received_wall_time,
                        gap.direction.map_or("-", direction_label),
                        event.session_id,
                        event.session_epoch,
                        gap.reason
                    )
                    .map_err(io_error)?;
                }
            }
            RawPayload::ConfigurationBoundary(_) => self.flush_source(output, source, None)?,
            RawPayload::Lifecycle(state) if matches!(state.get("state"), Some(JsonValue::String(state)) if state == "closed" || state == "disconnected") =>
            {
                self.flush_source(output, source, None)?;
            }
            RawPayload::Tx(receipt) if self.includes(Some(Direction::Tx)) => {
                // 旧录制可直接包含 TX 回执，没有对应的发送意图记录。
                if !self
                    .intents
                    .remove(&SettlementKey::receipt(source.clone(), receipt))
                {
                    self.push_bytes(
                        output,
                        source.clone(),
                        event,
                        ordinal,
                        Data {
                            direction: Direction::Tx,
                            encoded: &receipt.bytes_base64,
                            start: receipt.byte_start,
                            end: receipt.byte_end,
                            message: None,
                            receipt_only: true,
                        },
                    )?;
                }
                write_settlement(output, ordinal, receipt)?;
            }
            _ => {}
        }
        Ok(())
    }

    fn flush_source(
        &mut self,
        output: &mut impl Write,
        source: &SourceIdentity,
        direction: Option<Direction>,
    ) -> HostResult<()> {
        for stream in &mut self.streams {
            if stream.source == *source && direction.is_none_or(|which| which == stream.direction) {
                stream.flush(output, self.options.encoding, "partial")?;
                stream.continuity = None;
                stream.message = None;
            }
        }
        Ok(())
    }

    fn push_bytes(
        &mut self,
        output: &mut impl Write,
        source: SourceIdentity,
        event: &RawEvent,
        ordinal: U64,
        data: Data<'_>,
    ) -> HostResult<()> {
        let (bytes, message) = data.decode()?;
        let Data {
            direction,
            start,
            end,
            receipt_only,
            ..
        } = data;
        let position = self
            .streams
            .iter()
            .position(|line| line.source == source && line.direction == direction)
            .unwrap_or_else(|| {
                self.streams.push(LineStream {
                    source,
                    label: format!(
                        "host={}/{} session={}/{}",
                        event.host_id, event.instance_epoch, event.session_id, event.session_epoch
                    ),
                    direction,
                    receipt_only,
                    continuity: None,
                    message: None,
                    pending: None,
                });
                self.streams.len() - 1
            });
        let stream = &mut self.streams[position];
        if stream.receipt_only != receipt_only
            || stream.message != message
            || stream
                .continuity
                .as_ref()
                .is_some_and(|(revision, clock, next)| {
                    *revision != event.configuration_revision
                        || clock != &event.time.clock_id
                        || *next != start
                })
        {
            stream.flush(output, self.options.encoding, "partial")?;
        }
        stream.receipt_only = receipt_only;
        stream.message = message;
        stream.continuity = Some((
            event.configuration_revision,
            event.time.clock_id.clone(),
            end,
        ));
        let (time, basis) = match (self.options.timestamp, &event.time.source_wall_time) {
            (PlainTextTimestamp::Source, Some(time)) => (time, "source"),
            (PlainTextTimestamp::Source, None) => {
                (&event.time.received_wall_time, "received-fallback")
            }
            _ => (&event.time.received_wall_time, "received"),
        };
        let new_line = |start| LogLine {
            time: time.clone(),
            time_basis: basis,
            first_record: ordinal,
            last_record: ordinal,
            start,
            bytes: Vec::new(),
        };
        // 空报文有独立的录制序号与时间，但不占用字节或产生换行符。
        if bytes.is_empty() && stream.message.is_some() {
            stream.pending = Some(new_line(start.get()));
            return stream.flush(output, self.options.encoding, "empty-message");
        }
        for (index, byte) in bytes.into_iter().enumerate() {
            // UTF-8 的码点最多四字节。到达预算时等到下一个开头，或结算无效的连续字节。
            if byte != b'\n'
                && stream.pending.as_ref().is_some_and(|line| {
                    line.bytes.len() >= LINE_BUDGET
                        && (self.options.encoding != PlainTextEncoding::Utf8
                            || byte & 0xc0 != 0x80
                            || line.bytes.len() >= LINE_BUDGET + 3)
                })
            {
                stream.flush(output, self.options.encoding, "continued")?;
            }
            let line = stream
                .pending
                .get_or_insert_with(|| new_line(start.get() + index as u64));
            line.last_record = ordinal;
            line.bytes.push(byte);
            if byte == b'\n' {
                stream.flush(output, self.options.encoding, "line")?;
            }
        }
        Ok(())
    }

    pub(super) fn finish(mut self, output: &mut impl Write) -> HostResult<()> {
        for stream in &mut self.streams {
            stream.flush(output, self.options.encoding, "partial")?;
        }
        Ok(())
    }
}

impl LineStream {
    fn flush(
        &mut self,
        output: &mut impl Write,
        encoding: PlainTextEncoding,
        boundary: &str,
    ) -> HostResult<()> {
        let Some(line) = self.pending.take() else {
            return Ok(());
        };
        let end = line.start + line.bytes.len() as u64;
        let mut body = line.bytes.as_slice();
        if let Some(without_lf) = body.strip_suffix(b"\n") {
            body = without_lf.strip_suffix(b"\r").unwrap_or(without_lf);
        }
        let role = match (self.direction, self.receipt_only) {
            (Direction::Tx, true) => " receipt",
            (Direction::Tx, false) => " intent",
            (Direction::Rx, _) => "",
        };
        let text = render_bytes(body, encoding);
        writeln!(
            output,
            "{} {} {} records={}..{} bytes=[{}, {}) time={} {boundary}{role} | {text}",
            line.time,
            direction_label(self.direction),
            self.label,
            line.first_record,
            line.last_record,
            line.start,
            end,
            line.time_basis
        )
        .map_err(io_error)
    }
}

pub(super) fn event_bytes(event: &RawEvent) -> Option<Data<'_>> {
    let (direction, encoded, start, end, message) = match &event.payload {
        RawPayload::Rx(rx) => (
            Direction::Rx,
            &rx.bytes_base64,
            rx.byte_start,
            rx.byte_end,
            rx.message.as_ref(),
        ),
        RawPayload::TxIntent(tx) => (
            Direction::Tx,
            &tx.bytes_base64,
            tx.byte_start,
            tx.byte_end,
            None,
        ),
        _ => return None,
    };
    Some(Data {
        direction,
        encoded,
        start,
        end,
        message,
        receipt_only: false,
    })
}

fn direction_label(direction: Direction) -> &'static str {
    match direction {
        Direction::Rx => "RX",
        Direction::Tx => "TX",
    }
}

fn write_settlement(output: &mut impl Write, ordinal: U64, receipt: &TxReceipt) -> HostResult<()> {
    writeln!(
        output,
        "# record={ordinal} TX session={}/{} bytes=[{}, {}) outcome={:?} operation={}",
        receipt.session_id,
        receipt.session_epoch,
        receipt.byte_start,
        receipt.byte_end,
        receipt.outcome,
        receipt.operation_id
    )
    .map_err(io_error)
}

fn write_redacted(
    output: &mut impl Write,
    ordinal: U64,
    record: &CaptureRedactedRecord,
    direction: Option<Direction>,
) -> HostResult<()> {
    write!(
        output,
        "{} {} host={}/{} session={}/{} records={ordinal}..{ordinal} time=recorded",
        record.timestamp,
        direction.map_or("-", direction_label),
        record.host_id,
        record.instance_epoch,
        record.session_id,
        record.session_epoch
    )
    .map_err(io_error)?;
    if let Some(range) = &record.byte_range {
        write!(output, " bytes=[{}, {})", range.start, range.end).map_err(io_error)?;
    }
    match &record.result {
        CaptureRedactedResult::Text { text, .. } => {
            let mut visible = String::with_capacity(text.len());
            append_visible(&mut visible, text.chars());
            writeln!(output, " redacted | {visible}").map_err(io_error)
        }
        CaptureRedactedResult::Omitted { reason } => {
            writeln!(output, " omitted={reason:?}").map_err(io_error)
        }
    }
}

fn render_bytes(mut bytes: &[u8], encoding: PlainTextEncoding) -> String {
    let mut text = String::with_capacity(bytes.len());
    match encoding {
        PlainTextEncoding::Utf8 => {
            while !bytes.is_empty() {
                match std::str::from_utf8(bytes) {
                    Ok(valid) => {
                        append_visible(&mut text, valid.chars());
                        break;
                    }
                    Err(error) => {
                        let (prefix, tail) = bytes.split_at(error.valid_up_to());
                        append_visible(
                            &mut text,
                            std::str::from_utf8(prefix)
                                .expect("validated UTF-8 prefix")
                                .chars(),
                        );
                        let (invalid, rest) =
                            tail.split_at(error.error_len().unwrap_or(tail.len()));
                        for byte in invalid {
                            write!(text, "\\x{byte:02X}").unwrap();
                        }
                        bytes = rest;
                    }
                }
            }
        }
        PlainTextEncoding::Ascii => {
            for &byte in bytes {
                if byte.is_ascii() {
                    append_visible(&mut text, [char::from(byte)]);
                } else {
                    write!(text, "\\x{byte:02X}").unwrap();
                }
            }
        }
        PlainTextEncoding::Latin1 => {
            append_visible(&mut text, bytes.iter().copied().map(char::from))
        }
    }
    text
}

fn append_visible(output: &mut String, chars: impl IntoIterator<Item = char>) {
    for ch in chars {
        match ch {
            '\\' => output.push_str("\\\\"),
            '\t' => output.push_str("\\t"),
            '\r' => output.push_str("\\r"),
            '\n' => output.push_str("\\n"),
            ch if ch.is_control() => write!(output, "\\u{{{:X}}}", u32::from(ch)).unwrap(),
            ch => output.push(ch),
        }
    }
}
