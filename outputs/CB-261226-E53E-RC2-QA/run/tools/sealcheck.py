from attest import *
from statistics import median
ts=lambda s:dt.datetime.fromisoformat(s.replace('Z','+00:00'))
def rows(f):return list(csv.DictReader(open(O/f,encoding='utf-8-sig'),delimiter='\t'))
assert sha(build['zip'])==build['sha256']
h=get(O/'hosts.json')
net=[]; warnings=[]; final=[];ro=[];bursts=[];gates=[]; stat=[]
for d in D:
 a=log(d,'summaryclose');s=a['stats'];c=log(d,'closenet');inst=log(d,'install')
 assert not s['jobs'] and not s['decisions'] and not a['grants'] and not a['events'][0][-1] and not any(v[2] for v in a['events'])
 assert len(c['state']['peers'])==2 and all(not x[2] for x in c['state']['peers']) and c['metrics']['mode']=='0' and log(d,'haltmesh')['stopped']
 assert log(d,'settings2')['after']==log(d,'settings2')['before']
 x=log(d,'weakui');assert x['retry'] and len(set(y['draft'] for y in x['actions']))==1
 w=[t for t in a['matched'] if 'QAOFF' in t[2]];assert len(w)==len(w[0][4])==1
 base={z['pr']:z['hash'] for z in log(d,'localonly')['check']['files']};end={z[0]:z[1] for z in a['events']};assert base==end and len(base)==4
 last=log(d,'haltmesh');lastStatus=log(d,'status2')
 net.append(dict(设备=d,核对时间=last['end'],独立ID=a['id'],任务=s['tasks'],问答在途=len(s['jobs']),待批=s['decisions'],项目事件=sum(len(z[2]) for z in a['events']),临时授权为空=not a['grants'],已禁用对端=len(c['state']['peers']),临时传输停止=last['stopped'],设置已还原=True,哨兵未变=base==end,登录入口保留=True,保留='独立 daemon 限回环，保留测试根、项目、复现资料及专用登录入口。未清除历史。'))
 raw=log(d,'postgreet')['lines']
 for m in raw:
  if m['r']!='user':continue
  b=[r for r in raw if r.get('reply')==m['id']];assert len(b)==1 and '未能取得终答' in b[0]['t']
  secs=round((ts(b[0]['at'])-ts(m['at'])).total_seconds(),3)
  warnings.append(dict(设备=d,输入=m['t'],收件=m['at'],回执=b[0]['at'],秒=secs,消息=m['id'],回执ID=b[0]['id'],结果=b[0]['t'],证据=f'run/logs/{d}-postgreet.json'))
 for j in log(d,'pages2')['cap']:
  if d+'CAP' in j[0]:bursts.append(dict(端=d,标记=j[0],本地状态=j[1],回复条数=len(j[2]),可见回复前缀=' / '.join(j[2]),证据=f'run/logs/{d}-pages2.json'))
 blocked=log(d,'cblocked')['pending'];assert len(blocked)==3 and all(t[2] is None and t[1]=='blocked' for t in blocked)
 for t in blocked:ro.append(dict(设备=d,阻塞任务=t[0],状态=t[1],有Worker=bool(t[2]),输入=t[3],复查剩余=len(log(d,'cblocked')['left']),哨兵前后相同=base==end,观察范围='本批四个受控目录，零非准备脚本事件',证据=' '.join(f'run/logs/{d}-{r}.json' for r in ['localonly','cblocked','summaryclose'])))
 f=log(d,'fpages');p=log(d,'pages2');table=log(d,'fmerged');aux=log(d,'merge2')
 for x,l in [(f,'文件'),(p,'恢复两种通道')]:
  stat.append(dict(阶段=l,端=d,时间=x['at'],条数=x['count'],完整摘要=x['canonical'],顺序摘要=x['order'],重复=x['duplicates'],悬空=x['dangling'],缺口=sum(j['gaps'] for j in x['streams'].values()),作者设备序号=' / '.join(str(j['min'])+'–'+str(j['max']) for j in x['streams'].values()),核对='run/logs/'+d+('-fpages.json' if x==f else '-pages2.json')))
 for z in [t for t in log(d,'plans')['plans']]:
  if not isinstance(z,dict):continue
  match=[t for t in log(d,'plans')['msg'] if t.get('reply')==z.get('message') and t['r']=='bot']
  final.append(dict(端=d,原文=z.get('text'),消息=z.get('message'),时间=z.get('at'),回执=' '.join(x['t'] for x in match),直接回复ID=' '.join(x['id'] for x in match),证据='run/logs/'+d+'-plans.json'))
 g=dict(设备=d,平台=inst['platform']+' '+inst['release'],Node=inst['node'],宿主=log(d,'active')['actual']['host'],状态复查=log(d,'resetcycle')['active'][1],核包时刻=inst['at'],独立根='<QA-'+d+'>',运行目录='core-bot',测试HOME='test-home',守护根='test-home/.paseo',插件数据='test-home/.paseo/core-bot/data',文件通道='test-home/.paseo/core-bot/data/history-v3',依赖安装=inst['npm']['rc'],运行摘要=inst['runtimeAfter']['sha'],锁文件=inst['postLock'],CLI状态=lastStatus['state'],引用='run/logs/'+d+'-install.json')
 gates.append(g)
