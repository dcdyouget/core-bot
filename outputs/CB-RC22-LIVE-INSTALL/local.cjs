const fs=require('fs'),path=require('path'),home=require('os').homedir(),[dir,id,key]=process.argv.slice(1)
const root=path.join(home,'.paseo'),out={}
try{
out.files=["plugin-settings/core-bot/core-bot.json","server-id","core-bot"].map(x=>fs.existsSync(path.join(root,x)));out.archive=fs.existsSync(path.join(dir,"candidate.zip"));const data=!out.files[0]?"":JSON.parse(fs.readFileSync(path.join(root,'plugin-settings/core-bot/core-bot.json'))).values.dataDir
out.defaultData=!data||data==='~/.paseo/core-bot/data'||data===path.join(root,'core-bot/data')
out.zip=require('crypto').createHash('sha256').update(fs.readFileSync(path.join(dir,fs.readdirSync(dir).find(x=>x.endsWith('.zip'))))).digest('hex')
out.server=fs.readFileSync(path.join(root,'server-id'),'utf8').trim()===id
out.npm=require('child_process').execSync('npm -v',{encoding:'utf8',stdio:'pipe'}).trim()

const assert=require('assert'),cp=require('child_process'),hash=f=>require('crypto').createHash('sha256').update(fs.readFileSync(f)).digest('hex')
assert(out.defaultData&&out.server&&out.zip==='25c40410e4b8959024696314cc4811022553e718dfe3957fb18ffcc64c9bd2d2')
const state=new Map()
const events=path.join(root,'core-bot/data/events',id+'.jsonl')
if(fs.existsSync(events))for(const row of fs.readFileSync(events,'utf8').split('\n').filter(Boolean)){
const {kind,payload:p}=JSON.parse(row)
if(kind==='plan.created')for(const t of p.tasks)state.set(t.id,t.status)
if(kind==='task.created')state.set(p.task.id,p.task.status)
if(kind==='task.updated'&&p.patch.status)state.set(p.taskId,p.patch.status)
}
out.active=[...state.values()].filter(s=>!['completed','failed','canceled'].includes(s)).length
const target=path.resolve('stage')
const src=path.join(target,'core-bot')
const win=process.platform==='win32'
const run=(cmd,args,cwd=target)=>cp.execFileSync(cmd,args,{cwd,stdio:'pipe',timeout:80000})
if(!fs.existsSync(target)){
fs.mkdirSync(target,{mode:0o700})
if(win)run('tar',['-xf',path.join(dir,fs.readdirSync(dir).find(x=>x.endsWith('.zip')))])
else run('unzip',['-q',path.join(dir,fs.readdirSync(dir).find(x=>x.endsWith('.zip')))])
}
function verify(){
for(const line of fs.readFileSync(path.join(src,'SHA256SUMS.txt'),'utf8').trim().split(/\r?\n/)){
const [sha,file]=line.split('  ')
assert.equal(hash(path.join(src,file)),sha)
}
out.fingerprint=hash(path.join(src,'runtime.sha256'))
}
verify()
out.path=src
if(!fs.existsSync(path.join(src,'node_modules/typescript/bin/tsc'))){
out.step='ci'
run(win?'cmd.exe':'npm',[...(win?['/d','/c','npm.cmd']:[]),'ci','--offline','--ignore-scripts','--no-audit','--no-fund','--logs-max=0'],src)
}
out.step='types'
run(process.execPath,['node_modules/typescript/bin/tsc','--noEmit'],src)
verify()
out.step='prepared'
}catch(e){out.error=e.code||e.name;out.reason=e.stderr?.toString().match(/ENOTCACHED|EPERM|EACCES|ENOENT/)?.[0]}
console.log(key+Buffer.from(JSON.stringify(out)).toString('base64')+key)

