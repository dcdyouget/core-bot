import crypto from 'node:crypto'
import fs from 'node:fs'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
const read=f=>JSON.parse(fs.readFileSync(f))
const r=read('READY.json'),q=read('PENDING.json'),h=r.hosts.M
assert.equal(read('../CB-RC22-LIVE-QA/progress.json').phase,'live_complete')
assert(!q.switched&&q.currentPath===h.path&&q.serverId===h.serverId&&q.build===r.build&&q.packageSha256===r.packageSha256)
assert.equal(fs.statSync(q.backup).mode&511,448)
const hash=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
for(const cwd of [q.currentPath,q.pendingPath]){
assert.equal(fs.realpathSync(cwd),cwd)
assert.equal(hash(cwd+'/runtime.sha256'),q.runtimeManifestSha256)
assert.equal(hash(cwd+'/package-lock.json'),q.lockSha256)
assert.equal(read(cwd+'/BUILD.json').build,q.build)
execFileSync('shasum',['-a','256','-c','SHA256SUMS.txt','runtime.sha256','lock.sha256'],{cwd,stdio:'ignore'})
}
import {DaemonClient} from '/private/tmp/CB-261226-E53E-RC2-QA-M.VvrtiODj/controller/node_modules/@getpaseo/client/dist/daemon-client.js'
import {createHostChannelTransport} from '/private/tmp/CB-261226-E53E-RC2-QA-M.VvrtiODj/controller/node_modules/@getpaseo/client/dist/hosts/index.js'
const ids={M:'srv_rh9P8yFjcQL6',W:'srv_F_2LjA89xLVt',A:'srv_JTc5OrjKLTwQ'}
const m=new DaemonClient({url:'ws://127.0.0.1:6767/ws',clientId:'CB-live-'+crypto.randomUUID(),reconnect:{enabled:false}})
await m.connect()
async function status(d,path){
const id=r.hosts[d].serverId
assert.equal(id,ids[d])
let c=m
try{
if(d!=='M'){
const clientId=crypto.randomUUID()
c=new DaemonClient({url:'ws://routed-host/ws',clientId,transportFactory:createHostChannelTransport(m,id,clientId,await m.openHostRoute(id,clientId)),reconnect:{enabled:false}})
await c.connect()}
assert.equal(c.getLastServerInfoMessage().serverId,id)
const p=(await c.listPlugins()).find(x=>x.id==='core-bot')
assert(p.enabled&&p.status==='running'&&p.path===path)
return {path:p.path,serverId:id,status:p.status,enabled:p.enabled,verifiedAt:new Date().toISOString()}
}finally{if(c!==m)await c.close()}
}
async function idle(){
const s=await m.invokePluginRpc('core-bot','core-bot.bootstrap',{ensureBot:false})
assert.equal(s.selfServerId,q.serverId)
const counts={working:!!s.botWorking,paused:!!s.botPause,initError:!!s.botInitError,readOnly:!!s.historyReadOnly,messages:s.messages.filter(x=>x.role==='user'&&['processing','queued','paused'].includes(x.delivery)).length,tasks:s.tasks.filter(x=>!['completed','failed','canceled'].includes(x.status)).length,approvals:s.decisions.filter(x=>x.status==='pending').length,questions:s.activity.questions.length}
console.log(counts)
assert(!Object.values(counts).some(Boolean))
return [s.messages,s.tasks,s.decisions].map(rows=>crypto.createHash('sha256').update(JSON.stringify(rows.map(x=>[x.id,x.status,x.delivery,x.turnId,x.runId]).sort())).digest('hex'))
}
const fleet=async path=>Object.fromEntries(await Promise.all(Object.keys(ids).map(async d=>[d,await status(d,d==='M'?path:r.hosts[d].path)])))
const get=async()=> (await m.getDaemonConfig()).config.plugins
const write=(f,x)=>{fs.writeFileSync(f+'.tmp',JSON.stringify(x,null,2)+'\n');fs.renameSync(f+'.tmp',f)}
const patch=async (plugins,path)=>m.patchDaemonConfig({plugins:{...plugins,'core-bot':{...plugins['core-bot'],path}}})
const wait=ms=>new Promise(done=>setTimeout(done,ms))
let changed=false
try{
await fleet(q.currentPath)
const before=await idle()
const plugins=await get()
assert(plugins['core-bot'].source==='directory'&&plugins['core-bot'].path===q.currentPath)
assert.deepEqual(read('READY.before-move.json'),r)
assert.deepEqual(await idle(),before)
assert.deepEqual(await get(),plugins)
await status('M',q.currentPath)
changed=true
await patch(plugins,q.pendingPath)
assert.equal((await get())['core-bot'].path,q.pendingPath)
const startedAt=new Date().toISOString()
assert.equal((await m.reloadPlugin('core-bot')).status,'running')
await wait(1800)
await status('M',q.pendingPath)
assert.deepEqual(await idle(),before)
await wait(3200)
assert.deepEqual(await idle(),before)
const live=await fleet(q.pendingPath)
Object.assign(h,live.M,{startedAt,backup:q.backup,rollback:{id:q.serverId,oldPath:q.currentPath,rollback:h.rollback.rollback},bootstrapReadOnly:true,replayObserved:false})
const provenance=Object.entries(live).map(([d,v])=>({name:d,status:v.status,facts:{device:v.serverId,build:r.build,sha:r.hosts[d].fingerprint},path:v.path,verifiedAt:v.verifiedAt,shaMeaning:'SHA-256 of runtime.sha256 verified at install, M rechecked before move. SDK confirms loaded directory and status.'}))
assert(provenance.every(x=>x.facts.sha===q.runtimeManifestSha256))
Object.assign(q,{previousPath:q.currentPath,currentPath:h.path,switched:true,requiresQACompletionNotice:false,verifiedAt:h.verifiedAt})
write('M.rollback.json',h.rollback)
write('M.json',h)
write('READY.json',r)
write('PENDING.json',q)
write('provenance.json',provenance)
write('progress.json',{...read('progress.json'),phase:'persistent_live',verifiedAt:h.verifiedAt,bootstrap:true,replayObserved:false})
console.log('verified')
}catch(e){
console.log('failure',e.name,e.code,e.stack.split('\n').find(x=>x.includes('move.mjs:')))
if(changed){
const current=await get()
const stage=read('READY.before-move.json').hosts.M.path
if(current['core-bot'].path===q.pendingPath){await patch(current,stage);await m.reloadPlugin('core-bot')}
await status('M',stage)
console.log('stage confirmed')
}
process.exitCode=1
}finally{await m.close()}
