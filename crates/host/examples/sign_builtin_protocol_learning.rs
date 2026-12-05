//! 从参考清单生成独立标识的首方协议学习包。
#[path = "support/protocol_learning_package.rs"]
mod protocol_learning_package;
#[path = "support/reference_package.rs"]
mod reference_package;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    reference_package::sign(
        "sign_builtin_protocol_learning",
        &protocol_learning_package::manifest("swb.builtin.protocol-learning")?,
        None,
        &[],
    )
}
