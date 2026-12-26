#!/bin/bash
cd "$R/qa"
export HOME="$R/home" PASEO_HOME="$R/home/.paseo" CODEX_HOME="$R/home/.codex" TMPDIR="$R/scratch"
set -u
for n in api cases07;do
sed 's/import {makeHarness}/import {makeReadOnlySimulation as makeHarness}/' "$n.mjs" > "$n-sim.mjs"
done
for n in api-sim cases07-sim t04c cases01;do
 cp "$n.mjs" "$E/simulation/$n.mjs"
 log="$n"
 args=""
 if [[ "$n" == cases01 ]];then log=p03;args=--test-name-pattern=P03; fi
 start=$(date -u +%FT%TZ)
 node --experimental-strip-types --test --test-reporter=tap $args "$n.mjs" > "$E/simulation/$log.log" 2>&1
 rc=$?
 echo -e "$log\t$start\t$(date -u +%FT%TZ)\t$rc\tnode --experimental-strip-types --test --test-reporter=tap $args $n.mjs" >> "$E/simulation/retest.tsv"
 grep -e '^not ok' -e '^# pass ' -e '^# fail ' "$E/simulation/$log.log"
done
