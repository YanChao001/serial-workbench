//! Read a revision-bound trust anchor selection for one WSS open.
use crate::{auth::AuthenticatedActor, files::FileService};
use base64::{Engine as _, engine::general_purpose::STANDARD};
use rustls::{RootCertStore, pki_types::CertificateDer};
use serial_workbench_core::{
    HostError, HostResult, JsonValue, MAX_CA_CERTIFICATE_BYTES, ObjectRef,
};

pub(super) mod grants;

mod certificate_usage;
pub(crate) use certificate_usage::is_ca_certificate;
#[cfg(target_os = "linux")]
mod linux_identity;
#[cfg(target_os = "macos")]
mod macos_identity;
#[cfg(any(windows, target_os = "macos", target_os = "linux"))]
mod system_wss;
#[cfg(all(test, any(windows, target_os = "macos", target_os = "linux")))]
pub(crate) mod test_peer;
#[cfg(windows)]
mod windows_identity;
#[cfg(all(test, windows))]
pub(super) use system_wss::TestCertificateStore;
#[cfg(any(windows, target_os = "macos", target_os = "linux"))]
pub(super) use system_wss::open_with_identity;

#[cfg(any(windows, target_os = "macos", target_os = "linux"))]
type CheckAuthorization = std::sync::Arc<dyn Fn() -> HostResult<()> + Send + Sync>;

#[cfg(any(windows, target_os = "linux"))]
fn ecdsa_der(raw: &[u8], width: usize) -> Option<Vec<u8>> {
    if !matches!(width, 32 | 48) || raw.len() != width * 2 {
        return None;
    }
    // System providers return fixed-width r || s, while TLS uses a DER sequence.
    let mut der = vec![0x30, 0];
    for integer in raw.chunks_exact(width) {
        let start = integer
            .iter()
            .position(|byte| *byte != 0)
            .unwrap_or(width - 1);
        let value = &integer[start..];
        let pad = value[0] & 0x80 != 0;
        der.extend([0x02, (value.len() + usize::from(pad)) as u8]);
        if pad {
            der.push(0);
        }
        der.extend_from_slice(value);
    }
    der[1] = (der.len() - 2) as u8;
    Some(der)
}

const MAX_CERTIFICATES: usize = 8;
const BEGIN: &str = "-----BEGIN CERTIFICATE-----";
const END: &str = "-----END CERTIFICATE-----";

pub(crate) fn read_ca_certificates(
    files: &FileService,
    reference: &ObjectRef,
    actor: &AuthenticatedActor,
    check: impl Fn() -> HostResult<()>,
) -> HostResult<JsonValue> {
    check()?;
    if reference.kind.as_str() != "file" || reference.revision.is_none_or(|rev| rev.get() == 0) {
        return Err(invalid());
    }
    let metadata = files.metadata(reference, actor)?;
    if !(1..=MAX_CA_CERTIFICATE_BYTES).contains(&metadata.length.get()) {
        return Err(invalid());
    }
    let mut file = files.open_fixed_checked(reference, actor, &check)?;
    if !(1..=MAX_CA_CERTIFICATE_BYTES).contains(&file.len()) {
        return Err(invalid());
    }
    let mut bytes = Vec::with_capacity(file.len() as usize);
    while (bytes.len() as u64) < file.len() {
        check()?;
        let offset = bytes.len() as u64;
        bytes.extend(file.read_chunk(offset, ((file.len() - offset) as usize).min(16 * 1024))?);
    }
    check()?;
    parse_ca_certificates(&bytes).map(JsonValue::Array)
}

fn parse_ca_certificates(bytes: &[u8]) -> HostResult<Vec<JsonValue>> {
    let mut roots = RootCertStore::empty();
    let mut certificates = Vec::new();
    let mut add = |der: &[u8]| {
        roots
            .add(CertificateDer::from(der))
            .map_err(|_| invalid())?;
        certificates.push(JsonValue::String(STANDARD.encode(der)));
        Ok::<(), HostError>(())
    };
    if let Ok(text) = std::str::from_utf8(bytes) {
        let mut remaining = text.trim_ascii();
        for _ in 0..MAX_CERTIFICATES {
            if remaining.is_empty() {
                break;
            }
            let (body, tail) = remaining
                .strip_prefix(BEGIN)
                .and_then(|rest| rest.split_once(END))
                .ok_or_else(invalid)?;
            let joined: String = body.split_ascii_whitespace().collect();
            let der = STANDARD.decode(joined).map_err(|_| invalid())?;
            add(&der)?;
            remaining = tail.trim_ascii();
        }
        if !remaining.is_empty() || certificates.is_empty() {
            return Err(invalid());
        }
    } else {
        add(bytes)?;
    }
    Ok(certificates)
}

fn invalid() -> HostError {
    HostError::new(
        "INVALID_ARGUMENT",
        "Select a PEM or DER CA certificate file of up to 32 KiB",
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_certificates_and_rejects_private_or_unrelated_sections() {
        let fixture: serde_json::Value = serde_json::from_str(include_str!(
            "../../../../scripts/test-fixtures/device-websocket-certificates.json"
        ))
        .unwrap();
        let ca = fixture["ca"].as_str().unwrap();
        let parsed = parse_ca_certificates(ca.as_bytes()).unwrap();
        let JsonValue::String(encoded) = &parsed[0] else {
            panic!("Expected DER")
        };
        let der = STANDARD.decode(encoded).unwrap();
        assert_eq!(parse_ca_certificates(&der).unwrap(), parsed);
        assert_eq!(
            parse_ca_certificates(ca.repeat(8).as_bytes())
                .unwrap()
                .len(),
            8
        );
        for rejected in [
            String::new(),
            ca.repeat(9),
            format!("{ca}\n-----BEGIN PRIVATE KEY-----\nAA==\n-----END PRIVATE KEY-----"),
            format!("{BEGIN}\nAA==\n{END}"),
        ] {
            assert_eq!(
                parse_ca_certificates(rejected.as_bytes()).unwrap_err().code,
                "INVALID_ARGUMENT"
            );
        }
    }
}
