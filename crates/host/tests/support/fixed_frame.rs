pub(super) const WIDTH: usize = 8;

pub(super) fn frame(ordinal: usize) -> [u8; WIDTH] {
    if ordinal == 0 {
        return *b"SWBtrace";
    }
    let sample = ordinal as u16;
    let [a, b] = sample.to_be_bytes();
    let [c, d] = (u16::MAX - sample).to_be_bytes();
    let [e, f] = sample.wrapping_mul(7).to_be_bytes();
    let [g, h] = sample.wrapping_mul(31).to_be_bytes();
    [a, b, c, d, e, f, g, h]
}
