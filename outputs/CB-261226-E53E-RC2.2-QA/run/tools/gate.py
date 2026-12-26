from pathlib import Path as P
import os,hashlib,zipfile,json,stat,datetime
pk=P(os.environ['PK']); C=P(os.environ['C']); out=P('run/gate'); candidate=json.loads((pk/'candidate.json').read_text())
def sha(f):return hashlib.sha256(f.read_bytes()).hexdigest()
def check(path,at):
 x={}
 for line in path.read_text().splitlines():
  digest,name=line.split('  ',1);assert name not in x and (at/name).resolve().is_relative_to(at.resolve()) and sha(at/name)==digest,name;x[name]=digest
 return dict(entries=len(x),sha=sha(path))
ver='CB-261226-E53E-RC2.2-d251c03346c7';zipfile21=pk/('core-bot-'+ver+'.zip')
approved=dict(build=ver,sha256='25c40410e4b8959024696314cc4811022553e718dfe3957fb18ffcc64c9bd2d2',zip=str(zipfile21.resolve()),approvedByCoordinator=True)
P('prep/approved.json').write_text(json.dumps(approved,indent=2)+'\n')
assert sha(zipfile21)==candidate['sha256']==approved['sha256'] and candidate['build']==ver and candidate['archive']==zipfile21.name
res=dict(**approved,delivery=check(pk/'DELIVERY.sha256',pk),zipSide=check(pk/(zipfile21.name+'.sha256'),pk))
assert res["delivery"]["entries"]==97
with zipfile.ZipFile(zipfile21) as z:
 assert z.testzip() is None and len(z.namelist())==len(set(z.namelist()))==117
 assert all(n.filename.startswith('core-bot/')and '..' not in P(n.filename).parts and not stat.S_ISLNK(n.external_attr>>16) for n in z.infolist())
 assert not C.exists();z.extractall(C.parent)
for f in ['files.sha256','source.sha256','runtime.sha256','tests.sha256','lock.sha256']:
 res[f]=check(pk/f,C)
 if f!='files.sha256':assert sha(C/f)==sha(pk/f)
res['self']=check(C/'SHA256SUMS.txt',C)
for n,key in zip(['source','runtime','tests'],['sourceManifestSHA256','runtimeManifestSHA256','testSourceManifestSHA256']):
 assert res[n+'.sha256']['sha']==candidate[key]
res['N']=len(list((C/'tests').glob('*.test.mjs')))
assert sha(C/'BUILD.json')==sha(pk/'BUILD.json')and sha(C/'package-lock.json')==candidate['lockSHA256']
assert [res[n+'.sha256']['entries'] for n in ['files','source','runtime','lock']]+[res['N']]==[117,111,66,1,31]
res['at']=datetime.datetime.now(datetime.timezone.utc).isoformat()
(out/'verified.json').write_text(json.dumps(res,indent=2)+'\n');print(res['delivery'],res['N'])
