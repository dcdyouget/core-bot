from pathlib import Path as P
import json,csv,hashlib,collections,datetime
D='WMA'
def j(f):return json.loads(P(f).read_text())
def write(f,x):P(f).write_text(json.dumps(x,indent=2,ensure_ascii=False)+'\n')
def e(d,k):return f'evidence/{d}-{k}.json'
def get(d,k):return j(e(d,k))['data']
g=j('gate.json');p=j('progress.json');B=p['batch']
assert g['clearance'] and p['liveOperationsComplete']
def add(name,status,note,*proof):
 assert proof and all(P(f).is_file()for f in proof)
 assert status in ['passed','failed','blocked','untested']
 criteria.append(dict(name=name,status=status,note=note,evidence=' · '.join(proof)))
criteria=[];hosts=[];rows=[];ledger=[];routes=[];work=[];markers=[];stamp=datetime.datetime.now(datetime.timezone.utc).isoformat()
for d in D:
 install=get(d,'first');auth=get(d,'preflight');n=get(d,'normal');z=get(d,'handshake');x=get(d,'worker');more=get(d,'beforeClean');close=get(d,'afterClean')
 assert install['id']==g['hosts'][d]['serverId']and install['runtimeManifest']==g['hosts'][d]['fingerprint']and install['runtime']==66 and install['loaded'] and install['status']=='running'
 assert auth['login']=='logged_in' and z['steps'][1]['present']and z['steps'][1]['name']=='account/read'and not z['refreshed']
 assert z['steps'][-1]['name']=='mcpServerStatus/list'and z['steps'][-1]['count']>0 and z['turns']==0
 mcp=z['steps'][-1]['count']
 add(d+' · 日常实例与候选','passed','serverId、运行目录、66 个文件、构建文件及依赖锁匹配。','gate.json',e(d,'first'))
 add(d+' · 账号状态','passed','正常登录。独立握手 account/read 存在账号，未请求刷新。',e(d,'preflight'),e(d,'handshake'))
 assert len(n['sent'])==len(n['confirm']['rows'])==3
 for msg,v in zip(n['sent'],n['confirm']['rows']):
  assert msg['messageId'] and v['userCount']==v['replyCount']==1 and v['replies'][0]['status']=='isolation_or_tools'and v['replies'][0]['reply']==msg['messageId']and not v['replies'][0]['math']
  markers.append((d,'普通问答',msg['marker'],msg['messageId']))
  rows.append(dict(host=d,marker=msg['marker'],at=msg['at'],provider=n['requestModel'],clientMessageId=msg['clientMessageId'],messageId=msg['messageId'],userCount=v['userCount'],replyId=v['replies'][0]['id'],replyCount=v['replyCount'],accepted=True,answer=False,category='isolation_or_tools',evidence=e(d,'normal')))
 assert any(len(t['states'])==3 and all(u[0]=='processing'for u in t['states'])for t in n['timeline'])
 add(d+' · 普通消息受理及回挂','passed','三条各有唯一请求键及消息 ID，均曾同时处于 processing，最终各有一条对应回执。',e(d,'normal'),e(d,'afterClean'))
 add(d+' · 普通真实问答','failed',f'显式 {n["requestModel"]}，三条全部是受限校验拒绝，零正确计算答案。独立握手首次 MCP 列表数量为 {mcp}。',e(d,'normal'),e(d,'handshake'),'LIVE-01.md')
 trial='explicit' if d=='M'else'first';a=get(d,trial)['trial']
 assert a['mode']=='private-no-history'and a['confirm']['status']=='isolation_or_tools'and a['messageCountUnchanged']
 add(d+' · 无历史临时附件问答','failed','单独提交测试文本，回执 unknown 并提示隔离或工具限制，未获答案。',e(d,trial))
 web=get(d,'web2')
 assert not web.get('submit') and web['closed']and web['clean']and web['webStopped']
 ui='Windows 两次驱动分别超时和未取得调试端点。' if d=='W'else '本机官方 Web 资源停在欢迎页，浏览器未接通本机 WebSocket。'
 add(d+' · 官方 Web 自定义输入','blocked','本机根地址 HTTP 404。'+ui+'未截屏，未从界面发送。',e(d,'preflight'),e(d,'web'),e(d,'web2'))
 add(d+' · 官方 Web 长短交错','untested','输入框未就绪，未执行。RPC 同时受理不证明模型并发。',e(d,'web2'))
 v=x['final'];q=v['q'];r=q['replies'][0]
 assert x['pre']==x['post']and q['replyCount']==1 and q['userCount']==1 and x['trial']['messageId']==r['reply']
 markers.append((d,'本机项目',B+d,x['trial']['messageId']))
 if d=='M':
  assert not v['tasks'] and r['category']=='main_session_unverified'
  for t in [more,close]:
   assert t['main']['exact']and t['main']['providerAvailable']and not t['main']['codex'] and not t['main']['archived']
  note='绑定主会话实际提供方不是 Codex，未归档。请求选择 Codex 后仍被安全校验拒绝，零任务。'
  add('M · 本机项目','blocked',note,e(d,'worker'),e(d,'beforeClean'),e(d,'afterClean'),'LIVE-02.md')
  add('M · 运行监控','untested','本机没有启动测试 Worker。',e(d,'worker'))
  status='blocked';task={}
 else:
  assert len(v['tasks'])==len(more['executionEvents'])==1
  t=v['tasks'][0];event=more['executionEvents'][0]
  assert t['status']=='completed' and t['agentVerified'] and t['matchDir']and t['restricted']and t['worker'] and t['source']==x['trial']['messageId']and t['target']==x['id']and t['origin']==x['id']
  assert r['exact'] and event['script']and event['sentinel']and event['turn']
  assert any(y['key'].split('/')[-2]=='1' for y in x['samples']) and not v['visible']
  note='一项任务、一个本机 Codex Worker、一次 shell 执行与随机哨兵准确匹配，唯一终答，摘要不变。'
  task=dict(taskId=t['task'],workerId=t['worker'],runId=t['run'],turnId=event['turn'],shellEvents=1,verifiedSentinel=True,ranAt=event['at'])
  add(d+' · 本机项目','passed',note,e(d,'worker'),e(d,'beforeClean'))
  add(d+' · 任务监控数据','passed','该 Worker 从不可见到运行中出现一次，结束后回落到零。未证实右栏可见性。',e(d,'worker'))
  status='passed'
 work.append(dict(host=d,status=status,messageId=x['trial']['messageId'],clientMessageId=x['trial']['clientMessageId'],response=r['id'],project=x['project'],sameHash=True,note=note,**task))
 hosts.append(dict(host=d,id=install['id'],version=z['version'],account='已登录',provider=n['requestModel'],mcpCount=mcp,primary='非 Codex，未归档'if d=='M'else'Codex',received=3,correct=0,project='受阻'if d=='M'else'通过',ui='阻塞',evidence=e(d,'worker')))
 for opt in get(d,'livePeers')['remote']:
  b=opt['device'];dest=get(b,'create')
  assert not dest['hadControl'] and get(b,'afterClean')['grants']==0
  if d=='M':
   assert opt['connection']=='online'and opt['exactProjects']==[dest['project']]
   reason='已在线，可见专用项目。执行端未授予该项目 control。'
  else:
   assert opt['connection']=='unregistered' and not opt['exactProjects']
   reason='发端未登记目标，执行端也无本批项目 control。'
  ready=opt['connection']=='online'
  routes.append(dict(route=d+'→'+b,connection=opt['connection'],visible=ready,control=False,attempted='list-targets + 目标端精确授权检查',sent=False,reason=reason,evidence=[e(d,'livePeers'),e(b,'create')]))
  add(d+'→'+b+' · 跨机项目','blocked',reason+'没有越权派发。',e(d,'livePeers'),e(b,'create'))
 assert not any(close[k] for k in ['requests','activeTasks','approvals','remaining','grants','directoryExists','projectExists','monitor'])
 assert all(get(d,t)['clean']and get(d,t)['webStopped']and get(d,t)['closed']for t in ['web','web2'])
 assert get(d,'clean')['directoryRemoved']and get(d,'clean')['projectAbsent']
 add(d+' · 回收','passed','专用目录和项目移除，测试记忆已清，无本批在途、待批或活动 Worker。',e(d,'clean'),e(d,'afterClean'),e(d,'web2'))
