
from pathlib import Path as P
import json, csv, re, hashlib, os, datetime as dt,itertools,collections
R=P('run'); O=R/'checks'; C=P(os.environ['C'])
def get(p):return json.loads(P(p).read_text())
def save(name,x): (O/(name+'.json')).write_text(json.dumps(x,indent=2,ensure_ascii=False)+'\n')
def tab(name,data):
 with open(O/(name+'.tsv'),'w',encoding='utf-8-sig',newline='') as f:
  w=csv.DictWriter(f,fieldnames=data[0].keys(),delimiter='\t',lineterminator='\n');w.writeheader();w.writerows(data)
def log(d,tag):
 p=R/'logs'/(d+'-'+tag+'.json')
 x=get(p)
 if not x.get('data'):raise ValueError((d,tag,x.get('error')))
 return x['data']
def sha(p):return hashlib.sha256(P(p).read_bytes()).hexdigest()
D='WMA';build=get('prep/approved.json');direction=[(p,p[0],p[1]) for p in ['WM','WA','MA']]+[(p,p[1],p[0]) for p in ['WM','WA','MA']]
def checkauto():
 a=R/'auto'
 def counts(path):
  text=path.read_text()
  def num(n):
   g=re.findall(r'^[ℹ#] '+n+r' (\d+)',text,re.M);return int(g[-1]) if g else None
  return {k:num(k) for k in ['tests','pass','fail','cancelled','skipped','todo']}
 ci=[];files=[];tests=[];tags={}
 for line in (a/'completed.log').read_text().splitlines():
  stamp,k,rc=line.split();file=a/(k+'.log');r={'time':stamp,'suite':k,'exit':int(rc),**counts(file),'sha256':sha(file),'evidence':str(file)};tags[k]=r;ci.append(r)
 for p in sorted((C/'tests').glob('*.test.mjs')):
  key=p.name[:-9];t=tags['single-'+key+'-1'];items=re.findall(r'^ok \d+ - (.+)$',P(t['evidence']).read_text(),re.M)
  files.append(dict(file=p.name,**t,sourceSHA=sha(p)))
  for title in items:tests.append(dict(name=key+' / '+title,status='passed'))
 tab('automation',ci);tab('test-files',files);save('tests',tests)
 full=[x for x in ci if x['suite'].startswith(('full-','serial-'))]
 assert len(files)==29 and all(t['pass']==t['tests']==402 for t in full) and sum(x['pass'] for x in files)==402 and all(x['exit']==0 for x in ci)
 print('auto',len(ci),len(files),len(tests))
 sel=[]
 for d in D:
  for t in ['copyfull' if d=='M' else 'copy4','simfull']+(['sim4'] if d!='M' else []):
   x=log(d,t)
   for f in x['tests']:
    sel.append({'端':d,'层':x['mode'],'来源':'run/logs/'+d+'-'+t+'.json','时间':f['at'],'版本':x['node'],'文件':f['file'],'用例':f['tests'],'通过':f['pass'],'失败':f['fail'],'取消':f['cancelled'],'跳过':f['skipped'],'待办':f['todo'],'退出':f['rc'],'TAP摘要':f['sha'],'首错':(f['first'] or [''])[0]})
 tab('copies',sel)
 maint=[json.loads(x[2:]) for x in P('run/sim/maintenance.tap').read_text().splitlines() if x.startswith('# {')]
 assert len(maint)==2 and all(len(x['log'])==20 and len(x['finals'])==1 and x['state']=='answered' and x['sessions']==1 for x in maint)
 save('maintenance',maint)
def ui():
 out=[];hand=list(csv.DictReader(open('extension/matrix/handshake.tsv',encoding='utf-8-sig'),delimiter='\t'))
 for d in D:
  v=log(d,'probe');inst=log(d,'install');act=log(d,'active');w=log(d,'diag2') if d=='W' else None
  run=(w['a'] if w else act['actual']);ident=act['actual']['serverId'];first=w['initial'] if w else act['snapshot']
  assert inst['zip']==build['sha256'] and inst['npm']['rc']==0 and inst['runtimeAfter']['n']==64 and run['path']==inst['path'] and run['status']=='running'
  assert first['tasks']==0 and first['messages']==0
  greeted=log(d,'postgreet')['lines'];qs=[x for x in greeted if x['r']=='user'];answers=[x for x in greeted if x['r']=='bot'];assert len(qs)==len(answers)==3
  a=log(d,'greetings2');ten=log(d,'webten');m=log(d,'cmdtest');s=log(d,'status2')
  for row in hand:
   if row['运行环境']!=d:continue
   key=row['记录'][:3];part={'Y02':v['loopback'],'Y03':v['mock'],'Y01':dict(stage='未取得真实终答',reject='未登录' if s['state']=='not_logged_in' else '未核实')}[key]
   row.update({'CLI 版本':v['version'],'随包版本':v['build'],'阶段':part['stage'],'拒因类别':part['reject'] or '无'})
  out.append(dict(端=d,设备ID=ident,CLI=v['version'],登录=s['state'],版本=build['build'],包=inst['zip'],运行文件=inst['runtimeAfter']['n'],锁=inst['postLock'],目录匹配=run['path']==inst['path'],运行路径=run['path'].replace(inst['root'],'<QA-'+d+'>'),起始消息=first['messages'],起始任务=first['tasks'],初始运行=act['actual']['status'],复查=run['status'],原样问候=[q['t'] for q in qs],对应拒答=sum('未能取得终答' in y['t'] and y['reply'] in {q['id'] for q in qs} for y in answers),三次清空聚焦=sum(bool(t.get('clear') and t.get('focused')) for t in a['actions']),连发11项=sum(bool(t.get('clear') and t.get('focus')) for t in ten['actions']),斜杠=m.get('slashSent'),原草稿=m['actions'][-1].get('draft'),端口=inst['port']))
 save('hosts',out);tab('handshake',hand)
 print('inputs',[(x['端'],x['对应拒答'],x['连发11项']) for x in out])
 ev=[json.loads(l) for l in (R/'synthetic/events-17979.jsonl').read_text().splitlines()]
 x=get('run/synthetic/desktop1/open.json');m=x['messages'];b=[]
 for i in m:
  if i['role']!='user' or i['text']=='停止':continue
  a=[t for t in m if t.get('replyToMessageId')==i['id'] and t['role']=='bot'];e=[j for j in ev if j['marker']==i['text'].split()[0] and j['id']<=16]
  b.append(dict(输入=i['text'],用户ID=i['id'],客户端键=i['clientMessageId'],请求数=sum(t['event']=='start' for t in e),开始=next((t['time'] for t in e if t['event']=='start'),''),完成=next((t['time'] for t in e if t['event']=='end'),''),回复数=len(a),原消息归属=' / '.join(z['id'] for z in a),可见文本=' / '.join(z['text'] for z in a),状态=i.get('delivery')))
 tab('synthetic-burst',b)
 print('loop',len(b),max(t['active'] for t in ev if t['id']<=16),[(v['输入'],v['请求数'],v['回复数']) for v in b if v['请求数']!=1 or v['回复数']!=1])
