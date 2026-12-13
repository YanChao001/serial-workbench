use serde_json::{Value, json};
use serial_workbench_core::{Call, ChildCall, Operation, RpcReply, U64};

fn port_name_binding() -> Value {
    json!({
        "bindingId":"binding", "hostId":"host", "deviceId":"old-device",
        "fingerprint":{"transport":"serial","evidence":"unreliable"},
        "configuration":serial_workbench_core::SerialConfiguration::default(),
        "reconnect":serial_workbench_core::ReconnectPolicy::default()
    })
}

#[test]
fn device_binding_port_name_is_optional_non_null_and_keeps_unknown_fields_closed() {
    use serial_workbench_core::DeviceBinding;
    let original = port_name_binding();
    let binding: DeviceBinding = serde_json::from_value(original.clone()).unwrap();
    assert_eq!(serde_json::to_value(binding).unwrap(), original);
    let mut selected = original.clone();
    selected["portName"] = json!("COM5");
    let binding: DeviceBinding = serde_json::from_value(selected.clone()).unwrap();
    binding.validate().unwrap();
    assert_eq!(serde_json::to_value(binding).unwrap(), selected);
    selected["portName"] = Value::Null;
    assert!(serde_json::from_value::<DeviceBinding>(selected).is_err());
    let mut unknown = original;
    unknown["portNmae"] = json!("COM5");
    assert!(serde_json::from_value::<DeviceBinding>(unknown).is_err());
}

#[test]
fn device_binding_port_name_validates_utf8_bytes_without_accepting_blank_or_controls() {
    use serial_workbench_core::DeviceBinding;
    let limit = format!("{}a", "口".repeat(341));
    assert_eq!(limit.len(), 1024);
    let mut value = port_name_binding();
    value["portName"] = json!(limit);
    serde_json::from_value::<DeviceBinding>(value.clone())
        .unwrap()
        .validate()
        .unwrap();
    for invalid in [
        "".into(),
        " \u{a0}".into(),
        "COM5\n".into(),
        "COM\0".into(),
        format!("{limit}b"),
    ] {
        value["portName"] = json!(invalid);
        assert_eq!(
            serde_json::from_value::<DeviceBinding>(value.clone())
                .unwrap()
                .validate()
                .unwrap_err()
                .code,
            "INVALID_ARGUMENT"
        );
    }
}

#[test]
fn terminal_encodings_default_to_utf8_and_preserve_explicit_auto_detection() {
    use serial_workbench_core::{TerminalSettings, TextEncoding, WorkspaceView};
    let old = json!({"receiveMode":"text","sendMode":"text","lineEnding":{"kind":"none"}});
    let settings: TerminalSettings = serde_json::from_value(old).unwrap();
    assert_eq!(settings.receive_encoding, Some(TextEncoding::Utf8));
    assert_eq!(settings.send_encoding, TextEncoding::Utf8);
    let mut value = serde_json::to_value(settings).unwrap();
    value["receiveEncoding"] = Value::Null;
    value["sendEncoding"] = json!("gbk");
    let selected: TerminalSettings = serde_json::from_value(value.clone()).unwrap();
    assert_eq!(selected.receive_encoding, None);
    assert_eq!(selected.send_encoding, TextEncoding::Gbk);
    assert_eq!(serde_json::to_value(selected).unwrap(), value);
    value["sendEncoding"] = json!("auto");
    assert!(serde_json::from_value::<TerminalSettings>(value).is_err());
    let view: WorkspaceView = serde_json::from_value(json!({
        "id":"view", "name":"View", "color":"#7C3AED", "icon":"terminal", "pinned":false,
        "receiveMode":"text", "sendMode":"text", "bindingId":"binding",
    }))
    .unwrap();
    assert_eq!(view.receive_encoding, Some(TextEncoding::Utf8));
    assert_eq!(view.send_encoding, TextEncoding::Utf8);
}

