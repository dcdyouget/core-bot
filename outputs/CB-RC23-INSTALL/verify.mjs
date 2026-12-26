import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {createHash} from 'node:crypto'
const [packageSha256,build,mode]=process.argv.slice(2)
const hash=f=>createHash('sha256').update(fs.readFileSync(f)).digest('hex')
const root=process.cwd()
assert.equal(path.basename(root),'core-bot')
assert.equal(JSON.parse(fs.readFileSync('BUILD.json')).build,build)
assert.equal(JSON.parse(fs.readFileSync('paseo-plugin.json')).id,'core-bot')
const cli='scripts/core-bot-chat-login.mjs'
for(const file of ['SHA256SUMS.txt','runtime.sha256','source.sha256','lock.sha256']){
  const names=new Set()
  for(const row of fs.readFileSync(file,'utf8').trimEnd().split(/\r?\n/)){
    const [sha,name]=row.split('  ')
    assert(name && name.split('/').every(x=>/^[\w.@+-]+$/.test(x)&&!/^\.+$/.test(x)))
    assert(!names.has(name)&&hash(name)===sha)
    names.add(name)
  }
  if(['SHA256SUMS.txt','source.sha256'].includes(file))assert(names.has(cli))
  if(file==='lock.sha256')assert(names.has('package-lock.json'))
}
const receipt={path:root,packageSha256,build,fingerprint:hash('runtime.sha256'),lock:hash('package-lock.json'),cliSha256:hash(cli),manualCommand:'node "'+path.join(root,cli)+'"'}
if(mode==='receipt')fs.writeFileSync('../prepared.json',JSON.stringify(receipt,null,2),{flag:'wx',mode:0o600})
