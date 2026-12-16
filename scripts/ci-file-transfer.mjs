import assert from "node:assert/strict";
import { join } from "node:path";
import { fileSha256 } from "./artifact-lib.mjs";
import {
  hostEvidenceRunner,
  prepareHostEvidence,
  writeHostEvidenceReceipt,
} from "./ci-host-evidence.mjs";

const { output, provenance } = prepareHostEvidence(
  "file-transfer",
  "SWB_FILE_TRANSFER_TARGET",
);
const runTest = hostEvidenceRunner(output);

function run(name, selector, ...receipts) {
  const log = runTest(name, "client_parity", selector);
  const path = join(output, name + ".log");
  const evidence = { logSha256: fileSha256(path) };
  for (const receipt of receipts) {
    const match = log.match(receipt);
    assert.ok(match, "Missing " + name + " peer evidence");
    Object.assign(evidence, match.groups);
  }
  return evidence;
}

const lease = run(
  "file-lease",
  "native_node_file_protocol_lease_stops_stale_tasks_and_preserves_raw_stream",
  /file_protocol_lease archive=(?<archive>[a-f0-9]{64}) exact_bytes=000a0aff unauthorized_roots_blocked=true stale_restart_required=true cancel_expired=true observed_rx_tx=12/,
);
const ascii = run(
  "ascii",
  "native_node_builtin_ascii_normalizes_and_paces_writes_and_cancels_at_line_boundary",
  /ascii_file archive=(?<archive>[a-f0-9]{64}) peer_bytes=7 spacing_ms=(?<spacingMs>\d+) rejected_source_offset=3 cancelled_prefix_bytes=2/,
);
assert.ok(Number(ascii.spacingMs) >= 500);
assert.notEqual(lease.archive, ascii.archive);
const xmodem = run(
  "xmodem",
  "native_node_builtin_xmodem_transfers_registered_files_with_independent_peer",
  /xmodem_native archive=(?<archive>[a-f0-9]{64}) send_bytes=1025 receive_bytes=1025 retry_identical=true duplicate_not_saved=true published_before_ack=true foreign_target_denied=true cancelled_partial_removed=true/,
);
const ymodem = run(
  "ymodem",
  "native_node_builtin_ymodem_transfers_batches_and_preserves_published_files_on_cancel",
  /ymodem_native archive=(?<archive>[a-f0-9]{64}) sent_files=2 received_files=2 bytes_per_direction=1025 no_overwrite=true atomic_publish_before_ack=true cancelled_second_preserved_first=true/,
);
const zmodem = run(
  "zmodem",
  "native_node_builtin_zmodem_resumes_registered_files_with_independent_peer",
  /zmodem_native archive=(?<archive>[a-f0-9]{64}) bytes=1025 tx_resume=512 rx_resume=512 bad_prefix_offset=0 source_preserved=true published_before_ack=true cancel_removed_partial=true/,
);
const zmodemAuto = run(
  "zmodem-auto",
  "native_node_builtin_zmodem_arm_only_starts_on_new_verified_rx_and_uses_the_same_operation",
  /zmodem_auto_native archive=(?<archive>[a-f0-9]{64}) historical_rx_ignored=true tx_ignored=true bad_crc_ignored=true no_idle_lease=true raw_send_while_armed=true split_trigger=true saved_bytes=4 same_operation=true one_shot=true cancel_ended_wait=true actual_expiry_seconds=(?<expirySeconds>\d+) expiry_without_tx=true/,
);
assert.ok(Number(zmodemAuto.expirySeconds) >= 60);
for (const protocol of [xmodem, ymodem, zmodem, zmodemAuto]) {
  assert.equal(protocol.archive, ascii.archive);
}
const kermit = run(
  "kermit",
  "native_node_builtin_kermit_confirms_peer_bytes_and_publishes_only_the_selected_target",
  /kermit_native archive=(?<archive>[a-f0-9]{64}) sent=1025 received=6 peer_confirmed=true retried_same_packet=true duplicate_not_saved=true published_before_ack=true local_cancelled=true/,
);
assert.equal(kermit.archive, ascii.archive);
const readbackEvidence =
  /kermit_readback archive=(?<archive>[a-f0-9]{64}) matched=6 mismatched=6 retry_bytes=6 fresh_readback_bytes=6 source_revision_checked=true denied_file_scope=true wrong_name_denied=true stale_retry_blocked=true/;
