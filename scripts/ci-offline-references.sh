# 安装验收共用签名输入和用例，联网阶段编译，断网阶段运行安装产物。
prepare_offline_references() (
  set -euo pipefail
  local output=$1 seed reference dir build_log module
  pnpm plugin-sdk:fixture >&2
  cargo build --locked -p serial-workbench-host \
    --example sign_reference_terminal --example sign_reference_chart --example sign_reference_automation --example sign_reference_mdf4 \
    --example sign_reference_theme --example sign_reference_ble_simulator
  seed=$(mktemp)
  trap 'rm -f -- "$seed"' EXIT
  node -e 'require("node:fs").writeFileSync(process.argv[1], require("node:crypto").randomBytes(32))' "$seed"
  for reference in terminal chart automation mdf4 theme ble-simulator; do
    dir="$output/reference-$reference"
    mkdir "$dir"
    module=".cache/plugin-sdk/examples/reference-$reference/main.js"
    if [[ "$reference" == ble-simulator ]]; then module="${module%.js}.mjs"; fi
    "src-tauri/target/debug/examples/sign_reference_${reference//-/_}" \
      "$module" "$seed" \
      "$dir/reference-$reference.zip" "$reference-reference" offline-ci \
      > "$dir/signed-$reference.json"
  done
  rm -- "$seed"
  trap - EXIT

  # 先落盘 Cargo 收据，避免 Node 读取管道时中断安装验收。
  build_log="$output/reference-test-build.log"
  cargo test --locked -p serial-workbench --lib --no-run --message-format=json-render-diagnostics > "$build_log"
  node -e 'for (const line of require("node:fs").readFileSync(process.argv[1], "utf8").trim().split("\n")) {
    const event = JSON.parse(line);
    if (event.reason === "compiler-artifact" && event.target.name === "serial_workbench_lib" && event.profile.test && event.executable) process.stdout.write(event.executable);
  }' "$build_log"
)

offline_ble_test=native_signed_ble_simulator_through_installed_host
offline_core_tests=(
  native_reference_terminal_uses_installed_runtime_through_formal_host
  native_signed_theme_uses_installed_runtime_through_formal_host
  native_bundled_framing_scans_installed_host_echo
  native_chart_samples_exact_rx_from_the_signed_reference_package
  native_mdf4_saved_bytes_match_the_signed_mcp_export
  native_automation_uses_exact_responses_and_keeps_capture_running
  native_automation_long_script_survives_caller_disconnect_and_settles_workers
)

check_installed_references() {
  node "${BASH_SOURCE[0]%/*}/installed-references.mjs" "$1" "$offline_ble_test" "${offline_core_tests[@]}"
}

run_offline_references() {
  local output=$1 test_bin=$2 programs=$3 resources=$4 suffix=${5:-}
  local ble=$offline_ble_test
  local tests=("${offline_core_tests[@]}")
  case ${6:?missing network scope} in
    offline) ;;
    loopback) tests=("$ble") ;;
    staged) tests+=("$ble")
      local installer digest moved
      installer=$(cygpath -m "$SWB_TEST_NSIS_STAGE_INSTALLER")
      digest=$(node scripts/windows-offline-kit.mjs prepare "$programs" "$installer" "$output" "$(cygpath -m "$test_bin")" "${tests[@]}")
      echo "offline_kit manifest_sha256=$digest"
      moved="$output/离线 验收"
      mv "$output/kit" "$moved"
      "$programs/$SWB_TEST_NODE_PATH" "$moved/run.mjs" run "$programs" "$installer" "$output/results" "$digest"
      return ;;
    *) return 2 ;;
  esac
  SWB_NODE_RUNTIME_TEST_ROOT="$resources" \
  SWB_TEST_TERMINAL_HOST_BIN="$programs/serial-workbench-host$suffix" \
  SWB_TEST_CLI_BIN="$programs/serial-workbench-cli$suffix" \
  SWB_TEST_MCP_BIN="$programs/serial-workbench-mcp$suffix" \
  SWB_TEST_SIGNED_TERMINAL_RECEIPT="$output/reference-terminal/signed-terminal.json" \
  SWB_TEST_SIGNED_BLE_RECEIPT="$output/reference-ble-simulator/signed-ble-simulator.json" \
  SWB_TEST_SIGNED_THEME_RECEIPT="$output/reference-theme/signed-theme.json" \
  SWB_TEST_SIGNED_CHART_RECEIPT="$output/reference-chart/signed-chart.json" \
  SWB_TEST_SIGNED_AUTOMATION_RECEIPT="$output/reference-automation/signed-automation.json" \
  SWB_TEST_SIGNED_MDF4_RECEIPT="$output/reference-mdf4/signed-mdf4.json" \
  SWB_TEST_MDF4_RESULT="$output/reference-mdf4/native-roundtrip.mf4" \
  "$test_bin" --ignored --test-threads=1 --nocapture \
    "${tests[@]}"
}

# 仅由已核对组件摘要的 Windows 暂存测试直接执行。Linux 和 macOS 在隔离前后分别调用上面的函数。
if [[ ${BASH_SOURCE[0]} == "$0" ]]; then
  set -euo pipefail
  stage=${1:?missing verified NSIS stage}
  for entry in serial-workbench-{host,cli,mcp}.exe runtime; do
    if [[ ! -r "$stage/$entry" ]]; then
      echo "Missing staged component: $stage/$entry" >&2
      exit 1
    fi
  done
  output=$(cygpath -m "$PWD/artifacts/windows-nsis-stage")
  installer=$(cygpath -m "$SWB_TEST_NSIS_STAGE_INSTALLER")
  cp "$(dirname "$installer")/../components.json" "$output/components.json"
  node scripts/ci-desktop-notices.mjs "$stage" "$installer" "$output/components.json" nsis-staged > "$output/desktop-notices.json"
  test_bin=$(prepare_offline_references "$output")
  run_offline_references "$output" "$test_bin" "$stage" "$stage" .exe staged \
    2>&1 | tee "$output/installed-reference.log"
  grep -F 'test result: ok. 8 passed; 0 failed' "$output/installed-reference.log"
  node e2e/paired-workbench-acceptance.mjs "$RUNTIME_TARGET" "$output/installed-pairing" \
    --installed "$stage" "$installer" "$output/desktop-notices.json" 2>&1 | tee "$output/installed-pairing.log"
fi
