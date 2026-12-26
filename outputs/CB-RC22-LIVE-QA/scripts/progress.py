from pathlib import Path as P
import json,datetime,sys
def read(p):return json.loads(P(p).read_text())
def write(p,data):
 f=P(p+'.writing');f.write_text(json.dumps(data,ensure_ascii=False,indent=2)+'\n');f.replace(p)
cfg=read('scope.json');prev=read('progress.json');gate=P('gate.json');ok=gate.exists()and read(gate)['clearance']
pre={d:read('evidence/'+d+'-preflight.json')['data']for d in 'WMA'}
now=datetime.datetime.now(datetime.timezone.utc).isoformat()
v={**prev,'updatedAt':now,'phase':sys.argv[1],'update':sys.argv[2],'mode':'三台日常 Paseo，官方 Web 与授权的本机 Codex','clearance':ok,'baseline':pre,'stopTests':'按用户要求暂缓','synthetic':False,'proof':sorted(str(x) for x in P('evidence').glob('*.json'))}
if ok:v['approval']='gate.json'
write('progress.json',v)
