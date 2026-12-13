mod discovery;
pub mod identity;
mod observability;
pub(crate) mod plugin_transport;
mod reconnect;
pub mod serial;
pub(crate) mod sessions;
pub mod virtual_backend;
pub(crate) mod websocket_tls;
pub use discovery::{DeviceDirectory, RecentConnections};
pub use identity::{IdentityMatcher, MatchResult};
pub use reconnect::{ReconnectDecision, ReconnectGate, ReconnectResponsibility};
pub use sessions::{BindingResolver, DeviceService, TransportOpener};

mod runtime;
pub(crate) use runtime::DeviceLocation;
pub use runtime::{DeviceProvider, DeviceRuntime};
