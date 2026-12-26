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

assert.equal(read(join(root,'.qa-marker')),'CB-261226-E53E-RC2.2-QA\n'+device);
assert.equal(read(join(ph,'server-id')),id);
const zip=join(root,'candidate.zip');assert.equal(disk(zip),'25c40410e4b8959024696314cc4811022553e718dfe3957fb18ffcc64c9bd2d2');
const bucket=join(root,'offline-'+mode);assert(/^(copy|sim|extra|copy2|sim2|macsim)$/.test(mode));fs.mkdirSync(bucket,{mode:0o700});
let z=w?exec(join(env.SystemRoot,'System32','tar.exe'),['-xf',zip],bucket):exec('/usr/bin/unzip',['-q',zip],bucket);assert.equal(z.rc,0);
const base=join(bucket,'core-bot'),blank=join(bucket,'blank'),temp=join(bucket,'temp');fs.mkdirSync(blank);fs.mkdirSync(temp);
Object.assign(env,{HOME:blank,USERPROFILE:blank,CODEX_HOME:join(blank,'.codex'),PASEO_HOME:join(blank,'.paseo'),TMPDIR:temp,TMP:temp,TEMP:temp,XDG_CACHE_HOME:join(blank,'.cache'),XDG_CONFIG_HOME:join(blank,'.config'),XDG_DATA_HOME:join(blank,'.local/share')});
if(w)Object.assign(env,{APPDATA:join(blank,'AppData','Roaming'),LOCALAPPDATA:join(blank,'AppData','Local'),HOMEPATH:blank.slice(2)});
let deps=join(root,'core-bot','node_modules');assert.equal(fs.realpathSync(deps),deps);
const prev={"W": "C:\\Users\\13763\\AppData\\Local\\Temp\\CB-261226-E53E-RC2-QA-W.5Mo1Fz", "A": "/private/tmp/CB-261226-E53E-RC2-QA-A.JHM3xR"}[device];assert.equal(read(join(prev,'.qa-marker')),'CB-261226-E53E-RC2-QA\n'+device);env.npm_config_cache=join(prev,'tmp','npm');env.npm_config_audit='false';env.npm_config_fund='false';env.npm_config_fetch_retries='1';
const ci=exec(lookup('npm'),['ci','--offline'],base,110000);if(ci.rc!==0)return {ok:false,error:'npm ci failed '+ci.code,rc:ci.rc};
function hashes(){let lines=read(join(base,'SHA256SUMS.txt')).split(/\r?\n/);for(let l of lines){let [,val,rel]=l.match(/^([0-9a-f]{64})  (.*)$/);assert.equal(disk(join(base,rel)),val)}return lines.length}
const res={ok:true,mode,device,at:out.at,platform:out.platform,release:out.release,node:out.node,verified:hashes(),zip:disk(zip),tests:[]};
for(let file of params){
 assert(/^[a-z0-9-]+$/.test(file));let f='tests/'+file+'.test.mjs',at=new Date().toISOString();
 let x=exec(process.execPath,['--experimental-strip-types','--test','--test-reporter=tap',f],base,55000);
 const data=x.text.replaceAll(root,'<QA>'),report=join(bucket,file+'.tap');fs.writeFileSync(report,data,{mode:0o600,flag:'wx'});
 let log={file,at,rc:x.rc,sha:disk(report),err:x.code};
 for(let k of ['tests','pass','fail','skipped','cancelled','todo'])log[k]=Number(data.match(new RegExp('# '+k+' (\\d+)'))?.[1]??-1);
 log.first=data.split(/\r?\n/).filter(x=>/^(not ok|# Error|  error:)/.test(x)).slice(0,3).map(x=>x.slice(0,84));
 if(x.rc||log.pass<=0||log.pass!==log.tests)res.ok=false;res.tests.push(log)
}
res.verifiedAfter=hashes();res.end=new Date().toISOString();return res
}