markers.append(('W','临时偏好',B+'MEM',get('W','mem1')['saveId']))
assert len({m[3]for m in markers})==13 and len({m['clientMessageId']for m in rows})==9
allhosts={}
for d in D:
 h=get(d,'afterClean')['history'];assert h['present']==h['unique']==h['known']==h['replies']==13 and not h['extra']and not h['orphaned']
 allhosts[d]={m[0]:m[2]for m in h['rows']}
assert allhosts['W']==allhosts['M']==allhosts['A']
for d,kind,m,k in markers:
 assert len(allhosts[d][k])==1
 ledger.append(dict(发端=d,类别=kind,标记=m,消息ID=k,回复ID=allhosts[d][k][0],三端各见一次=True,收尾='保留历史'))
before=get('W','mem1')['memory'];after=get('W','memEdit')['memory']
assert before[0]['initial'] and after[0]['edited'] and before[0]['id']==after[0]['id'] and before[0]['revision']!=after[0]['revision']
assert all(get(d,'beforeEdit')['memory']==before and get(d,'afterEdit')['memory']==after for d in 'MA')
assert not get('W','memEnd')['memory'] and all(not get(d,'finalMemory')['memory']for d in D)
add('共同历史 · 本批标记','passed','原有同步关系中三个方向的发端各有新消息。三机核对 13 条测试请求和 13 条对应回复，ID 一致，无额外回执。',*[e(d,'afterClean')for d in D])
add('共同记忆 · 保存更正遗忘','passed','W 保存，M/A 检索同一条目。W 更正，同一 ID 的新版本到达 M/A，遗忘后各端零命中。',e('W','mem1'),e('W','memEdit'),e('W','memEnd'),*[e(d,k)for d in 'MA'for k in ['beforeEdit','afterEdit']],*[e(d,'finalMemory')for d in D])
add('共同记忆 · 模型盲答与无中继','untested','普通问答被拒。未切换既有同步关系，不能证明模型盲答或独立直连。',e('M','history'))
add('停止专项','untested','按用户要求暂缓。','scope.json')
def tab(path,records):
 with open(path,'w',encoding='utf-8-sig')as f:
  wr=csv.DictWriter(f,delimiter='\t',fieldnames=records[0].keys());wr.writeheader();wr.writerows(records)
