import json,ast,csv,collections,datetime,hashlib
from pathlib import Path as P
R=P('run');O=R/'checks';get=lambda f:json.loads(P(f).read_text());log=lambda d,k:get(R/'logs'/(d+'-'+k+'.json'))['data'];D='WMA'
def put(f,x):
 with open(f,'x')as h:json.dump(x,h,indent=2,ensure_ascii=False)
def paths(d,*ks):return [f'run/logs/{d}-{k}.json' for k in ks]
a=get('login/ready.json')
entries=[]
for row in a:
 d=row['device'];v=log(d,'webFinal');e=log(d,'final22');s=log(d,'accountFinal')
 assert e['ok'] and not e['stats']['jobs'] and not e['stats']['decisions'] and not set(e['stats']['tasks'])-{'canceled','completed','failed'}
 assert log(d,'haltmesh')['stopped'] and log(d,'zeroAuth')['active']==e['grants']=='' and all(not p[2]and p[1]=='disabled' for p in e['active']['peers'])
 assert v['ok'] and v['actual']=='running' and v['http']==200 and v['url']==row['url'] and v['html'] and v['id']==row['id'] and row['cli']==s['state']=='not_logged_in' and s['entry']in row['login']
 syn=paths(d,'syn-standby')if d!='M'else['run/checks/syn-off.json','run/checks/synstate.log']
 if d!='M':assert log(d,'syn-standby')['rc']==0 and log(d,'syn-standby')['ok']
 else:assert len((O/'synstate.log').read_text().strip().splitlines())==3 and get(O/'syn-off.json')['action']=='stopped'
 assert not any(x.get('worker') for x in log(d,'readOnly')['after']['tasks']) and 'blocked'in [x.get('status') for x in log(d,'readOnly')['after']['tasks']]
 assert [x['hash'] for x in log(d,'readOnly')['base']['files']]==[x['hash']for x in log(d,'roCheck')['check']['files']]
 entries.append(dict(**row,checked=v['at'],authChecked=s['at'],http=v['http'],plugin=v['actual'],grants=0,peers=0,bridgeStopped=True,pending=0,approvals=0,terminal=e['stats']['tasks'],syntheticStopped=True,evidence=paths(d,'zeroAuth','standby','haltmesh','final22','webFinal','accountFinal')+syn))
assert get('run/logs/W-holdstart.json')['closed']
put(O/'cleanup.json',dict(build=get('prep/approved.json')['build'],kept='仅保留本机 QA 入口、隔离根、脚本、专用登录入口和证据。同批跨机授权为空，主机注册已禁用。',terminal='run/logs/W-holdstart.json',entries=entries))
pairs=[]
for p in ('WM','MA','WA'):
 x,y=p;o=next(k for k in D if k not in p);mx,my=[log(d,'sorted'+p)for d in p]
 assert mx['selection']==my['selection'] and mx['matches']==my['matches']==6 and not mx['duplicates'] and not my['duplicates']
 for d in p:
  b=log(d,'prior'+p);r=log(d,'final'+p);f=log(o,'final'+p)
  assert not f['mem'] and not f['search'] and len(r['mem'])==2 and len(r['search'])==6 and len(b['mem'])==1
  assert not any(e[2] for e in r['state']['peers'])
  assert all('改为浅蓝'in row[2] for row in r['mem'])
  assert r['mem']==log(p.replace(d,''),'final'+p)['mem'] or sorted(r['mem'])==sorted(log(p.replace(d,''),'final'+p)['mem'])
  pairs.append(dict(route=d+'→'+p.replace(d,''),third=o,prior=len(b['search']),reconnected=6,thirdCount=0,selectedSameOrder=True,pairedAllCounts=[mx['count'],my['count']],edits=len(r['mem']),rpcOff=True,evidence=paths(d,*[t+p for t in ('write','prior','arrived','reopen','final','sorted')])+paths(o,'final'+p)+paths(p.replace(d,''),'final'+p,'sorted'+p)))
pages=[log(d,'pageGaps')for d in D]
assert len({r['canonical'] for r in pages})==len({r['order'] for r in pages})==1
assert all(not x['duplicates']and not x['dangling']and not x['otherIds']and all(v['gaps']==0 and v['n']==v['uniqueSequence']for v in x['streams'].values()) for x in pages)
put(O/'gaps.json',dict(pairs=pairs,final={d:{k:pg[k] for k in ('at','count','order','canonical','dangling','duplicates','streams')}for d,pg in zip(D,pages)},disclaimer='双机隔离时核本对六条新增，不把之前分组不同的全库算成一致。最后恢复三机文件分发后再核全量。未实测可用 RPC 对照和真实模型。'))
r=list(csv.DictReader(open(O/'24.tsv',encoding='utf-8-sig'),delimiter='\t'))
assert len(r)==len(set((x['origin'],x['task'],x['run']) for x in r))==len({x['worker']for x in r})==24
assert all(x['starts']=='0' and [u[-1]for u in ast.literal_eval(x['responses'])]==['任务已停止。']for x in r)
put(O/'receipt-review.json',[dict(case=x['case'],direction=x['route'],publisher=x['publisher'],originServerId=x['origin'],taskId=x['task'],runId=x['run'],message=x['message'],worker=x['worker'],turn=x['turn'],receipt=ast.literal_eval(x['responses'])[0][0],type='清理回执',businessSuccess=False,scriptEvents=0,offlineAfterStart='未进入脚本阶段',evidence=x['evidence'])for x in r])
print(len(entries),len(pairs),len(r))
