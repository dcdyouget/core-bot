import json,re,pathlib as p
def read(f):return json.load(open('run/'+f+'.json'))
out=[]
for name,logs in [('real','afterlive'),('synthetic','afterloop')]:
 x=read(name+'/stage1/reopened')
 m={x['id']:x for x in x['messages']}
 def sub(k):
  return [v for v in m.values() if v.get('replyToMessageId')==k and v['role']=='bot']
 for msg in m.values():
  if msg['text']!='停止':continue
  k=msg.get('replyToMessageId')
  if k not in m or 'PQA' not in m[k]['text']: continue
  req=m[k];mark=re.search('PQA[A-Z]+[1-6]',req['text']).group()
  task=next(t for t in read('logs/M-'+logs)['data']['check']['tasks'] if mark in t['t'])
  assert task['source']==k
  st=sub(msg['id']);pr=sub(k)
  contradictory=any(y['text']=='暂时无法停止该会话。' and z['text']=='任务已停止。' and y['createdAt']<=z['createdAt'] for y in st for z in pr)
  out.append(dict(layer=name,source=name+'/stage1/reopened.json',marker=mark,trigger='界面引用' if name=='synthetic' or mark.endswith(('5','6')) else '同一聊天 RPC 引用停止',original=req,stop=msg,stopReply=st,originalReply=pr,task={k:task.get(k) for k in ('id','origin','target','worker','run','turn','status','results')},contradiction=contradictory))
assert sum(x['contradiction'] for x in out)==5
path=p.Path('run/checks/stop-chains.json');path.open('x').write(json.dumps(out,ensure_ascii=False,indent=2))
print(len(out))