def routes():
 result=[];over=[];old=[];network=[]
 for pair,a,b in direction:
  for j in range(1,5):
   k='d'+str(j)+pair;symbol='D0'+str(j)+a+b;src=log(a,k);dst=log(b,k)
   task=next(x for x in dst['closed']['tasks'] if symbol in x['t']);sm=log(a,k+'rec');tm=log(b,k+'rec')
   u=src['msg']['message'];replies=lambda t:[x for m in t['receipt'] if m['user']==u for x in m['answers']]
   one,two=replies(sm),replies(tm)
   r={'用例':symbol[:3],'方向':a+'→'+b,'标记':symbol,'发起时间':src['msg']['at'],'原消息':u,'originServerId':task['origin'],'taskId':task['id'],'runId':task['run'],'执行端':task['target'],'Worker':task.get('worker'),'turnId':task.get('turn'),'协商发布方':task['publisher'],'预期发布方':'executor' if j<3 else 'origin','实际状态':task['status'],'脚本START':len(dst['start']),'发端可见控制结果':len(one),'执行端可见控制结果':len(two),'发端停止回复ID':' '.join(x[0] for x in one),'执行端停止回复ID':' '.join(x[0] for x in two),'离线前提':'等待 START 未满足' if j%2==0 else '在线','成功业务终答':'无','结论':'阻塞','证据':' '.join('run/logs/'+d+'-'+tag+'.json' for d in (a,b) for tag in (k,k+'rec'))}
   result.append(r)
  code='RX'+a+b;src=log(a,'rx'+pair);dst=log(b,'rx'+pair);requests=src['requests'];tasks=[t for t in dst['incoming'] if code in t['t']]
  over.append({'方向':a+'→'+b,'原消息':[q.get('message') for q in requests],'补充':src['supplement'],'进度':src['progress'],'执行端快照':dst['observed'],'workers':[dict((k,x.get(k))for k in ['id','source','run','turn','worker','project','status','t','created','updated']) for x in tasks],'份数':len(tasks),'独立Worker':len(set(t.get('worker') for t in tasks if t.get('worker'))),'脚本事件':sum(len(s['events']) for s in dst['files']),'结论':'无脚本 START。不可证明执行交集或 T1B 真正接续。'})
  for n in [1,2,3]:
   tag='rr'+pair+str(n);u=log(a,tag);v=log(b,tag);marker=u['markers'][0];first=next((x for x in v['observed']['tasks'] if marker in x['t']),{})
   old.append({'方向':a+'→'+b,'轮次':n,'标记':marker,'时间':u['at'],'发起消息':u['first'].get('message'),'停止请求':u.get('stop',{}).get('message'),'主任务':first.get('id'),'主Worker':first.get('worker'),'主轮次':first.get('run'),'主状态':first.get('status'),'排队与运行':','.join(x[1] for x in v['pre']),'START数':sum(len(x['events']) for x in v['observed']['files']),'回执':' / '.join(x['t'] for x in u['msg'] if x['r']=='bot'),'证据':'run/logs/'+a+'-'+tag+'.json run/logs/'+b+'-'+tag+'.json'})
  for t in ['fpre','fmerged','revisited','gone','merge2']:
   w=log(a,t);r=log(b,t);key='RCPREF'+a
   network.append({'方向':a+'→'+b,'阶段':t,'时间':r['at'],'名称':key,'发端值':' '.join(x[2] for x in w['mem'] if key in x[2]),'收端值':' '.join(x[2] for x in r['mem'] if key in x[2]),'收端在线数':sum(x[1]=='online' for x in r['state']['peers']),'收端累计文件轮次':r['metrics']['evidence']['files'].get(a,{}).get('poll',0),'收端重复ID':not r['noDups'],'证据':'run/logs/'+b+'-'+t+'.json'})
 tab('delivery24',result);save('parallel6',over);tab('rc1-01',old);tab('history6',network)
 print('D',len(result),len({(r['originServerId'],r['taskId'],r['runId']) for r in result}),collections.Counter((r['实际状态'],r['协商发布方'],r['发端可见控制结果'],r['执行端可见控制结果']) for r in result))
 print('S',[(x['方向'],x['独立Worker']) for x in over]);print('I',collections.Counter(r['主状态'] for r in old))
def main():
 checkauto();ui();routes()
if __name__=='__main__':main()
