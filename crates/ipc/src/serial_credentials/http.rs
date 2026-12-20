use super::{CredentialBytes, MAX_SEND_BYTES, platform, save_new, validate_name};
use serial_workbench_core::{HostError, HostResult, Id};
use sha2::{Digest as _, Sha256};
use std::{fs::File, io::Read, path::Path};
use zeroize::Zeroizing;

pub(super) const PREFIX: &str = "SerialWorkbench:http-push-bearer:v1:";

pub fn validate_http_reference(name: &str) -> HostResult<()> {
    validate_name(name)
}

pub fn validate_http_receiver(url: &str) -> HostResult<()> {
    if url.len() <= 2048
        && !url.contains('\\')
        && url::Url::parse(url).is_ok_and(|parsed| {
            parsed.scheme() == "https"
                && parsed.as_str() == url
                && parsed.username().is_empty()
                && parsed.password().is_none()
                && parsed.query().is_none()
                && parsed.fragment().is_none()
        })
    {
        Ok(())
    } else {
        Err(HostError::new(
            "INVALID_ARGUMENT",
            "Expected a canonical HTTPS receiver without credentials, query or fragment",
        ))
    }
}

fn target(host_id: &Id, url: &str, name: &str) -> HostResult<String> {
    validate_http_receiver(url)?;
    validate_http_reference(name)?;
    let mut digest = Sha256::new();
    for field in [host_id.as_str(), url, name] {
        digest.update((field.len() as u64).to_be_bytes());
        digest.update(field.as_bytes());
    }
    Ok(format!("{PREFIX}{:x}", digest.finalize()))
}

fn valid_token(bytes: &[u8]) -> bool {
    let data = |byte: &u8| byte.is_ascii_alphanumeric() || b"-._~+/".contains(byte);
    let end = bytes.iter().take_while(|byte| data(byte)).count();
    end > 0 && bytes.len() <= MAX_SEND_BYTES && bytes[end..].iter().all(|&byte| byte == b'=')
}

pub fn read_http_bearer(host_id: &Id, url: &str, name: &str) -> HostResult<CredentialBytes> {
    let bytes = platform::read(&target(host_id, url, name)?)?;
    if !valid_token(bytes.as_ref()) {
        return Err(HostError::new(
            "CREDENTIAL_UNAVAILABLE",
            "Stored HTTP bearer credential is invalid",
        ));
    }
    Ok(bytes)
}

fn input_error() -> HostError {
    HostError::new(
        "INVALID_ARGUMENT",
        "Pipe one HTTP bearer token (1 to 256 token68 bytes) to stdin and close the pipe",
    )
}

// Read directly into a bounded, cleared buffer. Reject a second line before saving anything.
fn read_token(mut pipe: impl Read) -> HostResult<CredentialBytes> {
    let mut buffer = Zeroizing::new([0u8; MAX_SEND_BYTES + 3]);
    let mut used = 0;
    loop {
        if used == buffer.len() {
            return Err(input_error());
        }
        match pipe.read(&mut buffer[used..]) {
            Ok(0) => break,
            Ok(n) => used += n,
            Err(error) if error.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(_) => return Err(input_error()),
        }
    }
    let bytes = &buffer[..used];
    let token = bytes
        .strip_suffix(b"\r\n")
        .or_else(|| bytes.strip_suffix(b"\n"))
        .unwrap_or(bytes);
    if !valid_token(token) {
        return Err(input_error());
    }
    Ok(CredentialBytes(Zeroizing::new(token.to_vec())))
}

/// Local CLI only. Read through a duplicate handle to keep the token out of buffered stdin.
pub fn save_http_bearer_from_stdin(
    profile: &Path,
    host_id: &Id,
    url: &str,
    name: &str,
) -> HostResult<()> {
    let key = target(host_id, url, name)?;
    let stdin = std::io::stdin();
    #[cfg(unix)]
    let pipe = {
        use std::os::fd::AsFd;
        let pipe = File::from(
            stdin
                .as_fd()
                .try_clone_to_owned()
                .map_err(|_| input_error())?,
        );
        crate::unix::validate_bootstrap_pipe(&pipe).map_err(|_| input_error())?;
        pipe
    };
    #[cfg(windows)]
    let pipe = {
        use std::os::windows::io::AsHandle;
        let pipe = File::from(
            stdin
                .as_handle()
                .try_clone_to_owned()
                .map_err(|_| input_error())?,
        );
        crate::windows::validate_bootstrap_pipe(&pipe).map_err(|_| input_error())?;
        pipe
    };
    let mut token = read_token(pipe)?;
    save_new(profile, &key, &mut token.0)
}

#[cfg(test)]
mod tests {
    use super::*;

    const URL: &str = "https://receiver.example/rx";

    #[test]
    fn http_bearer_is_scoped_to_host_receiver_and_reference() {
        let host = Id::try_from("host").unwrap();
        let other = Id::try_from("other").unwrap();
        let key = target(&host, URL, "data").unwrap();
        assert_ne!(
            key,
            super::super::storage_key(&host, &Id::try_from("data").unwrap())
        );
        assert_ne!(key, target(&other, URL, "data").unwrap());
        assert_ne!(key, target(&host, URL, "Data").unwrap());
        assert_ne!(
            key,
            target(&host, "https://receiver.example/r", "xdata").unwrap()
        );
        assert_ne!(
            key,
            target(&host, "https://receiver.example:8443/rx", "data").unwrap()
        );
        assert!(!key.contains("receiver.example"));
    }

    #[test]
    fn http_bearer_rejects_ambiguous_receivers_and_references() {
        for url in [
            "http://127.0.0.1:8080/rx",
            "https://user@receiver.example/rx",
            "https://receiver.example/rx?query",
            "https://receiver.example/rx#",
            "https://receiver.example:443/rx",
            "https://receiver.example/a/../rx",
            "https://receiver.example/\\rx",
        ] {
            assert!(validate_http_receiver(url).is_err());
        }
        validate_http_reference(&"a".repeat(64)).unwrap();
        for name in ["", ".hidden", "x/y", "a b", "a\n", &"a".repeat(65)] {
            assert!(validate_http_reference(name).is_err());
        }
    }

    #[test]
    fn http_bearer_accepts_one_bounded_token68_and_redacts_errors() {
        for suffix in ["", "\n", "\r\n"] {
            let input = format!("aZ09-._~+/=={suffix}");
            let token = read_token(input.as_bytes()).unwrap();
            assert_eq!(token.as_ref(), b"aZ09-._~+/==");
            assert!(!format!("{token:?}").contains("aZ09"));
        }
        let limit = format!("{}\r\n", "x".repeat(MAX_SEND_BYTES));
        assert!(read_token(limit.as_bytes()).is_ok());
        for bad in [
            "",
            "=",
            "\r",
            " a",
            "a ",
            "a=b",
            "a:b",
            "a\r\nother",
            "a\n\n",
            "é",
        ] {
            assert!(read_token(bad.as_bytes()).is_err());
        }
        let error = read_token(b"mock-value\r\nextra".as_slice()).unwrap_err();
        assert!(!format!("{error:?}").contains("mock-value"));
        assert!(read_token(&[b'x'; MAX_SEND_BYTES + 1][..]).is_err());
        assert!(read_token(&[b'x'; MAX_SEND_BYTES + 3][..]).is_err());
    }
}
