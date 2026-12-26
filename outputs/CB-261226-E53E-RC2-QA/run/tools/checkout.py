
from pathlib import Path
import os,sys,subprocess as sp,json,zipfile,hashlib,datetime
target=Path('run/checks');c=Path(os.environ['C']);d=Path(os.environ['D']);g=d/'qa-index';blank=d/'auto-home'
env={'PATH':os.environ['PATH'],'HOME':str(blank),'GIT_CONFIG_NOSYSTEM':'1','GIT_CONFIG_GLOBAL':'/dev/null','GIT_TERMINAL_PROMPT':'0','TMPDIR':str(blank/'tmp')}
audit={'at':datetime.datetime.now(datetime.timezone.utc).isoformat(),'kind':'approved ZIP to temporary QA index and extracted test copy only','steps':[]}
def run(*argv,scope=False):
 cmd=['git',*argv];r=sp.run(cmd,cwd=c,env=env,capture_output=True,text=True);audit['steps'].append(dict(command=' '.join(cmd[:4]),code=r.returncode,stderr=r.stderr[:110],stdout=r.stdout[:260]));return r
a=json.load(open('prep/approved.json'));assert not g.exists()
with zipfile.ZipFile(a['zip']) as z:
 items={f[len('core-bot/'):]:hashlib.sha256(z.read(f)).hexdigest() for f in z.namelist() if f.startswith('core-bot/') and not f.endswith('/')}
 audit['all']=len(items);assert all(hashlib.sha256((c/f).read_bytes()).hexdigest()==v for f,v in items.items())
assert run('init','--bare','-q',str(g)).returncode==0
env.update(GIT_DIR=str(g),GIT_WORK_TREE=str(c),GIT_INDEX_FILE=str(d/'qa-file-index'))
assert run('add','-f','--',*items).returncode==0
assert run('diff','--check').returncode==0
audit['unstaged']=run('diff','--name-only').stdout
audit['extra']=[str(p.relative_to(c)) for p in c.rglob('*') if p.is_file() and 'node_modules' not in p.parts and str(p.relative_to(c)) not in items]
audit['allFileWhitespace']=run('diff','--cached','--check').returncode
json.dump(audit,open(target/'checkout.json','x'),ensure_ascii=False,indent=2)
print(audit['all'],len(audit['extra']),audit['allFileWhitespace'])
