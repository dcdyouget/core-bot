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

const {MemoryLinks}=await import('./server/memory-sync.ts')
test('M10 U08 | pairing configuration and shared field check',async t=>{
 const root=await temp(t),{j}=await memory(join(root,'notes')) 
 const link=new MemoryLinks('a',()=>j);t.after(()=>link.dispose())
 await link.start(join(root,'absent'));assert.equal(link.paired('b'),false)
 const file=join(root,'peers.json');await fs.writeFile(file,JSON.stringify({serverId:'other',peers:[{serverId:'b',secret:'a'.repeat(64)}]}))
 await assert.rejects(link.start(file),/不匹配/);assert.equal(link.paired('b'),false);assert.equal(j.active().length,0)
 const make=id=>new Replica(id,id,['a','b'],join(root,id+'.log'),zero)
 const a=make('a'),b=make('b')
 const hidden=['permission','inbox','jobId','secret','tool','attachment','timeline','workerRegistration','turnId']
 await a.publish([{...row('visible'),...Object.fromEntries(hidden.map(k=>[k,'PRIVATE_TEST']))}])
 const entries=a.localChanges();info('M10',{paired:link.paired('b'),accepted:j.active().length,fields:Object.keys(entries[0].message)})
 assert.ok(!JSON.stringify(entries).includes('PRIVATE_TEST'))
 await b.receive(entries);await b.receive(entries)
 const ch=new Channel(join(root,'ch'),zero,b,undefined,await Identity.open(join(root,'ch'),'b'));await ch.attachHistory('main',[])
 const messages=ch.list('main');assert.equal(messages.length,1);assert.equal(ch.jobs('main').length,0)
 for(const action of ['edit','recall'])await assert.rejects(invoke(createCoreBotTools({messages:ch}),'main')('manage_message',{action,messageId:messages[0].id,text:'拒绝修改'}))
 assert.deepEqual(ch.list('main'),messages)
 info('U08',{remoteId:messages[0].id,foreignEdit:'rejected',foreignRecall:'rejected',queued:0})
})
test('F06 | temporary event name, silent updates after directory loss, reopen, release',async t=>{
 const {CoreBotEventStore:Store}=await import('./server/event-store.ts')
 const {default:native}=await import('node:fs'),{EventEmitter}=await import('node:events')
 const dir=await temp(t),events=join(dir,'events')
 let notify,watched=0,closed=0,updates=0,seen=0
 t.mock.method(native,'watch',(_,fn)=>{watched++;notify=fn;return Object.assign(new EventEmitter(),{close(){closed++}})})
 const make=async()=>{const s=new Store({serverId:'A',dataDir:dir,botWorkspacePath:dir,privateDir:join(dir,'private')});await s.init();return s}
 const s=await make(),stop=s.onChange(()=>{updates++});t.after(()=>s.dispose())
 const m=await memory(events,'B')
 notify('rename','b.memory.jsonl.1.tmp');await m.j.save({scope:'global',content:'初始数据'})
 const current=()=>s.getProjection().memories.map(x=>x.content)
 await waited(()=>current().includes('初始数据'))
 await fs.rename(events,events+'.saved');await delay(1250)
 await fs.rename(events+'.saved',events);await m.j.save({scope:'global',content:'静默更新'})
 await waited(()=>current().includes('静默更新'));await s.mergeAll()
 info('F06',{visible:current(),updates,watched,closed})
 stop();s.dispose();const next=await make();assert.equal(next.getProjection().memories.length,2);next.dispose()
 info('F06',{watched,closed});assert.equal(watched,closed)
})
