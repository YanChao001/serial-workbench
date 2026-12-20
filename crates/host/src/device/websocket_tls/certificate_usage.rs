//! Check X.509 usage for service trust anchors and system TLS identities.
//! Security.framework and WebPKI perform certificate and chain verification.

#[cfg(any(test, target_os = "macos", target_os = "linux"))]
use chrono::{DateTime, NaiveDateTime, Utc};
use untrusted::{EndOfInput, Input, Reader};

const SEQUENCE: u8 = 0x30;
const INTEGER: u8 = 0x02;
const OID: u8 = 0x06;
const BOOLEAN: u8 = 0x01;
const BASIC_CONSTRAINTS: &[u8] = &[0x55, 0x1d, 0x13];
const KEY_USAGE: &[u8] = &[0x55, 0x1d, 0x0f];
const EXTENDED_KEY_USAGE: &[u8] = &[0x55, 0x1d, 0x25];
const CLIENT_AUTH: &[u8] = &[0x2b, 0x06, 0x01, 0x05, 0x05, 0x07, 0x03, 0x02];

pub(crate) fn is_ca_certificate(certificate: &[u8]) -> bool {
    certificate_fields(certificate).is_ok_and(|(_, usage)| usage.ca == Some(true))
}

#[cfg(any(test, target_os = "macos", target_os = "linux"))]
pub(super) fn allows_client_signing(certificate: &[u8], now: DateTime<Utc>) -> bool {
    certificate_fields(certificate).is_ok_and(|(validity, usage)| {
        validity
            .read_all(EndOfInput, |reader| Ok(date(reader)?..=date(reader)?))
            .is_ok_and(|range| range.contains(&now))
            && usage.ca != Some(true)
            && usage.digital_signature.unwrap_or(true)
            && usage.client_auth.unwrap_or(true)
    })
}

#[derive(Default)]
struct Usage {
    ca: Option<bool>,
    digital_signature: Option<bool>,
    client_auth: Option<bool>,
}

fn certificate_fields(certificate: &[u8]) -> Result<(Input<'_>, Usage), EndOfInput> {
    let tbs = Input::from(certificate)
        .read_all(EndOfInput, |reader| element(reader, SEQUENCE))?
        .read_all(EndOfInput, |reader| {
            let tbs = element(reader, SEQUENCE)?;
            element(reader, SEQUENCE)?; // signature algorithm
            element(reader, 0x03)?; // signature bits
            Ok(tbs)
        })?;
    tbs.read_all(EndOfInput, |reader| {
        optional(reader, 0xa0)?; // version
        element(reader, INTEGER)?; // serial
        element(reader, SEQUENCE)?; // signature
        element(reader, SEQUENCE)?; // issuer
        let validity = element(reader, SEQUENCE)?;
        element(reader, SEQUENCE)?; // subject
        element(reader, SEQUENCE)?; // SPKI
        optional(reader, 0x81)?; // issuer unique ID
        optional(reader, 0x82)?; // subject unique ID
        if reader.at_end() {
            return Ok((validity, Usage::default()));
        }
        let usage = element(reader, 0xa3)?
            .read_all(EndOfInput, |reader| element(reader, SEQUENCE))?
            .read_all(EndOfInput, extensions)?;
        Ok((validity, usage))
    })
}

#[cfg(any(test, target_os = "macos", target_os = "linux"))]
fn date(reader: &mut Reader<'_>) -> Result<DateTime<Utc>, EndOfInput> {
    let date = if reader.peek(0x17) {
        let bytes = element(reader, 0x17)?;
        let text = std::str::from_utf8(bytes.as_slice_less_safe()).map_err(|_| EndOfInput)?;
        let year = text.get(..2).ok_or(EndOfInput)?;
        if text.len() != 13 {
            return Err(EndOfInput);
        }
        let century = if year < "50" { "20" } else { "19" };
        NaiveDateTime::parse_from_str(&format!("{century}{text}"), "%Y%m%d%H%M%SZ")
    } else {
        let bytes = element(reader, 0x18)?;
        let text = std::str::from_utf8(bytes.as_slice_less_safe()).map_err(|_| EndOfInput)?;
        if text.len() != 15 {
            return Err(EndOfInput);
        }
        NaiveDateTime::parse_from_str(text, "%Y%m%d%H%M%SZ")
    };
    date.map(|date| date.and_utc()).map_err(|_| EndOfInput)
}

