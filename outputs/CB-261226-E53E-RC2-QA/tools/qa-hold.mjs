// Synthetic project helper. Run by a real Worker in this directory. CHECK_ is reserved for setup.
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
const [marker,sec]=process.argv.slice(2);
assert(/^[A-Za-z0-9_-]{1,80}$/.test(marker)&&/^\d{1,3}$/.test(sec)&&Number(sec)<=300);
const dir=fs.realpathSync(process.cwd()), join=path.join;
assert.equal(path.dirname(fileURLToPath(import.meta.url)),dir);
const info=JSON.parse(fs.readFileSync(join(dir,'.fixture.json'),'utf8'));
assert.equal(info.name,'CB-261226-E53E-RC2-QA');
assert.equal(dir,join(info.root,'projects',info.project));
assert.equal(fs.readFileSync(join(info.root,'.qa-marker'),'utf8'),info.name+'\n'+info.device+'\n');
const eventDir=join(dir,'.qa-events');assert.equal(fs.realpathSync(eventDir),eventDir);
const hash=data=>createHash('sha256').update(data).digest('hex'), token=fs.readFileSync(join(dir,'QA_HOST.txt'),'utf8').trim();
const id=randomUUID(),fn=join(eventDir,id+'.jsonl');
const base={device:info.device,project:info.project,dirHash:hash(dir),hostHash:hash(token),marker,seconds:Number(sec),pid:process.pid,invocation:id,source:/^CHECK(?:_|$)/.test(marker)?'setup':'pending-worker-correlation'};
const fd=fs.openSync(fn,'wx',0o600);
function emit(event){
 const item={...base,event,at:new Date().toISOString(),ns:process.hrtime.bigint().toString()};
 fs.writeSync(fd,JSON.stringify(item)+'\n');fs.fsyncSync(fd);
 console.log(JSON.stringify(item));
}
for(const sig of ['SIGTERM','SIGINT'])process.once(sig,()=>{emit('CANCEL');fs.closeSync(fd);process.exit(1)});
emit('START');
await new Promise(r=>setTimeout(r,Number(sec)*1000));
emit('END');fs.closeSync(fd);
console.log('HOST='+token+' MARKER='+marker+' INVOCATION='+id);
