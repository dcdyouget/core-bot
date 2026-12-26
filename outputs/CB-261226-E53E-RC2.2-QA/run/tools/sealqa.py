import os,hashlib,re
from pathlib import Path as P
def sha(f):
 h=hashlib.sha256()
 with f.open("rb") as data:
  for x in iter(lambda:data.read(524288),b''):h.update(x)
 return h.hexdigest()
files=[]
for root,dirs,names in os.walk('.'):
 dirs[:]=[d for d in dirs if d not in ['node_modules','isolated','.cache','.codex','tmp','.git']]
 for n in names:
  f=P(root)/n
  if f.is_symlink() or str(f)=='SHA256SUMS.txt' or re.search(r'netkeys|secret|auth\.json|\.pem$|token|part\d+-\d+\.json|^.*mesh-secrets',n,re.I):continue
  files.append(f)
out=P('SHA256SUMS.txt')
with out.open('x')as stream:
 for f in sorted(files):stream.write(sha(f)+'  '+str(f)+'\n')
for line in out.read_text().splitlines():
 m,f=line.split('  ',1);assert m==sha(P(f)),f
print(len(files),sha(out))
