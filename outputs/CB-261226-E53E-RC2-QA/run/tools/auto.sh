#!/bin/bash
set -u
cd "$C"
export HOME="$D/auto-home" USERPROFILE="$D/auto-home" TMPDIR="$D/auto-home/tmp" CODEX_HOME="$D/auto-home/.codex" PASEO_HOME="$D/auto-home/.paseo"
export npm_config_cache="$D/tmp/npm"
run_case(){
 local tag="$1";shift
 if [[ -e "$R/auto/$tag.log" ]]; then return 2;fi
 echo "$(date -u +%FT%TZ) $tag $*" >> "$R/auto/commands.log"
 "$@" > "$R/auto/$tag.log" 2>&1;local rc=$?
 echo "$rc" >"$R/auto/$tag.rc"
 echo "$(date -u +%FT%TZ) $tag $rc" >> "$R/auto/completed.log"
}
while [[ ! -f "$R/auto/ci.rc" ]]; do sleep 1;done
[[ "$(cat "$R/auto/ci.rc")" == 0 ]] || exit 1
run_case typecheck npm run typecheck
run_case full-1 npm test
run_case serial-1 node --experimental-strip-types --test --test-concurrency=1 tests/*.test.mjs
run_case v3-1 node --experimental-strip-types --test tests/v3-*.test.mjs
run_case qa2 node --experimental-strip-types --test --test-concurrency=1 tests/qa2-*.test.mjs tests/orchestration.test.mjs
run_case boundary node --experimental-strip-types --test tests/boundaries.test.mjs tests/memory.test.mjs
run_case rc2 node --experimental-strip-types --test tests/rc2-*.test.mjs tests/v3-inbox.test.mjs tests/v3-execution.test.mjs
for file in tests/*.test.mjs; do n=$(basename "$file" .test.mjs);run_case "single-$n-1" node --experimental-strip-types --test --test-reporter=tap "$file";done
for i in 2 3 4; do
 run_case "v3-$i" node --experimental-strip-types --test tests/v3-*.test.mjs
 for n in v3-inbox v3-history; do run_case "single-$n-$i" node --experimental-strip-types --test "tests/$n.test.mjs";done
 run_case "full-$i" npm test
 run_case "serial-$i" node --experimental-strip-types --test --test-concurrency=1 tests/*.test.mjs
done
run_case files-after shasum -a 256 -c SHA256SUMS.txt
