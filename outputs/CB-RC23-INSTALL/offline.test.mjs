import {test} from 'node:test'
import assert from 'node:assert/strict'
import {changePath} from './switch.mjs'
import fs from 'node:fs'
const ready=JSON.parse(fs.readFileSync(new URL('../CB-RC22-LIVE-INSTALL/READY.json',import.meta.url)))
const approval={packageSha256:'a'.repeat(64),build:'fixture',fingerprint:'b'.repeat(64),lock:'c'.repeat(64),cliSha256:'d'.repeat(64)}
for(const [name,previous] of Object.entries(ready.hosts)){
  test(name+' idle gate and path-only rollback',async t=>{
    const prepared={...approval,path:previous.path.replace(/CB-live-\w+/,'CB-live-aaaaaaaaaaaa')}
    let plugins={'core-bot':{source:'directory',path:previous.path,enabled:true},other:{enabled:true}}
    let busy=true
    const client={
      getLastServerInfoMessage:()=>({serverId:previous.serverId}),
      listPlugins:()=>[{id:'core-bot',status:'running',...plugins['core-bot']}],
      invokePluginRpc:()=>({selfServerId:previous.serverId,botWorking:busy,messages:[],tasks:[],decisions:[],activity:{questions:[]}}),
      getDaemonConfig:()=>({config:{plugins}}),
      patchDaemonConfig:patch=>{plugins=patch.plugins},
      reloadPlugin:()=>({status:'running'})
    }
    const run=direction=>changePath(client,previous,prepared,approval,direction)
    await assert.rejects(run('install'))
    assert.equal(plugins['core-bot'].path,previous.path)
    busy=false
    client.reloadPlugin=()=>({status:'running'})
    for(const direction of ['install','rollback']){
      const result=run(direction)
      assert.equal((await result).path,direction==='install'?prepared.path:previous.path)
      assert.deepEqual(plugins.other,{enabled:true})
    }
  })
}
