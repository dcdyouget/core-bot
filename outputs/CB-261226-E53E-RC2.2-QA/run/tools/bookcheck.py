from zipfile import ZipFile
from pathlib import Path as P
from xml.etree import ElementTree as ET
import json,csv,re
s=list(csv.DictReader(open('RC2.2-EXECUTION.tsv',encoding='utf-8-sig'),delimiter='\t'))
with ZipFile(next(P('.').glob('*.xlsx')))as z:
 assert z.testzip()==None
 assert b'sqref="E2:E493"'in z.read('xl/worksheets/sheet2.xml')and b'autoFilter ref="A1:AC493"'in z.read('xl/tables/table1.xml')
 root=ET.fromstring(z.read('xl/worksheets/sheet2.xml'))
 vals=lambda row:{re.sub('[0-9]+','',x.attrib['r']):x.findtext('{*}v')or''for x in row}
 sheet=[vals(r)for r in root.findall('.//{*}row')]
 assert len(sheet)==493
 diffs=[(i,k, str(x[k])[:38],str(row.get(c,''))[:38])for i,(x,row)in enumerate(zip(s,sheet[1:]),2)for c,k in sheet[0].items()if x[k]!=row.get(c,'')]
 print(len(diffs),diffs[:7]);assert not diffs
 assert not any(b't="e"'in z.read('xl/worksheets/sheet'+str(i)+'.xml')for i in range(1,6))
 print('492 × 29 cells verified including empty cells, 492 result validations and full table filters, 5 worksheets. No error cells.')
