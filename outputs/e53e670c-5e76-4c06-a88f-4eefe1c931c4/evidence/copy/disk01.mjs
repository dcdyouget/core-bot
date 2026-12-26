import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createHash,randomUUID} from 'node:crypto'
import {setTimeout as delay} from 'node:timers/promises'
import ts from 'typescript'
import {makeHarness} from './tests/orchestration-harness.mjs'
const {MessageIdentityLog:Identity}=await import('./server/message-identity.ts')
const {MessageChannel:Channel}=await import('./server/message-channel.ts')
const {MessageInbox:Inbox}=await import('./server/message-inbox.ts')
const {ChatReplica:Replica}=await import('./server/chat-replica.ts')
const {ParallelScheduler:Scheduler}=await import('./server/parallel-scheduler.ts')
const {messageOrder}=await import('./shared/message-order.ts')
const {MemoryJournal:Journal}=await import('./server/memory-journal.ts')
const {exchange,reconcileMemory}=await import('./server/memory-sync.ts')
const {createMemoryTools}=await import('./server/memory-tools.ts')
const {createCoreBotTools}=await import('./server/bot-tools.ts')
const {BotSessionManager}=await import('./server/bot-session.ts')
const {CORE_BOT_SCOPE_KEY:scopeKey}=await import('./shared/contracts.ts')
const {visibleUnread,readAnchor}=await import('./client/state.ts')
const agentId='bot-main',scope={serverId:'mini',projectId:'proj-econtrol',projectName:'Sample'}
const info=(id,x)=>console.log(id,JSON.stringify(x))
const temp=async t=>{const dir=await fs.mkdtemp(join(tmpdir(),'cb-check-'));t.after(()=>fs.rm(dir,{force:true,recursive:true}));return dir}
const zero=()=>{}
const now='2026-12-26T00:00:00.000Z'
const row=(id,text=id,role='bot')=>({id,role,text,createdAt:now})
const sha=b=>createHash('sha256').update(b).digest('hex')
const digest=async p=>sha(await fs.readFile(p))
const waited=async f=>{for(let n=0;n<250;n++){if(f())return;await delay(10)}throw Error('limit reached')}
const invoke=(tools,agent=agentId)=>async(name,input={})=>{const tool=tools.find(x=>x.name==='corebot_'+name);const r=await tool.execute(tool.input.parse(input),{agent:{id:agent}});if(r.isError)throw Error(r.text);return JSON.parse(r.text)}
async function memory(dir,owner='test'){
 const j=new Journal(dir,owner);await j.refresh()
 const registry={getSelf:()=>({label:'Mac',serverId:'mac'}),getHosts:()=>[],getAgentProfiles:()=>[],getProjects:()=>['pc','mac'].map(serverId=>({serverId,projectId:'same',projectName:'Control'}))}
 const eventStore={memory:j,getProjection:()=>({tasks:[],decisions:[],...j.visible()})}
 const run=invoke(createMemoryTools(eventStore,registry))
 const prompt=serverId=>BotSessionManager.prototype.buildSystemPrompt.call({hostRegistry:registry,eventStore},{workspaceMode:'directory'},{[scopeKey]:serverId?{serverId,projectId:'same'}:undefined})
 return {j,run,prompt}
}

