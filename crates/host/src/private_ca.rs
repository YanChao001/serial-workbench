use base64::{Engine as _, engine::general_purpose::STANDARD};
use rustls::{ClientConfig, RootCertStore, crypto::ring::default_provider};
use std::sync::Arc;

// Scope a single approved CA to this client. Never add it to the platform store.
pub(crate) fn tls_config(encoded: &str) -> Option<ClientConfig> {
    if encoded.len() > 44 * 1024 {
        return None;
    }
    let der = STANDARD.decode(encoded).ok()?;
    if der.len() as u64 > serial_workbench_core::MAX_CA_CERTIFICATE_BYTES
        || !crate::device::websocket_tls::is_ca_certificate(&der)
    {
        return None;
    }
    let mut roots = RootCertStore::empty();
    roots.add(der.into()).ok()?;
    Some(
        ClientConfig::builder_with_provider(Arc::new(default_provider()))
            .with_safe_default_protocol_versions()
            .ok()?
            .with_root_certificates(roots)
            .with_no_client_auth(),
    )
}
