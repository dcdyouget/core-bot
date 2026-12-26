// Run only in an approved quiet window. Opaque host-local copies, no content inspection.
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import assert from 'node:assert/strict'
const [sha]=process.argv.slice(2)
assert.match(sha,/^[a-f0-9]{64}$/)
const base=path.join(os.homedir(),'.paseo')
assert.equal(fs.realpathSync(base),base)
const target=path.join(base,'CB-live-backup-'+sha.slice(0,12))
if(process.platform==='win32'){
  // Caller creates and verifies private ACL first.
  assert(process.env.CB_RC23_PRIVATE_DEST===target && !fs.lstatSync(target).isSymbolicLink()
    && fs.readdirSync(target).length===0)
}else{
  process.umask(0o077)
  fs.mkdirSync(target,{mode:0o700})
  assert.equal(fs.statSync(target).mode&0o777,0o700)
}
function inventory(root){
  const entries=new Map()
  function walk(rel){
    const file=path.join(root,rel)
    const stat=fs.lstatSync(file)
    assert(stat.isFile()||stat.isDirectory())
    entries.set(rel,stat.isDirectory()?'dir':stat.size)
    if(stat.isDirectory())for(const child of fs.readdirSync(file))walk(path.join(rel,child))
  }
  for(const rel of ['core-bot','plugin-settings/core-bot']){
    if(fs.existsSync(path.join(root,rel)))walk(rel)
  }
  assert(entries.has('core-bot'))
  return entries
}
const before=inventory(base)
for(const rel of ['core-bot','plugin-settings/core-bot']){
  if(before.has(rel))fs.cpSync(path.join(base,rel),path.join(target,rel),
    {recursive:true,force:false,errorOnExist:true,preserveTimestamps:true,verbatimSymlinks:true})
}
assert.deepEqual(inventory(base),before)
assert.deepEqual(inventory(target),before)
console.log('private backup metadata verified')
