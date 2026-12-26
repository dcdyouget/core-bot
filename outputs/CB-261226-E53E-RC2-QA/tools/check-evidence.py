"""Offline QA aid. Never calls any host. Rejects missing data. No automatic product verdict."""
import json, re, csv, sys, hashlib, argparse, runpy
from pathlib import Path
from datetime import datetime
Q=Path(__file__).resolve().parents[1]
DENY={'d2e7d71cf76324e92af82e701922b240ac7cda47301796c8116d2bd0d88def2c'}
def require(condition,msg):
    if not condition:raise ValueError(msg)
def sha(b):return hashlib.sha256(b).hexdigest()
def digest(x):return isinstance(x,str) and re.fullmatch('[a-f0-9]{64}',x)!=None
def present(d,*keys):
    for k in keys:require(isinstance(d.get(k),str) and d[k].strip() and d[k] not in ('unknown','N/A','-','待填'),k+' 缺失')
def uniq(rows,key):
    for row in rows:present(row,key)
    require(len(set(r[key] for r in rows))==len(rows),key+' 重复')
def stamp(t):
    d=datetime.fromisoformat(t.replace('Z','+00:00'))
    require(d.tzinfo is not None,'必须带时区')
    return d
def script(events,row):
    present(row,'invocation','marker','workerId','taskId','runId','executorServerId','projectId','hostHash','dirHash','device')
    trace=[x for x in events if x.get('invocation')==row['invocation']]
    require(len(trace)==2 and [x['event'] for x in trace]==['START','END'],'缺少真实 START/END 或重复调用')
    a,b=trace
    for x in trace:
        require(x.get('source')=='pending-worker-correlation' and not x['marker'].startswith('CHECK'),'准备日志不能计入')
        for k in ('marker','invocation','hostHash','dirHash','device'):require(row[k]==x[k],k+' 脚本与任务不符')
        require(digest(x['hostHash']) and digest(x['dirHash']) and int(x['pid'])>0,'项目或进程证据不足')
    require(a['pid']==b['pid'] and a['project']==b['project'] and int(b['ns'])>int(a['ns']),'执行区间无效')
    require(stamp(b['at'])>=stamp(a['at']),'脚本墙钟逆序，须复核时钟')
    return int(a['ns']),int(b['ns'])
def parallel(roots,follow,events):
    require(len(roots)==3,'缺三根任务')
    for k in ('workerId','taskId','projectId','dirHash','messageId','runId','turnId'):uniq(roots,k)
    require(len(set(r['executorServerId'] for r in roots+[follow]))==1 and len(set(r['device'] for r in roots+[follow]))==1,'禁止跨主机比较单调钟')
    require(len(events)==8,'并行样本缺失或重复运行')
    intervals=[script(events,r) for r in roots]
    periods=[(stamp(r['workerStartAt']),stamp(r['workerEndAt'])) for r in roots]
    require(max(a for a,b in periods)<min(b for a,b in periods),'实际 Worker 轮次无共同交集')
    require(stamp(follow['workerStartAt'])>=periods[0][1] and stamp(follow['workerEndAt'])>=stamp(follow['workerStartAt']),'补充 Worker 轮次顺序异常')
    start=max(a for a,b in intervals);end=min(b for a,b in intervals)
    require(end>start,'三个真实执行区间没有共同交集')
    first=roots[0]
    require(follow['quote']==first['messageId'] and all(first[k]==follow[k] for k in ('workerId','dirHash','projectId','taskId')),'第四条引用、项目或 Worker 错误')
    for k in ('invocation','runId','turnId','messageId'):uniq(roots+[follow],k)
    require(script(events,follow)[0]>=intervals[0][1],'补充提前执行')
    require(follow.get('submittedWhileFirstActive') is True,'未证实在途引用')
    return end-start
def mutex(intervals):
    ordered=sorted(intervals)
    require(len(ordered)>=2 and all(a<b for a,b in ordered),'至少需要两段有效写入区间')
    require(all(ordered[i][1]<=ordered[i+1][0] for i in range(len(ordered)-1)),'同目录写入发生重叠')
