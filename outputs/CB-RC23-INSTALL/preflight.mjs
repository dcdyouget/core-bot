import {createPaseoClient} from '/private/tmp/CB-261226-E53E-RC2-QA-M.VvrtiODj/controller/node_modules/@getpaseo/client/dist/index.js'
import fs from 'node:fs'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
const r=JSON.parse(fs.readFileSync('../CB-RC22-LIVE-INSTALL/READY.json'))
import {DaemonClient} from '/private/tmp/CB-261226-E53E-RC2-QA-M.VvrtiODj/controller/node_modules/@getpaseo/client/dist/daemon-client.js'
import {createHostChannelTransport} from '/private/tmp/CB-261226-E53E-RC2-QA-M.VvrtiODj/controller/node_modules/@getpaseo/client/dist/hosts/index.js'
const ids={M:'srv_rh9P8yFjcQL6',W:'srv_F_2LjA89xLVt',A:'srv_JTc5OrjKLTwQ'}
const m=new DaemonClient({url:'ws://127.0.0.1:6767/ws',clientId:'CB-live-'+crypto.randomUUID(),reconnect:{enabled:false}})
await m.connect()
const origin=createPaseoClient({url:'ws://127.0.0.1:6767/ws',clientId:'CB-RC23-'+crypto.randomUUID(),reconnect:{enabled:false}})
await origin.connect()


const base=JSON.parse(fs.readFileSync('../CB-261226-E53E-RC2.2-QA/extension/proof/bootstrap.json'))
const code=fs.readFileSync('probe23.cjs','utf8')

try{for(const [d,h] of Object.entries(r.hosts)){
if(d==="M")continue
let c=m,t,remote
const key=crypto.randomUUID().replaceAll('-','')
try{
const id=h.serverId
assert.equal(id,ids[d])
if(d!=='M'){
const clientId=crypto.randomUUID()
c=new DaemonClient({url:'ws://routed-host/ws',clientId,transportFactory:createHostChannelTransport(m,id,clientId,await m.openHostRoute(id,clientId)),reconnect:{enabled:false}})
await c.connect()}
assert.equal(c.getLastServerInfoMessage().serverId,id)
const p=(await c.listPlugins()).find(x=>x.id==='core-bot')
assert(p.enabled&&p.status==='running'&&p.path===h.path)
console.log(d,'running')
let data
if(d==='M')data=execFileSync(process.execPath,['-e',code,id,'LOCAL'],{encoding:'utf8'}).split('LOCAL')[1]
else{
const v=base[d]
assert.equal(v.serverId,id)
remote=await origin.hosts.client(id)
assert.equal((await remote.hosts.list()).self.serverId,id)
t=await remote.terminals.create({workspaceId:v.workspaceId,cwd:v.cwd,name:'CB-RC23-check-'+d+'-'+key.slice(0,6),command:'node',args:['--input-type=commonjs','-e',code,id,key],size:{rows:100,cols:200}})
for(let i=0;i<35&&!data;i++){
await new Promise(res=>setTimeout(res,300))
const x=await t.capture({stripAnsi:true})
data=x.lines.join('').replace(/\s/g,'').match(new RegExp(key+'([A-Za-z0-9+/=]+)'+key))?.[1]
}}
assert(data)
const result={serverId:id,enabled:p.enabled,status:p.status,path:p.path,...JSON.parse(Buffer.from(data,'base64').toString())}
console.log(d,result)
fs.writeFileSync(d+'-pre.json',JSON.stringify(result,null,2))
}catch(e){console.log(d,e.name,e.code)}finally{if(t)await t.kill();await remote?.dispose();if(c!==m)await c.close()}
}}finally{await origin.close();await m.close()}
