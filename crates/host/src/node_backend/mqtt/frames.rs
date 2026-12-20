use serial_workbench_core::TX_MAX_BYTES;
use zeroize::Zeroizing;

#[cfg(test)]
mod tests;

pub(super) struct Policy {
    pub subscribe: String,
    pub publish: String,
    pub qos: u8,
    pub will: Option<(String, String)>,
}

const MQTT_311: &[u8] = b"\0\x04MQTT\x04";
const CLIENT_ID_LEN: usize = 23;
const ORIGIN_LEN: usize = 4 + 16;

fn field<'a>(input: &mut &'a [u8]) -> Option<&'a [u8]> {
    let [hi, lo, rest @ ..] = *input else {
        return None;
    };
    let (value, tail) = rest.split_at_checked(u16::from_be_bytes([*hi, *lo]) as usize)?;
    *input = tail;
    Some(value)
}

fn write_field(frame: &mut Vec<u8>, bytes: &[u8]) -> Option<()> {
    frame.extend_from_slice(&u16::try_from(bytes.len()).ok()?.to_be_bytes());
    frame.extend_from_slice(bytes);
    Some(())
}

fn packet_id(body: &[u8]) -> Option<&[u8]> {
    let (id, rest) = body.split_at_checked(2)?;
    (id != [0, 0]).then_some(rest)
}

impl Policy {
    pub(super) fn connect(
        &self,
        body: &[u8],
        ticket: &str,
        username: &str,
        password: &[u8],
    ) -> Option<Zeroizing<Vec<u8>>> {
        if self.qos > 2 || ticket.is_empty() || username.is_empty() || username.contains('\0') {
            return None;
        }
        let (header, mut rest) = body.split_at_checked(10)?;
        // Clean session, ticket as username, no password or retained will.
        let flags = 0x82
            | if self.will.is_some() {
                4 | self.qos << 3
            } else {
                0
            };
        if !header.starts_with(MQTT_311) || header[7] != flags {
            return None;
        }
        let supplied_id = std::str::from_utf8(field(&mut rest)?).ok()?;
        if supplied_id.contains('\0') {
            return None;
        }
        let before_will = rest;
        if let Some((topic, message)) = &self.will
            && (field(&mut rest)? != topic.as_bytes() || field(&mut rest)? != message.as_bytes())
        {
            return None;
        }
        let will = &before_will[..before_will.len() - rest.len()];
        if field(&mut rest)? != ticket.as_bytes() || !rest.is_empty() {
            return None;
        }

        // Count all fields before copying credentials so the secret buffer never reallocates.
        let user_len = u16::try_from(username.len()).ok()?;
        let pass_len = u16::try_from(password.len()).ok()?;
        let mut remaining = header.len()
            + 2
            + CLIENT_ID_LEN
            + will.len()
            + 2
            + usize::from(user_len)
            + 2
            + usize::from(pass_len);
        let mut frame = Zeroizing::new(Vec::with_capacity(5 + remaining));
        frame.push(0x10);
        loop {
            let digit = (remaining & 0x7f) as u8;
            remaining >>= 7;
            if remaining == 0 {
                frame.push(digit);
                break;
            }
            frame.push(digit | 0x80);
        }
        frame.extend_from_slice(MQTT_311);
        frame.push(flags | 0x40);
        frame.extend_from_slice(&header[8..]);
        // The worker cannot select a broker client ID and displace another connection.
        let id = uuid::Uuid::new_v4().simple().to_string();
        write_field(&mut frame, &id.as_bytes()[..CLIENT_ID_LEN])?;
        frame.extend_from_slice(will);
        write_field(&mut frame, username.as_bytes())?;
        write_field(&mut frame, password)?;
        Some(frame)
    }

    pub(super) fn allows(&self, header: u8, body: &[u8]) -> bool {
        if self.qos > 2 {
            return false;
        }
        match header {
            0x82 => packet_id(body).is_some_and(|mut rest| {
                field(&mut rest) == Some(self.subscribe.as_bytes()) && rest == [self.qos]
            }),
            // Only QoS 1 and 2 permit DUP. None may set RETAIN.
            0x30 | 0x32 | 0x34 | 0x3a | 0x3c => {
                let mut rest = body;
                if (header >> 1) & 3 != self.qos
                    || field(&mut rest) != Some(self.publish.as_bytes())
                {
                    return false;
                }
                if self.qos > 0 {
                    let Some(payload) = packet_id(rest) else {
                        return false;
                    };
                    rest = payload;
                }
                rest.len() <= TX_MAX_BYTES
                    || (rest.len() <= TX_MAX_BYTES + ORIGIN_LEN && rest.starts_with(b"SWB\x01"))
            }
            // A QoS 2 subscription can also receive messages at QoS 1.
            0x40 if self.qos >= 1 => packet_id(body) == Some(&[]),
            0x50 | 0x62 | 0x70 if self.qos == 2 => packet_id(body) == Some(&[]),
            0xc0 | 0xe0 => body.is_empty(),
            _ => false,
        }
    }
}