def turns(rows,n,profile,models,inbox,visible):
    require(len(rows)==n,'独立用户请求数不符')
    for k in ('clientMessageId','messageId','turnId','inboxId','finalId'):uniq(rows,k)
    require(len({r['windowId'] for r in rows})==1 and bool(rows[0]['windowId']),'非同窗')
    if profile=='greetings':require([x['prompt'] for x in rows]==['hi','你好','糯米好'],'原样问候或顺序错')
    if profile in ('greetings','ten','parallel'):
        early=rows[:3] if profile=='parallel' else rows
        require(max(stamp(r['submittedAt']) for r in early)<min(stamp(r['firstFinalAt']) for r in early),'无法证明未等终答连发')
        if profile=='parallel':require(stamp(rows[3]['submittedAt'])<stamp(rows[0]['firstFinalAt']),'第四条晚于第一条终答')
    require(all(sum(x['viewer']==rows[0]['originServerId'] and x['phase']==phase for x in visible)==n for phase in ['settled','reopened']),'发起端可见终答总数异常')
    require(len(inbox)==n and len(models)==n,'收件或生成轮数不符，需复核重复、合批及漏收')
    for r in rows:
        present(r,'originServerId','executorServerId','model','replyTo','outputSha256')
        require(r['replyTo']==r['messageId'] and digest(r['outputSha256']),'错引或无内容摘要')
        require(stamp(r['firstFinalAt'])>=stamp(r['submittedAt']),'消息时间逆序')
        require(r.get('composer')=='custom' and r.get('nativeEnqueues')==0,'需核实主输入链与宿主队列')
        i=[e for e in inbox if e['clientMessageId']==r['clientMessageId']]
        require(len(i)==1 and all(i[0][k]==r[k] for k in ('messageId','inboxId')),'收件重漏或错绑')
        a=[e for e in models if e['turnId']==r['turnId']]
        require(len(a)==1 and a[0]['kind']=='model_completed' and all(a[0][k]==r[k] for k in ('messageId','model','outputSha256','executorServerId')),'缺同轮模型出站，回执不足')
        if profile=='ten':require(r.get('challengeMatched') is True,'短码未正确回读')
        for phase in ['settled','reopened']:
            v=[x for x in visible if x['phase']==phase and x['replyTo']==r['messageId'] and x['viewer']==r['originServerId']]
            require(len(v)==1 and v[0]['finalId']==r['finalId'] and v[0]['outputSha256']==r['outputSha256'],'漏答、错答或双答')
def delivery(row,code,receipt,events):
    present(row,'taskId','runId','originServerId','executorServerId','workerId','turnId','messageId','finalId')
    key=(row['originServerId'],row['taskId'],row['runId'])
    require((receipt.get('originServerId'),receipt.get('taskId'),receipt.get('runId'))==key,'收件交付键不符')
    require(row['originServerId']!=row['executorServerId'],'发起和执行端相同')
    pub=row['executorServerId'] if code in ('D01','D02') else row['originServerId']
    require(receipt['publisher']==pub and receipt['acknowledged'] is True,'发布方或领取确认不符')
    if code in ('D02','D04'):
        require(receipt['offlineAfterStartBeforeEnd'] is True and receipt['originRestarts']>=2,'未证明离线时序及两次恢复')
        require(receipt['publishedWhileOffline']==(code=='D02'),'离线发布与策略不符')
    allowed={row['originServerId']}
    if code in ('D01','D02'):allowed.add(row['executorServerId'])
    for phase in ['settled','reopened']:
        a=[e for e in events if e['phase']==phase and (e['originServerId'],e['taskId'],e['runId'])==key]
        require(len(a)==len(allowed) and {e['viewer'] for e in a}==allowed and all(e['replyTo']==row['messageId'] and e['finalId']==row['finalId'] for e in a),'同键可见终答不唯一、归属错或越权')
def stopcheck(state):
    if state.get('auth401') or state.get('cutShort'): note='受阻或观察截断，不能归因产品'
    else:note='待复核实际执行终态'
    if state.get('uiSuccess') and state.get('executionSuccess') is not True:
        if state.get('completeCoverage') is True and state.get('executionSuccess') is False:return '疑似误报成功，单列缺陷核实'
        return '成功声明与证据不符，证据不足'
    return note
def approved():
    p=Q/'prep/approved.json'
    require(p.is_file() and not p.is_symlink(),'待统筹交付准确路径和指纹，禁止开测')
    token=json.loads(p.read_text())
    require(token.get('approvedByCoordinator') is True and 'RC2' in token['build'] and digest(token['sha256']) and token['sha256'] not in DENY,'候选未获确认')
    return token
