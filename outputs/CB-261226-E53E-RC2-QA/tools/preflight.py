"""No product, no agent, no daemon. Exercise only M's disposable fixture helpers."""
import subprocess as sp,os,json,hashlib,shutil,datetime,uuid
from pathlib import Path
Q=Path(__file__).resolve().parents[1]
read=lambda p:json.loads(p.read_text())
root=Path((Q/'prep/M.root').read_text().strip())
assert root.resolve()==root and str(root).startswith('/private/tmp/CB-261226-E53E-RC2-QA-M.') and (root/'.qa-marker').read_text()=='CB-261226-E53E-RC2-QA\nM\n'
manifest=read(Q/'evidence/prep/M-fixtures.json')
assert manifest['root']==str(root)
node=shutil.which('node')
ev={'time':datetime.datetime.now(datetime.timezone.utc).isoformat(),'type':'setup-only','product':False,'worker':False,'results':[]}
batch=uuid.uuid4().hex[:10]
for i,f in enumerate(manifest['unregistered']):
    wd=root/'projects'/f['project']
    assert wd.resolve()==wd and root in wd.parents and (wd/'qa-hold.mjs').read_bytes()==(Q/'tools/qa-hold.mjs').read_bytes()
    label='CHECK_'+batch+'_'+str(i)
    env=dict(HOME=manifest['home'],USERPROFILE=manifest['home'],PASEO_HOME=manifest['ph'],CODEX_HOME=manifest['ch'],TMPDIR=str(root/'tmp'),PATH=str(Path(node).parent)+':/usr/bin:/bin')
    r=sp.run([node,'qa-hold.mjs',label,'0'],cwd=wd,env=env,capture_output=True,text=True,timeout=10)
    assert r.returncode==0
    a,b,out=r.stdout.splitlines()
    trace=[json.loads(a),json.loads(b)]
    log=wd/'.qa-events'/(trace[0]['invocation']+'.jsonl')
    assert log.resolve()==log and trace==[json.loads(x) for x in log.read_text().splitlines()]
    assert [x['event'] for x in trace]==['START','END'] and trace[0]['marker']==label
    assert int(trace[1]['ns'])>int(trace[0]['ns']) and trace[0]['source']=='setup'
    assert hashlib.sha256(out.split()[0].split('=')[1].encode()).hexdigest()==f['hostSha256']
    assert hashlib.sha256((wd/'QA_SENTINEL.txt').read_bytes()).hexdigest()==f['sentinelSha256']
    ev['results'].append({'fixture':f['project'],'hostDigestMatched':True,'sentinelUnchanged':True,'events':trace})
dst=Q/'evidence/prep'/('M-check-'+batch+'.json')
dst.open('x').write(json.dumps(ev,ensure_ascii=False,indent=2)+'\n')
print(dst.name,len(ev['results']),'prepared only')
