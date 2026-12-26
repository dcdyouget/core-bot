import fs from 'node:fs';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
const {R,E}=process.env, read=f=>fs.readFileSync(f,'utf8'), json=(f,x)=>fs.writeFileSync(E+'/'+f,JSON.stringify(x,null,2)+'\n');
const book=JSON.parse(read(R+'/input.json')), cases=book.用例总表.values.slice(1), rec=book.执行记录.values.slice(1)
const text=read("tests/V3_ACCEPTANCE.md")
const matches=[...text.matchAll(/^### ([A-Z]\d\d) (.+)\n+(P\d) \/ (\S+) \/ (.+)\n+- \*\*执行范围\*\*　(.+)\n- \*\*前置\*\*　(.+)\n- \*\*操作\*\*　(.+)\n- \*\*通过标准\*\*　(.+)\n- \*\*证据\*\*　(.+)/gm)]
console.log('input',matches.length,cases.length,rec.length)
let diffs=[],census=[],idx=0;
const check=(a,b,where)=>{if(a!==b)diffs.push([where,a,b])}
for(let i=0;i<matches.length;i++){
const [raw,id,title,p,type,req,range,pre,action,pass,evidence]=matches[i]
const scopes=range.split('、')
const row=cases[i]
const expected=[id,p,type,title,undefined,scopes.length,undefined,undefined,pre,action,pass,evidence,req,range]
expected.forEach((x,j)=>{if(x!==undefined)check(row[j],x,id+' case '+j)})
for(const [j,scope] of scopes.entries()){
 const row=rec[idx++],key=id+'-'+String(j+1).padStart(2,'0')
 for(const [k,x] of Object.entries({0:key,1:id,2:scope,3:title,13:p,14:type,15:action,16:pass,17:evidence}))check(row?.[k],x,key+' log '+k)
 census.push([key,id,p,type,scope,text.slice(0,matches[i].index).split('\n').length,idx+1,i+2])
}
}
console.log('deltas',diffs.length,diffs.slice(0,2))
assert.equal(diffs.length,0);assert.equal(cases.length,138);assert.equal(idx,340);assert.equal(new Set(rec.map(x=>x[0])).size,340)
fs.writeFileSync(E+'/baseline/trace.tsv',[['记录','用例','优先级','方式','范围','手册行','执行表行','用例表行'],...census].map(x=>x.join('\t')).join('\n')+'\n');
const toolset=[...new Set([...['server/bot-tools.ts','server/memory-tools.ts'].flatMap(f=>read(f).match(/corebot_[a-z_]+/g))])].sort()
const ui=read('index.client.tsx').split('\n').map((r,i)=>[i+1,r.trim()]).filter(([i,r])=>/client\.\w+\(/.test(r))
json('baseline/surface.json',{toolset,ui})
const names=fs.readdirSync('tests').filter(n=>n.endsWith('.test.mjs')).map(n=>n.split('.')[0]).sort()
assert.deepEqual(rec.filter(r=>r[1]==="Z02").map(r=>r[2]).sort(),names)
const logs=R+'/logs',folder=E+'/automation'
fs.cpSync(logs,folder,{recursive:true})
for(const f of fs.readdirSync(folder,{recursive:true}).filter(n=>!fs.statSync(folder+'/'+n).isDirectory())){
 let raw=read(folder+'/'+f)
 fs.writeFileSync(folder+'/'+f,raw.replaceAll(R,'<isolated>').replaceAll(process.env.SOURCE_HOME,'<home>'))
}
const commands=Object.fromEntries(read(folder+'/run.tsv').trim().split('\n').map(r=>{const [name,start,end,code,cli]=r.split('\t'); return [name,{start,end,code:+code,cli}]}))
const suites={}
const suite=n=>{
 const lines=read(folder+'/'+n+'.log').trim().split('\n')
 const counts=Object.fromEntries(lines.map(x=>x.match(/^(?:ℹ|#) (tests|pass|fail|skipped|cancelled|todo) (\d+)$/)).filter(Boolean).map(m=>[m[1],+m[2]]))
 const entries=lines.flatMap((line,i)=>{let m=line.match(/^✔ (.*) \([\d.]+ms\)$/)||line.match(/^ok \d+ - (.*)$/);return m?[{title:m[1],line:i+1}]:[]})
 assert.equal(entries.length,counts.tests,n); assert.equal(counts.tests,counts.pass);assert.equal(counts.fail+counts.cancelled+counts.skipped+counts.todo+commands[n].code,0);
 suites[n]={...commands[n],...counts};return entries
}
const totals=suite('full').map((r,i)=>({no:i+1,...r})), index=[]
for (const name of names){
 const tests=suite('files/'+name)
 for(const {title,line} of tests){
 const m=totals.filter(r=>r.title===title)
 if(m.length!==1)console.log(name,title,m.length)
 assert.equal(m.length,1);index.push({...m[0],file:name,tap:line})
 }
}
assert.equal(new Set(index.map(x=>x.no)).size,totals.length)
for (const name of ['v3','serial','memory']){
 const subset=suite(name)
 const expected=index.filter(({file:f})=>name==='v3'?f.startsWith('v3-'):name==='serial'?f.startsWith('qa2-')||f==='orchestration':['boundaries','memory'].includes(f))
 assert.deepEqual(subset.map(x=>x.title).sort(),expected.map(x=>x.title).sort())
}
index.sort((a,b)=>a.no-b.no)
fs.writeFileSync(folder+'/tests.tsv',[['序号','文件','全量日志行','分文件日志行','结果','名称'],...index.map(x=>[x.no,x.file+'.test.mjs',x.line,x.tap,'通过',x.title])].map(r=>r.join('\t')).join('\n')+'\n')
json('automation/suites.json',suites)
json('automation/exceptions.json',{failed:[],skipped:[],cancelled:[],todo:[],missing:[],suiteMismatch:[],count:totals.length,byFile:names.length,unique:new Set(index.map(x=>x.title)).size,scope:"仅限冻结工作树，专项与逐文件报告不重复叠加。"})
console.log(Object.entries(suites).map(([n,s])=>n+'='+s.pass).join(' '),toolset.length,ui)
