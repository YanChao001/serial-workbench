use base64::{Engine as _, engine::general_purpose::STANDARD};
use serial_workbench_core::*;

// One subscription per direction. Any error ends the link; a partial message
// is never flushed, even when the subscription ends normally.
#[derive(Default)]
pub(super) struct Assembly {
    source: Option<(Id, U64, Id, U64)>,
    last_seq: Option<U64>,
    next_byte: Option<U64>,
    pending: Option<(MessageFragment, U64, Vec<u8>)>,
}

fn gap() -> HostError {
    HostError::new(
        "SERIAL_BRIDGE_GAP",
        "Incomplete or inconsistent bridge input",
    )
}

impl Assembly {
    pub(super) fn push(
        &mut self,
        item: &StreamItem,
        messages: bool,
    ) -> HostResult<Option<Vec<u8>>> {
        let StreamItem::Source { event } = item else {
            return Err(gap());
        };
        let (host, instance, session, epoch) = self.source.get_or_insert_with(|| {
            (
                event.host_id.clone(),
                event.instance_epoch,
                event.session_id.clone(),
                event.session_epoch,
            )
        });
        if *host != event.host_id
            || *instance != event.instance_epoch
            || *session != event.session_id
            || *epoch != event.session_epoch
            || self
                .last_seq
                .is_some_and(|seq| seq.get().checked_add(1) != Some(event.event_seq.get()))
        {
            return Err(gap());
        }
        self.last_seq = Some(event.event_seq);
        let data = match &event.payload {
            RawPayload::Gap(_) => return Err(gap()),
            RawPayload::ConfigurationBoundary(_) if self.pending.is_some() => return Err(gap()),
            RawPayload::Rx(data) => data,
            _ => return Ok(None),
        };
        let len = data
            .byte_end
            .get()
            .checked_sub(data.byte_start.get())
            .ok_or_else(gap)?;
        if self.next_byte.is_some_and(|next| next != data.byte_start)
            || messages != data.message.is_some()
            || (!messages && self.pending.is_some())
            || len > TX_MAX_BYTES as u64
            || data.bytes_base64.as_str().len() != (len as usize).div_ceil(3) * 4
        {
            return Err(gap());
        }
        self.next_byte = Some(data.byte_end);
        // A complete empty datagram advances the event sequence but has no
        // byte-stream representation. Never skip a hole inside a message.
        if len == 0 {
            return match &data.message {
                Some(part)
                    if self.pending.is_none()
                        && part.fragment_offset.get() == 0
                        && part.message_length.get() == 0 =>
                {
                    Ok(None)
                }
                _ => Err(gap()),
            };
        }
        let bytes = STANDARD
            .decode(data.bytes_base64.as_str())
            .map_err(|_| gap())?;
        if bytes.len() != len as usize {
            return Err(gap());
        }
        let Some(part) = &data.message else {
            return Ok(Some(bytes));
        };
        let total = part.message_length.get();
        if total > TX_MAX_BYTES as u64 {
            return Err(HostError::new(
                "SERIAL_BRIDGE_MESSAGE_TOO_LARGE",
                "Message exceeds the session write limit",
            ));
        }
        let (first, revision, buffer) = self.pending.get_or_insert_with(|| {
            (
                part.clone(),
                event.configuration_revision,
                Vec::with_capacity(total as usize),
            )
        });
        if first.message_id != part.message_id
            || first.message_type != part.message_type
            || first.message_length != part.message_length
            || *revision != event.configuration_revision
            || part.fragment_offset.get() != buffer.len() as u64
            || buffer.len() + bytes.len() > total as usize
        {
            return Err(gap());
        }
        buffer.extend_from_slice(&bytes);
        if buffer.len() == total as usize {
            Ok(self.pending.take().map(|(_, _, bytes)| bytes))
        } else {
            Ok(None)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rx(seq: u64, start: u64, offset: u64, total: u64) -> RawEvent {
        let id = Id::try_from("bridge").unwrap();
        RawEvent {
            host_id: id.clone(),
            instance_epoch: 1.into(),
            session_id: id.clone(),
            session_epoch: 2.into(),
            configuration_revision: 3.into(),
            event_seq: seq.into(),
            time: EventTime {
                clock_id: id.clone(),
                source_mono_ns: seq.into(),
                received_wall_time: Timestamp::try_from("2026-11-25T00:00:00Z").unwrap(),
                source_wall_time: None,
                precision: TimePrecision {
                    source: TimeSource::HostRead,
                    resolution_ns: 1.into(),
                    sync_method: "none".into(),
                    offset_estimate_ns: None,
                    offset_error_ns: None,
                    rtt_ns: None,
                },
            },
            payload: RawPayload::Rx(RxPayload {
                bytes_base64: Bytes::try_from("YQ==").unwrap(),
                byte_start: start.into(),
                byte_end: (start + 1).into(),
                message: Some(MessageFragment {
                    message_id: id,
                    fragment_offset: offset.into(),
                    message_length: total.into(),
                    message_type: "binary".into(),
                }),
            }),
        }
    }

    fn source(event: RawEvent) -> StreamItem {
        StreamItem::Source {
            event: Box::new(event),
        }
    }

    #[test]
    fn emits_only_whole_messages_without_filtering_repeated_payloads() {
        let mut reader = Assembly::default();
        assert_eq!(reader.push(&source(rx(4, 10, 0, 2)), true).unwrap(), None);
        let mut tx = rx(5, 11, 0, 1);
        tx.payload = RawPayload::TxIntent(TxIntent {
            operation_id: tx.host_id.clone(),
            bytes_base64: Bytes::try_from("YQ==").unwrap(),
            byte_start: 0.into(),
            byte_end: 1.into(),
        });
        assert_eq!(reader.push(&source(tx), true).unwrap(), None);
        assert_eq!(
            reader.push(&source(rx(6, 11, 1, 2)), true).unwrap(),
            Some(b"aa".to_vec())
        );
        assert_eq!(reader.push(&source(rx(7, 12, 0, 2)), true).unwrap(), None);
        assert_eq!(
            reader.push(&source(rx(8, 13, 1, 2)), true).unwrap(),
            Some(b"aa".to_vec())
        );
    }

    #[test]
    fn only_complete_empty_messages_advance_without_writing() {
        let empty = |seq, start, offset, total| {
            let mut event = rx(seq, start, offset, total);
            let RawPayload::Rx(data) = &mut event.payload else {
                unreachable!()
            };
            data.byte_end = data.byte_start;
            data.bytes_base64 = Bytes::try_from("").unwrap();
            source(event)
        };
        let mut reader = Assembly::default();
        for seq in [1, 2] {
            assert_eq!(reader.push(&empty(seq, 4, 0, 0), true).unwrap(), None);
        }
        assert_eq!(
            reader.push(&source(rx(3, 4, 0, 1)), true).unwrap(),
            Some(vec![b'a'])
        );
        assert!(reader.push(&empty(4, 6, 0, 0), true).is_err());
        assert!(Assembly::default().push(&empty(1, 0, 1, 0), true).is_err());
        assert!(Assembly::default().push(&empty(1, 0, 0, 1), true).is_err());
        let mut partial = Assembly::default();
        assert_eq!(partial.push(&source(rx(1, 0, 0, 2)), true).unwrap(), None);
        assert!(partial.push(&empty(2, 1, 0, 0), true).is_err());
    }

    #[test]
    fn stream_chunks_are_immediate_and_cannot_mix_with_messages() {
        let mut chunk = rx(1, 0, 0, 1);
        let RawPayload::Rx(data) = &mut chunk.payload else {
            unreachable!()
        };
        data.message = None;
        let item = source(chunk);
        assert_eq!(
            Assembly::default().push(&item, false).unwrap(),
            Some(vec![b'a'])
        );
        assert!(Assembly::default().push(&item, true).is_err());
        assert!(
            Assembly::default()
                .push(&source(rx(1, 0, 0, 1)), false)
                .is_err()
        );
    }

    #[test]
    fn rejects_gaps_and_inconsistent_continuations() {
        let mut changed = rx(2, 1, 1, 2);
        changed.session_epoch = 4.into();
        let mut gap_event = rx(2, 1, 1, 2);
        gap_event.payload = RawPayload::Gap(SourceGap {
            reason: SourceGapReason::BackendLoss,
            known_extent: false,
            missing_event_range: None,
            missing_byte_range: None,
            direction: None,
        });
        let reader_gap = StreamItem::ReaderGap {
            gap: ReaderGap {
                host_id: changed.host_id.clone(),
                instance_epoch: 1.into(),
                session_id: changed.session_id.clone(),
                session_epoch: 2.into(),
                reason: ReaderGapReason::ReaderOverflow,
                missing_event_range: ByteRange {
                    start: 2.into(),
                    end: 3.into(),
                },
                missing_byte_ranges: None,
            },
        };
        for item in [
            reader_gap,
            source(gap_event),
            source(changed),
            source(rx(3, 1, 1, 2)),
            source(rx(2, 2, 1, 2)),
            source(rx(2, 1, 0, 2)),
            source(rx(2, 1, 1, 3)),
        ] {
            let mut reader = Assembly::default();
            assert_eq!(reader.push(&source(rx(1, 0, 0, 2)), true).unwrap(), None);
            assert!(reader.push(&item, true).is_err());
        }
        assert!(
            Assembly::default()
                .push(&source(rx(1, 0, 1, 2)), true)
                .is_err()
        );
        assert!(
            Assembly::default()
                .push(&source(rx(1, 0, 0, TX_MAX_BYTES as u64 + 1)), true)
                .is_err()
        );
    }
}