#[test]
fn query_action_results_and_selectors_are_concrete() {
    use serial_workbench_core::*;
    let value =
        json!({"kind":"authorization_changed","value":{"grantRevision":"9007199254740993"}});
    let result: ActionResult = serde_json::from_value(value.clone()).unwrap();
    assert_eq!(serde_json::to_value(result).unwrap(), value);
    assert!(serde_json::from_value::<ActionResult>(json!({"arbitrary":true})).is_err());
    assert!(serde_json::from_value::<OperationGetParams>(json!({"operationId":"op","actorId":"actor","requestId":"33333333-3333-4333-8333-333333333333","requestContext":"token"})).is_err());
    let mut envelope = call();
    envelope.as_object_mut().unwrap().remove("requestContext");
    envelope["actionId"] = json!("stream.read");
    let query: Query = serde_json::from_value(envelope).unwrap();
    assert_eq!(
        RpcRequest::Query(query.clone()).required_channel().unwrap(),
        RequestChannel::Raw
    );
    assert_eq!(
        RpcRequest::StateSnapshot(query)
            .required_channel()
            .unwrap_err()
            .code,
        "INVALID_ARGUMENT"
    );
}

#[test]
fn builtin_specs_borrow_the_same_immutable_cache_for_both_dialects() {
    use serial_workbench_core::*;
    for (index, action) in BuiltinAction::ALL.into_iter().enumerate() {
        assert!(std::ptr::eq(action.spec(), &builtin_catalog()[index]));
        let modern = action.spec_with_dialect(SchemaDialect::Draft202012);
        assert!(std::ptr::eq(
            modern,
            action.spec_with_dialect(SchemaDialect::Draft202012)
        ));
        assert_eq!(modern.action_id, action.spec().action_id);
    }
}

#[test]
fn typed_catalog_schema_dialects_keep_correct_target_dependency_keyword() {
    use serial_workbench_core::*;
    let old = schema_for::<Target>(SchemaDialect::Draft07);
    let current = schema_for::<Target>(SchemaDialect::Draft202012);
    assert!(old.get("dependencies").is_some());
    assert!(old.get("dependentRequired").is_none());
    assert!(current.get("dependentRequired").is_some());
    assert!(current.get("dependencies").is_none());
    for action in BuiltinAction::ALL {
        for (dialect, schema_url) in [
            (
                SchemaDialect::Draft07,
                "http://json-schema.org/draft-07/schema#",
            ),
            (
                SchemaDialect::Draft202012,
                "https://json-schema.org/draft/2020-12/schema",
            ),
        ] {
            let spec = serde_json::to_value(action.spec_with_dialect(dialect)).unwrap();
            for field in ["inputSchema", "outputSchema"] {
                assert_eq!(spec[field]["$schema"], schema_url, "{action:?} {field}");
            }
            assert_eq!(spec["actionId"], action.action_id());
        }
    }
}

#[test]
fn portable_integer_schemas_preserve_ranges_without_machine_format_annotations() {
    use serial_workbench_core::*;
    for dialect in [SchemaDialect::Draft07, SchemaDialect::Draft202012] {
        for (schema, maximum) in [
            (schema_for::<u8>(dialect), 255u64),
            (schema_for::<u16>(dialect), 65535),
            (schema_for::<u32>(dialect), 4294967295),
        ] {
            assert_eq!(schema["type"], "integer");
            assert_eq!(schema["minimum"], 0);
            assert_eq!(schema["maximum"], maximum);
            assert!(schema.get("format").is_none(), "{schema}");
        }
        let nested = schema_for::<DeviceFingerprint>(dialect);
        assert_eq!(nested["properties"]["vid"]["maximum"], 65535);
        assert!(nested["properties"]["vid"].get("format").is_none());
    }
}

