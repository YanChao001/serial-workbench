use super::*;

pub(super) fn validate(snapshot: &SessionSnapshot) -> HostResult<()> {
    if snapshot.configuration.flow_control == FlowControl::RtsCts {
        return Err(HostError::new("CONTROL_CONFLICT", "Flow control owns RTS"));
    }
    if !snapshot.capabilities.rts || !snapshot.capabilities.drain {
        return Err(HostError::new(
            "UNSUPPORTED_CAPABILITY",
            "RS-485 requires RTS and drain",
        ));
    }
    if snapshot.capabilities.driver_rs485.is_some() {
        return Err(HostError::new("CONTROL_CONFLICT", "Driver owns RTS"));
    }
    Ok(())
}

pub(super) struct Turnaround<'a> {
    pub session: &'a Session,
    pub token: &'a ControlToken,
    pub service: &'a TransmissionService,
    pub accepted: &'a AcceptedCall,
    pub runtime: &'a Runtime,
    pub direction: Rs485Turnaround,
    pub wait: Duration,
}

impl Turnaround<'_> {
    fn annotate_echo(&self, first: u64, last: u64, bytes: ByteRange) -> HostResult<U64> {
        self.session.source.append_boundary(
            self.service.devices.meta(self.session)?,
            SourceBoundary::Control(object(&serde_json::json!({
                "kind":"rs485Echo",
                "operationId": self.accepted.operation.operation_id,
                "firstEventSeq":first.to_string(),
                "lastEventSeq":last.to_string(),
                "byteStart":bytes.start,
                "byteEnd":bytes.end,
            }))?),
        )
    }

    fn deadline(&self, ms: U64) -> u64 {
        self.service.now().saturating_add(ms.get() * 1_000_000)
    }

    fn rts(value: bool) -> ControlCommand {
        ControlCommand::SetLine {
            line: ControlLine::Rts,
            value,
        }
    }

    fn confirm(result: BackendResult<ControlResult>, value: bool) -> HostResult<()> {
        match result {
            Ok(ControlResult::Line {
                line: ControlLine::Rts,
                value: actual,
            }) if actual == value => Ok(()),
            Ok(ControlResult::LineUnknown { error, .. }) => Err(error),
            Err(error) => Err(*error.error),
            _ => Err(HostError::new("CONTROL_UNKNOWN", "RTS level not confirmed")),
        }
    }

    async fn transmit(
        &self,
        payload: WritePayload,
        assertion: BackendResult<ControlResult>,
        mark: Arc<OnceLock<u64>>,
        admission: BackendAdmission,
    ) -> HostResult<BackendResult<BackendWrite>> {
        Self::confirm(assertion, self.direction.tx_rts)?;
        if self.direction.before_ms.get() != 0 {
            self.service
                .wait_control_delay(
                    self.accepted,
                    self.token,
                    self.runtime,
                    self.deadline(self.direction.before_ms),
                )
                .await?;
        }
        // The device owner rechecks cancellation, lease, grants and dispatch window before writing.
        Ok(self
            .session
            .write_observed(payload, self.wait, admission, Some(mark))
            .await)
    }

    pub(super) async fn send(
        &self,
        payload: WritePayload,
        admission: BackendAdmission,
    ) -> HostResult<(TxSettlement, OperationState)> {
        let length = payload.len();
        let _change = {
            let snapshot = self.session.snapshot.lock().map_err(|_| invalid())?;
            // A configuration queued ahead of this turn may now own RTS.
            if let Err(error) = validate(&snapshot) {
                return Ok((rejected(error), OperationState::Interrupted));
            }
            self.session.begin_control_change()
        };
        let mut control = self
            .service
            .backend_admission(self.accepted, self.token, self.runtime);
        // Driving RTS already claims the bus. Only restoration may outlive the dispatch window.
        control.dispatch_fence = admission.dispatch_fence;
        let assertion = match self
            .session
            .control_outcome(Self::rts(self.direction.tx_rts), Some(control))
            .await
        {
            Ok(outcome) => outcome,
            // Owner definitively did not start. Do not touch the line after a denied admission.
            Err(error) => {
                return Ok((
                    rejected(error),
                    written_state(TxOutcome::Rejected, self.token),
                ));
            }
        };
        let mark = Arc::new(OnceLock::new());
        let result = self
            .transmit(payload.clone(), assertion, mark.clone(), admission)
            .await;
        let sent = match &result {
            Ok(Ok(write)) => !write.accepted_ranges.is_empty() || !write.unknown_ranges.is_empty(),
            Ok(Err(_)) => true,
            Err(_) => false,
        };
        let mut drained = true;
        if sent {
            drained = matches!(
                self.session
                    .finish_transmission(self.wait.min(Duration::from_secs(10)))
                    .await,
                Ok(ControlResult::Drained {
                    status: ControlStatus::Confirmed,
                    error: None
                })
            );
            crate::clock::wait_until(
                self.service.devices.inner.clock.as_ref(),
                self.deadline(self.direction.after_ms),
            )
            .await;
        }
        // Even a failed assertion may have reached the adapter. Always settle the direction first.
        let end = self.session.source.next_event_seq();
        let receive = !self.direction.tx_rts;
        let restored = Self::confirm(
            self.session.control(Self::rts(receive), None).await,
            receive,
        )
        .is_ok();
        let mut settlement = match result {
            Ok(write) => write_settlement(write, length)?,
            Err(error) => rejected(error),
        };
        let state = if !drained || !restored {
            self.session.snapshot.lock().map_err(|_| invalid())?.tx_gate = TxGate::ControlUnknown;
            self.service.devices.persist(self.session).await?;
            settlement.backend_error = Some(HostError::new(
                "CONTROL_UNKNOWN",
                if !restored {
                    "RS-485 receive direction not confirmed"
                } else {
                    "RS-485 drain not confirmed"
                },
            ));
            OperationState::Unknown
        } else {
            if settlement.outcome == TxOutcome::Accepted
                && settlement.backend_error.is_none()
                && let (Some(&first), Some(end)) = (mark.get(), end)
                && let Some(range) = self.session.source.rs485_echo_range(first, end, &payload)
            {
                // 仅附加显示提示。标记失败不影响原始字节、操作结算及接收方向。
                let _ = self.annotate_echo(first, end - 1, range);
            }
            written_state(settlement.outcome, self.token)
        };
        Ok((settlement, state))
    }
}

fn rejected(error: HostError) -> TxSettlement {
    TxSettlement {
        outcome: TxOutcome::Rejected,
        accepted_ranges: vec![],
        unknown_ranges: vec![],
        backend_error: Some(error),
    }
}