test("H06 | migration stopped after a single record, two reopens and independent downgrade",async t=>{
 const dir=await temp(t),source=join(dir,'source'),up=join(dir,'upgrade'),down=join(dir,'rollback')
 await fs.mkdir(source);const sourceFile=join(source,'old.jsonl')
 const alias="msg_1234567890123_old",items=[row(alias,'旧问题','user'),{...row('result','编辑后的唯一答案'),editedAt:now,replyToMessageId:alias,taskId:'work'}, {...row('gone','撤回原文'),removed:true}]
 await fs.writeFile(sourceFile,items.map(x=>JSON.stringify(x)+'\n').join(''))
 const oldReplica=new Replica('a','A',['a','b'],join(source,'replica.jsonl'),zero);await oldReplica.restore();await oldReplica.publish([row('legacy','仅在副本的消息')])
 const hashes=d=>Promise.all(['old.jsonl','replica.jsonl'].map(n=>digest(join(d,n))))
 const saved=await hashes(source);await fs.cp(source,up,{recursive:true})
 const open=async (d,stop=false)=>{
 const log=await Identity.open(d,'a'),replica=new Replica('a','A',['a','b'],join(d,'replica.jsonl'),zero);await replica.restore()
 const ch=new Channel(d,zero,replica,undefined,log)
 if(stop){const save=log.save.bind(log);let count=0;log.save=(...a)=>{if(count++===1)throw Error('QA_STOP');return save(...a)}}
 await ch.attachHistory('main',['old']);return ch}
 await assert.rejects(open(up,true),/QA_STOP/)
 const check=async (d,round)=>{
 const ch=await open(d),list=ch.list('main'),result=ch.search('main','唯一答案')[0],user=list.find(x=>x.role==='user')
 info('H06',{round,saved,current:await hashes(d),count:list.length,idMap:list.map(x=>[x.text,x.messageId,x.taskId,x.replyToMessageId]),jobs:ch.jobs('main').length,unread:visibleUnread(list,readAnchor(user))})
 assert.equal(ch.jobs('main').length,0);assert.equal(list.length,3);assert.equal(result.taskId,'work');assert.equal(result.replyToMessageId,user.id)
 assert.equal(visibleUnread(list,readAnchor(user)),list.slice(list.indexOf(user)+1).filter(x=>x.role==='bot').length)
 assert.equal(await digest(join(d,'old.jsonl')),saved[0]);return list.map(x=>x.id)}
 const ids=await check(up,1);assert.deepEqual(await check(up,2),ids)
 await fs.cp(up,down,{recursive:true})
 const {MessageChannel:Old}=await import('../old/server/message-channel.ts')
 const legacy=new Old(down,zero);await legacy.load('old')
 const visible=legacy.list('old');info('H06',{legacyIDs:visible.map(m=>m.id)})
 assert.ok(visible.some(x=>x.id===alias));assert.equal(visible.filter(x=>x.text==='编辑后的唯一答案').length,1)
 assert.deepEqual(await check(down,3),ids);assert.deepEqual(await hashes(source),saved)
})
for(const loss of ['rename','header-only','missing-file'])test('H07 | '+loss,async t=>{
 const dir=await temp(t),source=join(dir,'source'),trial=join(dir,'trial'),file=join(trial,'identity-v3.log')
 const boot=async (d,host='original')=>{const id=await Identity.open(d,'a',host)
 const rep=new Replica('a','A',['a','b'],join(d,'replica-v3.log'),zero);await rep.restore()
 const ch=new Channel(d,zero,rep,undefined,id);await ch.attachHistory('main',[]);return {ch,id}}
 const baseline=await boot(source);await baseline.ch.publish('main','旧一');await baseline.ch.publish('main','旧二')
 await baseline.ch.flushPublications()
 const old=baseline.ch.list('main'),before=await digest(join(source,'identity-v3.log'))
 await fs.cp(source,trial,{recursive:true})
 if(loss==='header-only')await fs.writeFile(file,(await fs.readFile(file,'utf8')).split('\n')[0]+'\n')
 if(loss==='missing-file')await fs.rename(file,file+'.offline')
 const {ch,id}=await boot(trial,loss==='rename'?'renamed':'original')
 const prior=ch.list('main'),request={...row('new','合成任务','user'),jobId:'test-job',inbox:{fingerprint:'QA',provider:'codex',accepted:1,action:'start'}}
 let error;try{await ch.acceptIndependent('main',request)}catch(e){error=e.message}
 const after=ch.list('main'),jobs=ch.jobs('main').length
 const restored=await boot(source)
 info('H07',{loss,before,old:old.map(x=>x.id),readOnly:ch.readOnly,prior:prior.map(x=>x.id),after:after.map(x=>x.id),jobs,error,restored:restored.ch.list('main').map(x=>x.id),restoredJobs:restored.ch.jobs('main').length})
 assert.deepEqual(restored.ch.list('main'),old);assert.equal(await digest(join(source,'identity-v3.log')),before);assert.equal(restored.ch.jobs('main').length,0)
 assert.deepEqual(prior.map(x=>x.text),old.map(x=>x.text));assert.ok(ch.readOnly);assert.ok(error);assert.equal(jobs,0);assert.equal(after.length,old.length)
})
test('M04 | disk copy with scope, revision, duplicate and old-page restore',async t=>{
 const root=await temp(t),dir=join(root,'working'),src=join(root,'memory')
 const {run,j}=await memory(src)
 const notes=[]
 for(const content of ['周报使用小标题','周报使用短标题','周报使用分级标题'])notes.push((await run('save_memory',{content,distinct:true})).entry)
 const other=(await run('save_memory',{scope:'project',projectId:'same',targetServerId:'pc',content:'项目标题',distinct:true})).entry
 const old=j.export();await fs.cp(src,dir,{recursive:true});const {run:r,j:k}=await memory(dir)
 const merge=sources=>r('compact_memory',{combine:{sources,content:'周报标题简短分级'}})
 const [a,b,c]=notes
 for(const pair of [[a,a],[a,{...b,revision:'old'}],[c,other]]){await assert.rejects(merge(pair),e=>{info('M04',{reject:e.message,ids:pair.map(x=>x.id)});return true});assert.equal(j.fingerprint,k.fingerprint)}
 await merge(notes);assert.equal(k.active().length,2);const current=k.active().find(x=>x.id===a.id)
 assert.equal(current.content,'周报标题简短分级')
 await r('forget_memory',current)
 const {j:reopened,run:s}=await memory(dir);await reopened.import(old)
 const removed=reopened.export().records.filter(x=>x.removed)
 info('M04',{before:notes.map(x=>[x.id,x.revision]),kept:[current.id,current.revision],removed,final:reopened.active().map(x=>x.id)})
 assert.equal(removed.length,3);assert.ok(removed.every(x=>!('content'in x)));assert.deepEqual(reopened.active().map(x=>x.id),[other.id])
 assert.equal((await s('search_memory',{query:'周报'})).entries.length,0)
})
for (const mode of ['count','bytes'])test('M07 | '+mode+', silent atomic replacement and bad checkpoint',async t=>{
 const root=await temp(t),dir=join(root,'origin'),probe=join(root,'trial'),{j}=await memory(dir)
 const add=(topic,content)=>j.save({scope:'global',topic,content,distinct:true})
 const first=(await add('stable','长期偏好')).entry,old=await digest(j.file)
 await fs.mkdir(probe);await fs.copyFile(j.file,join(probe,'initial.backup'))
 let bytes=0,series=[]
 for(let i=0;i<(mode==='count'?65:6);i++){const text='v'+i+(mode==='count'?'':"内".repeat(9000));bytes+=Buffer.byteLength(text);await add('fold',text);series.push(j.version)}
 info('M07',{mode,old,bytes,series,version:j.version,stable:first.id})
 assert.ok(j.version>1);if(mode==='bytes')assert.ok(bytes>131072)
 await j.forget(first.id,first.revision)
 const path=join(probe,j.file.split('/').pop())
 await fs.copyFile(j.file,path+'.tmp');assert.equal((await memory(probe)).j.active().length,0)
 await fs.rename(path+'.tmp',path)
 await fs.appendFile(path,'{"version":1,"records":[')
 const snapshot=(await memory(probe)).j;assert.equal(snapshot.fingerprint,j.fingerprint)
 assert.ok(snapshot.export().records.some(x=>x.id===first.id&&x.removed))
 const valid=await digest(path);await fs.writeFile(path,'{');await assert.rejects(memory(probe),/不完整/);assert.equal(await fs.readFile(path,'utf8'),'{')
 await fs.copyFile(j.file,path);assert.equal((await memory(probe)).j.fingerprint,j.fingerprint)
 info('M07',{mode,valid,reopened:j.fingerprint,damaged:'refused',restore:'match'})
})
test('F03 | private write and failed publication, persisted result before restart',async t=>{
 const dir=await temp(t),p=join(dir,'identity-v3.log')
 const boot=async()=>{const rep=new Replica('m','M',['m','b'],join(dir,'replica-v3.log'),zero);await rep.restore()
 const id=await Identity.open(dir,'m'),ch=new Channel(dir,zero,rep,undefined,id);await ch.attachHistory('main',[]);return{rep,id,ch}}
 const {ch}=await boot();await ch.publish('main','before');await ch.flushPublications()
 await fs.rename(p,p+'.backup');await fs.mkdir(p);await assert.rejects(ch.publish('main','unwritable'),e=>{info('F03',{write:e.code});return true});await fs.rmdir(p);await fs.rename(p+'.backup',p)
 const two=await boot();assert.equal(two.ch.list('main').length,1)
 two.rep.publish=async()=>{throw Error('simulated publication loss')}
 const answer='BEGIN'+'字'.repeat(3500)+'END'
 const saved=await two.ch.publish('main',answer)
 const three=await boot(),four=await boot()
 for(const step of [three,four]){const v=step.ch.list('main');info('F03',{ids:v.map(x=>x.id),len:v.map(x=>x.text.length),publications:step.rep.localChanges().length,jobs:step.ch.jobs('main').length});assert.equal(v.length,2);assert.equal(v[1].id,saved.id);assert.equal(v[1].text,answer);assert.equal(step.rep.localChanges().length,2)}
})
