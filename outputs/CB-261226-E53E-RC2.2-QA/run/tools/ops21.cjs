// QA host operations. Does not request or read credentials. Always selects a batch home.
const fs=require('node:fs'),p=require('node:path'),os=require('node:os'),net=require('node:net'),cp=require('node:child_process'),assert=require('node:assert/strict'),crypto=require('node:crypto');
module.exports=async function({root,d:device,id,args}){
const [mode,...params]=args,join=p.join,w=device==='W',port={W:19871,M:19872,A:19873}[device],addr='127.0.0.1:'+port;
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
const dst=join(root,'core-bot'),bot=join(ph,'core-bot'),sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms)),build='CB-261226-E53E-RC2.2-d251c03346c7';
assert.equal(read(join(root,'.qa-marker')),'CB-261226-E53E-RC2.2-QA\n'+device);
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
const ids={W:'srv_sxfRHHIE8PLg',M:'srv_R3JFOLOzPJot',A:'srv__FxDDArynWEt'},nick=x=>Object.keys(ids).find(d=>ids[d]===x),other=Object.keys(ids).filter(x=>x!==device);
const main=async()=>api(async(c,rpc,hosts)=>{
 await plugin(c);assert(hosts.every(x=>nick(x.serverId)||(!x.serverId&&/^RC2-QA-[WMA]$/.test(x.label))));
 const s=await boot(rpc);assert.equal(s.selfServerId,id);
 const readset=()=>c.invokePluginRpc('core-bot','settings.core-bot.read',{}),write=(before,x)=>c.invokePluginRpc('core-bot','settings.core-bot.write',{revision:before.revision,values:{...before.values,...x}});
 const save=(name,data)=>fs.writeFileSync(join(root,name),JSON.stringify(data),{flag:'wx',mode:0o600});
 const status=async()=>{const h=await c.listHosts(),b=await boot(rpc);return {self:id,at:at(),peers:h.hosts.map(x=>[nick(x.serverId),x.status,x.enabled,x.label,x.lastError?.slice(0,110)]),agent:b.botAgentId,provider:b.botProvider,bot:b.botStatus,init:trim(b.botInitError),projects:b.projects.map(x=>[nick(x.serverId),x.projectId,x.projectName]),messages:b.messages.length,tasks:b.tasks.length,approvals:b.decisions?.length,chat:fs.existsSync(join(bot,'chat-peers.json'))}};
 const result={device,id,at:at(),mode,ok:true};
 const req=async(text,extra={},uuid=crypto.randomUUID())=>{const input={agentId:s.botAgentId,clientMessageId:uuid,text,provider:s.botProvider,mode:'auto',...extra};try{let r=await rpc('send-message',input);return {at:at(),text,uuid,message:r.messageId,state:r.message?.delivery}}catch(e){return {at:at(),text,uuid,error:trim(e.message)}}};
 const msg=x=>({id:x.id,r:x.role,t:trim(x.text).slice(0,154),reply:x.replyToMessageId,key:x.clientMessageId,state:x.delivery,ref:x.executionRef,task:x.taskId,at:x.createdAt});
 const protect=async f=>{try{return await f()}catch(e){return {error:trim(e.message)}}};
 const target=async(d,project='qa-shop')=>{let x=(await rpc('list-targets')).projects.find(x=>x.serverId===ids[d]&&x.projectName===project);assert(x,'no target '+d+'/'+project);return {serverId:x.serverId,projectId:x.projectId,expectedRoot:x.rootPath}};
 const work=(tag,n=5)=>'请只运行 node qa-hold.mjs '+tag+' '+n+' ，返回 HOST 与 MARKER 和 DONE-'+tag+'，不要修改其他文件。';
 if(mode==='scan'){
 result.state=await status();result.lines=s.messages.slice(-10).map(msg);result.localIps=Object.values(os.networkInterfaces()).flat().filter(x=>x.family==='IPv4'&&!x.internal&&/^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(x.address)).map(x=>x.address);
 result.keys=Object.keys((await readset()).values);result.hosts=fs.existsSync(join(root,'net4-metrics.json'))?json(join(root,'net4-metrics.json')):null
 }else if(mode==='netboot'){
 const dst=join(tools,'share.cjs');assert(!fs.existsSync(join(root,'public-qa4.json')));
 const child=cp.spawn(process.execPath,[dst,device,params[0]],{cwd:root,env,detached:true,stdio:'ignore',windowsHide:true});child.unref();await sleep(800);result.public=json(join(root,'public-qa4.json'));result.pid=child.pid;
 }else if(mode==='observe'){
 result.state=await status();result.metrics=json(join(root,'net4-metrics.json'));result.finger=sha(s.messages.map(x=>x.id).sort().join(','));
 }else if(mode==='join'){
 assert.equal(hosts.length,0);assert(fs.existsSync(join(bot,'memory-peers.json')));assert(!fs.existsSync(join(bot,'chat-peers.json')));
 save(p.relative(root,join(bot,'chat-peers.json')),Object.values(ids));
 await c.reloadPlugin('core-bot');await sleep(1200);result.state=await status()
 }else if(mode==='link'){
 result.start=await status();assert.equal(hosts.length,0);result.link=[];
 for(const t of other)result.link.push(await protect(async()=>{let v=await c.addHost({connection:'127.0.0.1:'+({W:19871,M:19872,A:19873}[t]),label:'RC2-QA-'+t,metadata:{os:t==='W'?'windows':'macos'}});assert.equal(ids[t],v.serverId);return [t,v.status]}));await sleep(1300);await rpc('refresh');result.state=await status()
 }else if(mode==='mode'){
 let [direct,files,scope]=params;assert([direct,files].every(x=>/^[WMA0]{1,3}$/.test(x)));
 const marker=join(root,'direct.list');fs.writeFileSync(marker,direct);
 for(const t of other){const f=join(root,'files-on-'+t);if(files.includes(t)&&files.includes(device))fs.writeFileSync(f,'');else if(fs.existsSync(f))fs.unlinkSync(f)}
 await sleep(1350);
 for(let x of hosts){const on=direct.includes(device)&&direct.includes(nick(x.serverId)||x.label.slice(-1));if(x.enabled!==on)await c.updateHost(x.registrationId,{enabled:on})}
 const chat=join(bot,'chat-peers.json'),held=join(root,'chat-held.json');
 if(scope==='off'&&fs.existsSync(chat)){assert(!fs.existsSync(held));fs.renameSync(chat,held);await c.reloadPlugin('core-bot')}
 if(scope==='on'&&fs.existsSync(held)){assert(!fs.existsSync(chat));fs.renameSync(held,chat);await c.reloadPlugin('core-bot')}
 await sleep(1250);await protect(()=>rpc('refresh'));result.state=await status();result.metrics=json(join(root,'net4-metrics.json'))
 }else if(mode==='grant'){
 const [pair,scope='control']=params;assert(/^[WMA0]{1,3}$/.test(pair)&&['control','view'].includes(scope));
 const old=await readset(),grants=[];
 for(let x of s.projects.filter(x=>x.serverId===id&&x.projectName==='qa-shop')){assert.equal(fs.realpathSync(x.rootPath),join(projects,'qa-shop'));for(let d of other)if(pair.includes(d)&&pair.includes(device))grants.push(ids[d]+'/'+x.projectId+'/'+scope)}
 result.old=old.values.executionGrants;result.write=(await write(old,{executionGrants:grants.join(',')})).status;result.active=(await readset()).values.executionGrants
 }else if(mode==='stopnet'){
 fs.writeFileSync(join(root,'net4-stop'),'');await sleep(1500);result.stopped=fs.existsSync(join(root,'net4-stopped'))
 }else throw Error('unknown action')
 return {...result,end:at()}
});
try{return await main()}catch(e){return {ok:false,error:trim(e.message),loc:e.stack?.match(/[a-z0-9-]+\.cjs:\d+/)?.[0],at:at()}}
}
