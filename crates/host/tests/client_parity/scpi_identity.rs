use super::{json, recorded_exchange::RecordedExchange};

#[tokio::test]
#[ignore = "Requires SWB_NODE_RUNTIME_TEST_ROOT and the compiled SCPI identity example"]
async fn host_scpi_identity_reads_only_confirmed_exchange() {
    RecordedExchange {
        package: "swb.market.scpi-identity",
        example: "reference-scpi-identity",
        query: b"*IDN?\r\n",
        prefix: b"ACME,DMM,SN-",
        suffix: b"007,V2\r\n",
        expected: |first, last| {
            json!({
                "outcome":"identified","manufacturer":"ACME","model":"DMM",
                "serialNumber":"SN-007","firmware":"V2",
                "firstRxSeq":first,"lastRxSeq":last,
            })
        },
    }
    .verify()
    .await;
}
