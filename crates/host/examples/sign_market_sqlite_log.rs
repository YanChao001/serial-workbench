//! Generates a separately signed capture-format package for market acceptance.
#[path = "support/reference_package.rs"]
mod reference_package;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    reference_package::sign(
        "sign_market_sqlite_log",
        include_bytes!("../../../packages/plugin-sdk/examples/reference-sqlite-log/manifest.json"),
        None,
        &[],
    )
}