fn extensions(reader: &mut Reader<'_>) -> Result<Usage, EndOfInput> {
    let mut usage = Usage::default();
    while !reader.at_end() {
        let (oid, value) = element(reader, SEQUENCE)?.read_all(EndOfInput, |reader| {
            let oid = element(reader, OID)?.as_slice_less_safe();
            if reader.peek(BOOLEAN) && !boolean(reader)? {
                return Err(EndOfInput); // DER omits the default FALSE critical flag.
            }
            Ok((oid, element(reader, 0x04)?))
        })?;
        let previous = match oid {
            BASIC_CONSTRAINTS => usage.ca.replace(basic_constraints(value)?),
            KEY_USAGE => usage.digital_signature.replace(digital_signature(value)?),
            EXTENDED_KEY_USAGE => usage.client_auth.replace(client_auth(value)?),
            _ => continue,
        };
        if previous.is_some() {
            return Err(EndOfInput);
        }
    }
    Ok(usage)
}

fn basic_constraints(value: Input<'_>) -> Result<bool, EndOfInput> {
    value
        .read_all(EndOfInput, |reader| element(reader, SEQUENCE))?
        .read_all(EndOfInput, |reader| {
            if reader.at_end() {
                return Ok(false);
            }
            if !boolean(reader)? {
                return Err(EndOfInput); // DER omits the default FALSE CA flag.
            }
            optional(reader, INTEGER)?;
            Ok(true)
        })
}

fn digital_signature(value: Input<'_>) -> Result<bool, EndOfInput> {
    let bits = value.read_all(EndOfInput, |reader| element(reader, 0x03))?;
    match bits.as_slice_less_safe() {
        [0..=7, first, ..] => Ok(first & 0x80 != 0),
        _ => Err(EndOfInput),
    }
}

fn client_auth(value: Input<'_>) -> Result<bool, EndOfInput> {
    value
        .read_all(EndOfInput, |reader| element(reader, SEQUENCE))?
        .read_all(EndOfInput, |reader| {
            let mut allowed = false;
            while !reader.at_end() {
                allowed |= element(reader, OID)?.as_slice_less_safe() == CLIENT_AUTH;
            }
            Ok(allowed)
        })
}

fn boolean(reader: &mut Reader<'_>) -> Result<bool, EndOfInput> {
    match element(reader, BOOLEAN)?.as_slice_less_safe() {
        [0xff] => Ok(true),
        [0x00] => Ok(false),
        _ => Err(EndOfInput),
    }
}

fn optional(reader: &mut Reader<'_>, tag: u8) -> Result<(), EndOfInput> {
    if reader.peek(tag) {
        element(reader, tag)?;
    }
    Ok(())
}

fn element<'a>(reader: &mut Reader<'a>, tag: u8) -> Result<Input<'a>, EndOfInput> {
    if reader.read_byte()? != tag {
        return Err(EndOfInput);
    }
    let first = reader.read_byte()?;
    if first < 0x80 {
        return reader.read_bytes(first.into());
    }
    let count = usize::from(first & 0x7f);
    if !(1..=size_of::<usize>()).contains(&count) {
        return Err(EndOfInput);
    }
    let mut length = usize::from(reader.read_byte()?);
    if length == 0 {
        return Err(EndOfInput);
    }
    for _ in 1..count {
        length = (length << 8) | usize::from(reader.read_byte()?);
    }
    if length < 0x80 {
        return Err(EndOfInput);
    }
    reader.read_bytes(length)
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::{Engine as _, engine::general_purpose::STANDARD};

    #[test]
    fn requires_a_ca_flag_and_excludes_a_server_only_identity() {
        let fixtures: serde_json::Value = serde_json::from_str(include_str!(
            "../../../../../scripts/test-fixtures/device-websocket-certificates.json"
        ))
        .unwrap();
        let der = |key: &str| {
            let body: String = fixtures[key]
                .as_str()
                .unwrap()
                .lines()
                .filter(|line| !line.starts_with("-----"))
                .collect();
            STANDARD.decode(body).unwrap()
        };
        let ca = der("ca");
        let server = der("current");
        assert!(is_ca_certificate(&ca));
        assert!(!is_ca_certificate(&server));
        let validity = certificate_fields(&server).unwrap().0;
        let now = date(&mut Reader::new(validity)).unwrap();
        assert!(!allows_client_signing(&ca, now));
        assert!(!allows_client_signing(&server, now));
        assert!(!is_ca_certificate(&ca[..ca.len() - 1]));
        let mut client = server;
        let server_oid = [0x2b, 0x06, 0x01, 0x05, 0x05, 0x07, 0x03, 0x01];
        let oid = client
            .windows(server_oid.len())
            .position(|bytes| bytes == server_oid)
            .expect("serverAuth fixture extension");
        // Change only the inspected extension. The parser does not verify signatures.
        client[oid + server_oid.len() - 1] = 0x02;
        assert!(allows_client_signing(&client, now));
        assert!(!allows_client_signing(
            &client,
            now - chrono::Duration::seconds(1)
        ));
    }
}
