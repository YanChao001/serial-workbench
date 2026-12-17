use super::{json, recorded_exchange::RecordedExchange};

#[tokio::test]
#[ignore = "Requires SWB_NODE_RUNTIME_TEST_ROOT and the compiled AT state example"]
async fn host_at_state_replays_confirmed_exchange() {
    RecordedExchange {
        package: "swb.market.at-state",
        action: "inspect",
        example: "reference-at-state",
        query: b"AT+CREG?\r\n",
        prefix: b"RIN",
        suffix: b"G\r\n+CREG: 2,1\r\nOK\r\n",
        expected: |first,last| json!({
            "outcome":"trace",
            "steps":[
                {"line":1,"firstRxSeq":first,"lastRxSeq":last,"kind":"urc","state":"waiting","code":"RING"},
                {"line":2,"firstRxSeq":last,"lastRxSeq":last,"kind":"response","state":"waiting","code":"+CREG"},
                {"line":3,"firstRxSeq":last,"lastRxSeq":last,"kind":"result","state":"complete","code":"OK"}
            ]
        }),
    }.verify().await;
}
