import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';import {createPaseoClient} from '@getpaseo/client';import {setTimeout as wait} from 'node:timers/promises';import assert from 'node:assert/strict';import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),read=f=>fs.readFileSync(f,'utf8').trim(),j=f=>JSON.parse(read(f)),profile=j('scope.json'),q='../CB-261226-E53E-RC2.2-QA/extension/proof/',base=j(q+'bootstrap.json'),[who,tag,file,...args]=process.argv.slice(2),at=()=>new Date().toISOString();
assert(/^[WMA]{1,3}$/.test(who)&&/^[a-zA-Z0-9-]+$/.test(tag)&&/^[a-z0-9-]+$/.test(file))
if(file!=='pre'){const gate=j('gate.json');assert(gate.build===profile.build&&gate.sha256===profile.sha256&&gate.clearance===true)}
const client=createPaseoClient({url:'ws://127.0.0.1:6767/ws',clientId:'CB-live-'+crypto.randomUUID(),reconnect:{enabled:false},connectTimeoutMs:6800})
const script=fs.readFileSync('scripts/'+file+'.cjs'),digest=crypto.createHash('sha256').update(script).digest('hex')
const job=async d=>{
 const v=base[d],id=profile.hosts[d],key=crypto.randomBytes(8).toString('hex'),name='CB-live-'+tag+'-'+d,rec={d,id,tag,at:at(),script:file,digest},dst='evidence/'+d+'-'+tag+'.json';assert(!fs.existsSync(dst));
 const a={expected:j("evidence/package.json"),d,id,ids:profile.hosts,batch:profile.batch,build:profile.build,args,work:v?.cwd,dep:d==='M'?path.resolve('../../node_modules/@getpaseo/client/dist/daemon-client.js'):(d==='W'?path.win32:path.posix).join(read(q+d+'.root'),'core-bot','node_modules','@getpaseo','client','dist','daemon-client.js')};
 if(file!=='pre'){a.install=j('gate.json').hosts[d].path;a.dep=(d==='W'?path.win32:path.posix).join(a.install,'node_modules','@getpaseo','client','dist','daemon-client.js')}
 let remote,t
 try{
  if(d==='M'){rec.data=await require('./'+file+'.cjs')(a);return}
  assert(v.serverId===id&&v.title.endsWith('QA-'+d+'-bootstrap'));remote=await client.hosts.client(id);assert.equal((await remote.hosts.list()).self.serverId,id)
  const code=read('scripts/receiver.cjs');
  t=await remote.terminals.create({workspaceId:v.workspaceId,cwd:v.cwd,name,command:'node',args:['--input-type=commonjs','-e',code,JSON.stringify({...a,key,digest,n:script.length})],size:{rows:150,cols:200}})
  rec.terminal=name
  const start=Date.now();let pushed=false
  while(Date.now()-start<Number(process.env.LIVE_TIMEOUT||90000)){
   await wait(pushed?420:220)
   let x=await t.capture({stripAnsi:true}),y=x.lines??x.output??x.text??x.content??'',b=(Array.isArray(y)?y.join(''):y).replace(/\s+/g,'')
   if(!pushed&&b.includes('RDY'+key)){
    pushed=true;let s=script.toString('base64')+'!';for(let i=0;i<s.length;i+=1700){t.write(s.slice(i,i+1700));await wait(d==='W'?20:10)}continue
   }
   let i=b.lastIndexOf('BEGIN'+key),k=b.lastIndexOf(key+'END')
   if(i>=0&&k>i){rec.data=JSON.parse(Buffer.from(b.slice(i+5+key.length,k),'base64').toString('utf8'));break}
  }
  if(!rec.data)rec.error=pushed?'response_unavailable':'no_handshake'
 }catch(e){rec.error=(/uv_uptime/.test(e.message)?'uv_uptime':e.name)+' '+(e.code||'')}
 finally{
  if(t)try{await t.kill();rec.closed=true}catch{rec.closed=false}
  if(remote)await remote.dispose().catch(()=>{})
  rec.finish=at();fs.writeFileSync(dst,JSON.stringify(rec,null,2)+'\n',{flag:'wx',mode:0o600});console.log(d,tag,rec.data?.ok,rec.error??rec.data?.error??'',rec.closed)
 }
}
try{await client.connect();let h=await client.hosts.list();assert.equal(h.self.serverId,profile.hosts.M);await Promise.all([...who].map(job))}finally{await client.close()}
