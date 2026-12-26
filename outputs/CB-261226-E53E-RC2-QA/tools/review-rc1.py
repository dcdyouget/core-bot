"""Only read the frozen RC1 test evidence. No raw event contents copied."""
from pathlib import Path
from datetime import datetime, timezone
import json, hashlib, re
Q=Path(__file__).resolve().parents[1]
O=Q.parent/'CB-261226-E53E-RC1-QA-2015'
def stamp():return datetime.now(timezone.utc).isoformat()
def load(name):return json.loads((O/name).read_text(encoding='utf-8-sig'))
def read(k):return load('evidence/'+k+'.json')
def dt(a):return datetime.fromisoformat(a.replace('Z','+00:00'))
def elapsed(a,b):return round((dt(b)-dt(a)).total_seconds(),3)
def check_manifest():
    count=0
    for line in (O/'SHA256SUMS.txt').read_text().splitlines():
        if not line.strip():continue
        h,p=line.split('  ',1)
        f=(O/p).resolve()
        if O not in f.parents or hashlib.sha256(f.read_bytes()).hexdigest()!=h:raise ValueError('RC1 seal '+p)
        count+=1
    return count
if __name__=='__main__':
    result={'at':stamp(),'archive':O.name,'manifestEntriesVerified':check_manifest(),'purpose':'历史复核，严禁折算 RC2','hosts':{},'directions':[]}
    for d in 'WMA':
        login=read('gate/'+d+'-verify')['initial']['login']
        close=read('gate/'+d+'-preclose')
        cli=read('cli/'+d+'-native')
        down=read('closeout/'+d+'-shutdown')
        rm=read('closeout/'+d+'-remove')
        runs=[x for p in close['projects'] for x in p['runs']]
        result['hosts'][d]=dict(server=down['id'],initialCode=login['rc'],notLoggedIn='not logged in' in str(login).lower(),precloseLogin=close['login'],loginFileAtStop=down['loginFile'],inheritedCLIRead=cli['correct'] and cli['rc']==0,checkStarts=sum(x['event']=='START' and x['id']=='CHECK' for x in runs),otherStarts=sum(x['event']=='START' and x['id']!='CHECK' for x in runs),stop=down['stop'],reachable=down['reachable'],transportClosed=down['transportClosed'],removed=rm['verified'] and not rm['exists'])
    main=sorted(read('api/M-preroute')['sessions'][0]['timeline'],key=lambda x:x['at'])
    def missing(x):return bool(re.search('401.*Missing bearer or basic authentication',str(x),re.I))
    result['mainM']=[dict(at=x['at'],event=x.get('name') or x['type'],missingAuth401=missing(x),fallback=bool(re.search('falling back|fallback|switching',str(x),re.I))) for x in main if x['type'] in ('user_message','notification') or missing(x)]
    result['mainM']=result['mainM'][:6]
    for i in load('summary/directions.json'):
        src,dst=map(load,i['source'][:2])
        assert src['d']==i['dir'][0] and dst['d']==i['dir'][-1]
        b=dst['before']
        result['directions'].append(dict(case=i['code'],direction=i['dir'],message=i['message'],task=i['task'],run=i['run'],worker=i['worker'],turn=i['turn'],started=i['started'],status=i['status'],targetSnapshot=[x[3] or x[2] for x in b['events']],target401=missing(b['events']),targetStoppedAfterSec=elapsed(dst['sent']['at'],dst['stop']['at']) if dst.get('stop') else None,source=i['source'][:2]))
    s02=read('api/M-s02')['tasks'][0]
    result['firstS02']={'task':s02['id'],'reason':s02['lastError'],'hasWorker':bool(s02.get('workerAgentId') or s02.get('workerId')),'source':'evidence/api/M-s02.json'}
    diag=read('api/M-diagnose')
    t=next(t for t in diag['terminals'] if 'CBXWMX' in t['mandate'])
    w=next(w for w in diag['work'] if w['t']['task']==t['id'])
    result['RC1-01']={'task':t['id'],'run':t['results'][0]['runId'],'status':t['status'],'events':[x.get('name') or x.get('type') for x in w['entries']],'source':['evidence/api/M-diagnose.json','tickets/RC1-01.md']}
    result['methods']=['evidence/method/base.cjs.txt:8','evidence/method/verify.cjs.txt:7','evidence/method/native.cjs.txt:7','evidence/method/contrast.cjs.txt:10','evidence/method/duo.cjs.txt:43-53']
    rows=result['directions']
    result['rollup']={'n':len(rows),'start':sum(bool(r['started']) for r in rows),'401':sum(r['target401'] for r in rows),'dispatchOnly':sum(r['targetSnapshot']==['agent_message'] for r in rows),'manualStop':sum(r['targetStoppedAfterSec'] is not None for r in rows)}
    print(json.dumps(result,indent=2,ensure_ascii=False))
