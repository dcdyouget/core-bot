// QA host operations. Does not request or read credentials. Always selects a batch home.
const fs=require('node:fs'),p=require('node:path'),os=require('node:os'),net=require('node:net'),cp=require('node:child_process'),assert=require('node:assert/strict'),crypto=require('node:crypto');
module.exports=async function({root,d:device,id,args}){
const [mode,...params]=args,join=p.join,w=device==='W',port={W:19971,M:19872,A:19973}[device],addr='127.0.0.1:'+port;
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
const dst=join(root,'core-bot'),zip=join(root,'candidate.zip'),bot=join(ph,'core-bot'),sleep=ms=>new Promise(res=>setTimeout(res,ms));
const digest='25c40410e4b8959024696314cc4811022553e718dfe3957fb18ffcc64c9bd2d2',build='CB-261226-E53E-RC2.2-d251c03346c7';
const verify=(name)=>{
 let file=join(dst,name),bad=[],rows=read(file).split(/\r?\n/);
 for(const row of rows){let [,val,rel]=row.match(/^([0-9a-f]{64})  (.*)$/),f=join(dst,rel);assert(f.startsWith(dst+p.sep));if(!fs.existsSync(f)||disk(f)!==val)bad.push(rel)}
 assert(!bad.length,'file mismatch '+bad[0]);return {n:rows.length,sha:disk(file)}
};
let client;
try{
 assert.equal(fs.realpathSync(root),root);assert.equal(read(join(root,'.qa-marker')),'CB-261226-E53E-RC2.2-QA\n'+device);
 assert.equal(read(join(ph,'server-id')),id);
 const cfg=json(join(ph,'config.json'));assert.equal(cfg.daemon.listen,addr);assert.equal(cfg.daemon.relay.enabled,false);
 assert.equal(exec(process.execPath,['-p','require("os").homedir()']).text,home);
 out.id=id;out.zip=disk(zip);assert.equal(out.zip,digest);out.build=build;out.path=dst;
 if(!fs.existsSync(dst)){
  let r=w?exec(join(env.SystemRoot,'System32','tar.exe'),['-xf',zip],root):exec('/usr/bin/unzip',['-q',zip],root);out.unpack=r.rc;assert.equal(r.rc,0,'unzip failed')
 }
 assert.equal(fs.realpathSync(dst),dst);
 for(const k of ['SHA256SUMS.txt','runtime.sha256','tests.sha256','source.sha256','lock.sha256'])out[k]=verify(k);
 assert.equal(out['runtime.sha256'].sha,'4546bc1975daa5975f9dca2577982b62c4c162f41ae50e7a5622560905614a93');assert.equal(out['source.sha256'].sha,'d251c03346c7148ef4849027af640220a952fe4e350e00272932a39718360c7f');assert.equal(json(join(dst,'BUILD.json')).build,build);
 if(mode==='install'){
  const npm=lookup('npm');env.npm_config_cache=join(params[0],'tmp','npm');env.npm_config_audit='false';env.npm_config_fund='false';env.npm_config_fetch_retries='1';
  const ci=exec(npm,['ci','--offline','--omit=dev'],dst,100000);
  out.npm={rc:ci.rc,code:ci.code,added:ci.text.match(/added \d+ packages/)?.[0],err:(ci.err.match(/(?:E[A-Z_]{3,}|[A-Z]{3,}_[A-Z_]+)/g)||[]).slice(0,5)};assert.equal(ci.rc,0,'npm ci failed');
 }
 out.postLock=disk(join(dst,'package-lock.json'));assert.equal(out.postLock,'640fffb6bf9561fdbca7a27cf9ba4153c143fd6af1fbd71d5ec6058a5732e221');
 out.runtimeAfter=verify('runtime.sha256');
 const {DaemonClient}=await import(require('url').pathToFileURL(join(dst,'node_modules/@getpaseo/client/dist/daemon-client.js')).href);
 client=new DaemonClient({url:'ws://'+addr+'/ws',clientId:crypto.randomUUID(),clientType:'cli',capabilities:{projectless_workspaces:true},connectTimeoutMs:7000,reconnect:{enabled:false}});
 await client.connect();const {self,hosts}=await client.listHosts();assert.equal(self.serverId,id);
 const pc=await client.getDaemonStatus();
 const plugins=async()=> (await client.listPlugins()).filter(x=>x.id==='core-bot');
 let before=await plugins();
 out.before={core:before.length,private:fs.existsSync(bot)?fs.readdirSync(bot).length:0,peers:hosts.length};
 assert(!hosts.length);assert(!before.length||before.length===1&&fs.realpathSync(before[0].path)===dst);
 if(!before.length){assert.equal(out.before.private,0);await client.installDirectoryPlugin(dst)}
 assert(Object.keys(cfg.plugins||{}).every(x=>x==='core-bot'));assert((await plugins()).length===1);
 if(!cfg.pluginsEnabled){
    const pc1=lookup('paseo');const q=exec(pc1,['--home',ph,'daemon','config','set','pluginsEnabled','true']);
    assert.equal(q.rc,0);assert.equal(json(join(ph,'config.json')).pluginsEnabled,true);
    const v=exec(pc1,['--home',ph,'reload','--json']);
    out.catalog={rc:v.rc,applied:v.text.includes('pluginsEnabled')};await sleep(1000)
 }
 if((await plugins())[0]?.status==='disabled'){await client.enablePlugin('core-bot');out.enabled=true}
 await sleep(3000);let ls=await plugins();assert.equal(ls.length,1);let v=ls[0];
 out.actual={path:fs.realpathSync(v.path),status:v.status,host:pc.version,startedAt:pc.startedAt,serverId:id,workerPid:pc.workerPid,matched:fs.realpathSync(v.path)===dst};
 const logs=await client.getPluginLogs('core-bot');out.logCount=logs.length;out.logErrors=logs.filter?.(x=>x.level==='error').length;
 assert.equal(out.actual.path,dst);assert.equal(v.status,'running','not running');
 let snap=await client.invokePluginRpc('core-bot','core-bot.bootstrap',{ensureBot:false});
 out.snapshot=Object.fromEntries(Object.entries(snap).map(([k,v])=>[k,Array.isArray(v)?v.length:typeof v]));
 out.local=snap.selfServerId;out.initialModel=snap.botProvider;out.available=snap.availableProviders?.map(x=>x.id??x).filter(x=>typeof x==='string'&&x.startsWith('codex/')).slice(0,8);
 out.rootExists=fs.existsSync(bot);out.privateData=fs.existsSync(join(bot,'data'));out.fields=fs.existsSync(bot)?fs.readdirSync(bot).filter(x=>!x.includes('.')):[];
 assert(out.rootExists,'private root not confirmed');
 out.ok=true;out.summary=v.status+' '+id;
}catch(e){out.ok=false;out.error=(e.code||'')+' '+String(e.message).replace(/(bearer|https?:|token|authorization|credential).*/ig,'[removed]').slice(0,145);out.line=e.stack?.match(/\.cjs:\d+/)?.[0]}
finally{if(client)await client.close()}return out}
