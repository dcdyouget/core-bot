import fs from 'node:fs'
const targets={M:process.cwd()+'/stage/core-bot',A:'/Users/gongshaojie/PaseoPlugins/CB-live-25c40410e4b8/core-bot',W:String.raw`C:\Users\13763\PaseoPlugins\CB-live-25c40410e4b8\core-bot`}
import {DaemonClient} from '/private/tmp/CB-261226-E53E-RC2-QA-M.VvrtiODj/controller/node_modules/@getpaseo/client/dist/daemon-client.js'
import {createHostChannelTransport} from '/private/tmp/CB-261226-E53E-RC2-QA-M.VvrtiODj/controller/node_modules/@getpaseo/client/dist/hosts/index.js'
const ids={M:'srv_rh9P8yFjcQL6',W:'srv_F_2LjA89xLVt',A:'srv_JTc5OrjKLTwQ'}
const m=new DaemonClient({url:'ws://127.0.0.1:6767/ws',clientId:'CB-live-'+crypto.randomUUID(),reconnect:{enabled:false}})
await m.connect()
try{await Promise.allSettled(Object.entries(ids).filter(([d])=>process.argv[2]===d).map(async ([d,id])=>{
let c=m
try{
if(d!='M'){const clientId=crypto.randomUUID()
c=new DaemonClient({url:'ws://routed-host/ws',clientId,transportFactory:createHostChannelTransport(m,id,clientId,await m.openHostRoute(id,clientId)),reconnect:{enabled:false}})
await c.connect()}
if(c.getLastServerInfoMessage().serverId!==id)throw Error('id')
const p=(await c.listPlugins()).find(x=>x.id==='core-bot'||x.manifest?.id==='core-bot')
if(!p.enabled||p.status!=='running')throw Error()
const oldPath=p.path
fs.writeFileSync(d+'.rollback.json',JSON.stringify({id,oldPath,rollback:'installDirectoryPlugin(oldPath, "core-bot") then reloadPlugin("core-bot")'}),{flag:'wx'})
const startedAt=new Date().toISOString()
await c.installDirectoryPlugin(targets[d],'core-bot')
const loaded=await c.reloadPlugin('core-bot')
const now=(await c.listPlugins()).find(x=>x.id==='core-bot')
const result={serverId:id,path:now.path,status:now.status,enabled:now.enabled,startedAt,verifiedAt:new Date().toISOString(),testable:loaded.status==='running'&&now.path===targets[d]&&now.enabled&&now.status==='running',fingerprint:'4546bc1975daa5975f9dca2577982b62c4c162f41ae50e7a5622560905614a93'}
console.log(d,result)
fs.writeFileSync(d+'.json',JSON.stringify(result))
}catch(e){console.log(d,e.code,e.name,/already|exists/i.test(e.message),e.message.slice(0,100).replace(/token|password.*/ig,''))}finally{if(c!==m)await c.close()}
}))}finally{await m.close()}
