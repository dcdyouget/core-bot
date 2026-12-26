import fs from 'node:fs';import path from 'node:path';import {createRequire} from 'node:module';import {pathToFileURL} from 'node:url';import crypto from 'node:crypto';import {setTimeout as wait} from 'node:timers/promises';import assert from 'node:assert/strict';
const q=process.cwd(),read=p=>fs.readFileSync(p,'utf8').trim(),json=p=>JSON.parse(read(p)), root=read('../CB-261226-E53E-RC2-QA/prep/M.root'), req=createRequire(root+'/controller/package.json');
const {createPaseoClient}=await import(pathToFileURL(req.resolve('@getpaseo/client')).href);
const [who,tag,op,...args]=process.argv.slice(2),base=json('extension/proof/bootstrap.json'),profile=json('prep/approved.json');
assert(/^[WA]+$/.test(who)&&/^[a-zA-Z0-9_.-]+$/.test(tag)&&/^[a-zA-Z0-9_.-]+$/.test(op));
const client=createPaseoClient({url:'ws://127.0.0.1:6767/ws',clientId:'QA-rc2-'+crypto.randomUUID(),reconnect:{enabled:false},connectTimeoutMs:7000});
const job=async d=>{
 const v=base[d],dir=read('extension/proof/'+d+'.root'),key=crypto.randomBytes(8).toString('hex');
 const out={d,at:new Date().toISOString(),tag,op};
 const f='run/logs/'+d+'-'+tag+'.json';
 assert(!fs.existsSync(f));
 const a={d,dir,op,key,args,id:json('extension/proof/'+d+'-projects2.json').result.data.daemon.serverId,ws:v.cwd};
 let payload;
 if(op==='upload'){payload=fs.readFileSync(profile.zip);a.sha=profile.sha256;a.length=payload.length;assert.equal(crypto.createHash('sha256').update(payload).digest('hex'),a.sha)}
 if(op==='put'){assert(/^[a-z0-9-]+\.(?:cjs|mjs|js|json)$/.test(args[0]));payload=fs.readFileSync('run/tools/'+args[0]);a.length=payload.length;a.sha=crypto.createHash('sha256').update(payload).digest('hex')}
 let t,remote;
 try{
 remote=await client.hosts.client(v.serverId);
 t=await remote.terminals.create({workspaceId:v.workspaceId,cwd:v.cwd,name:'CB-rc2-'+tag,command:'node',args:['--input-type=commonjs','-e',read('run/tools/receiver.cjs'),JSON.stringify(a)],size:{rows:120,cols:200}});
 const start=Date.now();
 let sent=false;
 const capture=async()=>{let x=await t.capture({stripAnsi:true});const y=x.lines??x.output??x.text??x.content??'';return (Array.isArray(y)?y.join(''):y).replace(/\s+/g,'')};
 while(Date.now()-start<Number(process.env.MAX_WAIT||155000)){
  await wait(sent?500:280);const b=await capture();
  if(payload&&!sent&&b.includes('READY'+key)){
    sent=true;let body=payload.toString('base64')+'!';
    for(let p=0;p<body.length;p+=1900){t.write(body.slice(p,p+1900));await wait(d==='W'?17:9)}
    out.transferMs=Date.now()-start;continue;
  }
  let i=b.lastIndexOf('BEGIN'+key),j=b.lastIndexOf(key+'END');
  if(i>=0&&j>i){out.data=JSON.parse(Buffer.from(b.slice(i+5+key.length,j),'base64').toString('utf8'));break}
  if(Date.now()-start>16000&&!out.diag)out.diag={len:b.length,ready:b.includes('READY'),err:/SyntaxError|ENOENT/.test(b)};
 }
 if(!out.data)throw Error('QA endpoint did not finish');
 }catch(e){out.error=e.message.replace(/(token|authorization|password|key=|wss?:\/\/|https?:\/\/).*/ig,'[removed]').slice(0,140)}
 finally{
 if(t)try{await t.kill();out.closed=true}catch{out.closed=false}
 if(remote)await remote.dispose().catch(()=>{});
 out.finish=new Date().toISOString();
 fs.writeFileSync(f,JSON.stringify(out,null,2)+'\n',{flag:'wx',mode:0o600});
 console.log(d,tag,out.data?.ok,out.data?.error||out.error||'',out.data?.summary||'',out.diag??'');if(!out.data?.ok)process.exitCode=1;
 }
};
try{await client.connect();let h=await client.hosts.list();assert(h.self.serverId==='srv_rh9P8yFjcQL6');await Promise.all([...who].map(job))}finally{await client.close()}
