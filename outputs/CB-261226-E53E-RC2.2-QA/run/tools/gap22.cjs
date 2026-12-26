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
 const req=async(text,extra={},uuid=crypto.randomUUID())=>{const input={agentId:s.botAgentId,clientMessageId:uuid,text,provider:s.availableProviders.some(v=>v.id==='codex/gpt-6.2-sol')?'codex/gpt-6.2-sol':s.botProvider,mode:'auto',...extra};try{let r=await rpc('send-message',input);return {at:at(),text,uuid,message:r.messageId,state:r.message?.delivery}}catch(e){return {at:at(),text,uuid,error:trim(e.message)}}};
 const msg=x=>({id:x.id,r:x.role,t:trim(x.text).slice(0,154),reply:x.replyToMessageId,key:x.clientMessageId,state:x.delivery,ref:x.executionRef,task:x.taskId,at:x.createdAt});
 const protect=async f=>{try{return await f()}catch(e){return {error:trim(e.message)}}};

 const tag=params[0];assert(/^QAGAP(WM|MA|WA)$/.test(tag));assert(tag.slice(-2).includes(device));
 assert(hosts.every(x=>!x.enabled));assert(other.every(x=>!fs.existsSync(join(root,'files-on-'+x))));assert.equal(read(join(root,'direct.list')),'0');
 assert(!s.tasks.some(t=>!['failed','completed','canceled'].includes(t.status)));assert(!(await readset()).values.executionGrants)
 const prefix=tag+device+'-',seed=prefix+crypto.randomBytes(4).toString('hex');
 result.mem=await req('保存一条个人偏好：纸张颜色选浅绿 '+seed,{tool:'corebot_save_memory'});
 await sleep(850);let a={agentId:s.botAgentId,op:'search',query:seed};let before=await rpc('manage-memory',a);
 assert(before.length===1);let item=before[0];result.rev0=item.revision;
 await rpc('manage-memory',{agentId:s.botAgentId,op:'edit',id:item.id,revision:item.revision,confirm:true,content:'纸张颜色改为浅蓝 '+seed});
 result.latest=(await rpc('manage-memory',a)).map(x=>[x.id,x.revision,x.content]);
 result.msgs=[await req(prefix+'短问甲，请只回答小写 a'),await req(prefix+'短问乙，请只回答小写 b')];
 await sleep(1800);const snap=await boot(rpc);result.confirmed=snap.messages.filter(m=>[result.mem,...result.msgs].some(v=>v.message===m.id||v.message===m.replyToMessageId)).map(msg);result.state=await status();return result;
});try{return await main()}catch(e){return {ok:false,error:trim(e.message),loc:e.stack?.match(/[a-z0-9-]+\.cjs:\d+/)?.[0],at:at()}}
}
