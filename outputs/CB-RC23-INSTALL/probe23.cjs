const fs=require('fs'),p=require('path'),cp=require('child_process'),home=require('os').homedir(),[id,key]=process.argv.slice(1)
const w=process.platform==='win32',o={node:process.version,arch:process.arch,strip:process.features.typescript||false}
const run=(file,args)=>cp.execFileSync(file,args,{stdio:'pipe',encoding:'utf8',timeout:4500})
try{
const root=p.join(home,'.paseo')
if(fs.readFileSync(p.join(root,'server-id'),'utf8').trim()!==id)throw Error()
o.identity=true
const dirs=process.env.PATH.split(p.delimiter).map(d=>d.replace(/^"|"$/g,'')).filter(d=>p.isAbsolute(d))
const pkg='codex-win32-'+process.arch
const native='vendor/'+(process.arch==='arm64'?'aarch64':'x86_64')+'-pc-windows-msvc/codex/codex.exe'
const candidates=w?['codex.exe',...['node_modules/@openai/codex/','node_modules/@openai/codex/node_modules/@openai/'+pkg+'/','node_modules/@openai/'+pkg+'/'].map(x=>x+native)]:['codex']
for(const dir of dirs){
const hit=candidates.find(x=>fs.existsSync(p.join(dir,x)))
if(!hit)continue
o.layout=hit
o.sameAsNode=dir===p.dirname(process.execPath)
o.shimHere=fs.existsSync(p.join(dir,'codex.cmd'))
o.binRoot=dir===p.join(home,'AppData/Roaming/npm')?'%APPDATA%/npm':o.sameAsNode?'node-dir':'PATH#'+dirs.indexOf(dir)
try{o.version=run(p.join(dir,hit),['--version']).match(/codex(?:-cli)? [0-9.]+/i)?.[0]||'unknown'}catch{o.version='failed'}
break
}
o.npm=dirs.some(d=>fs.existsSync(p.join(d,w?'npm.cmd':'npm')))
o.parent=fs.realpathSync(p.join(home,'PaseoPlugins'))===p.join(home,'PaseoPlugins')
if(w){
const ps=p.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe')
o.acl=run(ps,['-NoProfile','-NonInteractive','-Command',`$ErrorActionPreference='Stop';$me=[Security.Principal.WindowsIdentity]::GetCurrent().User;$acl=Get-Acl -LiteralPath (Join-Path $env:USERPROFILE PaseoPlugins);$r=[Security.AccessControl.FileSystemAccessRule]::new($me,'FullControl','ContainerInherit,ObjectInherit','None','Allow');$acl.SetAccessRuleProtection($true,$false);$acl.SetAccessRule($r);[bool]($acl.AreAccessRulesProtected -and $r)`]).trim()==='True'
}
const cfg=p.join(root,'plugin-settings/core-bot/core-bot.json')
let data=fs.existsSync(cfg)?JSON.parse(fs.readFileSync(cfg)).values.dataDir:''
if(!data||data==='~/.paseo/core-bot/data')data=p.join(root,'core-bot/data')
if(!p.isAbsolute(data))throw Error()
const tasks=new Map(),pending=new Set()
for(const file of [p.join(root,'core-bot/messages',id,'execution-v3.log'),p.join(data,'events',id+'.jsonl')]){
if(!fs.existsSync(file))continue
for(const line of fs.readFileSync(file,'utf8').split('\n').filter(Boolean)){
const {originServerId,kind,payload:v}=JSON.parse(line)
if(originServerId!==id)continue
if(kind==='plan.created')for(const t of v.tasks)if(!tasks.has(t.id))tasks.set(t.id,t.status)
if(kind==='task.created'&&!tasks.has(v.task.id))tasks.set(v.task.id,v.task.status)
if(kind==='task.updated'&&v.patch.status)tasks.set(v.taskId,v.patch.status)
if(kind==='decision.created'&&v.decision.status==='pending')pending.add(v.decision.id)
if(kind==='decision.resolved')pending.delete(v.decisionId)
}}
o.active=[...tasks.values()].filter(x=>!['completed','failed','canceled'].includes(x)).length
o.pending=pending.size
}catch(e){o.error=e.code||e.name}
console.log(key+Buffer.from(JSON.stringify(o)).toString('base64')+key)
if(w||key!=='LOCAL')setTimeout(()=>process.exit(),8500)
