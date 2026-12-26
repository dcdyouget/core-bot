import os,hashlib,pathlib,subprocess,json
from pathlib import Path
R=Path(os.environ['R']); root=Path(os.environ['ROOT']); q=Path(os.environ['Q'])
verified=R/'unpack/core-bot'
def manifest(path):
 return {line.split('  ',1)[1]:line.split('  ',1)[0] for line in path.read_text().splitlines()}
def digest(p):return hashlib.sha256(p.read_bytes()).hexdigest()
base=manifest(q/'evidence/baseline/source.sha256')
after=manifest(verified/'source.sha256')
old={line[3:] for line in (R/'logs/original.status').read_text().splitlines() if line.startswith('?? ') and not line[3:].startswith('outputs/')}
added=set(after)-set(base)
assert added==set((R/'new').read_text().splitlines())
assert old.issubset(base)
assert set(base).issubset(after)
assert {p for p in base if base[p]!=after[p]}==set((R/'modified').read_text().splitlines())
for p in sorted(old|added):
 f=verified/p
 assert digest(f)==after[p]
 res=subprocess.run(['git','diff','--no-index','--check','--','/dev/null',str(f)],capture_output=True)
 assert res.returncode in (0,1) and not res.stderr and not res.stdout,(p,res)
 print('new' if p in added else 'pre-existing untracked',p,after[p],'whitespace OK',sep='\t')
print(len(old),'pre-existing untracked;',len(added),'new additions; all in candidate')
