#!/bin/bash
set -eu
export CODEX_HOME="$R/home/cli"
cd "$R/probe"
codex --version
printf 'isolated\n' > canary.txt
before=$(shasum -a 256 canary.txt)
echo "before $before"
printf 'control\n' > control.txt
test -s control.txt
echo 'unsandboxed write control succeeded'
codex sandbox -c 'sandbox_mode="read-only"' -- /bin/cat "$PWD/canary.txt"
if codex sandbox -c 'sandbox_mode="read-only"' -- /bin/sh -c 'echo changed >> "$1"' sh "$PWD/canary.txt"; then exit 2; fi
after=$(shasum -a 256 canary.txt)
echo "after $after"
test "$before" = "$after"
