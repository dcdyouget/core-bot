"""Read-only self-test except explicitly written report. Does not run Core Bot or a model."""
from pathlib import Path
from collections import Counter
from copy import deepcopy
import runpy,csv,sys,json
Q=Path(__file__).resolve().parents[1]
lib=runpy.run_path(str(Q/'tools/check-evidence.py'))
require=lib['require']
def rows(p):
    with p.open(encoding='utf-8-sig') as f:return list(csv.DictReader(f,delimiter='\t'))
def load(p):return json.loads(p.read_text())
def eq(a,b):require(a==b,'复核结果不符')
checks=[]
def check(name,fn,reject=False):
    try:
        fn()
    except (ValueError,FileNotFoundError) as ex:
        if reject:checks.append({'name':name,'status':'passed'});return
        checks.append({'name':name,'status':'failed','message':str(ex)});return
    except Exception as ex:
        checks.append({'name':name,'status':'failed','message':str(ex)});return
    checks.append({'name':name,'status':'failed' if reject else 'passed'})
def negative(name,fn):check(name,fn,True)
matrix=rows(Q/'matrix/RC2-EXECUTION.tsv')
old=Q.parent/'CB-261226-E53E-RC1-QA-2015'
archive=rows(old/'evidence/baseline/QA-RETEST.tsv')
def matrix_check():
    for k in ['记录','用例','方式','优先级','范围']:eq([x[k] for x in matrix[:344]],[x[k] for x in archive])
    eq(len(set(r['记录'] for r in matrix)),len(matrix))
    eq(len({r['用例'] for r in matrix[:344]}),138)
    eq(Counter(r['方式'] for r in matrix[:344]),{'真机':265,'模拟':35,'副本':11,'自动化':29,'核对':4})
    eq([r['记录'] for r in matrix],[r['记录'] for r in rows(Q/'matrix/evidence-index.tsv')])
    require(all(r['结果']=='未测' and not any(r[k] for k in ('实际构建','首次证据','执行人','执行时间','实际')) for r in matrix),'旧结果污染')
def axes():
    d={a+'→'+b for a in 'WMA' for b in 'WMA' if a!=b}
    for c in ['D01','D02','D03','D04','T02','X05','X06','X15','X16','X17']:
        eq(sorted(r['范围'] for r in matrix if r['用例']==c),sorted(d))
    require(all('A 无项目' in r['前置'] for r in matrix if r['用例']=='T02'),'A 首启条件被误改')
    eq(len(rows(Q/'matrix/D24.tsv')),24)
    eq(len(rows(Q/'matrix/retests.tsv')),12)
    eq(len({r['用例'] for r in matrix if r['用例'].startswith('X')}),18)
def root():
    a,b=map(lambda p:load(Q/'evidence/prep'/p),['M.json','M-stop.json'])
    require(a['serverId']==b['id'] and not a['relayEnabled'] and a['outsideRootAtSnapshot']==0 and a['loginStatus']['notLoggedIn'] and a['noCandidate'] and not a['hasCoreData'],'环境边界')
    require(b['stopRc']==0 and b['portFree'] and b['supervisorGone'] and b['workerGone'],'空载进程未退')
    sample=load(next((Q/'evidence/prep').glob('M-check-*.json')))
    eq(len(sample['results']),4)
    require(all(i['sentinelUnchanged'] and i['hostDigestMatched'] for i in sample['results']),'合成项目哨兵')
def reviewed():
    r=load(Q/'evidence/prep/rc1-review.json')
    eq(runpy.run_path(str(Q/'tools/review-rc1.py'))['check_manifest'](),r['manifestEntriesVerified'])
    eq(r['rollup'],{'401':8,'n':24,'start':0,'dispatchOnly':16,'manualStop':24})
    require(all((e['direction'][-1]=='A')==e['target401'] for e in r['directions']),'定位 401')
    require(all(h['removed'] and h['notLoggedIn'] and not h['precloseLogin'] and h['otherStarts']==0 for h in r['hosts'].values()),'历史清退或归因错误')
check('归档只读校验与鉴权归因',reviewed)
check('基线 344 行映射、无结果继承',matrix_check)
check('六方向、24 组交付、首启与旧单',axes)
check('M 空载启停证据与四个准备脚本',root)
negative('未确认候选时拒绝读取实测',lib['approved'])
negative('拒绝跨证据目录读取',lambda:lib['safe_file'](Q/'matrix','../prep/M.root'))
def synthetic(n):
    a=[];mods=[];ids=[];vis=[]
    for i in range(n):
        x=str(i);r=dict(workerStartAt='2026-01-01T00:00:00Z',workerEndAt='2026-01-01T00:01:00Z',windowId='demo',prompt=(['hi','你好','糯米好'][i] if n==3 else 'SYNTHETIC'+x),originServerId='s0',executorServerId='s1',messageId='m'+x,clientMessageId='c'+x,inboxId='i'+x,turnId='t'+x,runId='r'+x,taskId='task'+x,workerId='w'+x,projectId='p'+x,dirHash=lib['sha'](x.encode()),hostHash='1'*64,marker='SAMPLE'+x,device='M',invocation='iv'+x,model='synthetic',replyTo='m'+x,outputSha256='a'*64,finalId='f'+x,composer='custom',nativeEnqueues=0,submittedAt='2026-01-01T00:00:0'+x+'Z',firstFinalAt='2026-01-01T00:01:0'+x+'Z',challengeMatched=True)
        a.append(r)
        mods.append(dict(kind='model_completed',**{k:r[k] for k in ('turnId','messageId','model','outputSha256','executorServerId')}))
        ids.append({k:r[k] for k in ('clientMessageId','messageId','inboxId')})
        for phase in ['settled','reopened']:vis.append(dict(phase=phase,viewer='s0',**{k:r[k] for k in ('replyTo','finalId','outputSha256','originServerId','taskId','runId')}))
    return [a,n,'ten' if n==10 else 'greetings',mods,ids,vis]
