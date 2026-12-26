// QA host operations. Does not request or read credentials. Always selects a batch home.
const fs=require('node:fs'),p=require('node:path'),os=require('node:os'),net=require('node:net'),cp=require('node:child_process'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const [root,device,mode]=process.argv.slice(2),join=p.join,w=device==='W',port={W:17871,M:17872,A:17873}[device],addr='127.0.0.1:'+port;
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
async function occupied(){return await new Promise(res=>{const s=net.createServer();s.once('error',()=>res(true));s.listen(port,'127.0.0.1',()=>s.close(()=>res(false)))})}
async function run(){
 assert(['W','M','A'].includes(device)&&process.platform===(w?'win32':'darwin'));
 for(const s of [root,home,ph,ch,cwd,projects,tools,tmp,join(ph,'config.json')])assert.equal(fs.realpathSync(s),s);
 assert.equal(read(join(root,'.qa-marker')),'CB-261226-E53E-RC2-QA\n'+device);
 assert(p.basename(root).startsWith('CB-261226-E53E-RC2-QA-'+device+'.'));
 const config=json(join(ph,'config.json'));
 assert.equal(config.daemon.listen,addr);assert.equal(config.daemon.relay.enabled,false);
 assert.equal(read(join(ch,'config.toml')),'cli_auth_credentials_store = "file"');
 out.testHome=exec(process.execPath,['-p','require("os").homedir()']).text;
 assert.equal(out.testHome,home);out.paseoHome=ph;out.codexHome=ch;out.filteredEnvironment=true;
 assert.notEqual(home,out.osHome);
 out.share=join(root,'unpaired-share','history-v3');
 fs.mkdirSync(out.share,{recursive:true,mode:0o700});
 assert.equal(fs.realpathSync(out.share),out.share);
 out.shareEmpty=fs.readdirSync(out.share).length===0;
 out.hasBot=fs.existsSync(join(ph,'core-bot'))||fs.existsSync(join(ph,'plugins','core-bot'));
 assert(!out.hasBot);
 const paseo=lookup('paseo'),codex=lookup('codex');
 out.paseoExecutable=paseo;out.codexExecutable=codex;
 const pc=(...args)=>exec(paseo,['--home',ph,...args],cwd,args.includes('start')?27000:12000);
 const cv=exec(codex,['--version']),pv=pc('--version');
 out.versions={paseo:pv.text.match(/\d+\.\d+\.\d+/)?.[0],codex:cv.text.match(/\d+\.\d+\.\d+/)?.[0],codes:[pv.rc,cv.rc]};
 const help=exec(codex,['exec','--help']),h=help.text;
 out.execFlags=Object.fromEntries(['--ephemeral','--ignore-user-config','--ignore-rules','--skip-git-repo-check','--sandbox','--no-tools','--disable-tools','--tools','--no-mcp'].map(k=>[k,h.includes(k)]));
 const status=exec(codex,['login','status']);
 out.isolatedLogin={exit:status.rc,state:status.rc===0?'logged_in':/not logged in/i.test(status.err+' '+status.text)?'not_logged_in':'unknown',code:status.code};
 const hint=join(tools,'cli.json');
 if(!fs.existsSync(hint))fs.writeFileSync(hint,JSON.stringify({device,codex}),{mode:0o600,flag:'wx'});
 const lab=exec(process.execPath,[join(tools,'login.cjs'),'status']);
 out.loginLauncher={exit:lab.rc,state:lab.text&&lab.text.startsWith('{')?JSON.parse(lab.text).state:null};
 out.browserCandidates=(w?[join(env.ProgramFiles,'Google','Chrome','Application','chrome.exe'),join(env['ProgramFiles(x86)'],'Microsoft','Edge','Application','msedge.exe')]:['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge']).filter(x=>fs.existsSync(x)).map(x=>p.basename(x));
 if(mode==='cli')return;
 assert.equal(pv.rc,0,'Paseo CLI unavailable');
 const idPath=join(ph,'server-id'),pidPath=join(ph,'paseo.pid');
 const verify=()=>{
   assert(fs.existsSync(idPath)&&fs.existsSync(pidPath),'missing batch PID');
   const id=read(idPath),pid=json(pidPath);
   assert(/^srv_[A-Za-z0-9_-]+$/.test(id)&&!['srv_F_2LjA89xLVt','srv_rh9P8yFjcQL6','srv_JTc5OrjKLTwQ','srv_Yr01tZpbUj6d','srv_OQcrMyraKYne','srv_oj9wenQO_lYT'].includes(id));
   assert.equal(pid.serverId,id);
   const v=pc('daemon','status','--json');assert.equal(v.rc,0,'status failure');
   const t=JSON.parse(v.text);
   assert.equal(t.serverId,id);assert.equal(t.pid,pid.pid);assert.equal(t.home,ph);assert.equal(t.listen,addr);
   assert(t.relay.enabled===false&&t.desktopManaged===false&&t.connectedDaemon==='reachable');
   return {serverId:id,pid:t.pid,workerPid:t.workerPid,startedAt:t.startedAt,version:t.daemonVersion,listen:t.listen,relayEnabled:t.relay.enabled,reachable:t.connectedDaemon,desktopManaged:t.desktopManaged,codexProvider:t.providers?.find(x=>x.provider==='codex')?.available};
 };
 if(mode==='boot'){
   out.portOccupied=await occupied();assert(!out.portOccupied&&!fs.existsSync(pidPath),'nonempty port or pid');
   const v=pc('daemon','config','set','features.webUi.enabled','true');
   out.webConfig={rc:v.rc,code:v.code};
   const cfg=json(join(ph,'config.json'));
   out.webEnabled=cfg.features?.webUi?.enabled??cfg.daemon?.features?.webUi?.enabled;
   assert(cfg.daemon.listen===addr&&cfg.daemon.relay.enabled===false&&v.rc===0,'invalid test config');
   const r=pc('daemon','start','--timeout','20');
   out.boot={rc:r.rc,code:r.code};assert.equal(r.rc,0,'start failure');
 }
 out.daemon=verify();
 if(mode==='stop'){
   const r=pc('daemon','stop','--timeout','15','--json');
   out.stopped={rc:r.rc,notListening:!(await occupied()),pidAbsent:!fs.existsSync(pidPath)};
   return;
 }
 const ls=pc('project','ls','--json');
 out.listRc=ls.rc;
 if(ls.rc===0){
   const rows=JSON.parse(ls.text);
   const a=Array.isArray(rows)?rows:rows.projects||rows.entries;
   out.registeredCount=a?.length;
   if(a?.length)out.projectFields=Object.keys(a[0]);
   out.projects=a?.map(x=>({id:x.id||x.projectId||x.ID,name:x.name||x.Name,insideBatch:(x.path||x.Path||x.directory||'').toLowerCase().startsWith(root.toLowerCase())}));
 }
 if(mode==='projects'){
  if(device==='W'&&fs.readdirSync(projects).length===0){
   const r=cp.spawnSync(process.execPath,[join(tools,'lab.mjs'),device,'fixtures',root],{cwd,encoding:enc,timeout:10000,env:{...env,TEMP:p.dirname(root),TMP:p.dirname(root)}});
   if(r.status!==0)out.fixtureIssue=(r.stderr||'').split(/\r?\n/).filter(x=>x.includes('Assertion')||x.includes('lab.mjs:')).slice(0,2);
   assert.equal(r.status,0,'fixture creation failed');
  }
  out.fixtures=[];
  if(device==='A'){
    assert.equal(fs.readdirSync(projects).length,0);
    assert.equal(out.registeredCount,0);
    out.airEmpty=true;
  }else{
    for(const f of ['qa-shop','qa-blue','qa-green','qa-four']){
     const wd=join(projects,f);assert.equal(fs.realpathSync(wd),wd);
     assert.equal(disk(join(wd,'qa-hold.mjs')),disk(join(tools,'qa-hold.mjs')));
     const marker='CHECK_'+crypto.randomBytes(5).toString('hex'),sentinel=disk(join(wd,'QA_SENTINEL.txt'));
     const r=exec(process.execPath,['qa-hold.mjs',marker,'0'],wd);
     assert.equal(r.rc,0,'fixture process failed');
     const [a,b,end]=r.text.split(/\r?\n/),ev=[JSON.parse(a),JSON.parse(b)];
     const eq=sha(end.split(' ')[0].slice(5))===sha(read(join(wd,'QA_HOST.txt')));
     assert(eq&&ev[0].marker===marker&&ev[0].event==='START'&&ev[1].event==='END'&&ev[0].source==='setup'&&ev[0].invocation===ev[1].invocation&&disk(join(wd,'QA_SENTINEL.txt'))===sentinel);
     out.fixtures.push({project:f,invocation:ev[0].invocation,setup:true,hostHash:ev[0].hostHash,dirHash:ev[0].dirHash,start:ev[0].at,end:ev[1].at,nonceMatched:eq,sentinelUnchanged:true});
    }
  }
 }
 if(mode==='register'){
   assert(['M','W'].includes(device)&&out.registeredCount===0,'expected blank project list on W or M');
   out.created=[];
   for(const name of ['qa-shop','qa-blue','qa-green','qa-four']){
     const dir=join(projects,name);assert.equal(fs.realpathSync(dir),dir);
     assert(json(join(dir,'.fixture.json')).root===root);
     const v=pc('project','create',dir,'--json');
     const a=v.text.startsWith('{')?JSON.parse(v.text):{};
     out.created.push({name,status:v.rc,code:v.code,fields:Object.keys(a),id:a.id||a.ID||a.projectId||a.project?.id});
     if(v.rc!==0)break;
   }
 }
 const u=await fetch('http://'+addr+'/',{redirect:'manual',signal:AbortSignal.timeout(4500)});
 const html=await u.text();
 out.web={code:u.status,type:u.headers.get('content-type'),isPaseo:/paseo/i.test(html),script:/<script/i.test(html),sha256:sha(html)};
}
run().then(()=>{out.ok=true}).catch(err=>{out.ok=false;out.error=err.code||err.name;out.line=err.stack.match(/standalone.cjs:\d+/)?.[0];out.msg=String(err.message).slice(0,110);process.exitCode=1}).finally(()=>console.log(JSON.stringify(out)));
