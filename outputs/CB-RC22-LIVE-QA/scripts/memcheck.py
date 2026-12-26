import subprocess,json,time
from pathlib import Path as P
def read(d,k):return json.load(open('evidence/'+d+'-'+k+'.json'))['data']
def run(ds,k,op,*args):
 subprocess.run(['node','scripts/fleet.mjs',ds,k,'history',op,*args],check=True)
 for d in ds:assert read(d,k)['ok']
key=read('W','mem1')['memory'][0]
assert key['initial'] and not key['edited']
run('MA','beforeEdit','observe')
run('W','memEdit','fix',key['id'],key['revision'])
new=next(x for x in read('W','memEdit')['memory'] if x['id']==key['id'])
assert new['edited'] and new['revision']!=key['revision']
time.sleep(5)
run('MA','afterEdit','observe')
if not all(new in read(d,'afterEdit')['memory']for d in 'MA'):
 time.sleep(6);run('MA','editSync','observe')
run('W','memEnd','forget',new['id'],new['revision'])
time.sleep(6)
run('WMA','finalMemory','observe')
if any(read(d,'finalMemory')['memory']for d in 'WMA'):
 time.sleep(7);run('WMA','checkMemory','observe')
