// Interactive login is for the approved test account holder only. Never capture its screen.
const fs=require('node:fs'),p=require('node:path'),os=require('node:os'),cp=require('node:child_process'),assert=require('node:assert/strict');
const root=p.dirname(__dirname),home=p.join(root,'test-home'),ch=p.join(home,'.codex'),ph=p.join(home,'.paseo'),tmp=p.join(root,'tmp'),cwd=p.join(root,'neutral');
for(const f of [__dirname,root,home,ch,ph,tmp,cwd,p.join(ch,'config.toml'),p.join(root,'.qa-marker')])assert.equal(fs.realpathSync(f),f);
const [batch,device]=fs.readFileSync(p.join(root,'.qa-marker'),'utf8').trim().split(/\r?\n/);
const w=device==='W';
assert(batch==='CB-261226-E53E-RC2-QA'&&['W','M','A'].includes(device)&&p.basename(root).startsWith(batch+'-'+device+'.'));
assert.equal(process.platform,w?'win32':'darwin');
assert.equal(fs.readFileSync(p.join(ch,'config.toml'),'utf8').trim(),'cli_auth_credentials_store = "file"');
const action=process.argv[2]||'login';
assert(['status','login','device-login'].includes(action));
const exe=JSON.parse(fs.readFileSync(p.join(__dirname,'cli.json'),'utf8'));
assert.equal(exe.device,device);assert(p.isAbsolute(exe.codex)&&p.basename(exe.codex).toLowerCase()===(w?'codex.exe':'codex'));
const env={HOME:home,USERPROFILE:home,PASEO_HOME:ph,CODEX_HOME:ch,XDG_CACHE_HOME:p.join(home,'.cache'),XDG_CONFIG_HOME:p.join(home,'.config'),XDG_DATA_HOME:p.join(home,'.local/share'),TMP:tmp,TEMP:tmp,TMPDIR:tmp,LANG:'en_US.UTF-8',PATH:[p.dirname(exe.codex),p.dirname(process.execPath),...(w?[p.join(process.env.SystemRoot,'System32'),process.env.SystemRoot]:['/opt/homebrew/bin','/usr/local/bin','/usr/bin','/bin','/usr/sbin','/sbin'])].join(p.delimiter)};
if(w){
 for(const k of ['SystemRoot','SystemDrive','ComSpec','WINDIR','PATHEXT','OS','ProgramFiles','ProgramFiles(x86)'])if(process.env[k])env[k]=process.env[k];
 Object.assign(env,{APPDATA:p.join(home,'AppData','Roaming'),LOCALAPPDATA:p.join(home,'AppData','Local'),HOMEDRIVE:home.slice(0,2),HOMEPATH:home.slice(2)});
}
assert.equal(cp.execFileSync(process.execPath,['-p','require("os").homedir()'],{cwd,env,encoding:'utf8'}).trim(),home);
if(action!=='status'){
  assert(process.stdin.isTTY&&process.stdout.isTTY&&process.stderr.isTTY,'Only the account holder may sign in in an interactive test terminal');
  console.error('TEST IDENTITY ONLY. Use a test browser profile. Do not share codes, record, or copy credentials.');
  const r=cp.spawnSync(exe.codex,action==='login'?['login']:['login','--device-auth'],{env,cwd,stdio:'inherit'});
  if(r.status!==0)process.exit(r.status??2);
}
const z=cp.spawnSync(exe.codex,['login','status'],{env,cwd,encoding:'utf8',timeout:15000});
const state=z.status===0?'logged_in':/not logged in/i.test(z.stdout+' '+z.stderr)?'not_logged_in':'unknown';
console.log(JSON.stringify({device,state,exit:z.status,homeVerified:true,authEnvironmentInherited:false}));process.exitCode=z.status??2;
