from pathlib import Path as P
import datetime,json,hashlib,csv,os,collections
R=P('run');get=lambda f:json.loads(P(f).read_text());lg=lambda d,k:get(R/'logs'/f'{d}-{k}.json')['data'];D='WMA'
def dump(f,x):
 with open(f,'x') as h:json.dump(x,h,indent=2,ensure_ascii=False)
def tsv(f,rows):
 with open(f,'x',encoding='utf-8-sig')as h:
  w=csv.DictWriter(h,fieldnames=list(rows[0]),delimiter='\t');w.writeheader();w.writerows(rows)
b=get('prep/approved.json');p=b['build'];combos=[]
for pair in ('WM','WA','MA'):
 for d in pair:
  e=pair.replace(d,'')
  for i in range(1,5):
   a=lg(d,f'd0{i}{pair}');v=lg(e,f'd0{i}{pair}');rec=lg(d,f'recv{i}{pair}')
   k=a['msg']['message'];tasks=[t for t in v['accept']['tasks']if t['source']==k]
   z=tasks[0]if tasks else {};f=[m for m in rec['receipt']if m['user']==k]
   combos.append(dict(build=p,case='D0'+str(i),route=d+'→'+e,at=a['at'],origin=z.get('origin'),target=z.get('target'),message=k,task=z.get('id'),run=z.get('run'),turn=z.get('turn'),worker=z.get('worker'),publisher=z.get('publisher'),starts=len(v.get('start',[])),responses=[u for m in f for u in m.get('answers',[])],evidence=f'run/logs/{d}-d0{i}{pair}.json run/logs/{e}-d0{i}{pair}.json run/logs/{d}-recv{i}{pair}.json'))
tsv('run/checks/24.tsv',combos)
