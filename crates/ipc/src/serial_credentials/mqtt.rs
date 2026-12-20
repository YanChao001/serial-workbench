use super::{
    CredentialBytes, MAX_SEND_BYTES, platform, read_secret_line, save_new, service_key, stdin_pipe,
    validate_mqtt_reference,
};
use serial_workbench_core::{HostError, HostResult, Id};
use std::path::Path;

pub(super) const PREFIX: &str = "SerialWorkbench:mqtt-password:v1:";

/// Match the MQTT provider's canonical authority, with TLS mandatory for credentials.
pub fn validate_mqtt_broker(url: &str) -> HostResult<()> {
    if url.len() <= 300
        && let Ok(parsed) = url::Url::parse(url)
        && parsed.scheme() == "mqtts"
        && parsed.as_str() == url
        && let Some(port) = parsed.port().filter(|port| *port != 0)
        && let Some(host) = parsed.host_str()
        && (matches!(parsed.host(), Some(url::Host::Ipv6(_)))
            || host
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-')))
        && url == format!("mqtts://{host}:{port}")
    {
        return Ok(());
    }
    Err(HostError::new(
        "INVALID_ARGUMENT",
        "Expected a canonical mqtts://host:port broker",
    ))
}

pub fn validate_mqtt_username(username: &str) -> HostResult<()> {
    if username.is_empty() || username.len() > 128 || username.chars().any(char::is_control) {
        return Err(HostError::new(
            "INVALID_ARGUMENT",
            "Expected an MQTT username of 1 to 128 UTF-8 bytes without controls",
        ));
    }
    Ok(())
}

fn target(host_id: &Id, url: &str, username: &str, name: &str) -> HostResult<String> {
    validate_mqtt_broker(url)?;
    validate_mqtt_username(username)?;
    validate_mqtt_reference(name)?;
    Ok(service_key(
        PREFIX,
        &[host_id.as_str(), url, username, name],
    ))
}

fn valid_password(bytes: &[u8]) -> bool {
    (1..=MAX_SEND_BYTES).contains(&bytes.len())
        && !bytes.contains(&b'\r')
        && !bytes.contains(&b'\n')
}

pub fn read_mqtt_password(
    host_id: &Id,
    url: &str,
    username: &str,
    name: &str,
) -> HostResult<CredentialBytes> {
    let bytes = platform::read(&target(host_id, url, username, name)?)?;
    if !valid_password(bytes.as_ref()) {
        return Err(HostError::new(
            "CREDENTIAL_UNAVAILABLE",
            "Stored MQTT password is invalid",
        ));
    }
    Ok(bytes)
}

fn input_error() -> HostError {
    HostError::new(
        "INVALID_ARGUMENT",
        "Pipe one MQTT password (1 to 256 bytes) to stdin and close the pipe",
    )
}

pub fn save_mqtt_password_from_stdin(
    profile: &Path,
    host_id: &Id,
    url: &str,
    username: &str,
    name: &str,
) -> HostResult<()> {
    let key = target(host_id, url, username, name)?;
    let mut password = read_secret_line(stdin_pipe(input_error)?, valid_password, input_error)?;
    save_new(profile, &key, &mut password.0)
}

#[cfg(test)]
mod tests {
    use super::*;

    const URL: &str = "mqtts://broker.example:8883";

    #[test]
    fn mqtt_password_binds_host_broker_username_and_reference() {
        let host = Id::try_from("host").unwrap();
        let key = target(&host, URL, "operator", "data").unwrap();
        assert_ne!(
            key,
            target(&Id::try_from("other").unwrap(), URL, "operator", "data").unwrap()
        );
        assert_ne!(
            key,
            target(&host, "mqtts://broker.example:8884", "operator", "data").unwrap()
        );
        assert_ne!(key, target(&host, URL, "Operator", "data").unwrap());
        assert_ne!(key, target(&host, URL, "operator", "Data").unwrap());
        assert_ne!(key, target(&host, URL, "operato", "rdata").unwrap());
        assert!(!key.contains("operator"));
        assert!(!key.contains("broker.example"));
        assert!(target(&host, URL, "operator", ".bad").is_err());
    }

    #[test]
    fn mqtt_broker_accepts_only_canonical_tls_authorities_with_explicit_ports() {
        for url in [URL, "mqtts://[::1]:8883", "mqtts://127.0.0.1:65535"] {
            validate_mqtt_broker(url).unwrap();
        }
        for url in [
            "mqtt://127.0.0.1:1883",
            "mqtts://broker.example",
            "mqtts://broker.example:0",
            "mqtts://broker.example:08883",
            "mqtts://broker.example:65536",
            "mqtts://broker.example:8883/",
            "mqtts://broker.example:8883?query",
            "mqtts://broker.example:8883#",
            "mqtts://user@broker.example:8883",
            "mqtts://bad_host:8883",
            "mqtts://[0:0:0:0:0:0:0:1]:8883",
            "mqtts://:8883",
        ] {
            assert!(validate_mqtt_broker(url).is_err(), "{url}");
        }
    }

    #[test]
    fn mqtt_username_limits_utf8_bytes_and_rejects_controls() {
        validate_mqtt_username(&"é".repeat(64)).unwrap();
        assert!(validate_mqtt_username(&"é".repeat(65)).is_err());
        for name in ["", "user\n", "user\0", "\u{85}"] {
            assert!(validate_mqtt_username(name).is_err());
        }
    }

    #[test]
    fn mqtt_password_preserves_spaces_and_punctuation_and_rejects_extra_lines() {
        let read = |bytes: &[u8]| read_secret_line(bytes, valid_password, input_error);
        for ending in ["", "\n", "\r\n"] {
            let input = format!(" a:=@! b {ending}");
            let password = read(input.as_bytes()).unwrap();
            assert_eq!(password.as_ref(), b" a:=@! b ");
            assert!(!format!("{password:?}").contains("a:=@"));
        }
        assert!(read(&[b'x'; MAX_SEND_BYTES]).is_ok());
        assert!(read(&[b'x'; MAX_SEND_BYTES + 1]).is_err());
        for invalid in ["", "\n", "mock\r", "mock\nextra", "mock\r\nextra"] {
            let error = read(invalid.as_bytes()).unwrap_err();
            assert!(!format!("{error:?}").contains("mock"));
        }
    }
}