fn call() -> Value {
    json!({"protocolVersion":"1.0","hostId":"host","instanceEpoch":"7","actorId":"actor",
        "requestId":"33333333-3333-4333-8333-333333333333","requestContext":"dG9rZW4",
        "actionId":"session.tx","target":{"hostId":"host","kind":"session","id":"session",
        "sessionId":"session","sessionEpoch":"9007199254740993"},"params":{"bytesBase64":"DQo=","writeWaitMs":"1000"},
        "revealTarget":{"pageId":"workbench"}})
}

#[test]
fn counters_accept_borrowed_and_escaped_decimal_text() {
    for raw in [
        r#""18446744073709551615""#,
        r#""1844674407370955161\u0035""#,
    ] {
        let counter: U64 = serde_json::from_str(raw).unwrap();
        assert_eq!(counter.get(), u64::MAX);
        assert_eq!(
            serde_json::to_string(&counter).unwrap(),
            r#""18446744073709551615""#
        );
    }
    for raw in [r#""\u00300""#, r#""18446744073709551616""#, "42"] {
        assert!(serde_json::from_str::<U64>(raw).is_err(), "{raw}");
    }
}

#[test]
fn counters_roundtrip_without_javascript_precision_loss() {
    let n: U64 = serde_json::from_value(json!("9007199254740993")).unwrap();
    assert_eq!(serde_json::to_value(n).unwrap(), json!("9007199254740993"));
    assert_eq!(
        serde_json::to_value(n.checked_next().unwrap()).unwrap(),
        json!("9007199254740994")
    );
    let max = U64::try_from("18446744073709551615").unwrap();
    assert_eq!(max.checked_next().unwrap_err().code, "COUNTER_EXHAUSTED");
}

#[test]
fn owned_base64_reuses_storage_and_checks_the_same_wire_format() {
    use serial_workbench_core::Bytes;

    let encoded = String::from("AEH/");
    let start = encoded.as_ptr();
    let bytes = Bytes::try_from(encoded).unwrap();
    assert_eq!(bytes.as_str().as_ptr(), start);
    assert_eq!(bytes, Bytes::try_from("AEH/").unwrap());
    for invalid in ["A", "AB==", "AAB=", "===="] {
        assert!(Bytes::try_from(invalid.to_owned()).is_err());
    }
}

#[test]
fn counters_reject_noncanonical_and_out_of_range_values() {
    for value in [
        json!("01"),
        json!("+1"),
        json!("1e3"),
        json!(1),
        json!("18446744073709551616"),
        json!(""),
        json!("-1"),
    ] {
        assert!(
            serde_json::from_value::<U64>(value.clone()).is_err(),
            "{value}"
        );
    }
}

#[test]
fn call_requires_context_epoch_and_reveal_and_checks_target_identity() {
    assert!(serde_json::from_value::<Call>(call()).is_ok());
    for field in ["requestContext", "instanceEpoch", "revealTarget"] {
        let mut value = call();
        value.as_object_mut().unwrap().remove(field);
        assert!(serde_json::from_value::<Call>(value).is_err(), "{field}");
    }
    for field in ["sessionId", "sessionEpoch"] {
        let mut value = call();
        value["target"].as_object_mut().unwrap().remove(field);
        assert!(serde_json::from_value::<Call>(value).is_err(), "{field}");
    }
    let mut value = call();
    value["target"]["id"] = json!("different");
    assert!(
        serde_json::from_value::<Call>(value)
            .unwrap()
            .target
            .validate()
            .is_err()
    );
}

#[test]
fn business_json_rejects_unsafe_numbers_and_optional_nulls() {
    for number in [json!(9007199254740992u64), json!(1.5)] {
        let mut value = call();
        value["params"]["number"] = number;
        assert!(serde_json::from_value::<Call>(value).is_err());
    }
    let mut value = call();
    value["expectedRevision"] = Value::Null;
    assert!(serde_json::from_value::<Call>(value).is_err());
}

