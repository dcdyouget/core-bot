from attest import *
import zipfile
def readtab(p):return list(csv.DictReader(open(p,encoding='utf-8-sig'),delimiter='\t'))
t=readtab('RC2-EXECUTION.tsv');b=readtab('extension/matrix/RC2-EXECUTION-v2.tsv');y=readtab('QA-RETEST.tsv');u=readtab('UNVERIFIED.tsv')
assert len(t)==len(y)==490 and len(b)==470 and len(u)==397
assert all(tuple(a[k] for k in ['记录','范围','操作','预期'])==tuple(r[k] for k in ['记录','范围','操作','预期'])for a,r in zip(t,b))
assert all(a['记录']==r['记录'] and a['结果']==r['原结果'] for a,r in zip(t,y))
assert len({r['记录'] for r in t})==490 and all(P(p).is_file() for r in t for p in (r['首次证据']+' '+r['重试证据']).split())
assert all(r['工单'] for r in t if r['结果']!='通过')
for fp in ['QA_DEV_HANDOFF.md','EVIDENCE.md','RETEST-NEXT.md']:
 for ref in re.findall(r'\]\(([^)]+)\)',P(fp).read_text()):assert ref=='run/checks/integrity.json' or P(ref).exists(),ref
book='Core-Bot-Full-QA-RC2.xlsx'
with zipfile.ZipFile(book)as z:
 assert z.testzip()==None
 refs=[re.findall('ref="([^"]+)"',z.read('xl/tables/table'+str(i)+'.xml').decode())for i in [1,2,3]]
 assert refs==[[p,p] for p in ['A1:N180','A1:AB491','A1:U21']]
 assert 'E2:E491' in z.read('xl/worksheets/sheet4.xml').decode()
 assert not any(b' t="e"' in z.read(p) for p in z.namelist() if p.startswith('xl/worksheets/sheet') and p.endswith('.xml'))
assert sha(build['zip'])==build['sha256']
save('integrity',dict(build=build['build'],approvedSha=build['sha256'],base=len(b),records=len(t),open=len(u),tickets=len(readtab('tickets/INDEX.tsv')),workbook=sha(book),tableFilter=refs,validation='E2:E491',rowsVerified=True,firstEvidencePathsVerified=True,at=dt.datetime.now(dt.timezone.utc).isoformat()))
out=[]
for d in ['run','tickets']:
 for f in P(d).rglob('*'):
  if f.is_symlink() or not f.is_file() or 'node_modules' in f.parts or ('tools' in f.parts and f.suffix=='.json') or f.suffix=='.root' or 'mesh4-finish' in str(f):continue
  if re.search('keys|net-inspect|meshcheck|public-peer|mesh.json|net4delivery|net-q|direct-peek|rotput|pkeys|pmesh|net[2-4].json|trace1',str(f)):continue
  out.append(f)
out+=[P(x) for x in ['RC2-EXECUTION.tsv','QA-RETEST.tsv','UNVERIFIED.tsv','QA_DEV_HANDOFF.md','RETEST-NEXT.md','EVIDENCE.md',book,'prep/approved.json','extension/matrix/RC2-EXECUTION-v2.tsv','extension/README.md']]
with open('SHA256SUMS.txt','x') as f:f.writelines(sha(p)+'  '+str(p)+'\n' for p in sorted(out))
print('sealed',len(out),sha('SHA256SUMS.txt'))
