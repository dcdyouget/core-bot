const fs=require('fs'),path=require('path'),home=require('os').homedir(),[dir,id,key]=process.argv.slice(1)
const root=path.join(home,'.paseo'),out={}
try{
out.files=["plugin-settings/core-bot/core-bot.json","server-id","core-bot"].map(x=>fs.existsSync(path.join(root,x)));out.archive=fs.existsSync(path.join(dir,"candidate.zip"));const data=!out.files[0]?"":JSON.parse(fs.readFileSync(path.join(root,'plugin-settings/core-bot/core-bot.json'))).values.dataDir
out.defaultData=!data||data==='~/.paseo/core-bot/data'||data===path.join(root,'core-bot/data')

const assert=require('assert')
assert(out.defaultData)
const state=new Map()
for(const f of [path.join(root,'core-bot/messages',id,'execution-v3.log'),path.join(root,'core-bot/data/events',id+'.jsonl')]){
if(fs.existsSync(f))for(const row of fs.readFileSync(f,'utf8').split('\n').filter(Boolean)){
const {kind,payload:p,originServerId}=JSON.parse(row)
if(originServerId!==id)continue
if(kind==='plan.created')for(const t of p.tasks)if(!state.has(t.id))state.set(t.id,t.status)
if(kind==='task.created'&&!state.has(p.task.id))state.set(p.task.id,p.task.status)
if(kind==='task.updated'&&p.patch.status)state.set(p.taskId,p.patch.status)
}
out[f.endsWith('.log')?'privateActive':'totalPending']=[...state.values()].filter(s=>!['completed','failed','canceled'].includes(s)).length
}

assert(!out.privateActive&&!out.totalPending)
const backup=path.join(root,'CB-live-backup-25c40410e4b8')
fs.mkdirSync(backup,{mode:0o700})
for(const f of ['core-bot','plugin-settings/core-bot']){
const source=path.join(root,f)
if(fs.existsSync(source))fs.cpSync(source,path.join(backup,f),{recursive:true,verbatimSymlinks:true,errorOnExist:true,force:false})
}
out.backup=true
}catch(e){out.error=e.code||e.name;out.reason=e.stderr?.toString().match(/ENOTCACHED|EPERM|EACCES|ENOENT/)?.[0]}
console.log(key+Buffer.from(JSON.stringify(out)).toString('base64')+key)
setTimeout(()=>process.exit(),12000)
