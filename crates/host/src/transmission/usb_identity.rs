pub(super) fn valid_serial(serial: &str) -> bool {
    (1..=126).contains(&serial.len())
        && serial
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-' | b'.'))
}

pub(super) fn port_path(path: &str) -> bool {
    let Some((bus, ports)) = path.split_once('-') else {
        return false;
    };
    decimal_byte(bus).is_some_and(|bus| bus > 0)
        && (1..=7).contains(&ports.split('.').count())
        && ports
            .split('.')
            .all(|port| decimal_byte(port).is_some_and(|port| port > 0))
}

pub(super) fn decimal_byte(value: &str) -> Option<u8> {
    if value.is_empty()
        || value.len() > 3
        || (value.len() > 1 && value.starts_with('0'))
        || !value.bytes().all(|byte| byte.is_ascii_digit())
    {
        return None;
    }
    value.parse().ok()
}
