from pathlib import Path as P
import json,os,re,collections,csv,hashlib,subprocess,datetime
base=P(os.environ['PR']+'/run/auto-src/core-bot');c=P(os.environ['C']);pk=P(os.environ['PK']);r=P('run');out=r/'checks'
def load(p):return json.loads(P(p).read_text())
def manifest(p): return {s.split('  ',1)[1]:s.split('  ',1)[0]for s in p.read_text().splitlines()}
def check(p):
 m=manifest(p/'source.sha256');assert all(hashlib.sha256((p/f).read_bytes()).hexdigest()==h for f,h in m.items());return m
a,b=check(base),check(c);assert a==manifest(pk/'baseline.sha256')
records=list(csv.DictReader(open(pk/'delta.tsv'),delimiter='\t'));assert {f for f in a.keys()|b.keys()if a.get(f)!=b.get(f)}=={x['path']for x in records}
for x in records:
 f=x['path'];assert b[f]==x['RC2.2_sha256']
 if f in a:assert a[f]==x['RC2.1_sha256']
 d=subprocess.run(['git','-c','core.attributesFile=/dev/null','diff','--no-index','--check',str(base/f)if f in a else '/dev/null',str(c/f)],capture_output=True,env={'HOME':os.environ['R']+'/isolated','PATH':os.environ['PATH'],'GIT_CONFIG_NOSYSTEM':'1'},cwd=os.environ['R']+'/isolated')
 x['rc']=d.returncode;x['error']=(d.stdout+d.stderr).decode()[:195]
assert all(not x['error'] and x['rc']in (0,1)for x in records)
(out/'diff.json').write_text(json.dumps(records,indent=2))
scans={}
for p in [c/'index.client.tsx',*sorted((c/'client').glob('*.ts*'))]:
 scans[p.name]=[f'{n} {line.strip()[:104]}' for n,line in enumerate(p.read_text().splitlines(),1) if re.search('<AgentChat|<TextInput|给 Core Bot 发消息|composer=|Composer|queue|onLayout|MutationObserver|ResizeObserver|getBoundingClientRect|scrollHeight|clientHeight|offsetHeight|querySelector|sendMessageRpc|onSubmitEditing|onKeyPress',line)]
(out/'main-input.json').write_text(json.dumps(scans,indent=2,ensure_ascii=False))
files={};cases=[]
for f in sorted((c/'tests').glob('*.test.mjs')):
 short=f.name.removesuffix('.test.mjs');p=r/'auto'/('single-'+short+'-1.log')
 data=p.read_text();hits=re.findall('^ok ([0-9]+) - (.+)$',data,re.M);ss={k:int(x)for k,x in re.findall('^# (tests|pass|fail|skipped|cancelled|todo) ([0-9]+)',data,re.M)}
 assert len(hits)==ss['pass']==ss['tests'] and not sum(ss[k]for k in ('fail','cancelled','skipped','todo'))
 files[short]={'count':len(hits),'src':str(p),'tests':dict(hits)}
 cases.extend([dict(name=short+' #'+n+' · '+t,status="passed",file=str(p))for n,t in hits])
assert len(files)==31 and len(cases)==515
(out/'tests.json').write_text(json.dumps(cases,indent=1,ensure_ascii=False));(out/'test-index.json').write_text(json.dumps(files,indent=1,ensure_ascii=False))
cmds=[s.split() for s in (r/'auto/completed.log').read_text().splitlines()]
assert len(cmds)==55 and all(c[-1]=='0' for c in cmds)
for i in range(1,5):
 for name in ['full','serial','v3','single-v3-inbox','single-v3-history']:
  text=(r/f'auto/{name}-{i}.log').read_text()
  stats=dict(re.findall('^[#ℹ] (tests|pass|fail|skipped|cancelled|todo) ([0-9]+)',text,re.M))
  assert stats['tests']==stats['pass'] and not sum(int(stats[k])for k in ('fail','cancelled','skipped','todo'))
  if name in ['full','serial']:assert int(stats['pass'])==515
print(len(records),len(cmds),len(files),len(cases))
