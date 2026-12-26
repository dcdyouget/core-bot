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

test('M05 | rejected synthetic samples in notes, topics, results, merge, export and lookup',async t=>{
 const dir=await temp(t),{j,run}=await memory(dir)
 const sources=[]
 for(const content of ['周报先写日期','会议纪要先写地点'])sources.push((await run('save_memory',{content})).entry)
 const samples=["云账号 AKIA"+"X1".repeat(8),"Slack xoxb-00000000-fakevalue","postgres://admin:pass@host/db","https://user:p%40ss@localhost","eyJhbGciOiJIUzI1NiJ9.eyJkZW1vIjoxfQ.fake_signature","AIza"+"X".repeat(35),"测试口令是 Example99","口令：demo"]
 const fingerprint=j.fingerprint;let refusals=0
 for(const content of samples){
 for(const [name,args] of [['save_memory',{content}],['save_memory',{topic:content,content:'标题'}],['save_digest',{summary:content}],['compact_memory',{combine:{sources,content}}]]){
 await assert.rejects(run(name,args),e=>/凭据/.test(e.message)&&!e.message.includes(content));refusals++}
 assert.equal(j.fingerprint,fingerprint)
 const hits=await run('search_memory',{query:content})
 assert.ok(!JSON.stringify(hits).includes(content));assert.ok(!(await fs.readFile(j.file,'utf8')).includes(content))
 }
 const other=(await memory(join(dir,'other'),'other')).j
 await other.import(j.export());assert.equal(j.fingerprint,other.fingerprint);assert.equal(other.active().length,2)
 info('M05',{samples:samples.length,refusals,normal:other.active().length,leak:0})
})
for(const [total,pcount] of [[20,16],[20,1],[1,16]])test('M06 | context '+total+'/'+pcount,async t=>{
 const {j,run,prompt}=await memory(await temp(t));const labels={}
 for(const [group,num] of [['G',total],['X',pcount],['Y',16]])for(const kind of ['memory','result']){
 for(let n=0;n<num;n++){
 const key='QA'+group+kind+n+'END'
 const {entry}=await j.save({kind,content:key,distinct:true,...(group==='G'?{scope:'global'}:{scope:'project',targetServerId:group==='X'?'pc':'mac',projectId:'same',projectName:'Control'})})
 labels[key]=entry.id
 }}
 for(const sel of [undefined,'pc']){
 const content=prompt(sel),seen=content.match(/QA[GXY](?:memory|result)\d+END/g)||[]
 for(const [kind,limit,reserve] of [['memory',12,8],['result',5,4]]){
 const items=seen.filter(x=>x.includes(kind)),q=sel?Math.min(pcount,Math.max(reserve,limit-total)):0
 info('M06',{total,pcount,sel:sel||'global',kind,keys:items,records:items.map(k=>labels[k])})
 assert.equal(items.length,Math.min(limit,total+(sel?pcount:0)));assert.equal(items.filter(x=>x.includes('QAX')).length,q);assert.ok(!items.some(x=>x.includes('QAY')))}
 }
 const saved=await run('save_memory',{topic:'qa-new',content:'青石标题更新'})
 const hits=await run('search_memory',{query:'青石标题更新'})
 assert.ok(hits.entries.some(x=>x.id===saved.entry.id));info('M06',{fresh:saved.entry.id})
})
test('M08 | 300 rows, interrupted pull and push, changes, deletion and legacy fallback',async t=>{
 const root=await temp(t),[a,b,c]=await Promise.all(['a','b','c'].map(async x=>(await memory(join(root,x),x)).j))
 const frame={version:3,records:Array.from({length:300},(_,n)=>({id:'id'+n,revision:'rev'+n,content:'row'+n,kind:'memory',scope:'global',removed:false,updatedAt:now,originServerId:'a'}))}
 await a.import(frame)
 for(const [x,y] of [[a,b],[b,a]]){
 let n=0
 await assert.rejects(reconcileMemory(x,async q=>{if(q.after||q.batch?.offset){n++;throw Error('offline')}return exchange(y,q)}),/offline/)
 info('M08',{initiator:x===a?'a':'b',break:n,remaining:b.active().length,version:b.version});assert.equal(b.active().length,0)
 }
 const sync=(x,y)=>reconcileMemory(x,q=>exchange(y,q))
 let page=0
 await reconcileMemory(b,async q=>{if(q.after){page++;if(page===1)await a.forget("id0","rev0")
 await a.save({scope:'global',topic:'m08-'+page,content:'new '+page,distinct:true})
 await a.save({scope:'global',updates:'id'+page,expectedRevision:'rev'+page,content:'edited '+page,distinct:true})}
 return exchange(a,q)})
 assert.ok(page>=1);await sync(b,a);assert.equal(b.fingerprint,a.fingerprint)
 await b.save({scope:'global',content:'reverse change'});await sync(b,a);assert.equal(b.fingerprint,a.fingerprint)
 let sizes=[];await reconcileMemory(a,q=>{const {pullId,...old}=q;if(q.op==='push')sizes.push(q.frame.records.length);return exchange(c,old)})
 const ids=a.active().map(r=>r.id).sort();info('M08',{page,sizes,hashes:[a,b,c].map(x=>x.fingerprint),ids})
 assert.equal(c.fingerprint,a.fingerprint);assert.ok(!ids.includes('id0'));assert.equal(ids.length,new Set(ids).size);assert.ok(sizes.length>1&&Math.max(...sizes)<=8)
})
test('U08 | send/list/manage, others and user protected', async t=>{
 const dir=await temp(t),ch=new Channel(dir,zero),stub={agents:{ref:()=>({send:async()=>{}})}}
 const tools=createCoreBotTools({messages:ch}),run=invoke(tools),other=invoke(tools,'other')
 const user=await ch.send(stub,agentId,'用户正文'),posted=await run('send_message',{text:'主动答复'})
 const edit=(messageId,action='edit')=>({messageId,text:'修订内容',action})
 await assert.rejects(run('manage_message',edit(user.messageId)))
 await assert.rejects(other('manage_message',edit(posted.messageId)))
 await run('manage_message',edit(posted.messageId));const list=await run('list_messages')
 assert.equal(list[1].text,'修订内容');await run('manage_message',edit(posted.messageId,'recall'))
 const after=await run('list_messages');assert.equal(after.length,1);info('U08',{before:list,after})
})
