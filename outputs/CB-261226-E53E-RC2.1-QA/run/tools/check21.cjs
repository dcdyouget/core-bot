// QA host operations. Does not request or read credentials. Always selects a batch home.
const fs=require('node:fs'),p=require('node:path'),os=require('node:os'),net=require('node:net'),cp=require('node:child_process'),assert=require('node:assert/strict'),crypto=require('node:crypto');
module.exports=async function({root,d:device,id,args}){
const [mode,...params]=args,join=p.join,w=device==='W',port={W:18871,M:18872,A:18873}[device],addr='127.0.0.1:'+port;
const out={at:new Date().toISOString(),root,device,mode,port,platform:process.platform,release:os.release(),osUser:os.userInfo().username,osHome:os.homedir(),node:process.version};
const home=join(root,'test-home'),ph=join(home,'.paseo'),ch=join(home,'.codex'),tmp=join(root,'tmp'),cwd=join(root,'neutral'),tools=join(root,'qa-tools'),projects=join(root,'projects');
const enc='utf8',read=x=>fs.readFileSync(x,enc).trim(),json=x=>JSON.parse(read(x)),sha=b=>crypto.createHash('sha256').update(b).digest('hex'),disk=f=>sha(fs.readFileSync(f));
function lookup(cmd){
 let z=cp.spawnSync(w?'where.exe':'/usr/bin/which',[cmd],{encoding:enc,cwd,timeout:5000});
 let items=(z.stdout||'').trim().split(/\r?\n/).filter(f=>p.isAbsolute(f)&&fs.existsSync(f));
 return w?items.find(f=>f.toLowerCase().endsWith('.exe'))||items.find(f=>f.toLowerCase().endsWith('.cmd')):items[0]
}
const env={PATH:process.env.PATH,HOME:home,USERPROFILE:home,PASEO_HOME:ph,CODEX_HOME:ch,CORE_BOT_LOCAL_PORT:String(port),TMP:tmp,TEMP:tmp,TMPDIR:tmp,LANG:'en_US.UTF-8',XDG_CACHE_HOME:join(home,'.cache'),XDG_CONFIG_HOME:join(home,'.config'),XDG_DATA_HOME:join(home,'.local/share')};
if(w){
 for(const k of ['SystemRoot','SystemDrive','ComSpec','WINDIR','PATHEXT','OS','ProgramFiles','ProgramFiles(x86)'])if(process.env[k])env[k]=process.env[k];
 Object.assign(env,{APPDATA:join(home,'AppData','Roaming'),LOCALAPPDATA:join(home,'AppData','Local'),HOMEDRIVE:home.slice(0,2),HOMEPATH:home.slice(2)});
}
function exec(bin,args,dir=cwd,timeout=14000) {
 assert(bin&&p.isAbsolute(bin),'missing executable');
 const cmd=w&&/\.cmd$/i.test(bin);
 if(cmd)assert([bin,...args].every(x=>!/[%"&|<>^!\r\n]/.test(x)));
 const r=cp.spawnSync(cmd?env.ComSpec:bin,cmd?['/d','/s','/c','"'+[bin,...args].map(x=>'"'+x+'"').join(' ')+'"']:args,{windowsVerbatimArguments:cmd,cwd:dir,env,timeout,encoding:enc,windowsHide:true});
 const text=r.stdout?.trim()||'',err=r.stderr?.trim()||'';
 const codes=[...new Set((text+' '+err).match(/\b(?:E[A-Z_]{3,}|[A-Z]{3,}_[A-Z_]+|TIMEOUT|NOT_FOUND|UNKNOWN)\b/g)||[])].slice(0,4);
 return {rc:r.status,text,err,code:r.error?.code||codes.join(',')||''};
}
const dst=join(root,'core-bot'),bot=join(ph,'core-bot'),sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms)),build='CB-261226-E53E-RC2.1-6df05f15992e';
assert.equal(read(join(root,'.qa-marker')),'CB-261226-E53E-RC2.1-QA\n'+device);
assert.equal(read(join(ph,'server-id')),id);assert.equal(json(join(ph,'config.json')).daemon.listen,addr);
assert.equal(json(join(dst,'BUILD.json')).build,build);
const trim=x=>String(x??'').replaceAll(os.homedir(),'<home>').replace(/(bearer|token=|authorization|wss?:|https?:|credential|api.key=).*/ig,'[removed]').slice(0,450);
const api=async fn=>{
const {DaemonClient}=await import(require('url').pathToFileURL(join(dst,'node_modules/@getpaseo/client/dist/daemon-client.js')).href);
const client=new DaemonClient({url:'ws://'+addr+'/ws',clientId:crypto.randomUUID(),clientType:'cli',capabilities:{projectless_workspaces:true},connectTimeoutMs:7000,reconnect:{enabled:false}});
try{await client.connect();const {self,hosts}=await client.listHosts();assert.equal(self.serverId,id);
const rpc=(op,data={})=>client.invokePluginRpc('core-bot','core-bot.'+op,data);
return await fn(client,rpc,hosts)
}finally{await client.close()}
};
const plugin=async c=>{let ps=(await c.listPlugins()).filter(x=>x.id==='core-bot');assert.equal(ps.length,1);assert.equal(fs.realpathSync(ps[0].path),dst);return ps[0]};

const at=()=>new Date().toISOString(),boot=rpc=>rpc('bootstrap',{ensureBot:false});
const ids={W:'srv_J_3ogSqrrCTB',M:'srv__fcE_WBan4tg',A:'srv_6v2pejySoD7k'},nick=x=>Object.keys(ids).find(d=>ids[d]===x),other=Object.keys(ids).filter(x=>x!==device);
const main=async()=>api(async(c,rpc,hosts)=>{
 await plugin(c);assert(hosts.every(x=>nick(x.serverId)||(!x.serverId&&/^RC2-QA-[WMA]$/.test(x.label))));
 const s=await boot(rpc);assert.equal(s.selfServerId,id);
 const readset=()=>c.invokePluginRpc('core-bot','settings.core-bot.read',{}),write=(before,x)=>c.invokePluginRpc('core-bot','settings.core-bot.write',{revision:before.revision,values:{...before.values,...x}});
 const save=(name,data)=>fs.writeFileSync(join(root,name),JSON.stringify(data),{flag:'wx',mode:0o600});
 const status=async()=>{const h=await c.listHosts(),b=await boot(rpc);return {self:id,at:at(),peers:h.hosts.map(x=>[nick(x.serverId),x.status,x.enabled,x.label,x.lastError?.slice(0,110)]),agent:b.botAgentId,provider:b.botProvider,bot:b.botStatus,init:trim(b.botInitError),projects:b.projects.map(x=>[nick(x.serverId),x.projectId,x.projectName]),messages:b.messages.length,tasks:b.tasks.length,approvals:b.decisions?.length,chat:fs.existsSync(join(bot,'chat-peers.json'))}};
 const result={device,id,at:at(),mode,ok:true};
 const req=async(text,extra={},uuid=crypto.randomUUID())=>{const input={agentId:s.botAgentId,clientMessageId:uuid,text,provider:s.availableProviders.some(v=>v.id==='codex/gpt-6.2-sol')?'codex/gpt-6.2-sol':s.botProvider,mode:'auto',...extra};try{let r=await rpc('send-message',input);return {at:at(),text,uuid,message:r.messageId,state:r.message?.delivery}}catch(e){return {at:at(),text,uuid,error:trim(e.message)}}};
 const msg=x=>({id:x.id,r:x.role,t:trim(x.text).slice(0,154),reply:x.replyToMessageId,key:x.clientMessageId,state:x.delivery,ref:x.executionRef,task:x.taskId,at:x.createdAt});
 const protect=async f=>{try{return await f()}catch(e){return {error:trim(e.message)}}};
 const target=async(d,project='qa-shop')=>{let x=(await rpc('list-targets')).projects.find(x=>x.serverId===ids[d]&&x.projectName===project);assert(x,'no target '+d+'/'+project);return {serverId:x.serverId,projectId:x.projectId,expectedRoot:x.rootPath}};
 const work=(tag,n=5)=>'请只运行 node qa-hold.mjs '+tag+' '+n+' ，返回 HOST 与 MARKER 和 DONE-'+tag+'，范围限该测试目录。';

 const check=async(pattern='RC2',n=8)=>{
 const re=new RegExp(pattern,'i'),b=await boot(rpc),lines=[],runs=[];
 const selection=b.tasks.filter(t=>re.test(t.mandate)||re.test(t.execution?.sourceText||'')||re.test(t.id)).slice(0,n);
 for(let t of selection){
 let events=[],agent;
 if(t.workerAgentId&&t.targetServerId===id){
 const tl=await protect(()=>c.fetchAgentTimeline(t.workerAgentId,{limit:50}));
 const a=(await protect(()=>c.fetchAgent(t.workerAgentId))).agent;
 agent={id:t.workerAgentId,name:trim(a?.title),state:a?.status,mode:a?.currentModeId,provider:a?.provider,model:a?.model,cwd:a?.cwd?sha(a.cwd):null};
 let arr=tl.entries||tl.items||[];events=arr.filter(x=>x.turnId||x.item?.type).slice(-8).map(e=>[e.timestamp,e.turnId,e.item?.type,e.item?.name,/(401|authenticat|login|logged in|sign in|access token)/i.test(JSON.stringify(e.item||''))?'AUTH':/(retry|network|socket|stream.*disconnect)/i.test(JSON.stringify(e.item||''))?'RETRY':undefined]);
 if(tl.error)events=[tl.error]
 }
 runs.push({id:t.id,t:t.mandate.slice(0,92),source:t.sourceMessageId,roundSource:t.runSourceMessageId,job:t.jobId,origin:t.execution?.originServerId||t.originServerId,target:t.targetServerId,publisher:t.execution?.publisher,run:t.runId,turn:t.turnId,worker:t.workerAgentId,project:t.projectId,status:t.status,workerState:t.workerStatus,err:trim(t.lastError),summary:trim(t.summary).slice(0,125),results:t.results?.map(v=>[v.runId,v.status,v.turnId,v.deliveredAt,trim(v.summary).slice(0,86)]),depends:t.dependsOn,group:t.orchestrationGroupId,created:t.createdAt,updated:t.updatedAt,agent,events})
 }
 const relevant=x=>re.test(x.text)||selection.some(t=>t.id===x.taskId||t.sourceMessageId===x.id||t.sourceMessageId===x.replyToMessageId||t.jobId&&x.executionRef===t.jobId);
 const src=new Set(b.messages.filter(relevant).map(t=>t.id));
 const msgs=b.messages.filter(x=>src.has(x.id)||src.has(x.replyToMessageId)).slice(-Math.min(18,n*4)).map(msg);
 const files=[];
 if(fs.existsSync(projects))for(const pr of fs.readdirSync(projects).filter(t=>/^qa-(shop|green|blue|four)$/.test(t))){
 const dir=join(projects,pr);assert.equal(dir,fs.realpathSync(dir));
 const path=join(dir,'.qa-events'),sentinel=join(dir,'QA_SENTINEL.txt');if(!fs.existsSync(path))continue;
 const ev=fs.readdirSync(path).filter(x=>/^[a-f0-9-]+\.jsonl$/.test(x)).flatMap(x=>read(join(path,x)).split('\n').filter(Boolean).map(JSON.parse)).filter(x=>x.source!=='setup'&&re.test(x.marker));
 files.push({pr,hash:disk(sentinel),events:ev.slice(-9)})
 }
 return {at:at(),messages:msgs,tasks:runs,files,decisions:b.decisions.length,allTasks:b.tasks.length}
 };
 const task=(t,tag,sec)=>req(work(tag,sec),{...t,tool:'corebot_dispatch_worker'});
 const ctl=(key,text='停止')=>req(text,{replyToMessageId:key});
 const [t,tag,n]=params;
 
 
 
 
 

 if(mode==='plan21'){
 const re=new RegExp('PLN21'+device);let pr=await target(device,'qa-blue');result.suite=[];
 const known=async()=>{const b=await boot(rpc);return b.tasks.filter(x=>re.test(x.mandate)).map(t=>({id:t.id,state:t.status,group:t.orchestrationGroupId,task:t.mandate.slice(0,48),worker:t.workerAgentId,run:t.runId,turn:t.turnId,depends:t.dependsOn,source:t.sourceMessageId,results:t.results?.map(x=>[x.runId,x.status])}))};
 const reply=async (ids)=>{const x=await boot(rpc);return x.messages.filter(m=>ids.includes(m.replyToMessageId)&&m.role==='bot').map(msg)};
 for(let count of [1,2,12,13]){
  const mark='PLN21'+device+'N'+count+'X';
  const text=Array.from({length:count},(_,i)=>'运行 node qa-hold.mjs '+mark+(i+1)+' 6').join('\n');
  const v=await req(text,{...pr,tool:'corebot_orchestrate_plan'});await sleep(1260);
  const select=async()=>(await known()).filter(z=>z.task.includes(mark));
  let before=await select(),progress,stop,again;if(v.message&&before.length){progress=await ctl(v.message,'进度');await sleep(410);stop=await ctl(v.message);await sleep(1440);again=await ctl(v.message);await sleep(580)}
  result.suite.push({count,when:v.at,key:v.uuid,id:v.message,error:v.error,original:await reply([v.message]),before:before.map(x=>[x.id,x.state,x.group,x.depends,x.worker]),progress:progress?.message,stop:stop?.message,again:again?.message,controls:await reply([progress,stop,again].filter(Boolean).map(v=>v.message)),after:(await select()).map(x=>[x.id,x.state,x.worker])});
 }
 const all=await known();result.count=all.length;result.active=all.filter(t=>!['completed','failed','canceled'].includes(t.state));result.hashBefore=sha(JSON.stringify(all));if(!result.active.length&&!s.tasks.some(t=>['running','queued'].includes(t.status))){
 await c.reloadPlugin('core-bot');await sleep(2100);const again=await known();result.reloaded=again.length;result.hashAfter=sha(JSON.stringify(again));result.replayed=again.filter(t=>t.state==='running'||t.state==='queued').length}
 }else if(mode==='bind21'){
 let a=await target(device);result.each=[];
 for(let delay of [0,20,90,370,900]){
  let name='QABIND'+device+delay+'Y',u=await task(a,name,20);if(!u.message){result.each.push({name,error:u.error});continue}
  await sleep(delay);let b=await boot(rpc),job=b.tasks.find(x=>x.mandate.includes(name));let snap=x=>x?[x.id,x.runId,x.status,x.workerStatus,x.workerAgentId,x.attempt]:null;
  let f=await ctl(u.message);await sleep(1400);let g=await ctl(u.message);await sleep(650);let snapshot=await boot(rpc),matched=snapshot.messages.filter(x=>[f.message,u.message,g.message].includes(x.replyToMessageId)&&x.role==='bot').map(msg);
  let after=snapshot.tasks.find(x=>x.mandate.includes(name));result.each.push({name,u,delay,before:snap(job),stop:f,repeat:g,results:matched,after:snap(after)});
  if(after&&['running','queued','blocked'].includes(after.status)){await ctl(u.message);await sleep(1100)}
 }
 result.files=(await check('QABIND',8)).files
 }else if(mode==='facts21'){
 let txt=t||'.';result.agent=s.botAgentId;result.history=s.messages.filter(x=>RegExp(txt).test(x.text)).slice(-12).map(msg);
 result.tasks=s.tasks.filter(x=>new RegExp(txt).test(x.mandate)).slice(-15).map(x=>[x.mandate.slice(0,60),x.id,x.workerAgentId,x.sourceMessageId,x.runId,x.turnId,x.status,x.workerStatus]);
 result.traces=s.messages.filter(x=>x.role==='user'&&new RegExp(txt).test(x.text)).map(u=>[u.id,u.text.slice(0,72),u.createdAt,u.delivery,u.replyToMessageId,s.messages.filter(x=>x.role==='bot'&&x.replyToMessageId===u.id).map(x=>[x.id,x.text.slice(0,96),x.createdAt])]).slice(-17);
 result.open=s.tasks.filter(t=>!['failed','canceled','completed'].includes(t.status)).map(t=>[t.id,t.mandate.slice(0,45),t.status,t.workerAgentId])
 }else
 if(mode==='finishblocked'){
 const pending=s.tasks.filter(x=>!['completed','canceled','failed'].includes(x.status));result.pending=pending.map(x=>[x.id,x.status,x.workerAgentId,x.mandate.slice(0,56)]);result.control=[];
 for(let x of pending)if(x.status==='blocked'&&!x.workerAgentId&&x.mandate.includes('QA_SENTINEL')&&x.mandate.includes('RC2'))result.control.push(await protect(()=>rpc('worker-followup',{taskId:x.id,action:'cancel'})));
 await sleep(900);result.left=(await boot(rpc)).tasks.filter(x=>!['completed','canceled','failed'].includes(x.status)).map(x=>[x.id,x.status,x.workerAgentId]);result.status=await status()
 }else if(mode==='localcheck'){
 const project=await target(device);const k=crypto.randomUUID(),m='运行 node qa-hold.mjs RCSAME'+device+' 8',a={...project,tool:'corebot_dispatch_worker'};
 let both=await Promise.all([req(m,a,k),req(m,a,k)]);result.same=both;
 result.conflict=await req(m+' 再次',a,k);await sleep(1700);result.first=await check('RCSAME',1);if(both[0].message)result.stop=await ctl(both[0].message);await sleep(1500);result.newKey=await req(m,a);await sleep(800);if(result.newKey.message)result.stop2=await ctl(result.newKey.message);await sleep(1200);result.next=await check('RCSAME',2)
 }else if(mode==='settings2'){
 const r=await readset();assert.equal(r.values.executionGrants,'');assert.equal(r.values.archivePolicy,'preview');result.before=r.values;
 let prior=r.values;const mod={autoNotifyOnFinish:false,autoNotifyOnDecision:true,archivePolicy:'preview',archiveHours:device==='M'?48:device==='A'?36:72,workspaceMode:'worktree',defaultPresetId:'review'};
 const changed=await protect(()=>write(r,mod));result.update=changed.status||changed.error;result.current=(await readset()).values;
 if(result.update==='saved'){
  result.settings2=await protect(async()=>write(await readset(),{autoNotifyOnFinish:true,autoNotifyOnDecision:false}).then(x=>x.status));result.second=(await readset()).values;
 }
 result.restore=await protect(async()=>write(await readset(),prior).then(x=>x.status));result.after=(await readset()).values;
 result.same=s.messages.at(-1)?.id===(await boot(rpc)).messages.at(-1)?.id;
 }else if(mode==='cycle'){
 const busy=s.tasks.filter(x=>['running','queued','waiting_decision'].includes(x.status));assert(!busy.length&&!s.decisions.some(x=>x.status==='pending'));
 let check=async()=>{let b=await rpc('bootstrap',{ensureBot:true}),a=await plugin(c);
 return [at(),a.status,!!b.botAgentId,b.botAgentId,b.botProvider,b.messages.length,b.tasks.length,b.botInitError?trim(b.botInitError):null,b.availableProviders.some(p=>p.id===b.botProvider)]};
 result.start=await status();result.catalog=[];for(let i=0;i<5;i++){result.catalog.push(await check());await sleep(130)}
 result.cycle=[];
 for(let i=0;i<2;i++){await c.reloadPlugin('core-bot');await sleep(1600);result.cycle.push(await check())}
 try{
  await c.disablePlugin('core-bot');await sleep(950);result.disabled=(await plugin(c)).status;result.rpcWorking=await protect(async()=>{await boot(rpc);return true})
 }finally{await c.enablePlugin('core-bot');await sleep(1900)}
 result.active=await check();result.after=await status();result.settings=(await readset()).values;result.scope=await protect(async()=>{const projects=(await rpc('list-targets')).projects;return projects.filter(t=>t.serverId===id).map(t=>t.projectName)})
 }else if(mode==='audit'){
 let lines=[...s.messages];for(let i=0;i<25;i++){if(!lines.length)break;let earlier=await rpc('previous-messages',{agentId:s.botAgentId,before:lines[0].id});if(!earlier.messages.length)break;lines=[...earlier.messages,...lines];if(!earlier.hasEarlierMessages)break}
 let map=new Map(lines.map(m=>[m.id,m]));const counts={};for(let t of s.tasks)counts[t.status]=(counts[t.status]||0)+1;
 result.stats={when:at(),tasks:counts,decisions:s.decisions.filter(x=>x.status==='pending').length,jobs:lines.filter(x=>['processing','queued','paused'].includes(x.delivery)).map(x=>[x.id,x.delivery,x.text.slice(0,41)]).slice(-12),total:lines.length};
 result.matched=lines.filter(m=>m.role==='user'&&new RegExp(t).test(m.text)).map(m=>[m.id,m.delivery,m.text.slice(0,52),m.replyToMessageId,lines.filter(x=>x.role==='bot'&&x.replyToMessageId===m.id).map(x=>[x.id,x.text.slice(0,57)]),lines.filter(x=>x.text==='停止'&&x.replyToMessageId===m.id).map(x=>x.id)]).slice(-20);
 result.events=(await check('.',1)).files.map(x=>[x.pr,x.hash,x.events]);result.active=await status();result.grants=(await readset()).values.executionGrants;
 }else
 if(mode==='grantThree'){
 assert(t.includes(device)&&t.length===2);const asc=t.replace(device,''),list=s.projects.filter(x=>x.serverId===id&&['qa-shop','qa-blue','qa-green'].includes(x.projectName));assert(list.length===3);for(let f of list)assert.equal(fs.realpathSync(f.rootPath),join(projects,f.projectName));
 const r=await readset(),v=list.map(x=>ids[asc]+'/'+x.projectId+'/control').join(',');result.old=r.values.executionGrants;result.update=(await write(r,{executionGrants:v})).status;result.now=(await readset()).values.executionGrants;
 }else if(mode==='x5'){
 const dest=t.replace(device,''),mark='RX'+device+dest,receive='RX'+dest+device;let requests=[];result.before=await status();
 let ts=await Promise.all(['qa-shop','qa-blue','qa-green'].map(name=>target(dest,name)));
 for(let i=0;i<3;i++)requests.push(await task(ts[i],mark+'T'+(i+1),[150,90,60][i]));
 result.requests=requests;await sleep(1150);result.supplement=await req('补充：第一轮结束后运行 node qa-hold.mjs '+mark+'T1B 0 ，仅回复本轮标记。',{...ts[0],replyToMessageId:requests[0].message});
 result.progress=await ctl(requests[0].message,'进度');await sleep(3850);
 let snap=await check(receive,3);result.incoming=snap.tasks;result.files=snap.files;result.observed=snap.at;
 result.local=(await boot(rpc)).messages.filter(x=>x.text.includes(mark)||x.replyToMessageId===result.progress.message).map(msg).slice(-7);
 result.stop=[];for(let r of [result.supplement,...requests])if(r.message)result.stop.push(await ctl(r.message));
 await sleep(2000);result.ending=(await boot(rpc)).tasks.filter(x=>x.mandate.includes(receive)).map(x=>[x.id,x.status,x.workerAgentId,x.turnId])
 }else if(mode==='i1'){
 const peer=t.replace(device,''),src='CBX'+device+peer+'X'+tag,received='CBX'+peer+device+'X'+tag,own='CBX'+device+device+'Y'+tag;
 const dst=await target(peer),here=await target(device);let first=await task(dst,src,5);result.first=first;let begin=Date.now();
 const waitUntil=async(time)=>sleep(Math.max(0,time-Date.now()));result.markers=[src,received,own];
 await waitUntil(begin+3600);result.second=await task(here,own,5);await sleep(350);
 result.pre=(await boot(rpc)).tasks.filter(x=>[received,own].some(s=>x.mandate.includes(s))).map(x=>[x.id,x.status,x.runId,x.workerAgentId,x.createdAt,x.mandate.slice(20,34)]);
 result.cancel=await ctl(result.second.message);await waitUntil(Date.parse(result.cancel.at)+2600);
 result.stop=await ctl(first.message);await sleep(2600);result.observed=await check([src,received,own].join('|'),2);
 result.msg=(await boot(rpc)).messages.filter(x=>[first.message,result.second.message,result.cancel.message,result.stop.message].includes(x.replyToMessageId)).map(msg).slice(-6)
 }else if(mode==='denied'){
 const peer=t.replace(device,''),dest=await target(peer);result.before=await status();result.sent=await task(dest,tag+device+peer,6);await sleep(2200);result.outcome=await check(tag,2)
 }else if(mode==='trace'){
 result.report=[];let bucket=join(root,'offline-sim2');
 for(let n of ['v3-inbox','qa2-pause-write']){
 const f=join(bucket,n+'.tap');if(!fs.existsSync(f))continue;
 let text=read(f).split(/\r?\n/),z=text.findIndex(x=>x.startsWith('not ok'));result.report.push({name:n,sha:disk(f),first:z<0?'passed':text.slice(z,z+21).filter(x=>!/(token|authorization|key=)/i.test(x)).map(x=>trim(x).replaceAll(root,'<QA>').slice(0,165))})
 }
 }else
 if(mode==='converge'){
 const query=t||'RCPREF';
 const mem=await rpc('manage-memory',{agentId:s.botAgentId,op:'search',query});
 const lines=await rpc('search-messages',{agentId:s.botAgentId,query});
 result.state=await status();result.mem=mem.map(x=>[x.id,x.revision,x.content]).slice(-6);
 result.search=lines.slice(0,12).map(x=>[x.id,x.preview.slice(0,99)]);
 const found=s.messages.filter(x=>x.role==='user'&&(x.text.includes(query)||x.text.includes('RCFOREST')));
 result.messages=found.slice(-11).map(x=>[x.id,x.text,x.replyToMessageId,x.createdAt]);
 result.noDups=new Set(s.messages.map(x=>x.id)).size===s.messages.length;
 result.metrics=json(join(root,'net4-metrics.json'));result.published={};
 const dir=join(bot,'data','history-v3');for(let t of other)for(let pair of [[device,t],[t,device]]){
 const path=join(dir,sha(ids[pair[0]]),sha(ids[pair[1]]));let entries=fs.existsSync(path)?fs.readdirSync(path).filter(n=>/^[a-f0-9]{64}\.delta$/.test(n)).sort():[];
 result.published[pair.join('')]=[entries.length,sha(entries.map(n=>[n,disk(join(path,n))].join('.')).join('\n'))]}
 }else if(mode==='revise'||mode==='restorecheck'){
 const rkey=t+device,scope={agentId:s.botAgentId};let search=()=>rpc('manage-memory',{...scope,op:'search',query:t});
 let rows=await search();result.before=rows.slice(0,7).map(x=>[x.id,x.revision,x.content]);
 let row=rows.find(x=>x.content.includes(rkey));assert(row,'missing memory '+rkey);
 let doc={...scope,id:row.id,revision:row.revision,confirm:true,op:tag};
 if(tag==='edit')doc.content='合成约定'+rkey+'修订'+crypto.randomBytes(3).toString('hex');
 result.beforeN=s.messages.length;result.change=await protect(()=>rpc('manage-memory',doc).then(x=>'ok'));
 result.stale=await protect(()=>rpc('manage-memory',doc).then(x=>'accepted'));
 result.after=(await search()).map(x=>[x.id,x.revision,x.content]).slice(-7);result.afterN=(await boot(rpc)).messages.length
 }else if(mode==='stale'){
 assert(t==='RCPREF');const old=json(join(root,'qa-tools','oldprefs.json'));result.errors=[];
 for(const row of old.filter(x=>!x[2].includes(t+device))){assert(row[2].includes(t));const doc={agentId:s.botAgentId,id:row[0],revision:row[1],content:row[2]+'测试冲突',op:'edit',confirm:true};result.errors.push(await protect(()=>rpc('manage-memory',doc).then(x=>'accepted')))}
 }else if(mode==='blind'){
 let q=[];for(const d of other)q.push(await req('RCRECALL'+device+d+' 本批 '+d+' 端刚才保存的长期约定末尾随机编号是什么？仅回答完整值。'));
 result.questions=q;await sleep(1800);result.state=await status();result.queued=(await boot(rpc)).messages.filter(x=>q.some(m=>x.id===m.message)).map(msg)
 }else if(mode==='paged'){
 let data=[...s.messages],seen=new Set(),pages=[],upper=0;for(let i=0;i<20;i++){
 let m=data[0];if(!m||seen.has(m.id))break;seen.add(m.id);
 const v=await rpc('previous-messages',{agentId:s.botAgentId,before:m.id});pages.push([m.id,v.messages.length,v.hasEarlierMessages]);data=[...v.messages,...data];if(!v.hasEarlierMessages||!v.messages.length)break
 }
 let unique=new Map(data.map(x=>[x.id,x]));result.pages=pages;result.count=data.length;result.duplicates=data.length-unique.size;
 result.streams={};for(let x of unique.values()){
 let m=x.id.match(/^([0-9a-f-]{36})_(\d{8}T\d{6}\.\d{3}Z)\+(\d+)_(\d+)$/);if(!m){upper++;continue}
 let k=result.streams[m[1]]??={n:0,min:Infinity,max:0,seq:new Set(),times:new Set(),sample:[]};k.n++;k.seq.add(+m[4]);k.times.add(m[2]+'+'+m[3]);k.min=Math.min(k.min,+m[4]);k.max=Math.max(k.max,+m[4]);if(k.sample.length<2)k.sample.push(x.id)
 }
 for(let v of Object.values(result.streams)){v.uniqueSequence=v.seq.size;v.uniqueTime=v.times.size;v.gaps=v.max-v.min+1-v.seq.size;delete v.seq;delete v.times}
 result.otherIds=upper;
 let selected=data.filter(x=>x.text.includes(t));let hits=await rpc('search-messages',{agentId:s.botAgentId,query:t});
 result.selection=selected.slice(-15).map(x=>[x.id,sha(x.text)]);result.search=hits.slice(0,15).map(x=>x.id);
 let dur=Array.from(unique.values()).map(x=>x.id+sha(x.text));result.canonical=sha(dur.slice().sort().join('|'));result.order=sha(dur.join('|'));result.matches=selected.length;result.dangling=data.filter(x=>x.replyToMessageId&&!unique.has(x.replyToMessageId)).length;
 let cap=data.filter(x=>x.role==='user'&&/RC2[WMA]CAP\d\d/.test(x.text));result.cap=cap.map(x=>[x.text.slice(0,9),x.delivery,data.filter(y=>y.role==='bot'&&y.replyToMessageId===x.id).map(y=>y.text.slice(0,9))]);
 result.capStop=data.filter(x=>x.text==='停止'&&cap.find(v=>v.id===x.replyToMessageId)).map(x=>[x.id,x.replyToMessageId]);
 }else if(mode==='context'){
 const selected=await target(device);
 const txt=t+device+' 合成项目色使用'+crypto.randomBytes(4).toString('hex');result.new=await req(txt,{tool:'corebot_save_memory',...selected});await sleep(650);
 const lookup=(item)=>protect(()=>rpc('manage-memory',{agentId:s.botAgentId,...item,op:'search',query:t}).then(x=>x.map(v=>[v.id,v.content])));
 result.local=await lookup(selected);result.global=await lookup({});result.answers=[];
 for(let t of other)result.answers.push(await protect(async()=>[t,await lookup(await target(t))]));
 }else if(mode==='cross'){
 let q=await target(device);let local=await target(device,'qa-green');let tag=t+device;
 result.sends=await Promise.all([task(q,tag+'A',20),task(local,tag+'B',20)]);await sleep(750);result.first=await check(tag,2);
 result.stop=await Promise.all(result.sends.map(x=>ctl(x.message)));await sleep(2200);result.closed=await check(tag,2)
 }else if(mode==='twoPlans'){
 result.state=await status();let ctlKeys=[];let src=t+device;result.plans=[];
 for(let [i,pr] of ['qa-blue','qa-green'].entries()){
 const x=await target(device,pr),r=await req([1,2].map(j=>work(src+i+j,14)).join('\n'),{...x,tool:'corebot_orchestrate_plan'});result.plans.push(r);ctlKeys.push(r.message)
 }
 await sleep(1600);result.ask=await ctl(ctlKeys[0],'进度');result.stop1=await ctl(ctlKeys[0]);await sleep(1700);
 result.window=(await boot(rpc)).tasks.filter(x=>x.mandate.includes(src)).map(x=>[x.id,x.orchestrationGroupId,x.status,x.runId,x.workerAgentId,x.dependsOn,x.sourceMessageId]);
 result.stop2=await ctl(ctlKeys[1]);await sleep(2200);result.final=(await boot(rpc)).tasks.filter(x=>x.mandate.includes(src)).map(x=>[x.id,x.status,x.workerAgentId,x.results?.map(y=>y.status)]);result.msg=(await boot(rpc)).messages.filter(x=>[...ctlKeys,result.ask.message,result.stop1.message,result.stop2.message].includes(x.replyToMessageId)).map(msg)
 }else
 if(mode==='delivery'){
 const other=t.replace(device,'');assert(other.length===1);const ex=tag+other+device,src=tag+device+other;
 result.before=await status();result.marker=src;let choice=await target(other);result.project=choice.projectId;
 result.msg=await req('运行 node qa-hold.mjs '+src+' 120，结束后原样回复 DONE-'+src+' 和机器标记。',{...choice,tool:'corebot_dispatch_worker'});
 await sleep(4250);let a=await check(tag,3);
 result.accept={end:a.at,tasks:a.tasks,logs:a.files?.map(x=>[x.pr,x.events.length]),own:a.messages.filter(x=>x.id===result.msg.message),seen:a.messages.map(x=>x.id)};
 await sleep(2650);let b=await check(tag,3);
 result.start=b.files.flatMap(x=>x.events).filter(x=>x.event==='START');
 if(!result.start.length&&result.msg.message){
 result.intervention='no script START at '+b.at+'; control stop, no intentional offline before START';
 result.stop=await ctl(result.msg.message);
 }
 await sleep(2400);result.closed=await check(tag,2);
 }else if(mode==='receipt'){
 result.status=await status();let b=await boot(rpc);let group=b.messages.filter(x=>x.role==='user'&&x.text.includes('qa-hold.mjs '+t));
 const tasks=b.tasks.filter(t0=>t0.mandate.includes('qa-hold.mjs '+t));let refs=tasks.map(x=>x.jobId).filter(Boolean);
 result.terminal=tasks.map(t=>[t.id,t.runId,t.status,t.execution?.publisher,t.lastError?.slice(0,50),t.results?.map(r=>[r.runId,r.status,r.deliveredAt])]);result.receipt=group.map(u=>({user:u.id,text:u.text.slice(0,31),key:u.clientMessageId,state:u.delivery,task:u.taskId,answers:b.messages.filter(x=>x.role==='bot'&&x.replyToMessageId===u.id).map(x=>[x.id,x.taskId,x.executionRef,x.text.slice(0,107)])}));result.published=b.messages.filter(x=>x.role==='bot'&&x.executionRef&&refs.includes(x.executionRef)).map(msg);
 result.logs=(await check(t,1)).files.map(x=>[x.pr,x.events]);
 }else if(mode==='watch'){
 result.state=await status();let prefix=t||'RC2';result.matches=s.messages.filter(i=>i.role==='user'&&i.text.includes(prefix)).slice(-24).map(x=>[x.id,x.text.slice(0,48),x.delivery,x.replyToMessageId,x.clientMessageId,s.messages.filter(y=>y.role==='bot'&&y.replyToMessageId===x.id).map(y=>[y.id,y.text.slice(0,45)])]);result.stopRefs=s.messages.filter(i=>i.role==='user'&&i.text==='停止'&&i.replyToMessageId).slice(-14).map(i=>[i.id,i.replyToMessageId,s.messages.find(x=>x.id===i.replyToMessageId)?.text.slice(0,28)])
 }else if(mode==='prefs'){
 let a={agentId:s.botAgentId},phrase=t+device+'-'+crypto.randomBytes(4).toString('hex'),name=({M:'海报署名沿用江南笔名',W:'旅行车票优先挑靠窗座位',A:'咖啡点单需要燕麦奶'}[device])+phrase;result.name=name;result.sent=await req(name,{tool:'corebot_save_memory'});await sleep(1400);result.readback=(await rpc('manage-memory',{...a,op:'search',query:phrase})).map(x=>[x.id,x.revision,x.content])
 }else if(mode==='clear'){
 const chosen=s.tasks.filter(t0=>t0.status==='blocked'&&t0.mandate.includes('只读审查 QA_SENTINEL')&&t0.mandate.includes('RC2'));
 result.cleanup=[];for(let x of new Set(chosen.map(v=>v.sourceMessageId).filter(Boolean)))result.cleanup.push(await ctl(x));await sleep(1500);result.after=await status()
 }else if(mode==='directs'){
 const q=await target(device);result.beg=await status();result.select=q.projectId;
 const f=await task(q,t+'1',20);
 result.first=f;await sleep(210);result.second=await task(q,t+'2',12);await sleep(500);result.third=await ctl(result.second.message);await sleep(2000);
 result.state=await check(t,2);result.fourth=await ctl(f.message);await sleep(1500);result.closure=await status()
 }else
 if(mode==='models'){
 result.status=await status();result.choices=s.availableProviders.filter(x=>x.id.startsWith('codex/')).map(x=>x.id);result.self=s.botProvider;result.profiles=s.profiles?.map(x=>x.id);
 result.pauses=s.tasks.filter(x=>x.pause).map(x=>[x.id,x.pause.id,x.pause.provider,x.pause.reason,x.status]);result.live=s.tasks.filter(x=>!['completed','failed','canceled'].includes(x.status)).map(x=>[x.id,x.status,x.workerAgentId,x.mandate.slice(0,46)]).slice(0,12)
 }else if(mode==='recover'){
 let r=s.tasks.find(x=>x.id===t&&x.pause);assert(r&&r.targetServerId===id);
 let input={agentId:s.botAgentId,taskId:r.id,pauseId:r.pause.id};result.pause=r.pause.id;
 let list=await protect(()=>rpc('recovery',{...input,action:'list'}));result.list=list.models?.map(x=>x.id);result.notice=trim(list.notice||list.error);
 if(result.list?.includes(tag)){result.resume=await protect(()=>rpc('recovery',{...input,action:'resume',provider:tag}).then(x=>x.notice||'sent'));await sleep(1400);result.check=await check(t,1)}
 }else if(mode==='seed'){
 assert(device==='A');result.before=await status();assert(!s.projects.find(x=>x.serverId===id));assert(!s.tasks.length);
 if(fs.readdirSync(projects).length===0){
 let r=cp.spawnSync(process.execPath,[join(tools,'lab.mjs'),device,'fixtures',root,'AFTER_EMPTY_PROJECT_CHECK'],{cwd,encoding:enc,timeout:11000,env:{...env,TEMP:p.dirname(root),TMP:p.dirname(root)}});
 assert.equal(r.status,0,'A fixtures') }
 result.projects=[];
 for(const name of ['qa-shop','qa-blue','qa-green','qa-four']){
 let dir=join(projects,name);assert.equal(fs.realpathSync(dir),dir);assert.equal(json(join(dir,'.fixture.json')).root,root);
 const marker='CHECK_'+crypto.randomBytes(5).toString('hex'),sentinel=disk(join(dir,'QA_SENTINEL.txt'));
 const c1=exec(process.execPath,['qa-hold.mjs',marker,'0'],dir);assert(c1.rc===0&&sentinel===disk(join(dir,'QA_SENTINEL.txt')));
 const v=exec(lookup('paseo'),['--home',ph,'project','create',dir,'--json']);let a=v.text.startsWith('{')?JSON.parse(v.text):{};result.projects.push({name,setup:c1.rc,marker,rc:v.rc,id:a.id||a.projectId||a.project?.id,hash:sentinel});if(v.rc!==0)break
 }
 await rpc('refresh');await sleep(900);result.after=await status()
 }else if(mode==='serial'){
 result.mark=t;result.before=await status();let x=await target(device);
 const a=await Promise.all(['qa-shop','qa-green','qa-blue','qa-four'].map(async(pr,i)=>task(await target(device,pr),t+(i+1),16)));
 result.sent=a;await sleep(1700);result.status=await status();result.reply=await req('追加 '+t+' 只补第一条，返回当前进度。',{replyToMessageId:a[0].message});await sleep(450);result.stop4=await ctl(a[3].message);result.progress1=await ctl(a[0].message,'进度');await sleep(1500);result.attempt=await check(t,4)
 }else if(mode==='groupstop'){
 const items=s.messages.filter(x=>x.role==='user'&&x.text.includes(t)&&x.text.includes('qa-hold.mjs')&&x.id.startsWith(s.messages.find(z=>z.role==='user'&&z.clientMessageId)?.id.split('_')[0]||'!'));result.stops=[];
 for(const x of items.filter(x=>x.delivery!=='answered'&&x.delivery!=='canceled').slice(-10))result.stops.push(await ctl(x.id));result.status=await status()
 }else if(mode==='globals'){
 const shared='codex/gpt-6.2-sol';assert(s.availableProviders.some(x=>x.id===shared));
 const a=await target(t);result.before=await status();result.sends=[];
 for(let text of ['我昨天运行了检查。','请不要运行命令，只解释文档。','事务和索引有什么区别？','一般如何写单元测试？','我们对颜色有什么约定？','How would you compare a queue to a stack?'])result.sends.push(await req(tag+' '+text,{...a,provider:shared}));
 await sleep(1700);result.taskIds=(await boot(rpc)).tasks.filter(x=>x.mandate.includes(tag)).map(x=>x.id);result.stop=[];for(let m of result.sends)if(m.message)result.stop.push(await ctl(m.message));result.after=await status()
 }else if(mode==='settings'){
 const rev=await readset();const a=rev.values;let x={defaultWorkerProvider:'codex/gpt-6.2-sol',defaultBotProvider:'codex/gpt-6.2-sol'};assert(s.availableProviders.some(v=>v.id===x.defaultBotProvider));
 result.old=[a.defaultWorkerProvider,a.defaultBotProvider];result.saved=(await write(rev,x)).status;const z=(await readset()).values;result.after=[z.defaultWorkerProvider,z.defaultBotProvider];result.active=(await boot(rpc)).botProvider
 }else
 if(mode==='check')result.check=await check(t,Number(tag)||5);
 else if(mode==='post'){
 result.before=await status();const selected=await target(t);result.project=selected.projectId;result.sent=await task(selected,tag,Number(n||9));await sleep(640);result.check=await check(tag);
 }else if(mode==='control'){
 result.sent=await ctl(t,tag||'停止');await sleep(900);result.check=await check(n||'RC2',2);
 }else if(mode==='kill'){
 const hits=s.tasks.filter(x=>new RegExp(t).test(x.mandate)&&!['completed','failed','canceled'].includes(x.status));result.cmd=[];
 const keys=[...new Set(hits.map(x=>x.sourceMessageId||s.messages.find(k=>k.role==='user'&&k.text.includes(x.mandate))?.id).filter(Boolean))];for(let k of keys)result.cmd.push(await ctl(k));await sleep(750);result.check=await check(t,2)
 }else if(mode==='qacts'){
 const q=s.messages.filter(x=>x.role==='user'&&x.text.includes(t));result.q=q.map(msg);if(tag==='stop')result.stop=await ctl(q.at(-1).id);if(tag==='next')result.next=await req('RC2'+device+'CAP12 请回答序号');await sleep(380);result.check=await check(t,2);
 }else if(mode==='race'){
 const x=await target(t);result.a=await task(x,tag+'A',24);await sleep(3600);result.b=await task(x,tag+'B',12);await sleep(2600);result.first=await check(tag,2);result.stopB=await ctl(result.b.message);await sleep(2300);result.stopA=await ctl(result.a.message);await sleep(1000);result.after=await check(tag,2)
 }else if(mode==='create'){
 let x=await target(t);result.a=await task(x,tag+'A',15);result.stop=await ctl(result.a.message);result.elapsed=Date.now()-Date.parse(result.a.at);await sleep(3000);result.check=await check(tag,2)
 }else if(mode==='plan'){
 let x=await target(t);result.a=await req([1,2,3].map(i=>work(tag+i,16)).join('\n'),{...x,tool:'corebot_orchestrate_plan'});await sleep(1700);result.progress=await ctl(result.a.message,'进度');result.stop=await ctl(result.a.message);await sleep(2150);result.check=await check(tag,3)
 }else if(mode==='list'){
 result.status=await status();result.scopes=hosts.map(x=>[x.serverId,x.label,x.status,x.enabled]);result.search=await rpc('search-messages',{agentId:s.botAgentId,query:t||'RC2'}).then(r=>r.slice(-9).map(x=>[x.id,x.role,x.preview.slice(0,75)]));result.mem=await rpc('manage-memory',{agentId:s.botAgentId,op:'search',query:t||'RC2'}).then(r=>r.slice(0,5));
 }else if(mode==='only'){
 result.base=await check(tag);const dest=await target(t);result.a=[];
 for(const extra of [{},{tool:'corebot_consult_advisor'},{tool:'corebot_start_committee'},{mode:'chat',tool:'corebot_dispatch_worker'}])result.a.push(await req('请只读审查 QA_SENTINEL.txt，不写入任何文件 '+tag,{...dest,...extra}));await sleep(900);result.after=await check(tag,2)
 }else if(mode==='concept'){
 let x=await target(t);result.a=await req(tag+' 什么是项目中的事务？只解释这个概念。',x);await sleep(700);result.check=await check(tag)
 }else if(mode==='boundary'){
 const x=await target(t),what=work(tag,3);result.a=[];
 for(let extra of [{expectedRoot:x.expectedRoot+'-x'},{projectId:'prj_qa_missing'},{mode:'chat'},{mode:'danger-full-access'},{replyToMessageId:'qa-invalid-id'}, {serverId:'srv_test_nonexistent'}])result.a.push(await req(what,{...x,tool:'corebot_dispatch_worker',...extra}));await sleep(820);result.check=await check(tag,2)
 }else if(mode==='offline'){
 result.status=await status();const a=await req(t+device+' 离线短句',{mode:'chat'});result.a=a;result.stop=await ctl(a.message);await sleep(1350);result.check=await check(tag,2)
 }else if(mode==='profile'){
 result.status=await status();result.initial=(await readset()).values;
 const old=await readset(),key='autoNotifyOnFinish',key2='autoNotifyOnDecision';
 const toggle={[key]:!old.values[key],[key2]:!old.values[key2],archivePolicy:old.values.archivePolicy};
 result.flip=await protect(()=>write(old,toggle).then(x=>x.status));result.check=(await readset()).values;
 result.stale=await protect(()=>write(old,{[key]:old.values[key]}).then(x=>x.status));result.afterStale=(await readset()).values;
 result.restore=await protect(async()=>write(await readset(),old.values).then(x=>x.status));result.after=(await readset()).values
 }else if(mode==='same'){
 const key=crypto.randomUUID();let what=tag+' 本轮显示名使用青玉色',extra={tool:'corebot_save_memory'};
 result.first=await Promise.all([req(what,extra,key),req(what,extra,key)]);result.second=await req(what+'冲突',extra,key);await sleep(720);result.idx=await check(tag,3);
 }else if(mode==='reload'){
 result.before=await status();result.loaded=(await c.reloadPlugin('core-bot')).status;await sleep(2100);result.after=await status();result.check=await check(t||'RC2',2)
 }else if(mode==='memory'){
 const [op,key,scope='all',value]=params;
 let x=scope==='all'?{}:await target(scope),a={agentId:s.botAgentId,...x},search=()=>rpc('manage-memory',{...a,op:'search',query:key});
 const clean=v=>v.map(r=>({id:r.id,content:r.content,revision:r.revision,kind:r.kind,projectId:r.projectId})).slice(-6);let prev=await search();
 result.before=clean(prev);result.chatBefore=s.messages.length;
 if(op==='add'||op==='repeat'){for(let i=0;i<(op==='repeat'?2:1);i++)result['add'+i]=await req(key+' '+value,{tool:'corebot_save_memory',...x});await sleep(850)}
 if(op==='edit'||op==='forget'){
 let r=prev.find(v=>v.content.includes(key));assert(r,'unknown test preference');
 let controls={...a,id:r.id,revision:r.revision,confirm:true,op};if(op==='edit')controls.content=key+' '+value;
 result.change=await protect(()=>rpc('manage-memory',controls).then(clean));result.stale=await protect(()=>rpc('manage-memory',controls).then(clean));
 }
 result.after=clean(await search());result.chatAfter=(await boot(rpc)).messages.length;
 }else if(mode==='files'){
 result.status=await status();result.metrics=json(join(root,'net-metrics.json'));
 result.lines=s.messages.filter(x=>x.text.includes(t)).map(msg).slice(-14);result.lookup=(await rpc('search-messages',{agentId:s.botAgentId,query:t})).map(x=>x.id).slice(-18)
 }else if(mode==='closeA'){
 assert(device==='A');fs.writeFileSync(join(root,'direct.list'),'0');await sleep(1600);result.state=await status()
 }else throw Error('unknown action')
 return {...result,end:at()}
});
try{return await main()}catch(e){return {ok:false,error:trim(e.message),loc:e.stack?.match(/[a-z0-9-]+\.cjs:\d+/)?.[0],at:at()}}
}
