import fs from 'node:fs';
import cp from 'node:child_process';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
const [tag,who='WA']=process.argv.slice(2);
assert(/^[a-z0-9]+$/.test(tag)&&/^[WMA]+$/.test(who));
const read=k=>JSON.parse(fs.readFileSync('extension/proof/'+k+'.json','utf8'));
const run=(d,mode,key)=>new Promise((resolve,reject)=>{
  const c=cp.spawn(process.execPath,['extension/tools/remote.mjs',mode,key,d],{stdio:'ignore'});
  c.on('exit',code=>code?reject(Error('terminal '+key+' exit '+code)):resolve());
});
async function get(d){
 const a=read(d+'-'+tag), b=a.result?.data??a;
 assert(b.device===d&&b.ok&&b.stamp&&b.size>0);
 const chunks=[];
 if(d==='M'){
   assert(b.file===fs.readFileSync('prep/M.root','utf8').trim()+'/browser-evidence/'+b.stamp+'.jpg');chunks.push(fs.readFileSync(b.file))
 }else{
  for(let start=0;start<b.size;start+=7200){
    let key=tag+'part'+start;
    if(d==='A'&&tag==='blank'&&start===0)key='blank01';
    if(!fs.existsSync('extension/proof/'+d+'-'+key+'.json'))await run(d,'web-get-'+b.stamp+'-'+start,key);
    const v=read(d+'-'+key).result.data;
    assert(v.sha===b.sha&&v.ok);chunks.push(Buffer.from(v.fragment,'base64'));
  }
 }
 const bytes=Buffer.concat(chunks);
 assert(b.size===bytes.length&&crypto.createHash('sha256').update(bytes).digest('hex')===b.sha);
 fs.writeFileSync('extension/proof/'+d+'-'+tag+'.jpg',bytes,{flag:'wx',mode:0o600});
 console.log(d,tag,'verified size and digest',b.size)
}
await Promise.all([...who].map(get))
