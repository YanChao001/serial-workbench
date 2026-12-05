//! 制作独立市场身份的签名协议学习包。
#[path = "support/protocol_learning_package.rs"]
mod protocol_learning_package;
#[path = "support/reference_package.rs"]
mod reference_package;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    reference_package::sign(
        "sign_market_protocol_learning",
        &protocol_learning_package::manifest("swb.market.protocol-learning")?,
        None,
        &[],
    )
}
