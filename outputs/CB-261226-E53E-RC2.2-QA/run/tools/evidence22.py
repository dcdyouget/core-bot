import csv,json,hashlib,os,collections,datetime,re
from pathlib import Path as P
R=P('run');B=get=lambda p:json.loads(P(p).read_text())
v=get('prep/approved.json')
lg=lambda d,k:get(R/'logs'/f'{d}-{k}.json')['data'];D='WMA'
def dump(p,x):
 with P(p).open('x')as h:json.dump(x,h,indent=2,ensure_ascii=False)
def tab(p,a):
 with P(p).open('x',encoding='utf-8-sig')as h:
  w=csv.DictWriter(h,fieldnames=list(a[0]),delimiter='\t');w.writeheader();w.writerows(a)
orders=[];matrix=[];history=[]
for i,p in enumerate(['WM','WA','MA'],1):
 for d in p:
  e=p.replace(d,'');a,b=lg(d,'cross'+str(i)),lg(e,'cross'+str(i))
  assert a['ok']and b['ok']
  ts=b['incoming'];assert len({t['worker']for t in ts})==3
  log=sum(len(f['events'])for f in b['files']);ids=[]
  for q in a['requests']:
   t,=[x for x in ts if x['source']==q['message']]
   ids.append(t['worker'])
   orders.append(dict(build=v['build'],route=d+'→'+e,sent=q['at'],message=q['message'],client=q['uuid'],origin=t['origin'],target=t['target'],project=t['project'],task=t['id'],run=t['run'],turn=t['turn'],worker=t['worker'],stateAtCapture=t['status'],events=log,evidence=f'run/logs/{d}-cross{i}.json run/logs/{e}-cross{i}.json'))
  neg=lg(d,'denied'+p);denied=not neg['outcome']['tasks']
  matrix.append(dict(route=d+'→'+e,matched=len(ids),seen=len(set(ids)),starts=log,denied=denied,supplement=a['supplement'].get('message'),progress=a['progress'].get('message'),otherOff=next(h[1]for h in a['before']['peers']if not h[2]),proof=f'run/logs/{e}-cross{i}.json'))
  tx=lg(d,'prefread');rx=lg(e,'prefread');x=lg(d,'freshprefs')['readback'][0];old=lg(e,'initprefs')['mem'];edit=lg(d,'revise')['after'];et=lg(e,'reEdits')['mem'];end=lg(e,'reForget')['mem']
  new=next(r for r in edit if r[0]==x[0])
  history.append(dict(route=d+'→'+e,before=x not in old,received=x in rx['mem'],edit=new in et and x not in et,forget=not any(r[0]==x[0]for r in end),rpcOff=all(not t[2]for s in [tx,rx] for t in s['state']['peers']),matchedFile=tx['published'][d+e]==rx['published'][d+e],deviceId=x[0],evidence=f'run/logs/{e}-prefread.json run/logs/{e}-reEdits.json run/logs/{e}-reForget.json'))
assert len(set(a['worker']for a in orders))==len(orders)==18
assert len(set(lg(d,'pageEnd')['canonical']for d in D))==1 and len(set(lg(d,'pageEnd')['order']for d in D))==1
msgs=get('run/synthetic/files2/open.json')['messages']
syn=[]
for x in msgs:
 if x['role']!='user':continue
 replies=[r for r in msgs if r['role']=='bot'and r.get('replyToMessageId')==x['id']]
 syn.append(dict(id=x['id'],text=x['text'],answer=[z['id']for z in replies],content=[z['text']for z in replies],count=len(replies)))
assert len(syn)==16 and all(r['count']==1 for r in syn)
dump('run/checks/synthetic-M.json',syn);dump('run/checks/routes.json',matrix);dump('run/checks/history.json',history)
tab('run/checks/worker-18.tsv',orders)
reg=get('run/real/conflict2/index.json')
ctrl=[a for a in reg['steps'] if 'same' in a]
assert len(ctrl)==6
for x in ctrl:
 assert not x['raw']
 if x['type'].endswith('confirm'):assert x['n']==1 and x['items'][0][1]==x['original']
 else:assert x['same']and x['quote']and x['n']==0
dump('run/checks/UX04.json',ctrl)
print('orders',len(orders),'channels',[(a['route'],a['matchedFile'],a['received'],a['edit'],a['forget'])for a in history])
