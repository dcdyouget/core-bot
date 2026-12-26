"""A single localhost-free model/list against the installed CLI with an empty test HOME."""
import os,pathlib,json,subprocess,select,time,re,tempfile,shutil
base=pathlib.Path.cwd()
assert base.name=='CB-RC23-QA' and os.environ['HOME']==str(base/'runtime/home')
tmp=pathlib.Path(tempfile.mkdtemp(dir=base/'runtime/tmp'))
env=dict(os.environ,HOME=str(tmp),CODEX_HOME=str(tmp/'codex'),TMPDIR=str(tmp),XDG_CONFIG_HOME=str(tmp),XDG_DATA_HOME=str(tmp),XDG_CACHE_HOME=str(tmp))
(tmp/'codex').mkdir()
rule='(version 1)(allow default)(deny network*)(deny file-read* (subpath "/Users/gongshaojie/.codex") (subpath "/Users/gongshaojie/.paseo") (subpath "/Users/gongshaojie/Library"))(deny file-write*)(allow file-write* (subpath "'+str(tmp)+'") (literal "/dev/null"))'
command=['/usr/bin/sandbox-exec','-p',rule,'/opt/homebrew/bin/codex']
result={'source':'local-binary · offline · empty home','methods':[],'models':[]}
def emit(method,params,id=None):
 m={'method':method,'params':params}
 if id is not None:m.update(id=id)
 p.stdin.write((json.dumps(m)+'\n').encode());p.stdin.flush()
 result['methods'].append(method)
def read(id):
 until=time.monotonic()+7
 while time.monotonic()<until:
  if not select.select([p.stdout],[],[],.25)[0]:continue
  b=p.stdout.readline()
  if not b:break
  m=json.loads(b)
  if m.get('id')==id:return m.get('result',{})
 return {}
def safe(x):return x if isinstance(x,str) and re.fullmatch('[a-zA-Z0-9._-]{1,64}',x) else None
try:
 result['version']=safe(subprocess.check_output(command+['--version'],cwd=tmp,env=env,stderr=subprocess.DEVNULL,timeout=6).decode().strip().split()[-1])
 p=subprocess.Popen(command+['app-server','--listen','stdio://'],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,cwd=tmp,env=env,bufsize=0)
 try:
  emit('initialize',{'clientInfo':{'name':'cbqa','version':'1.0.0'},'capabilities':{'experimentalApi':True}},1)
  if read(1):
   emit('initialized',{})
   emit('model/list',{'includeHidden':False},2)
   data=read(2)
   for m in data.get('data',[]):
    if not safe(m.get('id')):continue
    efforts=[safe(t.get('reasoningEffort')) for t in m.get('supportedReasoningEfforts',[]) if safe(t.get('reasoningEffort'))]
    result['models'].append(dict(id=m['id'],model=safe(m.get('model')),labels=[safe(t.get('name')) for t in m.get('serviceTiers') or [] if type(t)==dict],tiers=[safe(t.get('id')) for t in m.get('serviceTiers') or [] if type(t)==dict],extra=[safe(t) for t in m.get('additionalSpeedTiers') or []],isDefault=m.get('isDefault'),efforts=efforts,defaultEffort=safe(m.get('defaultReasoningEffort')),hasFast=any(x=='fast' or isinstance(x,dict) and x.get('id')=='fast' for x in m.get('additionalSpeedTiers',[])) if isinstance(m.get('additionalSpeedTiers'),list) else None,window=m.get('contextWindow') if isinstance(m.get('contextWindow'),int) else None))
 finally:
  p.stdin.close()
  try:p.wait(2)
  except subprocess.TimeoutExpired:p.terminate();p.wait(4)
finally:
 shutil.rmtree(tmp)
print(result['version'],result['methods'],len(result['models']))
if result['models']:
 with (base/'baselines/cli-projected.json').open('x') as f:json.dump(result,f,indent=2)