#[test]
fn child_call_cannot_override_root_identity_or_execution_mode() {
    let mut value = call();
    for field in ["requestId", "requestContext"] {
        value.as_object_mut().unwrap().remove(field);
    }
    value["taskContext"] = json!("dG9rZW4");
    value["parentOperationId"] = json!("parent");
    value["childKey"] = json!("1");
    assert!(serde_json::from_value::<ChildCall>(value.clone()).is_ok());
    for field in [
        "requestId",
        "requestContext",
        "rootOperationId",
        "executionMode",
    ] {
        let mut invalid = value.clone();
        invalid[field] = json!("forbidden");
        assert!(
            serde_json::from_value::<ChildCall>(invalid).is_err(),
            "{field}"
        );
    }
    value["childKey"] = json!("0");
    assert!(serde_json::from_value::<ChildCall>(value).is_err());
}

#[test]
fn operation_requires_admission_lineage_and_has_no_partial_state() {
    let mut value = json!({"operationId":"op","executionHostId":"host","actorId":"actor",
        "requestId":"33333333-3333-4333-8333-333333333333","admission":{"kind":"request","requestContextDigest":"a".repeat(64)},
        "rootOperationId":"op","childHighWatermark":"0","actionId":"session.tx","target":{"hostId":"host","kind":"host","id":"host"},
        "executionMode":"interactive","state":"queued","revision":"1","revealTarget":{"pageId":"workbench"},
        "acceptedAt":"2026-11-07T00:00:00Z","owner":{"kind":"host","id":"host"}});
    assert!(serde_json::from_value::<Operation>(value.clone()).is_ok());
    for field in ["admission", "rootOperationId", "childHighWatermark"] {
        let mut invalid = value.clone();
        invalid.as_object_mut().unwrap().remove(field);
        assert!(
            serde_json::from_value::<Operation>(invalid).is_err(),
            "{field}"
        );
    }
    value["state"] = json!("partial");
    assert!(serde_json::from_value::<Operation>(value).is_err());
}

#[test]
fn reply_boolean_discriminant_matches_payload() {
    assert!(
        serde_json::from_value::<RpcReply>(
            json!({"ok":false,"error":{"code":"NOT_FOUND","message":"Missing","retryable":false}})
        )
        .is_ok()
    );
    assert!(
        serde_json::from_value::<RpcReply>(
            json!({"ok":true,"error":{"code":"NOT_FOUND","message":"Missing","retryable":false}})
        )
        .is_err()
    );
    assert!(
        serde_json::from_value::<RpcReply>(json!({"ok":true,"result":{"arbitrary":"success"}}))
            .is_err()
    );
}

#[test]
fn timestamp_rejects_nonexistent_calendar_dates() {
    for value in [
        "2026-02-29T00:00:00Z",
        "2026-02-31T00:00:00Z",
        "2100-02-29T00:00:00Z",
        "2026-04-31T00:00:00Z",
    ] {
        assert!(
            serde_json::from_value::<serial_workbench_core::Timestamp>(json!(value)).is_err(),
            "{value}"
        );
    }
    assert!(
        serde_json::from_value::<serial_workbench_core::Timestamp>(json!(
            "2000-02-29T00:00:00.123Z"
        ))
        .is_ok()
    );
}

#[test]
fn timestamp_accepts_utc_rfc3339_forms_and_bounds_leap_seconds() {
    for value in [
        "2026-11-07t00:00:00z",
        "2026-11-07T00:00:00+00:00",
        "2016-12-31T23:59:60Z",
    ] {
        assert!(
            serde_json::from_value::<serial_workbench_core::Timestamp>(json!(value)).is_ok(),
            "{value}"
        );
    }
    for value in [
        "2016-12-30T23:59:60Z",
        "2016-12-31T12:59:60Z",
        "2026-11-07T00:00:00+08:00",
        "2026-11-07T00:00:00-00:00",
    ] {
        assert!(
            serde_json::from_value::<serial_workbench_core::Timestamp>(json!(value)).is_err(),
            "{value}"
        );
    }
}
