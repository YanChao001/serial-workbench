#!/usr/bin/env bash
set -euo pipefail

logs=artifacts/runtime-preflight
mkdir -p "$logs"
if [[ -n "${SWB_UDP_TEST_INTERFACE:-}" ]]; then
  fixture="$(node scripts/udp-interface-fixture.mjs "$SWB_UDP_TEST_INTERFACE")"
else
  fixture="$(node scripts/udp-interface-fixture.mjs)"
fi
export SWB_UDP_INTERFACE_FIXTURE="$fixture"
scope="$(node -p 'JSON.parse(process.env.SWB_UDP_INTERFACE_FIXTURE).scoped')"
export SWB_TEST_LINK_LOCAL_IPV6="$scope"
failed=0
case_name=node_transport::native_node_dynamic_transport_opens_bundled_udp_and_preserves_datagrams
options=(--ignored --exact --test-threads=1 --nocapture)
node --test scripts/udp-transport.test.mjs 2>&1 | tee "$logs/udp-interfaces-node.log" || failed=1
if [[ "$(uname -s)" == "Darwin" ]]; then
  probe=node_transport::udp_interfaces::native_udp_interface_probe
  cargo test --locked -p serial-workbench-host --test client_parity "$probe" \
    -- "${options[@]}" 2>&1 | tee "$logs/udp-interfaces-native-probe.log" || failed=1
fi
cargo test --locked -p serial-workbench-host --test client_parity "$case_name" \
  -- "${options[@]}" 2>&1 | tee "$logs/udp-interfaces-host.log" || failed=1
grep -F 'test result: ok. 1 passed; 0 failed' "$logs/udp-interfaces-host.log" || failed=1
grep -F 'bundled_udp family=ipv6 scoped=true' "$logs/udp-interfaces-host.log" || failed=1
for case in directed-broadcast limited-broadcast ipv4-multicast ipv6-multicast; do
  grep -F "bundled_udp_$case sent=3 received=4 empty_events=1 source_matches=true port_rebound=true" \
    "$logs/udp-interfaces-host.log" || failed=1
done
exit "$failed"
