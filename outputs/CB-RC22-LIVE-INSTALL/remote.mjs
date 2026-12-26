import {createPaseoClient} from '/private/tmp/CB-261226-E53E-RC2-QA-M.VvrtiODj/controller/node_modules/@getpaseo/client/dist/index.js'
import fs from 'node:fs'
const base=JSON.parse(fs.readFileSync('../CB-261226-E53E-RC2.2-QA/extension/proof/bootstrap.json'))
const code=fs.readFileSync('probe.cjs','utf8')
const c=createPaseoClient({url:'ws://127.0.0.1:6767/ws',clientId:'CB-live-'+crypto.randomUUID(),reconnect:{enabled:false}})
try{await c.connect()
await Promise.all(Object.entries(base).map(async ([d,v])=>{
const r=await c.hosts.client(v.serverId)
let t
try{
if((await r.hosts.list()).self.serverId!==v.serverId)throw Error()
const key=crypto.randomUUID().replaceAll('-','')
const dir=fs.readFileSync('../CB-261226-E53E-RC2.2-QA/extension/proof/'+d+'.root','utf8').trim()
t=await r.terminals.create({workspaceId:v.workspaceId,cwd:v.cwd,name:'CB-live-'+d+'-'+key.slice(0,6),command:'node',args:['-e',code,dir,v.serverId,key],size:{rows:100,cols:200}})
for(let i=0;i<300;i++){
await new Promise(res=>setTimeout(res,400))
const x=await t.capture({stripAnsi:true})
const data=x.lines.join('').replace(/\s/g,'').match(new RegExp(key+'([A-Za-z0-9+/=]+)'+key))
if(data){console.log(d,Buffer.from(data[1],'base64').toString());return}
}
console.log(d,'timeout')
}finally{await t?.kill();await r.dispose()}
}))}finally{await c.close()}
