import fs from 'node:fs';import cp from 'node:child_process';import crypto from 'node:crypto';import assert from 'node:assert/strict';
const [tag,who='WMA',which='1']=process.argv.slice(2);
const read=k=>JSON.parse(fs.readFileSync('run/logs/'+k+'.json','utf8'));
const run=(d,mode,key)=>new Promise((res,rej)=>{const c=cp.spawn(process.execPath,['run/tools/fleet.mjs',d,key,'run','webtest.cjs',mode],{stdio:'ignore'});c.on('exit',code=>code?rej(Error(key+' exit '+code)):res())});
async function get(d){
 const a=read(d+'-'+tag).data;
 for(let i of which){
  const b=a.screens[i],f='run/ui/'+d+'-'+tag+'-'+i+'.jpg';if(fs.existsSync(f)||!b)continue;
  let bits=[];
  if(d==='M'){assert(b.file.startsWith(fs.readFileSync('prep/M.root','utf8').trim()+'/browser-evidence/'));bits=[fs.readFileSync(b.file)]}
  else for(let start=0;start<b.size;start+=7200){
    let key=tag+'part'+i+'-'+start;
    if(!fs.existsSync('run/logs/'+d+'-'+key+'.json'))await run(d,'web-get-'+b.stamp+'-'+start,key);
    const v=read(d+'-'+key).data;
    assert(v.sha===b.sha&&v.ok);bits.push(Buffer.from(v.fragment,'base64'))
  }
 const bytes=Buffer.concat(bits);assert(b.size===bytes.length&&crypto.createHash('sha256').update(bytes).digest('hex')===b.sha);
 fs.writeFileSync(f,bytes,{flag:'wx',mode:0o600});console.log(f,b.size)
 }}
await Promise.all([...who].map(get))
