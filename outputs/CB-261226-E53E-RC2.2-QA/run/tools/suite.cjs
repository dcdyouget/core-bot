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
const main=async()=>{
if(mode==='diag'||mode==='reload')return api(async(c,rpc)=>{
 const shape=async()=>{
 const v=await plugin(c),l=await c.getPluginLogs('core-bot');
 return {status:v.status,path:v.path,enabled:v.enabled,fault:trim(v.error||v.lastError),fields:Object.keys(v),log:l.filter(v=>v.level==='error'||v.level==='warn').slice(-4).map(v=>trim(v.message||v.text)),logFields:l[0]?Object.keys(l[0]):[]}};
 const a=await shape();if(mode==='reload'){await c.reloadPlugin('core-bot');await sleep(2500)}
 const b=await shape();let result={a,b,id,private:fs.existsSync(bot),data:fs.existsSync(join(bot,'data'))};
 if(b.status==='running'){let s=await rpc('bootstrap',{ensureBot:false});result.initial={host:s.selfServerId,messages:s.messages.length,tasks:s.tasks.length,model:s.botProvider,projects:s.projects.length,agent:s.botAgentId}}
 return {ok:b.status==='running',...result,summary:b.status+' '+b.fault}
});
if(mode==='probe'){
 let bare=fs.mkdtempSync(join(root,'qa-probe-'));let fresh=join(bare,'.codex');fs.mkdirSync(fresh);
 Object.assign(env,{HOME:bare,USERPROFILE:bare,CODEX_HOME:fresh,XDG_DATA_HOME:bare,XDG_CACHE_HOME:bare,XDG_CONFIG_HOME:bare,PASEO_HOME:join(bare,'.paseo'),APPDATA:bare,LOCALAPPDATA:bare,TMP:bare,TEMP:bare,TMPDIR:bare,NO_COLOR:'1'});
 const cli=lookup('codex'),version=exec(cli,['--version'],bare).text.match(/\d+\.\d+\.\d+/)?.[0];assert(cli&&version);
 const run=exec(process.execPath,['--experimental-strip-types','scripts/rc2-cli-probe.mjs'],dst,58000);
 const mock=exec(process.execPath,['--experimental-strip-types','--test','tests/rc2-cli.test.mjs'],dst,46000);
 let real=run.rc===0&&run.text.includes('PASS extra')&&run.text.includes('PASS real local CLI');
 return {ok:real&&mock.rc===0,version,build,loopback:{stage:real?'合成响应完成':run.text.includes('Loopback model')?'响应处理':'受限握手',reject:real?'':run.err.includes('握手超时')?'握手超时':run.err.includes('隔离')?'隔离或配置拒绝':run.err.includes('ERR_MODULE_NOT_FOUND')?'依赖不完整':'异常退出'},mock:{stage:mock.rc===0?'模拟完成':'模拟执行',reject:mock.rc===0?'':'异常退出'}};
}
throw Error('no action')
};
try{return await main()}catch(e){return {ok:false,error:trim(e.message),line:e.stack?.match(/\.cjs:\d+/)?.[0]}}
}
