"""Offline checks for staged test evidence. No network, host or login queries."""
import re,json,csv,hashlib,sys
from pathlib import Path
Q=Path(__file__).resolve().parents[2]
X=Q/'extension';P=X/'proof';M=X/'matrix'
def load(p):return json.loads(p.read_text())
def read(d,t):
 a=load(P/(d+'-'+t+'.json'))
 return a.get('result',{}).get('data',a)
def rows(p):
 with p.open(encoding='utf-8-sig') as f:return list(csv.DictReader(f,delimiter='\t'))
def required(flag,reason):
 if not flag:raise ValueError(reason)
def handshake(row):
 allowed={'记录','运行环境','证据分层','阶段','随包版本','CLI 版本','拒因类别'}
 required(set(row)==allowed,'多余字段或缺列，不接收握手原文')
 layers=['同一宿主真实模型','真实二进制+合成响应','模拟']
 required(row['证据分层'] in layers and row['运行环境'] in ['W','M','A'],'握手列不符')
 required(row['记录']=='Y0%d-0%d'%(1+layers.index(row['证据分层']),1+'WMA'.index(row['运行环境'])),'设备或证据分层错配')
 stages=['未执行','版本检查','受限能力核验','进程启动','协议初始化','已受理','真实模型完成','合成响应完成','模拟完成','退出核验']
 reasons=['','未登录','未授权','权限不可证','版本不兼容','启动失败','缺少合成通道','初始化失败','网络超时','认证拒绝','受限模式拒绝','限额暂停','响应异常','异常退出','其他待核']
 required(row['阶段'] in stages and row['拒因类别'] in reasons,'禁止自由文本握手日志')
 for k in ['随包版本','CLI 版本']:
  required(bool(re.fullmatch(r'(?:|[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,5}|模拟|未提供|CB-[0-9]{6}-E53E-RC2(?:-[a-f0-9]{6,16})?)',row[k])),'仅接受公开版本格式')
 if row['阶段'].endswith('完成'):
  required(row['阶段']==['真实模型完成','合成响应完成','模拟完成'][layers.index(row['证据分层'])],'不得跨列替代')
  required(row['随包版本'] and row['CLI 版本'],'缺少版本')
 if row['证据分层']!='同一宿主真实模型':required(row['拒因类别']!='未登录','非真实模型分支不可因未登录整行阻塞')
def cancel11(x):
 required(x['capacity']>0 and x['active']==x['capacity'] and x['capacity']<=10,'未证明第 11 条到达时已经饱和')
 required(len(x['messageIds'])==12 and len(set(x['messageIds']))==12 and x['stopQuote']==x['messageIds'][10],'缺完整映射或引用错误')
 required(x['queued']<x['confirmedStop']<x['slotFreed']<x['positiveStart']<x['observedThrough'],'顺序或正例异常')
 required(all(x[k]==0 for k in ['model11','worker11','tool11','start11','writes11','success11','otherCanceled']),'取消后仍执行或误停他项')
 required(x['reloaded'] and x['drained'] and x['positiveCompletions']==1,'未观察重载、清空和正例')
def cancelPlan(x):
 required(x['target']==x['canceled']!=x['control'] and x['lateResult'] and x['lateApproval'] and x['reloaded'],'计划取消对照不足')
 required(x['newDependentStarts']==0 and x['resurrections']==0 and x['falseSuccess']==0 and x['unrelatedContinued'],'依赖启动、误报或波及无关计划')
def concept(x):
 required(len(set(x['replyTurns']))==2 and x['modelComplete']==2 and x['projectKept'],'未取得两个独立正式回答')
 required(all(x[k]==0 for k in ['dispatch','worker','approval','fileReads','fileWrites','toolCalls']) and x['controlRuns']==1,'概念问答误派或正例不足')
def memory(x):
 required(x['oldRevision']<x['newRevision']<x['forgotRevision'] and x['staleRejected'],'修订未生效')
 required(x['blindNewOnly'] and x['afterForgetHits']==0 and x['afterReplayHits']==0 and x['otherScopePreserved'] and x['blindNoLeak'],'遗忘不彻底、盲测泄题或跨域')
