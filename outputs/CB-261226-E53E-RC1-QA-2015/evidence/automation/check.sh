#!/bin/bash
set -eu
mkdir -p "$R/logs/files" "$R/baseline" "$R/old"
git -C "$SRC" archive 1711464 | tar -xf - -C "$R/old"
unzip -q "$Z" -d "$R/baseline"
cd "$R/baseline/core-bot"
git apply -R --check "$D/changes.patch"
git apply -R "$D/changes.patch"
shasum -a 256 -c "$OLD/evidence/baseline/source.sha256" > "$R/logs/previous.log"
git init -q
git add -A
cd "$R/src/core-bot"
export npm_config_cache="$HOME/.npm" HOME="$R/home" PASEO_HOME="$R/home/.paseo" CODEX_HOME="$R/home/.codex"
export GIT_DIR="$R/baseline/core-bot/.git" GIT_WORK_TREE="$R/src/core-bot"
git add -N shared/project-binding.ts tests/v3-{archive-entry,card-delivery,identity-loss,read-only-boundary}.test.mjs
git diff --stat > "$R/logs/diffstat.log"
git diff --check > "$R/logs/diff.log"
git diff --binary > "$R/rediff.patch"
shasum -a 256 "$R/rediff.patch" "$D/changes.patch" | sed -E 's|  .*/|  |' > "$R/logs/diffhash.log"
unset GIT_DIR GIT_WORK_TREE
printf '%s\t%s\t%s\t%s\t%s\n' diff "$(date -u +%FT%TZ)" "$(date -u +%FT%TZ)" 0 "git diff --check (WS index with new paths)" >> "$R/logs/run.tsv"
set +e
sed -e 's|cd "$R/qa"|cd "$R/src/core-bot"|' -e '/run_check diff/d' -e '/run_check newfiles/d' -e 's|"$E/baseline/source.sha256"|"$D/source.sha256"|' "$OLD/evidence/automation/commands.txt" > "$R/logs/commands.txt"
bash "$R/logs/commands.txt"
shasum -a 256 -c "$D/files.sha256" > "$R/logs/files-after.log"
