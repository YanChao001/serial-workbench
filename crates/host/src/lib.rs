//! Independent Host runtime.
pub mod auth;
pub mod capture;
mod capture_api;
pub mod client_effects;
pub mod clock;
#[cfg(any(windows, target_os = "linux", target_os = "macos"))]
mod credential_store;
#[cfg(target_os = "macos")]
mod darwin_signature;
mod derived;
pub mod device;
pub mod dispatch;
mod documents;
pub mod files;
mod https;
pub mod ipc;
pub mod lan;
mod limits;
#[cfg(target_os = "linux")]
mod linux_exec_image;
#[cfg(target_os = "linux")]
#[doc(hidden)]
pub mod linux_tool_owner;
#[cfg(target_os = "macos")]
mod macos_tool_image;
#[cfg(target_os = "macos")]
#[doc(hidden)]
pub mod macos_tool_owner;
pub mod marketplace;
pub mod metrics;
pub mod node_backend;
pub mod node_packages;
pub mod node_runtime;
#[cfg(test)]
mod node_test_gates;
mod private_ca;
#[cfg(any(windows, target_os = "linux", target_os = "macos"))]
mod reference_esptool;
pub mod registry;
pub mod settings;
pub mod state;
pub mod storage;
pub mod stream;
#[cfg(any(windows, target_os = "linux", target_os = "macos"))]
mod tool_process;
mod transfer_readback;
pub mod transmission;
pub mod workspace;
pub use dispatch::Host;
#[cfg(test)]
extern crate self as serial_workbench_host;
#[cfg(test)]
#[path = "../tests/support/mod.rs"]
mod test_support;
