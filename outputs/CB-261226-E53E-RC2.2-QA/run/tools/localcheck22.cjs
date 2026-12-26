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

 const conf=async()=>{const v=(await readset()).values;return [v.archivePolicy,v.archiveHours,v.workspaceMode,v.defaultPresetId,v.autoNotifyOnFinish,v.autoNotifyOnDecision,v.executionGrants.length]};
 const same=async()=>{const t=await boot(rpc);return [t.botAgentId,t.archiveCandidates?.length,t.tasks.length,t.decisions.length,t.messages.length,t.projects.map(v=>v.projectId).sort().join('|')]};
 result.before=await conf();result.base=await same();result.state=await status();
 assert(!result.before.at(-1));assert.equal(result.before[0],'preview');assert.equal(result.before[1],24);assert(!s.archiveCandidates?.length);assert(s.tasks.every(x=>['canceled','failed','completed'].includes(x.status)));
 const b=(await readset()).values,put=async patch=>{const prior=await readset();assert(!prior.values.executionGrants);assert.equal((await write(prior,patch)).status,'saved')};
 result.tests=[];
 if(mode==='matrix'){
 try{
 for(let [archivePolicy,archiveHours] of [['off',24],['preview',24],['preview',48],['preview',72],['preview',168],['preview',720],['auto',720]]){
 assert.equal((await boot(rpc)).archiveCandidates.length,0);
 await put({archivePolicy,archiveHours});let now=await conf();assert.deepEqual(now.slice(0,2),[archivePolicy,archiveHours]);let re=(await c.reloadPlugin('core-bot')).status;await sleep(430);let saved=await conf();result.tests.push({at:at(),now,re,saved});assert.deepEqual(now,saved)
 }
 }finally{await put(b)}
 }
 result.after=await conf();result.last=await same();result.actual=(await plugin(c)).status;result.url='http://'+addr;
 const rsp=await fetch(result.url,{signal:AbortSignal.timeout(4000)});result.http=rsp.status;result.html=(await rsp.text()).includes('<html');assert.deepEqual(result.after,result.before);
 return result;
});try{return await main()}catch(e){return {ok:false,error:trim(e.message),loc:e.stack?.match(/[a-z0-9-]+\.cjs:\d+/)?.[0],at:at()}}
}