assert get('run/logs/W-stay4.json')['closed'] and P('run/logs/loop-close.log').read_text().count('closed')==2
save('shutdown',net);tab('gates',gates);tab('readonly',ro);tab('greeting-delay',warnings);tab('real-cap',bursts);tab('convergence',stat)
if final:tab('plans',final)
save('delay',[dict(name=d['设备']+' · '+d['输入'],after=d['秒'],unit='s',better='lower') for d in warnings])
print('delay',min(x['秒'] for x in warnings),median(x['秒'] for x in warnings),max(x['秒'] for x in warnings),'plan',len(final),[z['回执'][:8] for z in final],'burst',len(bursts))
for i in [0,1]:
 ss=stat[i::2];print(ss[0]['阶段'],len(set(x['顺序摘要'] for x in ss)),[x['条数'] for x in ss],[x['缺口'] for x in ss])
assert len(rows('delivery24.tsv'))==len(set((x['originServerId'],x['taskId'],x['runId']) for x in rows('delivery24.tsv')))==24
assert sum(x['contradiction'] for x in get(O/'stop-chains.json'))==5
assert len(rows('rc1-01.tsv'))==18 and all(x['主状态']=='canceled' for x in rows('rc1-01.tsv'))
print('validated',len(net),len(ro))
files=[C/'index.client.tsx',*(C/'client').glob('*.ts*')]
checks={}
for term in ['getBoundingClientRect','measureInWindow','offsetHeight','clientHeight','ResizeObserver','NativeComposer','mountComposer','enqueueMessage','sendAgentPrompt','nativeQueue','queueMessage']:
 checks[term]=[f.relative_to(C).as_posix() for f in files if term in f.read_text()]
path=[]
for f,criteria in [('index.client.tsx','onSubmit|openConversation|nativeCommand'),('client/conversation.tsx','<TextInput|onKeyPress|takeSubmission|useRpc\\(sendMessageRpc|retry|onPaste|deliver\\('),('client/web.ts','composition|KeyPress|onPaste|isComposing|shiftKey'),('client/native-command.ts','sendFromPaseo|takeSubmission|rpc\\(sendMessageRpc'),('client/state.ts','function takeSubmission|function deliver|function retry'),('index.server.ts','server.handle\\(sendMessageRpc|rt.inbox.submit'),('server/message-inbox.ts','async submit|runUserTool|runQuestion|runChat'),('server/restricted-chat.ts','app-server')]:
 path.extend(dict(候选文件=f,文件摘要=sha(C/f),行号=i,入口=l.strip()) for i,l in enumerate((C/f).read_text().splitlines(),1) if re.search(criteria,l))
tab('entry',path);save('static',dict(checked=len(files),matches=checks,entry='entry.tsv',automation='run/auto/single-rc2-composer-1.log',limit='限随包入口及可见客户端源码，未取得原生宿主打包后的完整运行栈。'))
print({k:v for k,v in checks.items() if v})
