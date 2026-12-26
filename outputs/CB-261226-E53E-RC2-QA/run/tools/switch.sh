
set -u
for i in {1..160}; do [[ -f run/logs/W-allWMrec.json && -f run/logs/M-allWMrec.json ]] && break; sleep 1;done
[[ -f run/logs/W-allWMrec.json && -f run/logs/M-allWMrec.json ]] || exit 2
node run/tools/fleet.mjs WA stop3 run ops3.cjs stopnet & wf=$!;node run/tools/local.cjs stop3 ops3.cjs stopnet;wait $wf
touch run/logs/mesh-finish
sed 's@logs/mesh-finish@logs/mesh4-finish@' run/tools/hold.mjs >run/tools/keep4.mjs
node run/tools/keep4.mjs W stay4 run hold4.cjs start & held=$!
node run/tools/fleet.mjs A net4 run ops4.cjs netboot 192.168.31.59 & aj=$!
node run/tools/local.cjs net4 ops4.cjs netboot 192.168.31.162
wait $aj
node run/tools/fleet.mjs W net4 run hold4.cjs get
node -e 'let a=Object.fromEntries([..."WMA"].map(d=>[d,require("./run/logs/"+d+"-net4.json").data.public]));if(!a.A||!a.W||!a.M)throw Error();require("fs").writeFileSync("run/tools/netkeys.json",JSON.stringify(a),{flag:"wx"})' && cp run/tools/netkeys.json "$D/qa-tools/" && node run/tools/fleet.mjs WA net4delivery put netkeys.json
sleep 3
node run/tools/fleet.mjs WA scope4 run ops4.cjs mode WMA 0 on & wf=$!;node run/tools/local.cjs scope4 ops4.cjs mode WMA 0 on;wait $wf
sleep 4
node run/tools/fleet.mjs WA route4 run ops4.cjs observe & wf=$!;node run/tools/local.cjs route4 ops4.cjs observe;wait $wf
wait $held
