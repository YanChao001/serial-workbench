#!/usr/bin/env bash
set -euo pipefail

if [[ ${GITHUB_ACTIONS:-} != true || ${RUNNER_ENVIRONMENT:-} != github-hosted || ${RUNNER_OS:-} != macOS || $EUID == 0 || $(uname -s) != Darwin ]]; then
  echo 'The process ownership preflight requires an unprivileged GitHub-hosted macOS runner.' >&2
  exit 2
fi

readonly target=${RUNTIME_TARGET:?expected a Darwin target}
case "$target:$(uname -m)" in
  aarch64-apple-darwin:arm64 | x86_64-apple-darwin:x86_64) ;;
  *) echo "The runner architecture does not match $target." >&2; exit 2 ;;
esac

readonly report="$PWD/artifacts/runtime-preflight/macos-tool-owner"
fixture_dir=$(mktemp -d "${RUNNER_TEMP:?}/macos-tool-owner.XXXXXX")
readonly fixture_dir
mkdir -p "$report"
{
  printf 'source=%s\ntarget=%s\nscope=unprivileged-direct-child-process-ownership\n' "${GITHUB_SHA:?}" "$target"
  sw_vers
  uname -rm
  xcrun clang --version
} > "$report/source.txt"

trap 'cat "$report/result.log"' EXIT
{
  xcrun clang -std=c11 -Wall -Wextra -Werror crates/host/tests/support/macos_tool_owner_probe.c -o "$fixture_dir/probe"
  xcrun clang -std=c11 -Wall -Wextra -Werror crates/host/tests/support/macos_tool_owner_preflight.c -o "$fixture_dir/preflight"
  file "$fixture_dir/probe" "$fixture_dir/preflight"
  "$fixture_dir/preflight" "$fixture_dir/probe"
} > "$report/result.log" 2>&1
