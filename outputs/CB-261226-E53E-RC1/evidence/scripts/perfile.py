import collections, os, concurrent.futures, pathlib, re, subprocess, json, csv
from pathlib import Path
R=Path(os.environ['R'])
logs=R/'logs'
files=sorted(Path('tests').glob('*.test.mjs'))
assert len(files)==json.loads((R/'delivery/BUILD.json').read_text())['testFiles']
(logs/'files').mkdir(exist_ok=True)
def run(f):
 tag=f.name.removesuffix('.test.mjs')
 result=subprocess.run([R/'check','files/'+tag,'node','--experimental-strip-types','--test',str(f)],stdout=subprocess.PIPE)
 return result.returncode
def rows(file):
 s=file.read_text()
 totals={k:int(v) for k,v in re.findall('^ℹ (tests|pass|fail|cancelled|skipped|todo) (\\d+)',s,re.M)}
 names=re.findall(r'^✔ (.+) \([0-9.]+ms\)$',s,re.M)
 assert totals['pass']==totals['tests']==len(names) and len(names)>0 and not any(totals[x] for x in ['fail','cancelled','skipped','todo']), (file,totals,len(names))
 return names
with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
 failed=[str(x) for x,code in zip(files,pool.map(run,files)) if code]
 assert not failed,failed
index={str(f):rows(logs/'files'/(f.name.removesuffix('.test.mjs')+'.log')) for f in files}
reports={'z02-full':list(index),'z03-v3':[x for x in index if x.startswith('tests/v3-')],'z03-serial':[x for x in index if x.startswith('tests/qa2-') or x=='tests/orchestration.test.mjs'],'z03-boundaries':['tests/boundaries.test.mjs','tests/memory.test.mjs']}
for report,tests in reports.items():
 actual=collections.Counter(rows(logs/(report+'.log')))
 expected=collections.Counter(n for f in tests for n in index[f])
 assert actual==expected,(report,actual-expected,expected-actual)
 print(report,len(tests),sum(expected.values()),'names and multiplicities match')
with open(logs/'Z02-files.tsv','w') as f:
 writer=csv.writer(f,delimiter='\t',lineterminator='\n')
 writer.writerow(['source','tests','pass','fail','cancelled','skipped','todo','log'])
 for k,v in index.items():writer.writerow([k,len(v),len(v),0,0,0,0,'files/'+Path(k).name.removesuffix('.test.mjs')+'.log'])
(logs/'Z02-tests.json').write_text(json.dumps([{'file':f,'name':n,'status':'passed'} for f,tests in index.items() for n in tests],ensure_ascii=False,indent=2)+'\n')