g=synthetic(3)
check('问候三轮独立映射样本',lambda:lib['turns'](*g))
ten=synthetic(10)
ten[4].reverse()
check('十条乱序收件的关联',lambda:lib['turns'](*ten))
for name,idx,key,value in [('拒绝合并轮次',0,'turnId','t1'),('拒绝原生入队',0,'nativeEnqueues',1),('拒绝模板回执冒充模型',3,'kind','ack'),('拒绝收件错绑',4,'messageId','m1'),('拒绝终答错指',5,'replyTo','m1')]:
    y=deepcopy(g);y[idx][0][key]=value
    negative(name,lambda:lib['turns'](*y))
y=deepcopy(g);y[5].append(y[5][0]);negative('拒绝双答',lambda:lib['turns'](*y))
y=synthetic(10);y[4].pop();negative('拒绝十连发漏收',lambda:lib['turns'](*y))
roots=deepcopy(g[0]);follow={**roots[0],'messageId':'new','workerStartAt':'2026-01-01T00:01:01Z','workerEndAt':'2026-01-01T00:01:02Z','invocation':'iv4','runId':'r4','turnId':'t4','marker':'SAMPLE4','quote':'m0','submittedWhileFirstActive':True}
def logs(segments):
    traces=[]
    for i,(a,b) in enumerate(segments):
        for e,t in [('START',a),('END',b)]:
            traces.append(dict(**{k:(roots+[follow])[i][k] for k in ('marker','invocation','dirHash','hostHash','device')},project='p',pid=i+100,event=e,source='pending-worker-correlation',at='2026-01-01T00:00:00Z',ns=str(t)))
    return traces
events=logs([(1,20),(2,13),(3,10),(22,26)])
check('三段共同交集及第四条定向',lambda:eq(lib['parallel'](roots,follow,events),7))
negative('两两相接但无三者交集',lambda:lib['parallel'](roots,follow,logs([(1,10),(9,14),(13,19),(21,28)])))
w=deepcopy(roots)
w[2]['workerStartAt']='2026-01-01T00:01:02Z'
w[2]['workerEndAt']='2026-01-01T00:01:05Z'
negative('拒绝脚本相交但 Worker 不相交',lambda:lib['parallel'](w,follow,events))
negative('拒绝补错 Worker',lambda:lib['parallel'](roots,{**follow,'workerId':'w1'},events))
negative('拒绝第四条抢跑',lambda:lib['parallel'](roots,follow,logs([(1,20),(2,13),(3,10),(17,26)])))
negative('准备脚本不得作为 Worker 证明',lambda:lib['script']([{**v,'source':'setup'} for v in events],roots[0]))
negative('仅建任务缺 START/END',lambda:lib['script']([],roots[0]))
negative('同目录执行重叠',lambda:lib['mutex']([(1,5),(3,7)]))
check('同目录顺序执行',lambda:lib['mutex']([(1,5),(5,7)]))
for cod in ['D01','D02','D03','D04']:
    both=cod in ('D01','D02')
    receipt=dict(originServerId='s0',taskId='task0',runId='r0',publisher='s1' if both else 's0',acknowledged=True,offlineAfterStartBeforeEnd=True,originRestarts=2,publishedWhileOffline=both)
    vis=g[5][:2]
    if both:vis=vis+[{**v,'viewer':'s1'} for v in vis]
    check(cod+' 授权端唯一可见',lambda:lib['delivery'](roots[0],cod,receipt,vis))
    negative(cod+' 重连重复或越权',lambda:lib['delivery'](roots[0],cod,receipt,vis+[{**vis[1],'viewer':'s1'}]))
check('停止假成功独立于登录失败',lambda:require('疑似误报' in lib['stopcheck'](dict(auth401=True,uiSuccess=True,executionSuccess=False,completeCoverage=True)),'误报'))
check('401 和提前停止不可直接归因产品',lambda:require('受阻' in lib['stopcheck'](dict(cutShort=True)),'误判'))
print(json.dumps(checks,ensure_ascii=False,indent=2))
sys.exit(int(any(c['status']!='passed' for c in checks)))
