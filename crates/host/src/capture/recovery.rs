use super::{
    format::*,
    verify::verify_directory,
    writer::{CaptureLimits, CaptureWriter},
};
use crate::files::references::PathGuard;
use serial_workbench_core::*;
use std::path::Path;
pub fn recover_directory(
    source: &Path,
    target: &Path,
    report: &VerificationReport,
) -> HostResult<CaptureSummary> {
    recover_directory_observed(source, target, report, |_| {})
}
/// Trusted Host test seam; not available through request parameters.
fn recover_directory_observed(
    source: &Path,
    target: &Path,
    report: &VerificationReport,
    observe: impl FnMut(super::verify::CopyPhase),
) -> HostResult<CaptureSummary> {
    recover_bound(
        &PathGuard::new(source)?,
        &PathGuard::new(target)?,
        report,
        observe,
        |temporary, destination| temporary.rename_to(destination, false),
    )
}

pub(crate) fn check_destination(source: &PathGuard, destination: &PathGuard) -> HostResult<()> {
    if destination.is_within(source)? {
        return Err(HostError::new(
            "CAPTURE_RECOVERY_TARGET_IN_SOURCE",
            "Choose a recovery location outside the source recording directory",
        ));
    }
    match std::fs::symlink_metadata(destination.checked_path()) {
        Ok(_) => Err(HostError::new(
            "TARGET_EXISTS",
            "Recovery target already exists",
        )),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(io_error(error)),
    }
}

pub(crate) fn recover_at(
    source: &PathGuard,
    target: &PathGuard,
    report: &VerificationReport,
    publish: impl FnOnce(&PathGuard, &PathGuard) -> HostResult<()>,
) -> HostResult<CaptureSummary> {
    recover_bound(source, target, report, |_| {}, publish)
}
fn recover_bound(
    source: &PathGuard,
    destination: &PathGuard,
    report: &VerificationReport,
    mut observe: impl FnMut(super::verify::CopyPhase),
    publish: impl FnOnce(&PathGuard, &PathGuard) -> HostResult<()>,
) -> HostResult<CaptureSummary> {
    check_destination(source, destination)?;
    let source_identity = source.directory_identity()?;
    let source = source.checked_path();
    if fingerprint(source).map_err(|_| changed())? != report.source_fingerprint {
        return Err(changed());
    }
    let mut scan = verify_directory(source)?;
    if scan.report.source_fingerprint != report.source_fingerprint
        || scan.report.verified_prefix != report.verified_prefix
    {
        return Err(changed());
    }
    if !scan.report.recoverable {
        return Err(HostError::new(
            "CAPTURE_INCOMPLETE",
            "No verified prefix is available",
        ));
    }
    scan.bind_files(source)?;
    let name = format!(".recovery-pending-{}", uuid::Uuid::new_v4());
    let temporary = destination.sibling(std::ffi::OsStr::new(&name))?;
    let mut writer = CaptureWriter::create_at_format(
        destination.sibling(std::ffi::OsStr::new(&name))?,
        scan.manifest.streams.clone(),
        CaptureLimits::default(),
        super::writer::native_volume_opener(),
        scan.format,
        scan.manifest.redaction_digest.clone(),
    )?;
    writer.recover_from(report.source_fingerprint.clone());
    for position in 0..report.verified_prefix.get() as usize {
        observe(super::verify::CopyPhase::BeforeRecord);
        let (record, observed, _) = scan.read_verified_stored(position)?;
        observe(super::verify::CopyPhase::AfterRecord);
        let now = observed.or_else(|| record_time(&record)).unwrap_or(0);
        writer.push(record.entry, now)?;
    }
    let summary = writer.finish_recovered()?;
    if crate::files::references::directory_identity(source).map_err(|_| changed())?
        != source_identity
        || fingerprint(source).map_err(|_| changed())? != report.source_fingerprint
    {
        return Err(changed());
    }
    publish(&temporary, destination)?;
    destination.sync_parent()?;
    Ok(summary)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::capture::{
        verify::{CopyPhase, verify_directory},
        writer::{CaptureLimits, CaptureWriter},
    };
    #[test]
    fn copied_record_must_match_verified_snapshot_despite_source_restore() {
        let d = tempfile::tempdir().unwrap();
        let source = d.path().canonicalize().unwrap().join("source");
        let target = d.path().canonicalize().unwrap().join("target");
        let source_meta = CaptureSource {
            device_id: None,
            host_id: Id::try_from("h").unwrap(),
            instance_epoch: 1.into(),
            session_id: Id::try_from("s").unwrap(),
            session_epoch: 1.into(),
            configuration_digest: Digest::try_from(
                "0000000000000000000000000000000000000000000000000000000000000000",
            )
            .unwrap(),
            configuration: SerialConfiguration::default(),
            time_precision: TimePrecision {
                source: TimeSource::HostRead,
                resolution_ns: 1.into(),
                sync_method: "none".into(),
                offset_estimate_ns: None,
                offset_error_ns: None,
                rtt_ns: None,
            },
        };
        let event = CaptureEntry::Event(Box::new(serde_json::from_value(serde_json::json!({
            "hostId":"h","instanceEpoch":"1","sessionId":"s","sessionEpoch":"1","eventSeq":"1",
            "configurationRevision":"1","time":{"clockId":"c","sourceMonoNs":"1","receivedWallTime":"2026-11-07T00:00:00Z",
            "precision":{"source":"host_read","resolutionNs":"1","syncMethod":"none"}},
            "kind":"rx","payload":{"bytesBase64":"AQID","byteStart":"0","byteEnd":"3"}
        })).unwrap()));
        let mut writer =
            CaptureWriter::create(&source, vec![source_meta], CaptureLimits::default()).unwrap();
        writer.push(event, 0).unwrap();
        writer.finish().unwrap();
        let scan = verify_directory(&source).unwrap();
        let volume = source.join(volume_name(1));
        let original = std::fs::read(&volume).unwrap();
        let altered = replace_fixture_rx(&original);
        let observe = |phase| match phase {
            CopyPhase::BeforeRecord => {
                std::fs::write(&volume, &altered).unwrap();
            }
            CopyPhase::AfterRecord => {
                std::fs::write(&volume, &original).unwrap();
            }
        };
        let result =
            recover_directory_observed(&source, &target, &scan.report, observe).map(|_| ());
        std::fs::write(&volume, &original).unwrap();
        assert_eq!(
            fingerprint(&source).unwrap(),
            scan.report.source_fingerprint
        );
        assert_eq!(result.unwrap_err().code, "SOURCE_CHANGED");
        assert!(!target.exists(), "unverified bytes must never be published");
    }
}
