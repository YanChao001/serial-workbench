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
if [[ "$(uname -s)" == "Darwin" ]]; then
  [[ "${RUNNER_ENVIRONMENT:-}" == "github-hosted" && -n "${SWB_UDP_TEST_INTERFACE:-}" ]]
  printf 'macOS protocol fixture UID: %s\n' "$(sudo -n /usr/bin/id -u)"
  permitted=(sudo -n /usr/bin/env
    "SWB_UDP_INTERFACE_FIXTURE=$SWB_UDP_INTERFACE_FIXTURE"
    "SWB_TEST_LINK_LOCAL_IPV6=$SWB_TEST_LINK_LOCAL_IPV6"
    "SWB_NODE_RUNTIME_TEST_ROOT=$SWB_NODE_RUNTIME_TEST_ROOT")
  "${permitted[@]}" "$(command -v node)" --test scripts/udp-transport.test.mjs \
    2>&1 | tee "$logs/udp-interfaces-node.log" || failed=1
  cargo test --locked -p serial-workbench-host --test client_parity --no-run --message-format=json-render-diagnostics \
    > "$logs/udp-interfaces-build.log"
  executable="$(node -p '
    const rows = require("node:fs").readFileSync(process.argv[1], "utf8").trim().split("\n").map(JSON.parse);
    const binaries = rows.filter(row => row.reason === "compiler-artifact" && row.target.name === "client_parity" && row.profile.test && row.executable);
    if (binaries.length !== 1) throw new Error("Expected one original client parity test executable");
    binaries[0].executable
  ' "$logs/udp-interfaces-build.log")"
  probe=node_transport::udp_interfaces::native_udp_interface_probe
  "${permitted[@]}" "$executable" "$probe" "${options[@]}" \
    2>&1 | tee "$logs/udp-interfaces-native-probe.log" || failed=1
  "${permitted[@]}" "$executable" "$case_name" "${options[@]}" \
    2>&1 | tee "$logs/udp-interfaces-host.log" || failed=1
else
  node --test scripts/udp-transport.test.mjs 2>&1 | tee "$logs/udp-interfaces-node.log" || failed=1
  cargo test --locked -p serial-workbench-host --test client_parity "$case_name" \
    -- "${options[@]}" 2>&1 | tee "$logs/udp-interfaces-host.log" || failed=1
fi
grep -F 'test result: ok. 1 passed; 0 failed' "$logs/udp-interfaces-host.log" || failed=1
grep -F 'bundled_udp family=ipv6 scoped=true' "$logs/udp-interfaces-host.log" || failed=1
for case in directed-broadcast limited-broadcast ipv4-multicast ipv6-multicast; do
  copies=1
  if [[ "$case" == limited-broadcast && "${SWB_UDP_DUPLICATE_LIMITED_BROADCAST:-}" == 1 ]]; then
    copies=2
  fi
  grep -F "bundled_udp_$case sent=3 received=$((copies * 4)) empty_events=$copies source_matches=true port_rebound=true" \
    "$logs/udp-interfaces-host.log" || failed=1
done
exit "$failed"