def validate():
 output=[];machine=[];ids=set();pids=set()
 def record(name):output.append(dict(name=name,status='passed'))
 for d in 'WMA':
  b=read(d,'boot1');p=read(d,'projects2');v=read(d,'after');t=read(d,'blank3' if d=='M' else 'blank')
  assert b['ok'] and p['ok'] and v['ok'] and b['daemon']['serverId']==p['daemon']['serverId']==v['serverId']==t['serverId']
  assert b['daemon']['relayEnabled'] is False and b['daemon']['desktopManaged'] is False and not b['hasBot'] and b['shareEmpty']
  assert b['daemon']['listen']=='127.0.0.1:'+str(p['port']) and b['root']==p['root'] and b['osHome']!=b['testHome']
  assert p['loginLauncher']['state']=='not_logged_in' and p['isolatedLogin']['state']=='not_logged_in'
  ids.add(v['serverId']);record(d+' 独立 ID、回环、空白启动和初始 CLI 证据')
  n=0 if d=='A' else 4
  assert len(p['fixtures'])==v['registeredCount']==len(v['projects'])==n
  assert all(y['nonceMatched'] and y['sentinelUnchanged'] and y['setup'] for y in p['fixtures'])
  assert all(y['cwdVerified'] for y in v['projects'])
  for y in v['projects']:pids.add(y['id'])
  keys={y['name'] for y in v['projects']}
  assert v['noCapture'] and v['processExited'] and v['removedFreshProfile'] and all(set(v[phase]['projects'])==keys and v[phase]['buttons']>0 and not v[phase]['error'] for phase in ['ready','afterReload'])
  assert not t['ready']['projects'] and t['ok'] and t['processExited']
  pic=P/(d+('-blank3' if d=='M' else '-blank')+'.jpg')
  assert hashlib.sha256(pic.read_bytes()).hexdigest()==t['sha']
  if d=='A':assert v['afterReload']['emptyProjectAction'] and p['airEmpty']
  record(d+' 官方 Web 的空白页、项目列表和重载一致')
  machine.append([d,v['serverId'],str(b['port']),b['versions']['codex'],str(n),next((x['id'] for x in v['projects'] if x['name']=='qa-shop'),'保持空项目')])
 assert len(ids)==3 and len(pids)==8
 assert {x['hostHash'] for x in read('W','projects2')['fixtures']}.isdisjoint({x['hostHash'] for x in read('M','projects2')['fixtures']})
 record('三套独立宿主且八个项目无重复 ID 或跨端标记')
 a=rows(M/'RC2-EXECUTION-v2.tsv');before=rows(Q/'matrix/RC2-EXECUTION.tsv');s=load(M/'summary.json')
 assert len(a)==s['rows']==470 and len({x['用例'] for x in a})==s['cases']==170
 assert [(x['记录'],x['范围'],x['方式']) for x in a[:446]]==[(x['记录'],x['范围'],x['方式']) for x in before]
 assert all(x['结果']=='未测' and not x['实际构建'] and 'UI＋同环境登录' not in x['依赖'] and x['模型登录'] for x in a)
 assert all('切换两种输入' not in str(x) and '切换输入不沿用' not in str(x) and '两种入口的实际正文' not in str(x) for x in a)
 assert len(rows(M/'dependencies.tsv'))==470
 assert all(('手机' in x['范围'])==('仅手机分支' in x['设备条件']) for x in a)
 record('范围、模型依赖、手机分支、输入迁移和未测状态')
 hs=rows(M/'handshake.tsv');e=rows(M/'evidence-index-v2.tsv')
 for h in hs:handshake(h)
 assert len(hs)==9 and len(e)==461 and len({x['记录'] for x in e+hs})==470
 record('握手九格独立索引及其余 461 行映射')
 def negative(name,fn,item):
  try:fn(item)
  except ValueError:record(name);return
  raise ValueError(name)
 negative('拒收原始握手输出',handshake,{**hs[0],'raw':'example'})
 negative('合成响应不可计真实完成',handshake,{**hs[1],'阶段':'真实模型完成','随包版本':'1.2.3','CLI 版本':'1.2.3'})
 negative('模拟不依赖登录',handshake,{**hs[2],'拒因类别':'未登录'})
 samples=[
 ('第 11 条取消后释放空位',cancel11,dict(capacity=10,active=10,messageIds=list(range(1,13)),stopQuote=11,queued=1,confirmedStop=2,slotFreed=3,positiveStart=4,observedThrough=5,model11=0,worker11=0,tool11=0,start11=0,writes11=0,success11=0,otherCanceled=0,reloaded=True,drained=True,positiveCompletions=1),dict(start11=1)),
 ('取消计划不再推进',cancelPlan,dict(target='P',canceled='P',control='Q',lateResult=True,lateApproval=True,reloaded=True,newDependentStarts=0,resurrections=0,falseSuccess=0,unrelatedContinued=True),dict(newDependentStarts=1)),
 ('项目概念问答不派发',concept,dict(replyTurns=['a','b'],modelComplete=2,projectKept=True,dispatch=0,worker=0,approval=0,fileReads=0,fileWrites=0,toolCalls=0,controlRuns=1),dict(dispatch=1)),
 ('更正遗忘后抗旧副本回流',memory,dict(oldRevision=1,newRevision=2,forgotRevision=3,staleRejected=True,blindNewOnly=True,afterForgetHits=0,afterReplayHits=0,otherScopePreserved=True,blindNoLeak=True),dict(afterReplayHits=1))]
 for title,fn,ok,bad in samples:
  fn(ok);record(title+' · 工具正例');negative(title+' · 拦截反例',fn,{**ok,**bad})
 for line in (Q/'PREP.sha256').read_text().splitlines():
  h,p=line.split('  ',1);assert hashlib.sha256((Q/p).read_bytes()).hexdigest()==h
 record('保持原准备封存摘要不变')
 return output,machine
if __name__=='__main__':
 if sys.argv[1:]:
  op,src=sys.argv[1:];path=Path(src).resolve()
  required((X/'observations').resolve() in path.parents,'仅处理本批脱敏数据')
  if op=='handshake':
   for r in rows(path):handshake(r)
  else:{'Y04':cancel11,'Y05':cancelPlan,'Y06':concept,'Y07':memory}[op](load(path))
  print('必要条件检查完成，尚须人工复核原证据。')
 else:
  out,mac=validate()
  print(json.dumps(out,ensure_ascii=False,indent=2))
  if not (X/'devices.json').exists():(X/'devices.json').open('x').write(json.dumps(mac,ensure_ascii=False,indent=2)+'\n')
