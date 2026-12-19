use serde_json::{Value, json};

// The source emits 0..expected as big-endian u64s. RX records can split a word.
pub(super) struct SequenceAudit {
    expected: usize,
    seen: Vec<u64>,
    highest: Option<usize>,
    unique: usize,
    duplicates: usize,
    out_of_order: usize,
    out_of_range: usize,
    tail: [u8; 8],
    pending: usize,
}

impl SequenceAudit {
    pub(super) fn new(expected_bytes: usize) -> Self {
        assert!(expected_bytes.is_multiple_of(8));
        let expected = expected_bytes / 8;
        Self {
            expected,
            seen: vec![0; expected.div_ceil(64)],
            highest: None,
            unique: 0,
            duplicates: 0,
            out_of_order: 0,
            out_of_range: 0,
            tail: [0; 8],
            pending: 0,
        }
    }

    pub(super) fn observe(&mut self, mut bytes: &[u8]) {
        if self.pending != 0 {
            let take = (8 - self.pending).min(bytes.len());
            self.tail[self.pending..self.pending + take].copy_from_slice(&bytes[..take]);
            self.pending += take;
            if self.pending < 8 {
                return;
            }
            self.record(u64::from_be_bytes(self.tail));
            bytes = &bytes[take..];
        }
        let (words, remainder) = bytes.as_chunks::<8>();
        for word in words {
            self.record(u64::from_be_bytes(*word));
        }
        self.pending = remainder.len();
        self.tail[..self.pending].copy_from_slice(remainder);
    }

    fn record(&mut self, sequence: u64) {
        if sequence >= self.expected as u64 {
            self.out_of_range += 1;
            return;
        }
        let index = sequence as usize;
        let word = &mut self.seen[index / 64];
        let mask = 1u64 << (index % 64);
        if *word & mask != 0 {
            self.duplicates += 1;
            return;
        }
        *word |= mask;
        self.unique += 1;
        if self.highest.is_some_and(|highest| index < highest) {
            self.out_of_order += 1;
        } else {
            self.highest = Some(index);
        }
    }

    pub(super) fn report(&self) -> Value {
        let missing = self.expected - self.unique;
        json!({
            "expected": self.expected,
            "unique": self.unique,
            "missing": missing,
            "duplicates": self.duplicates,
            "outOfOrder": self.out_of_order,
            "outOfRange": self.out_of_range,
            "trailingBytes": self.pending,
            "intact": missing == 0 && self.duplicates == 0 && self.out_of_order == 0
                && self.out_of_range == 0 && self.pending == 0,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_split_and_byte_at_a_time_cross_bitmap_words() {
        let bytes: Vec<_> = (0u64..65).flat_map(u64::to_be_bytes).collect();
        let intact = json!({
            "expected": 65, "unique": 65, "missing": 0, "duplicates": 0,
            "outOfOrder": 0, "outOfRange": 0, "trailingBytes": 0, "intact": true,
        });
        for split in 0..=bytes.len() {
            let mut audit = SequenceAudit::new(bytes.len());
            audit.observe(&bytes[..split]);
            audit.observe(&[]);
            audit.observe(&bytes[split..]);
            assert_eq!(audit.report(), intact, "split at byte {split}");
        }
        let mut audit = SequenceAudit::new(bytes.len());
        for byte in bytes.chunks(1) {
            audit.observe(byte);
        }
        assert_eq!(audit.report(), intact);
    }

    #[test]
    fn counts_only_first_in_range_arrivals_below_the_high_water_mark_as_late() {
        let mut audit = SequenceAudit::new(6 * 8);
        for sequence in [0, u64::MAX, 4, 1, 1, 2, 6, 5] {
            audit.observe(&sequence.to_be_bytes());
        }
        assert_eq!(
            audit.report(),
            json!({
                "expected": 6, "unique": 5, "missing": 1, "duplicates": 1,
                "outOfOrder": 2, "outOfRange": 2, "trailingBytes": 0, "intact": false,
            })
        );
    }

    #[test]
    fn each_anomaly_breaks_integrity_on_its_own() {
        for (sequences, key) in [
            (&[0u64, 2][..], "missing"),
            (&[0, 1, 2, 0], "duplicates"),
            (&[0, 2, 1], "outOfOrder"),
            (&[0, 1, 2, 3], "outOfRange"),
        ] {
            let mut audit = SequenceAudit::new(3 * 8);
            for sequence in sequences {
                audit.observe(&sequence.to_be_bytes());
            }
            let report = audit.report();
            assert_eq!(report[key], 1);
            assert_eq!(report["intact"], false);
        }
    }

    #[test]
    fn incomplete_extra_word_is_not_counted_as_a_sequence() {
        let mut audit = SequenceAudit::new(8);
        audit.observe(&0u64.to_be_bytes());
        for trailing in 1..8 {
            audit.observe(&[0xff]);
            let report = audit.report();
            assert_eq!(report["trailingBytes"], trailing);
            assert_eq!(report["outOfRange"], 0);
            assert_eq!(report["intact"], false);
        }
    }
}
