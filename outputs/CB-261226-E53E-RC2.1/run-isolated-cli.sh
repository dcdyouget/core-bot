#!/bin/bash
# Run only from the extracted, dependency-prepared isolated test source.
set -eu
test -f scripts/rc2-cli-probe.mjs
cli=$(command -v codex)
node_bin=$(command -v node)
work=$(mktemp -d "${TMPDIR:-/tmp}/cb-cli.XXXXXXXX")
trap 'rm -rf -- "$work"' EXIT
for_cmd="$(dirname "$cli"):$(dirname "$node_bin"):/usr/bin:/bin:/usr/sbin:/sbin"
env -i PATH="$for_cmd" HOME="$work" TMPDIR="$work" CODEX_HOME="$work" "$cli" --version
env -i PATH="$for_cmd" HOME="$work" TMPDIR="$work" "$node_bin" --experimental-strip-types scripts/rc2-cli-probe.mjs --fixtures
