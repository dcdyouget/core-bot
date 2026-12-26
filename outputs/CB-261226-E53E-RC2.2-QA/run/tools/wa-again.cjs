// QA host operations. Does not request or read credentials. Always selects a batch home.
const fs=require('node:fs'),p=require('node:path'),os=require('node:os'),net=require('node:net'),cp=require('node:child_process'),assert=require('node:assert/strict'),crypto=require('node:crypto');
module.exports=async function({root:parent,d:device,id:mainId,args}){
const [mode,...params]=args,join=p.join,w=device==='W',port={W:19971,M:19872,A:19973}[device],addr='127.0.0.1:'+port;
const root=join(parent,'synthetic-qa22');const out={at:new Date().toISOString(),root,device,mode,port,platform:process.platform,release:os.release(),osUser:os.userInfo().username,osHome:os.homedir(),node:process.version};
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
const dat=join(parent,'qa-tools','loop22.root');
const owner='CB-261226-E53E-RC2.2-QA';
assert.equal(read(join(parent,'.qa-marker')),owner+'\n'+device);assert(['W','A'].includes(device));
const write=(f,x)=>fs.writeFileSync(f,x,{flag:'wx',mode:0o600});
if(mode==='init'){
 assert(!fs.existsSync(dat));assert.equal(disk(join(parent,'candidate.zip')),'25c40410e4b8959024696314cc4811022553e718dfe3957fb18ffcc64c9bd2d2');
 const available=port=>new Promise((res,rej)=>{let s=net.createServer();s.once('error',rej);s.listen(port,'127.0.0.1',()=>s.close(res))});
 await available(port);await available(19975);
 fs.mkdirSync(root,{mode:0o700});assert.equal(fs.realpathSync(root),root);
 for(let f of [tools,ph,ch,tmp,cwd,projects])fs.mkdirSync(f,{recursive:true,mode:0o700});
 write(dat,root);write(join(root,'.qa-marker'),owner+'\n'+device+'\n');write(join(root,'synthetic-only'),'loop22'+device);
 fs.copyFileSync(join(parent,'candidate.zip'),join(root,'candidate.zip'),fs.constants.COPYFILE_EXCL);
 write(join(ph,'config.json'),JSON.stringify({version:1,pluginsEnabled:true,features:{webUi:{enabled:true}},daemon:{listen:addr,relay:{enabled:false}}}));
 write(join(ch,'config.toml'),'cli_auth_credentials_store="file"\nopenai_base_url="http://127.0.0.1:19975/v1"\n');
 write(join(ch,'auth.json'),JSON.stringify({OPENAI_API_KEY:'synthetic-loopback-only'}));
}
assert.equal(fs.realpathSync(root),root);assert.equal(read(dat),root);assert.equal(read(join(root,'synthetic-only')),'loop22'+device);assert.equal(json(join(ph,'config.json')).daemon.listen,addr);
assert.equal(exec(process.execPath,['-p','require("os").homedir()']).text,home);
const cli=lookup('paseo');
if(mode==='init'||mode==='boot'){
 let go=exec(cli,['--home',ph,'daemon','start','--timeout','20'],cwd,31000);
 return {at:out.at,device,port,rc:go.rc,code:go.code,root,id:fs.existsSync(join(ph,'server-id'))?read(join(ph,'server-id')):null,ok:go.rc===0}
}
let code=read(join(ph,'server-id'));assert(code!==mainId&&code===params[0]);
if(mode==='standby'){
 const v=exec(cli,['--home',ph,'daemon','stop','--timeout','15','--json'],cwd,24000);
 return {ok:v.rc===0,device,port,code:v.code,rc:v.rc,id:code,at:out.at}
}
if(mode==='load'){
 return await require(join(parent,'qa-tools','wa-install.cjs'))({root,d:device,id:code,args:['install',parent]})
}
const pkg=join(root,'core-bot');
const {DaemonClient}=await import(require('url').pathToFileURL(join(pkg,'node_modules/@getpaseo/client/dist/daemon-client.js')).href);
const client=new DaemonClient({url:'ws://'+addr+'/ws',clientId:crypto.randomUUID(),clientType:'cli',capabilities:{projectless_workspaces:true},connectTimeoutMs:5500,reconnect:{enabled:false}});
let child;
try{
 await client.connect();assert.equal((await client.listHosts()).self.serverId,code);assert.equal((await client.listHosts()).hosts.length,0);
 const plugin=(await client.listPlugins()).find(x=>x.id==='core-bot');assert(plugin.status==='running'&&fs.realpathSync(plugin.path)===pkg);
 const boot=()=>client.invokePluginRpc('core-bot','core-bot.bootstrap',{ensureBot:false});
 const report={device,port,id:code,root,at:out.at,mode,ok:false};
 const ev=join(root,'events-19975.jsonl');
 if(['greet','ten'].includes(mode)){
 const server=join(parent,'qa-tools','sse.cjs');child=cp.spawn(process.execPath,[server,root,'19975'],{env,cwd:root,windowsHide:true,stdio:['ignore','pipe','ignore']});
 await new Promise((res,rej)=>{let timer=setTimeout(()=>rej(Error('SSE timeout')),5000);child.once('exit',()=>rej(Error('listener exited')));child.stdout.once('data',x=>{clearTimeout(timer);assert(x.toString().includes('Synthetic-only'));res()})});
 const web=await require(join(parent,'qa-tools','wa-redo.cjs'))({root,d:device,id:code,args:[mode]});
 report.browser=web.browser;report.actions=web.actions;report.screens=web.screens;report.quote=web.quote;report.stop=web.stop;report.webOK=web.ok;report.visible=web.reopened?.slice(-172);report.error=web.error;
 }
 if(mode==='ten')for(let i=0;i<20;i++){let z=(await boot()).messages.filter(v=>v.role==='user'&&/^QA(TEN_|LONG_33|SHORT_33)/.test(v.text));if(z.length===12&&z.every(q=>q.delivery==='answered'))break;await new Promise(r=>setTimeout(r,1300))}
 const x=await boot();report.unfinished=x.messages.filter(v=>v.role==='user'&&v.delivery!=='answered').map(z=>[z.id,z.delivery,z.text.slice(0,25)]);report.previous=x.messages.filter(v=>v.role==='user'&&/^QA(CAP_10|LONG_32|SHORT_32)/.test(v.text)).map(z=>[z.id,z.text.slice(0,15),z.delivery,x.messages.filter(r=>r.role==='bot'&&r.replyToMessageId===z.id).map(m=>m.text.slice(0,50))]);report.summary=[x.messages.length,x.tasks.length,x.botAgentId];
 report.records=x.messages.filter(v=>v.role==='user'&&(mode!=='ten'||/^QA(TEN_|LONG_33|SHORT_33)/.test(v.text))).map(v=>[v.id,v.text.slice(0,26),v.createdAt,v.delivery,v.replyToMessageId,x.messages.filter(z=>z.replyToMessageId===v.id&&z.role==='bot').map(z=>[z.id,z.text.slice(0,54),z.createdAt])]);
 report.events=fs.existsSync(ev)?read(ev).split('\n').map(x=>JSON.parse(x)).filter(x=>mode!=='ten'||/^QA(TEN_|LONG_33|SHORT_33)/.test(x.marker)).map(a=>[a.time,a.marker,a.event,a.active,a.nTools]):[];
 report.ok=report.webOK!==false;
 return report
}finally{if(child)child.kill();await client.close()}
}
