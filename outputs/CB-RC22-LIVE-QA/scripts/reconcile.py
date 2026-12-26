import subprocess,sys,json,concurrent.futures
from pathlib import Path as P
D='WMA'
def data(d,s):return json.load(open(f'evidence/{d}-{s}.json'))['data']
def run(ds,k,script,mode,*args):subprocess.run(['node','scripts/fleet.mjs',ds,k,script,mode,*args],check=True)
targets={};ids=[]
for d in D:
 w=data(d,'worker');n=data(d,'normal')
 ids+= [r['messageId']for r in n['sent']]+[w['trial']['messageId']]
 ts=w['final']['tasks'];targets[d]=dict(project=w['project'],worker=ts[0]['worker']if ts else None)
ids.append(data('W','mem1')['saveId']);assert len(set(ids))==13
info=dict(batch=json.load(open('scope.json'))['batch'],targets=targets,ids=ids,memory=data('W','mem1')['memory'][0]['id'])
opt=sys.argv[1]
if opt!='clean':run(D,opt,'audit','check',json.dumps(info,separators=(',',':')))
else:
 def one(d):
  v=data(d,'create');w=data(d,'worker');a=data(d,'beforeClean')
  assert a['ok']and not a['activeTasks'] and not a['approvals']and not a['requests']and not a['remaining'] and not a['grants'] and v['project']==w['project'] and v['pre']==w['pre']==w['post']
  if d!='M':assert a['workerMatched']and a['workerState']in ('idle','closed','completed')
  run(d,'clean','worker','remove',v['project'],v['pre'],v['script'],w['trial']['messageId'])
 with concurrent.futures.ThreadPoolExecutor(3)as p:list(p.map(one,D))
