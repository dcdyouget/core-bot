from pathlib import Path as P
import os,json,shutil,hashlib
old=P(os.environ['OLD']);get=lambda p:json.loads(P(p).read_text())
cfg=get('prep/approved.json');prev=get(old/'prep/approved.json')
v=get(os.environ['PK']+'/candidate.json');w=get(old.parent/'CB-261226-E53E-RC2/candidate.json')
data={d:get('run/logs/'+d+'-boot21.json')['data'] for d in 'WMA'}
mapping={prev['build']:cfg['build'],prev['sha256']:cfg['sha256'],'17871':'18871','17872':'18872','17873':'18873','17979':'18979','17972':'18972','CB-261226-E53E-RC2-QA':'CB-261226-E53E-RC2.1-QA',**{w[x]:v[x] for x in ['runtimeManifestSHA256','sourceManifestSHA256','testSourceManifestSHA256']}}
for d,info in data.items():
 assert info['ok'];sid=info['daemon']['serverId']
 mapping[dict(W='srv_JPlZYKpVnbi2',M='srv_MQbnvZmnUxNl',A='srv_L7dJQtPS7wQ4')[d]]=sid
 P('prep/'+d+'.root').write_text(info['root']+'\n')
 if d!='M':
  P('extension/proof/'+d+'.root').write_text(info['root']+'\n');P('extension/proof/'+d+'-projects2.json').write_text(json.dumps(dict(result=dict(data=dict(daemon=info['daemon'])))))
def convert(s):
 for k,vv in mapping.items():s=s.replace(k,vv)
 return s
t=P('run/tools')
for f in ('local.cjs receiver.cjs fleet.mjs activate.cjs lastact.cjs ops4.cjs cmdweb.cjs webnet.cjs lastweb.cjs fullweb.cjs webfour.cjs webthree.cjs webtest.cjs webqa.cjs copyfour.cjs copyfull.cjs copymod.cjs more.cjs combo.cjs suite.cjs ring.cjs browser.cjs drive.cjs parallel.cjs parallel2.cjs planui.cjs burst.cjs weak.cjs desktop.cjs slash2.cjs loopinstall.cjs loopproject.cjs loopdrive.cjs loop.cjs sse.cjs keep4.mjs hold4.cjs mesh4.cjs grab.mjs extra.cjs repeat.cjs').split():
 s=convert((old/t/f).read_text())
 if f in ('fleet.mjs','keep4.mjs','grab.mjs'):s=s.replace("root=read('prep/M.root')","root=read('../CB-261226-E53E-RC2-QA/prep/M.root')").replace("read('run/tools/receiver.cjs')","read('run/tools/receiver.cjs')")
 if f in ('browser.cjs','grab.mjs'):s=s.replace("require(m+'/controller/","require(read('../CB-261226-E53E-RC2-QA/prep/M.root')+'/controller/")
 if f=='activate.cjs':
  s=s.replace('assert(before.length===1)','assert((await plugins()).length===1)').replace('await sleep(1650)','await sleep(3000)')
 (t/f).write_text(s)
root=P(data['M']['root']);dest=root/'candidate.zip'
if not dest.exists():shutil.copyfile(cfg['zip'],dest)
assert hashlib.sha256(dest.read_bytes()).hexdigest()==cfg['sha256']
P('prep/hostIds.json').write_text(json.dumps({d:i['daemon']['serverId']for d,i in data.items()}))