tab('markers.tsv',ledger);tab('ordinary.tsv',rows);tab('acceptance.tsv',criteria)
write('criteria.json',criteria);write('worker.json',work);write('directions.json',routes);write('hosts.json',hosts)
terms=[j(f)for f in P('evidence').glob('*.json') if j(f).get('terminal')]
assert len(terms)==35 and all(x['closed']and x['terminal'].startswith('CB-live-')for x in terms)
write('cleanup.json',dict(terminals=[dict(name=x['terminal'],closed=x['closed'],evidence=e(x['d'],x['tag'])) for x in terms],projectsRemoved=3,active=0,approvals=0,remainingMemory=0,temporaryWebStopped=True,testHistoryKept=13))
brief=dict(build=p['build'],packageSha256=p['sha256'],batch=B,liveComplete=True,fullAcceptance=False,recommendRelease=False,scope='日常实例切换确认至本轮清理为止。M 后续持久目录切换不在本次验收。',verdict='W、A 本机项目已完成。三台普通问答不可用，M 项目被主会话校验阻止。六向项目均未取得执行条件。',hostRows=[[x[k]for k in ['host','account','provider','mcpCount','received','correct','project','ui']]for x in hosts],count=collections.Counter(x['status']for x in criteria),ordinary=dict(received=9,valid=0,rejections=9),private=dict(attempted=3,valid=0),workers=2,history=dict(marked=13,answers=13,seenOnEach=26,byType=dict(普通问答=9,项目=3,记忆=1),byOrigin=dict(出自W=5,出自M=4,出自A=4)),closedTerminals=len(terms),statusAt=stamp)
write('summary.json',brief)
print(brief['count'],len(criteria),len(ledger),len(terms))
