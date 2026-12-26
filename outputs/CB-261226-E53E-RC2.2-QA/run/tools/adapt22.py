from pathlib import Path as P
import os,hashlib,json,shutil
pr=P(os.environ['PR']);t=P('run/tools');get=lambda f:json.loads(P(f).read_text());cf=get('prep/approved.json')
cfg=get(os.environ['PK']+'/candidate.json');old=get(pr.parent/'CB-261226-E53E-RC2.1/candidate.json')
mp={old['build']:cf['build'],old['sha256']:cf['sha256'],'CB-261226-E53E-RC2.1-QA':'CB-261226-E53E-RC2.2-QA','18871':'19871','18872':'19872','18873':'19873','18972':'19972','18979':'19979','18977':'19977'}
mp.update({old[x]:cfg[x]for x in ['runtimeManifestSHA256','sourceManifestSHA256','testSourceManifestSHA256']})
ids={}
for d in 'WMA':
 data=get(f'run/logs/{d}-boot22.json')['data'];assert data['ok'];ids[d]=data['daemon']['serverId'];mp[get(pr/'prep/hostIds.json')[d]]=ids[d]
 P(f'prep/{d}.root').write_text(data['root']+'\n')
 P(f'extension/proof/{d}.root').write_text(data['root']+'\n');P(f'extension/proof/{d}-projects2.json').write_text(json.dumps(dict(result=dict(data=dict(daemon=data['daemon'])))))
assert len(set(ids.values()))==3
P('prep/hostIds.json').write_text(json.dumps(ids))
def convert(s):
 for a,b in mp.items():s=s.replace(a,b)
 return s
for name in ('local.cjs receiver.cjs fleet.mjs activate.cjs lastact.cjs ops21.cjs webnet.cjs browser.cjs parallel.cjs planweb3.cjs burst.cjs weak.cjs loopinstall.cjs loopproject.cjs loop.cjs sse.cjs keep4.mjs hold21.cjs share.cjs grab21.mjs copyfull.cjs offline21.cjs memory21.cjs check21.cjs more21.cjs review21.cjs rows21.cjs ux21.cjs samples21.cjs attach2.cjs life21.cjs scroll.cjs jump21.cjs stops.py synthetic.sh synjob.cjs reviewsyn.cjs files22qa.cjs tunnel21.cjs rct21b.cjs sseR.cjs wa-setup').split():
 s=convert((pr/t/name).read_text())
 if name=='auto.sh':continue
 (t/name).write_text(s)
m=P(P('prep/M.root').read_text().strip());dest=m/'candidate.zip'
assert not dest.exists()
shutil.copyfile(cf['zip'],dest);assert hashlib.sha256(dest.read_bytes()).hexdigest()==cf['sha256']
print(ids)
