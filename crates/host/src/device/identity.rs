use serial_workbench_core::{DeviceDescriptor, DeviceFingerprint, Id, IdentityEvidence};

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum MatchResult {
    Exact(Id),
    RequiresRebind(Vec<Id>),
    Missing,
}

pub struct IdentityMatcher;
impl IdentityMatcher {
    pub fn match_device(saved: &DeviceFingerprint, candidates: &[DeviceDescriptor]) -> MatchResult {
        let plausible: Vec<_> = candidates
            .iter()
            .filter(|candidate| plausible_identity(saved, &candidate.fingerprint))
            .collect();
        if plausible.is_empty() {
            return MatchResult::Missing;
        }
        if let [candidate] = plausible.as_slice()
            && exact_evidence(saved, &candidate.fingerprint)
        {
            return MatchResult::Exact(candidate.device_id.clone());
        }
        let mut ids: Vec<_> = plausible
            .into_iter()
            .map(|item| item.device_id.clone())
            .collect();
        ids.sort();
        ids.dedup();
        MatchResult::RequiresRebind(ids)
    }

    pub(super) fn match_exact<'a>(
        saved: &DeviceFingerprint,
        candidates: impl Iterator<Item = (usize, &'a DeviceDescriptor)>,
    ) -> Option<usize> {
        let mut plausible =
            candidates.filter(|(_, candidate)| plausible_identity(saved, &candidate.fingerprint));
        let (index, candidate) = plausible.next()?;
        (plausible.next().is_none() && exact_evidence(saved, &candidate.fingerprint))
            .then_some(index)
    }
}
fn plausible_identity(saved: &DeviceFingerprint, found: &DeviceFingerprint) -> bool {
    saved.transport == found.transport
        && compatible(saved.vid, found.vid)
        && compatible(saved.pid, found.pid)
        && compatible(serial_number(saved), serial_number(found))
}
fn exact_evidence(saved: &DeviceFingerprint, found: &DeviceFingerprint) -> bool {
    let saved_serial = serial_number(saved);
    saved.evidence == IdentityEvidence::SerialNumber
        && found.evidence == IdentityEvidence::SerialNumber
        && saved_serial.is_some()
        && saved_serial == serial_number(found)
        && (saved.vid.is_none() || saved.vid == found.vid)
        && (saved.pid.is_none() || saved.pid == found.pid)
        && compatible_topology(
            saved.topology_path.as_deref(),
            found.topology_path.as_deref(),
        )
}
fn compatible<T: Eq>(left: Option<T>, right: Option<T>) -> bool {
    left.is_none() || right.is_none() || left == right
}
fn nonempty(value: Option<&str>) -> Option<&str> {
    value.filter(|value| !value.trim().is_empty())
}
pub(super) fn serial_number(fingerprint: &DeviceFingerprint) -> Option<&str> {
    nonempty(fingerprint.serial_number.as_deref())
}
fn compatible_topology(left: Option<&str>, right: Option<&str>) -> bool {
    match (nonempty(left), nonempty(right)) {
        (None, None) => true,
        (Some(left), Some(right)) => left == right,
        _ => false,
    }
}
