import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {win32, posix} from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'

const id = 'core-bot'
async function idle(client, serverId) {
  const s = await client.invokePluginRpc(id,'core-bot.bootstrap',{ensureBot:false})
  assert.equal(s.selfServerId,serverId)
  assert(!s.botWorking && !s.botPause && !s.botInitError && !s.historyReadOnly)
  assert(!s.messages.some(m => m.role==='user' && ['queued','processing','paused'].includes(m.delivery)))
  assert(s.tasks.every(t => ['completed','failed','canceled'].includes(t.status)))
  assert(!s.decisions.some(d => d.status==='pending') && !s.activity.questions.length)
  return [s.messages,s.tasks,s.decisions].map(rows =>
    createHash('sha256').update(JSON.stringify(rows.map(x =>
      [x.id,x.status,x.delivery,x.turnId,x.runId]).sort())).digest('hex'))
}

// The caller supplies a connected SDK client and an approved, independently checked receipt.
export async function changePath(client, previous, prepared, approval, direction) {
  assert(['install','rollback'].includes(direction))
  const {serverId,path} = previous
  const paths = path.includes('\\') ? win32 : posix
  const parent = paths.dirname(paths.dirname(path))
  assert.equal(paths.basename(parent),'PaseoPlugins')
  assert.equal(prepared.path,paths.join(parent,'CB-live-'+approval.packageSha256.slice(0,12),id))
  assert.notEqual(path,prepared.path)
  for(const field of ['packageSha256','build','fingerprint','lock','cliSha256']){
    assert(approval[field] && prepared[field]===approval[field])
    if(field!=='build') assert.match(approval[field],/^[a-f0-9]{64}$/)
  }
  const [from,to] = direction==='install' ? [path,prepared.path] : [prepared.path,path]
  const config = async () => (await client.getDaemonConfig()).config.plugins
  async function health(expected) {
    assert.equal(client.getLastServerInfoMessage().serverId,serverId)
    const p = (await client.listPlugins()).find(x => x.id===id)
    assert(p.enabled && p.status==='running' && p.path===expected)
  }
  async function replace(current,next) {
    const plugins = await config()
    assert(plugins[id].source==='directory' && plugins[id].path===current)
    const updated = {...plugins,[id]:{...plugins[id],path:next}}
    await client.patchDaemonConfig({plugins:updated})
    assert.deepEqual(await config(),updated)
    assert.equal((await client.reloadPlugin(id)).status,'running')
    await health(next)
  }
  await health(from)
  const baseline = await idle(client,serverId)
  await health(from)
  assert.deepEqual(await idle(client,serverId),baseline)
  try {
    await replace(from,to)
    for(const delay of [1800,3200]){
      await wait(delay)
      await health(to)
      assert.deepEqual(await idle(client,serverId),baseline)
    }
    return {serverId,path:to,rollbackPath:from,verifiedAt:new Date().toISOString()}
  } catch(error) {
    if(client.getLastServerInfoMessage().serverId===serverId && (await config())[id].path===to){
      await replace(to,from)
    }
    throw error
  }
}
