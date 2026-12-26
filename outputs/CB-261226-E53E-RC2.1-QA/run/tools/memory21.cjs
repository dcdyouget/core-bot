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

assert.equal(read(join(root,'.qa-marker')),'CB-261226-E53E-RC2.1-QA\n'+device);
assert.equal(read(join(ph,'server-id')),id);
const zip=join(root,'candidate.zip');assert.equal(disk(zip),'a2b647da3731e81f51ca7212d5e91aa536a5ac3e7d4db1aa06cc8b1ac2f824cf');

const bucket=join(root,device==='M'?'offline-sim2':'offline-extra'),base=join(bucket,'core-bot');
const work=join(bucket,mode);assert(/^mem21[a-z]?$/.test(mode));fs.mkdirSync(work,{mode:0o700});assert.equal(fs.realpathSync(work),work);
Object.assign(env,{HOME:work,USERPROFILE:work,CODEX_HOME:join(work,'.codex'),PASEO_HOME:join(work,'.paseo'),TMPDIR:work,TMP:work,TEMP:work,XDG_CACHE_HOME:join(work,'.cache'),XDG_CONFIG_HOME:join(work,'.config')});
const script="import {registerHooks} from 'node:module';import fs from 'node:fs';import {resolve} from 'node:path';import {pathToFileURL} from 'node:url';\nregisterHooks({resolve(id,c,next){return next(/^\\.\\.?\\//.test(id)&&!/\\.[a-z]+$/.test(id)&&c.parentURL?.endsWith('.ts')?id+'.ts':id,c)}});\nconst [dir,host,own,pr]=process.argv.slice(2);\nconst from=f=>import(pathToFileURL(resolve('core-bot/server/'+f+'.ts')).href);\nconst {MemoryJournal}=await from('memory-journal'),{createMemoryTools}=await from('memory-tools');\nconst mem = new MemoryJournal(resolve(dir,'journal'),own);await mem.refresh();\nconst tools=createMemoryTools({memory:mem,getProjection:()=>({tasks:[],decisions:[],...mem.visible()})},{getSelf:()=>({serverId:own,label:host}),getProjects:()=>[{serverId:own,projectId:pr,projectName:'qa-shop'}],getHosts:()=>[]});\nconst results=[];const run=async(name,input={})=>{let tool=tools.find(t=>t.name==='corebot_'+name),r=await tool.execute(tool.input.parse(input),{});if(r.isError)throw Error(r.text);return JSON.parse(r.text)};\nasync function test(k,f){try{const [actual,expected]=await f();results.push({k,actual,expected,pass:JSON.stringify(actual)===JSON.stringify(expected)})}catch(e){results.push({k,reason:String(e.message).slice(0,97),pass:false})}}\nconst target={targetServerId:own,projectId:pr,scope:'project'},qry=async args=>(await run('search_memory',args)).entries;\nconst note={...target,topic:'验收摘要'+host,summary:'QAFLY937 航班时刻功能的单元测试已完成'};\nawait test('digest-replay',async()=>{let a=await run('save_digest',note),b=await run('save_digest',note);return [[!!a.ok,a.entry?.id===b.entry?.id,(await qry({kind:'result'})).length],[true,true,1]]});\nawait test('note',async()=>[(await run('save_memory',{...target,topic:'编辑环境',content:'主要使用 Zed 编辑器'})).ok,true]);\nfor(let kind of ['memory','result'])await test(kind,async()=>[(await qry({kind})).map(x=>x.kind),[kind]]);\nfor(let [query,kind] of [['testing','result'],['QAFLY937','result'],['editors','memory'],['zzmissing98765','']])await test(query,async()=>[(await qry({query}))[0]?.kind||'',kind]);\nasync function rejected(name,input){try{await run(name,input);return [false,true]}catch{return [true,true]}}\nawait test('161',()=>rejected('save_digest',{...note,summary:'测'.repeat(161)}));await test('unchanged',async()=>[(await qry({kind:'result'})).length,1]);\nconst times=['2026-10-31T23:59:59.999Z','2026-11-01T00:00:00.000Z','2026-11-30T23:59:59.999Z','2026-12-01T00:00:00.000Z'];\nawait mem.import({version:3,records:Array.from({length:60},(_,i)=>({id:'sample-'+i,revision:'qa-rev-'+i,originServerId:'qa-source',updatedAt:times[i]||'2026-08-02T00:00:00.000Z',removed:false,...target,kind:i%2?'memory':'result',content:'shipping release '+i}))});\nfor(let [k,q,want] of [['UTC',{since:'2026-11-01',until:'2026-11-30'},2],['month',{query:'2026年11月 shipping'},2],['offset',{since:'2026-11-01T08:00:00+08:00',until:'2026-11-01T08:00:00+08:00'},1],['other',{targetServerId:'srv_QA_other'},0],['limit-1',{limit:1},1],['limit-50',{limit:50},50],['default',{},12]])await test(k,async()=>[(await qry({...target,...q})).length,want]);\nfor(let limit of [0,51])await test('limit-'+limit,()=>rejected('search_memory',{limit}));\nconsole.log(JSON.stringify({results,count:results.length,fails:results.filter(x=>!x.pass).map(x=>x.k)}));\n";
function hashes(){let lines=read(join(base,'SHA256SUMS.txt')).split(/\r?\n/);for(let l of lines){let [,val,rel]=l.match(/^([0-9a-f]{64})  (.*)$/);assert.equal(disk(join(base,rel)),val)}return lines.length}
const res={ok:true,mode,device,at:out.at,platform:out.platform,release:out.release,node:out.node,verified:hashes(),zip:disk(zip),tests:[]};

let f=join(work,'check.mjs');fs.writeFileSync(f,script,{flag:'wx',mode:0o600});
let x=exec(process.execPath,['--experimental-strip-types',f,work,device,id,'qa-shop-'+device],bucket,21000);
res.rc=x.rc;res.payload=x.rc?x.err.replaceAll(root,'<QA>').slice(-345):JSON.parse(x.text);res.verifiedAfter=hashes();res.ok=!x.rc&&!res.payload.fails.length;return res
}