import {FileBlob,SpreadsheetFile} from '@oai/artifact-tool'
import fs from 'node:fs/promises'
const r=JSON.parse(await fs.readFile('../checks/matrix.json','utf8')),w=await SpreadsheetFile.importXlsx(await FileBlob.load('../../Core-Bot-Full-QA-RC2.2.xlsx')),v=w.worksheets.getItem('执行记录').getRange('A2:K493').values
const bad=[]
for(let i=0;i<v.length;i++)for(const [j,k] of [[0,'记录'],[4,'结果'],[9,'首次证据']])if((v[i][j]??'')!==r[i][k])bad.push([i,k,v[i][j],r[i][k]])
console.log(v.length,bad.length,bad.slice(0,2))