const readback = run(
  "readback",
  "native_node_builtin_readback_compares_and_retries_only_the_current_named_file",
  readbackEvidence,
);
const marketReadback = run(
  "market-readback",
  "native_node_market_readback_uses_signed_child_actions_for_the_original_caller",
  /sdk_readback signed_archive=(?<referenceArchive>[a-f0-9]{64}) same_actor_child=true denied_file_scope=true settled_report_revoked=true reversed_evidence_denied=true retry_bytes=6/,
  readbackEvidence,
);
assert.equal(readback.archive, ascii.archive);
assert.equal(marketReadback.archive, ascii.archive);
assert.notEqual(marketReadback.referenceArchive, ascii.archive);
const receipt = {
  ...provenance,
  archiveSha256: ascii.archive,
  fileLease: {
    archiveSha256: lease.archive,
    rawHex: "000a0aff",
    unauthorizedRootsBlocked: true,
    staleRestartRequired: true,
    cancelExpired: true,
    bytesPerDirection: 12,
    logSha256: lease.logSha256,
  },
  ascii: {
    sentBytes: 7,
    lineSpacingMs: Number(ascii.spacingMs),
    rejectedSourceOffset: 3,
    cancelledPrefixBytes: 2,
    logSha256: ascii.logSha256,
  },
  xmodem: {
    sendBytes: 1025,
    receiveBytes: 1025,
    retryIdentical: true,
    duplicateNotSaved: true,
    publishedBeforeAck: true,
    foreignTargetDenied: true,
    cancelledPartialRemoved: true,
    logSha256: xmodem.logSha256,
  },
  ymodem: {
    sentFiles: 2,
    receivedFiles: 2,
    bytesPerDirection: 1025,
    noOverwrite: true,
    atomicPublishBeforeAck: true,
    cancelledSecondPreservedFirst: true,
    logSha256: ymodem.logSha256,
  },
  zmodem: {
    bytes: 1025,
    txResume: 512,
    rxResume: 512,
    badPrefixOffset: 0,
    sourcePreserved: true,
    publishedBeforeAck: true,
    cancelRemovedPartial: true,
    logSha256: zmodem.logSha256,
  },
  zmodemAuto: {
    historicalRxIgnored: true,
    txIgnored: true,
    badCrcIgnored: true,
    noIdleLease: true,
    rawSendWhileArmed: true,
    splitTrigger: true,
    savedBytes: 4,
    sameOperation: true,
    oneShot: true,
    cancelEndedWait: true,
    actualExpirySeconds: Number(zmodemAuto.expirySeconds),
    expiryWithoutTx: true,
    logSha256: zmodemAuto.logSha256,
  },
  kermit: {
    sentBytes: 1025,
    receivedBytes: 6,
    peerConfirmed: true,
    identicalRetry: true,
    duplicateNotSaved: true,
    publishedBeforeAck: true,
    cancelled: true,
    logSha256: kermit.logSha256,
  },
  readback: {
    matchedBytes: 6,
    mismatchedBytes: 6,
    retryBytes: 6,
    freshReadbackBytes: 6,
    sourceRevisionChecked: true,
    deniedFileScope: true,
    wrongNameDenied: true,
    staleRetryBlocked: true,
    logSha256: readback.logSha256,
  },
  marketReadback: {
    archiveSha256: marketReadback.referenceArchive,
    sameActorChild: true,
    deniedFileScope: true,
    settledReportRevoked: true,
    reversedEvidenceDenied: true,
    retryBytes: 6,
    logSha256: marketReadback.logSha256,
  },
};
writeHostEvidenceReceipt(output, receipt);
