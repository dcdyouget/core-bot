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
o.relativeDir=p.relative(home,dir).split(p.sep).every(x=>/^(?:AppData|Local|Programs|Roaming|npm|Microsoft|WindowsApps|OpenAI|Codex|bin|\.local|\.codex|tools|resources|app|codex-cli|packages|cli|win32-x64|vendor|x86_64-pc-windows-msvc|node_modules|@openai|codex-win32-x64)$/i.test(x))?p.relative(home,dir):'other'
o.nativeDir=/(?:^|[\\/])vendor[\\/]x86_64-pc-windows-msvc[\\/]codex$/i.test(dir)
o.alias=fs.lstatSync(p.join(dir,hit)).isSymbolicLink()
o.python=dirs.some(d=>fs.existsSync(p.join(d,w?'py.exe':'python3'))&&!d.includes('WindowsApps'))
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
}catch(e){o.error=e.code||e.name}
console.log(key+Buffer.from(JSON.stringify(o)).toString('base64')+key)
if(w||key!=='LOCAL')setTimeout(()=>process.exit(),8500)
