use super::*;

fn policy(qos: u8) -> Policy {
    Policy {
        subscribe: "rx".into(),
        publish: "tx".into(),
        qos,
        will: None,
    }
}

const LOCAL: &[u8] = b"\0\x04MQTT\x04\x82\0\x3c\0\x03old\0\x04pass";
const WILL: &[u8] = b"\0\x04MQTT\x04\x96\0\x3c\0\x03old\0\x02up\0\x03bye\0\x04pass";

fn with_will() -> Policy {
    Policy {
        will: Some(("up".into(), "bye".into())),
        ..policy(2)
    }
}

#[test]
fn rewrites_identity_and_binary_password_without_changing_will_or_keepalive() {
    let rule = with_will();
    let password = [0xff; 128];
    let frame = rule.connect(WILL, "pass", "user", &password).unwrap();
    let again = rule.connect(WILL, "pass", "user", &password).unwrap();
    assert_eq!(frame[0], 0x10);
    assert_eq!(frame[1] & 0x80, 0x80);
    assert_eq!(
        (frame[1] as usize & 127) + 128 * frame[2] as usize,
        frame.len() - 3
    );
    assert!(frame[3..].starts_with(b"\0\x04MQTT\x04\xd6\0\x3c"));
    let mut rest = &frame[13..];
    let id = field(&mut rest).unwrap();
    assert_eq!(id.len(), 23);
    assert!(id.iter().all(u8::is_ascii_alphanumeric));
    assert!(id != field(&mut &again[13..]).unwrap());
    assert!(field(&mut rest) == Some(b"up".as_slice()));
    assert!(field(&mut rest) == Some(b"bye".as_slice()));
    assert!(field(&mut rest) == Some(b"user".as_slice()));
    assert!(field(&mut rest) == Some(password.as_slice()));
    assert!(rest.is_empty());
}

#[test]
fn rejects_wrong_identity_protocol_flags_will_and_malformed_fields() {
    let rule = policy(0);
    let accepts = |data: &[u8]| rule.connect(data, "pass", "user", &[1]).is_some();
    assert!(accepts(LOCAL));
    assert!(!accepts(WILL));
    assert!(with_will().connect(LOCAL, "pass", "user", &[1]).is_none());
    assert!(!accepts(&[LOCAL, b"\0\0"].concat()));
    for end in 0..LOCAL.len() {
        assert!(!accepts(&LOCAL[..end]));
    }
    for (index, value) in [
        (6, 5),
        (7, 0x80),
        (7, 0xc2),
        (7, 0x83),
        (10, 255),
        (12, 0),
        (17, b'x'),
    ] {
        let mut data = LOCAL.to_vec();
        data[index] = value;
        assert!(!accepts(&data));
    }
    for (index, value) in [(7, 0xb6), (7, 0x86), (17, b'x'), (21, b'x')] {
        let mut data = WILL.to_vec();
        data[index] = value;
        assert!(with_will().connect(&data, "pass", "user", &[1]).is_none());
    }
    assert!(
        rule.connect(LOCAL, "pass", "user", &vec![0; 65536])
            .is_none()
    );
}

#[test]
fn only_one_exact_subscription_and_matching_nonretained_publications() {
    let rule = policy(1);
    let sub = b"\0\x01\0\x02rx\x01";
    assert!(rule.allows(0x82, sub));
    assert!(!rule.allows(0x82, &[sub.as_slice(), &sub[2..]].concat()));
    assert!(!rule.allows(0x82, b"\0\x01\0\x02r+\x01"));
    assert!(!rule.allows(0x82, b"\0\0\0\x02rx\x01"));
    assert!(!rule.allows(0x82, b"\0\x01\0\x02rx\x02"));
    let data = b"\0\x02tx\0\x01data";
    for header in 0x30..=0x3f {
        assert_eq!(rule.allows(header, data), matches!(header, 0x32 | 0x3a));
    }
    assert!(!rule.allows(0x32, b"\0\x02rx\0\x01data"));
    assert!(!rule.allows(0x32, b"\0\x02tx\0\0data"));
    assert!(!rule.allows(0x32, b"\0\x02tx\0"));
    assert!(policy(2).allows(0x34, data));
    assert!(!policy(0).allows(0x38, data));
}

#[test]
fn bounds_application_payload_separately_from_origin_tag() {
    let rule = policy(0);
    let mut body = b"\0\x02tx".to_vec();
    body.resize(4 + TX_MAX_BYTES, 0);
    assert!(rule.allows(0x30, &body));
    body.push(0);
    assert!(!rule.allows(0x30, &body));
    body[4..8].copy_from_slice(b"SWB\x01");
    body.resize(4 + TX_MAX_BYTES + 20, 0);
    assert!(rule.allows(0x30, &body));
    body.push(0);
    assert!(!rule.allows(0x30, &body));
}

#[test]
fn restricts_control_packets_and_rejects_second_connect() {
    let rule = policy(2);
    for header in [0x40, 0x50, 0x62, 0x70] {
        assert!(rule.allows(header, &[0, 1]));
        for body in [&[0][..], &[0, 0], &[0, 1, 0]] {
            assert!(!rule.allows(header, body));
        }
    }
    assert!(!policy(1).allows(0x62, &[0, 1]));
    assert!(!policy(0).allows(0x40, &[0, 1]));
    for header in [0xc0, 0xe0] {
        assert!(rule.allows(header, &[]));
        assert!(!rule.allows(header, &[0]));
    }
    assert!(!rule.allows(0x10, LOCAL));
    assert!(!rule.allows(0x60, &[0, 1]));
    assert!(!rule.allows(0xa2, b"\0\x01\0\x02rx"));
}