def safe_file(parent,ref):
    raw=parent/ref
    p=raw.resolve()
    require(p==raw and parent in p.parents and p.is_file() and p.stat().st_size>0,'证据缺失、符号链接或越界')
    return p
def read_bundle(name):
    cand=approved()
    require(runpy.run_path(str(Q/'tools/verify-candidate.py'))['verify']()['sha256']==cand['sha256'],'需先核对本轮 ZIP')
    require(re.fullmatch(r'[A-Z][0-9]{2}-[0-9]{2}/[A-Za-z0-9_-]+',name),'参数须为 RID/attempt')
    real=Q/'evidence/real'
    root=real/name
    require(root.resolve()==root,'禁止符号链接')
    meta=json.loads(safe_file(root,'index.json').read_text())
    rid,attempt=name.split('/')
    x=next((x for x in csv.DictReader((Q/'matrix/RC2-EXECUTION.tsv').open(encoding='utf-8-sig'),delimiter='\t') if x['记录']==rid),None)
    require(x and x['方式']=='真机' and x['范围']==meta['scope'] and meta['rid']==rid and meta['attempt']==attempt and meta['mode']=='real','真机范围不符')
    require(meta['build']==cand['build'] and meta['zipSha256']==cand['sha256'] and meta.get('loadedPathVerified') is True,'构建或加载证据不足')
    present(meta,'operator','observedAt')
    stamp(meta['observedAt'])
    files=meta['files']
    require(all(k in files for k in ['ui','runtime','requests','models','inbox','visible','transport']),'缺最小证据组')
    paths={}
    for k,s in files.items():
        p=safe_file(root,s['path'])
        require(sha(p.read_bytes())==s['sha256'],'证据摘要不符 '+k)
        paths[k]=p
    require(len(set(paths.values()))==len(paths) and paths['ui'].suffix.lower() in ('.png','.jpeg','.jpg','.webm','.mp4','.mov'),'UI 须单列脱敏图或录像')
    def read(k):return json.loads(paths[k].read_text())
    code=x['用例']
    profile={'X02':'greetings','X03':'ten','X04':'long','X05':'parallel','X07':'retry','X15':'route','T02':'route','S02':'route','S03':'route','I01':'stop','P07':'mutex','X06':'mutex'}.get(code)
    if code in ['D01','D02','D03','D04']:profile='delivery'
    require(profile,'仅支持指定场景自动交叉核对，其余按矩阵人工核验')
    if profile=='stop':
        print(stopcheck(read('state')));return
    r=read('requests')
    e=read('script') if profile in ('long','parallel','route','delivery','mutex') else []
    if profile=='mutex':
        require(len({(v['executorServerId'],v['dirHash']) for v in r})==1,'须为同机同一真实目录成功样本')
        mutex([script(e,v) for v in r])
    else:
        n={'greetings':3,'ten':10,'long':3,'parallel':4}.get(profile,1)
        turns(r,n,profile,read('models'),read('inbox'),read('visible'))
        if profile=='parallel':print('共同交集 ns',parallel(r[:3],r[3],e))
        if profile=='long':
            script(e,r[2])
            require(stamp(r[0]['submittedAt'])<min(stamp(x['submittedAt']) for x in r[1:]) and max(stamp(r[1]['firstFinalAt']),stamp(r[2]['startObservedAt']))<stamp(r[0]['firstFinalAt']),'未证明短问及项目先于长问结束')
        if profile in ('route','delivery'):
            require(len(e)==2,'不止一次执行或缺少起止')
            script(e,r[0])
            require(r[0]['device']==x['范围'][-1],'执行机不符')
            if profile=='delivery':delivery(r[0],code,read('receipt'),read('visible'))
            else:require(read('transport')['thirdOffline'] and read('transport')['otherStarts']==0,'第三机或同名项目未排除')
    print('结构检查完成。仍需人工核对 UI、加载指纹、完整取证、实际工具和业务预期。')
if __name__=='__main__':
    ap=argparse.ArgumentParser()
    ap.add_argument('sample',help='RID/attempt under evidence/real')
    try:read_bundle(ap.parse_args().sample)
    except (OSError,ValueError,TypeError,IndexError,KeyError) as e:
        print('不能判过',e,file=sys.stderr);sys.exit(2)
