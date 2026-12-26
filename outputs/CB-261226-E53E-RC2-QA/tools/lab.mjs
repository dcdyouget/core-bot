// Portable launcher. Run only in the explicitly approved QA terminal for this device.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {randomBytes,createHash} from 'node:crypto';
import assert from 'node:assert/strict';
const [device,action,provided]=process.argv.slice(2), win=process.platform==='win32', name='CB-261226-E53E-RC2-QA';
assert(['W','M','A'].includes(device)&&process.platform===(device==='W'?'win32':'darwin'),'Wrong OS or device');
assert(['init','status','login','device-login','fixtures'].includes(action),'Allowed actions: init status login device-login fixtures');
const here=path.dirname(fileURLToPath(import.meta.url)), folder=path.resolve(here,'..','prep');
const prefix=name+'-'+device+'.', base=fs.realpathSync(win?os.tmpdir():'/private/tmp'), marker=name+'\n'+device+'\n';
const join=path.join;
const create=(f,data)=>fs.writeFileSync(f,data,{flag:'wx',mode:0o600});
const mkdir=x=>fs.mkdirSync(x,{mode:0o700,recursive:true});
const root=action==='init'?fs.mkdtempSync(join(base,prefix)):provided||fs.readFileSync(join(folder,device+'.root'),'utf8').trim();
assert(path.isAbsolute(root)&&fs.realpathSync(root)===root&&path.dirname(root)===base&&path.basename(root).startsWith(prefix),'Not a QA directory');
const stat=fs.lstatSync(root);
assert(stat.isDirectory()&&(win||(stat.uid===process.getuid()&&(stat.mode&0o077)===0)),'Non-private root');
const home=join(root,'test-home'),ph=join(home,'.paseo'),ch=join(home,'.codex'),tmp=join(root,'tmp'),cwd=join(root,'neutral'),projects=join(root,'projects'),port={W:17871,M:17872,A:17873}[device];
const dirs=[home,ch,ph,cwd,projects,tmp];
if(action==='init'){
  create(join(root,'.qa-marker'),marker);
  dirs.forEach(mkdir);
  create(join(ch,'config.toml'),'cli_auth_credentials_store = "file"\n');
  create(join(ph,'config.json'),JSON.stringify({version:1,daemon:{listen:'127.0.0.1:'+port,relay:{enabled:false}}},null,2));
}
assert(fs.readFileSync(join(root,'.qa-marker'),'utf8')===marker);
for(const x of [...dirs,join(ch,'config.toml'),join(ph,'config.json'),join(root,'.qa-marker')])assert.equal(fs.realpathSync(x),x);
assert.equal(fs.readFileSync(join(ch,'config.toml'),'utf8').trim(),'cli_auth_credentials_store = "file"');
const cfg=JSON.parse(fs.readFileSync(join(ph,'config.json'),'utf8')).daemon;
assert.equal(cfg.listen,'127.0.0.1:'+port);assert.equal(cfg.relay.enabled,false);
const env={HOME:home,USERPROFILE:home,PASEO_HOME:ph,CODEX_HOME:ch,XDG_DATA_HOME:join(home,'.local','share'),XDG_CONFIG_HOME:join(home,'.config'),XDG_CACHE_HOME:join(home,'.cache'),TMP:tmp,TEMP:tmp,TMPDIR:tmp,CORE_BOT_LOCAL_PORT:String(port),LANG:'en_US.UTF-8',PATH:win?process.env.PATH:[path.dirname(process.execPath),'/opt/homebrew/bin','/usr/local/bin','/usr/bin','/bin','/usr/sbin','/sbin'].join(':')};
if(win){
  for(const k of ['SystemRoot','SystemDrive','ComSpec','WINDIR','PATHEXT','OS','ProgramFiles','ProgramFiles(x86)']) if(process.env[k]) env[k]=process.env[k];
  env.APPDATA=join(home,'AppData','Roaming');env.LOCALAPPDATA=join(home,'AppData','Local');
}
const probe=spawnSync(process.execPath,['-p','require("node:os").homedir()'],{env,cwd,encoding:'utf8'});
assert.equal(probe.stdout.trim(),home);
const run=(args,interactive=false)=>{
  const opts={cwd,env,encoding:'utf8',...(interactive?{stdio:'inherit'}:{timeout:15000})};
  let res=spawnSync(win?'codex.exe':'codex',args,opts);
  if(win&&res.error?.code==='ENOENT')res=spawnSync(join(env.SystemRoot,'System32','cmd.exe'),['/d','/c','codex.cmd',...args],opts);
  return res;
};
const out={at:new Date().toISOString(),device,root,home,ph,ch,port,store:'file',action,os:process.platform,authEnvInherited:false,registeredProjects:false};
if(action==='login'||action==='device-login'){
  assert(process.stdin.isTTY&&process.stdout.isTTY&&process.stderr.isTTY,'No login in recordings or automation');
  console.error('Use an approved TEST account and private test browser profile. No screenshots or code forwarding.');
  const l=run(action==='login'?['login']:['login','--device-auth'],true);
  if(l.status!==0)process.exit(l.status??2);
}
if(['login','device-login','status'].includes(action)){
  const r=run(['login','status']);
  const msg=String(r.stdout)+' '+String(r.stderr);
  out.login={exitCode:r.status,state:r.status===0?'logged_in':/not logged in/i.test(msg)?'not_logged_in':'unknown'};
  if(r.status!==0)process.exitCode=r.status??2;
}
if(action==='fixtures'){
  assert(device!=='A'||process.argv[5]==='AFTER_EMPTY_PROJECT_CHECK','A must remain empty until G08 and S08');
  out.unregistered=[];
  for(const code of ['shop','blue','green','four']){
    const p=join(projects,'qa-'+code);
    fs.mkdirSync(p,{mode:0o700});
    const challenge=({W:'WIN',M:'MINI',A:'AIR'})[device]+'-'+code+'-'+randomBytes(12).toString('hex');
    create(join(p,'QA_HOST.txt'),challenge+'\n');
    create(join(p,'.fixture.json'),JSON.stringify({root,device,project:path.basename(p),name}));
    create(join(p,'qa-hold.mjs'),fs.readFileSync(join(here,'qa-hold.mjs')));
    create(join(p,'QA_SENTINEL.txt'),randomBytes(32).toString('hex')+'\n');
    fs.mkdirSync(join(p,'.qa-events'),{mode:0o700});
    out.unregistered.push({project:path.basename(p),hostSha256:createHash('sha256').update(challenge).digest('hex'),sentinelSha256:createHash('sha256').update(fs.readFileSync(join(p,'QA_SENTINEL.txt'))).digest('hex')});
  }
}
console.log(JSON.stringify(out,null,2));
