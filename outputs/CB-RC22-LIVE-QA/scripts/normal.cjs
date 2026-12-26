const fs=require('node:fs'),p=require('node:path'),os=require('node:os'),crypto=require('node:crypto'),cp=require('node:child_process'),{pathToFileURL}=require('node:url'),{setTimeout:sleep}=require('node:timers/promises');
module.exports=async({d,id,ids,dep,batch,build,args,expected})=>{
 const [mode,...rest]=args,at=()=>new Date().toISOString(),mark=batch+d,sha=b=>crypto.createHash('sha256').update(b).digest('hex'),disk=f=>sha(fs.readFileSync(f)),check=(v,c)=>{if(!v){let e=Error();e.qa=c;throw e}},validModel=t=>/^codex\/[a-z0-9._-]+$/i.test(t||''),win=d==='W'
 const origin='http://127.0.0.1:6767',out={d,id,mode,at:at(),ok:false,mark,origin,build}
 const err=e=>e.qa||(/未授权|授权已变更|没有权限|未获授权|不允许/.test(e.message)?'access_denied':/模型/.test(e.message)?'model':/只读|隔离/.test(e.message)?'restricted':/连接|超时/.test(e.message)?'connection':e.code||e.name)
 const classify=(t='')=>{for(const [m,k] of [[/只读隔离或工具限制/,'isolation_or_tools'],[/尚未登录/,'not_logged_in'],[/核实本机 Codex 就绪/,'handshake'],[/未能取得终答/,'model_offline'],[/模型未返回终答/,'missing_answer'],[/无法启动|找不到本机 codex/,'binary'],[/代理配置/,'proxy'],[/未授权|授权|权限|只允许查看/,'grant'],[/未启动|不能派发|不可用|无法派发/,'not_started'],[/暂停|失败|重试/,'error']])if(m.test(t))return k;return 'other'}
 const {DaemonClient}=await import(pathToFileURL(dep).href),c=new DaemonClient({url:'ws://127.0.0.1:6767/ws',clientId:'CB-live-'+crypto.randomUUID(),clientType:'cli',capabilities:{projectless_workspaces:true},connectTimeoutMs:5400,reconnect:{enabled:false}})
 const rpc=(method,input={})=>c.invokePluginRpc('core-bot','core-bot.'+method,input),boot=(ensureBot=false)=>rpc('bootstrap',{ensureBot}),conf=async()=> (await c.invokePluginRpc('core-bot','settings.core-bot.read',{})).values
 try{
 await c.connect();const h=await c.listHosts();check(h.self.serverId===id,'wrong_host');out.idMatched=true
 const plugs=(await c.listPlugins()).filter(x=>x.id==='core-bot');check(plugs.length===1&&plugs[0].status==='running','not_running')
 const root=fs.realpathSync(plugs[0].path);out.path=root.replace(os.homedir(),'~');check(!/RC2.*-QA-[WMA]\./.test(root),'qa_root')
 const load=k=>{const f=p.join(root,k);check(fs.realpathSync(f)===f,'link_or_alias');return f}
 check(disk(load('BUILD.json'))===expected['BUILD.json']&&JSON.parse(fs.readFileSync(load('BUILD.json'),'utf8')).build===build,'build_mismatch')
 check(disk(load('runtime.sha256'))===expected['runtime.sha256']&&disk(load('package-lock.json'))===expected['package-lock.json'],'manifest_mismatch')
 const rows=fs.readFileSync(load('runtime.sha256'),'utf8').trim().split(/\r?\n/);check(rows.length===66,'count')
 for(let l of rows){let m=l.match(/^([0-9a-f]{64})  ([a-zA-Z0-9_.\/-]+)$/);check(m&&!m[2].includes('..')&&disk(load(m[2]))===m[1],'runtime_mismatch')}
 out.loaded=true;out.runtime=rows.length;out.runtimeManifest=expected['runtime.sha256'];out.status=plugs[0].status
 const set=await conf(),grants=(set.executionGrants||'').split(/[,，\s]+/).filter(Boolean)
 out.links=Object.entries(ids).filter(([q])=>q!==d).map(([q,v])=>({to:q,connection:h.hosts.find(x=>x.serverId===v)?.status||'unregistered',controlFrom:grants.filter(x=>x.startsWith(v+'/')&&x.endsWith('/control')).length,viewFrom:grants.filter(x=>x.startsWith(v+'/')&&x.endsWith('/view')).length}))
 let curr=await boot(false);check(curr.selfServerId===id,'wrong_plugin')
 const state=s=>({primary:!!s.botAgentId,provider:validModel(s.botProvider)?s.botProvider:'other-or-not-ready',working:!!s.botWorking,readOnly:!!s.historyReadOnly,paused:!!s.botPause,hasEarlier:!!s.hasEarlierMessages,messageCount:s.messages.length,memoryCount:s.memories.length,digestCount:s.digests.length,modelCount:s.availableProviders.filter(x=>validModel(x.id)).length,pending:s.decisions.filter(x=>x.status==='pending').length,initError:!!s.botInitError})
 out.before=state(curr)
 const ensure=async()=>{
  check(!curr.historyReadOnly&&!curr.botWorking&&!curr.botPause,'not_idle')
  if(!curr.botAgentId){check((!set.defaultBotProvider||validModel(set.defaultBotProvider))&&curr.availableProviders.some(x=>validModel(x.id)),'codex_unavailable');curr=await boot(true)}
  check(curr.botAgentId&&!curr.botInitError&&!curr.botWorking&&!curr.botPause,'primary_unavailable');out.providerType=curr.botProvider==='codex'?'family':validModel(curr.botProvider)?'qualified':'other'
  const models=curr.availableProviders.filter(x=>validModel(x.id)&&x.provider==='codex'&&x.model&&x.id==='codex/'+x.model)
  const choice=models.find(x=>x.id===curr.botProvider)||models.find(x=>x.id==='codex/gpt-6.2-sol')||models[0];check(choice,'codex_model_missing');out.requestModel=choice.id;out.state=state(curr)
 }
 const noContext=s=>!s.messages.length&&!s.hasEarlierMessages&&!s.memories.length&&!s.digests.length
 const prompt=(type)=>{const token=mark+'-'+type;let text='【CB实测】'+token+' '+({H:'hi',N:'你好',R:'糯米好',L:'请用四句话描述云朵的四种形状，每句十至十五字，第一行只写',S:'请只回复',U:'你好',V:'糯米好',T:'hi'}[type]||'hi')+(type==='L'||type==='S'?'':'，请仅回复')+' '+token+'-OK';return {token,text}}
 const result=(t,key)=>{const good=t.includes(key+'-OK');return {status:good?'matched':classify(t),expected:good,exact:t.trim()===key+'-OK',characters:t.length}}
 const summarize=(s,r)=>{const a=s.messages.filter(x=>x.id===r.messageId&&x.role==='user'),b=s.messages.filter(x=>x.replyToMessageId===r.messageId&&x.role==='bot');return {userCount:a.length,state:a[0]?.delivery,at:a[0]?.createdAt,task:a[0]?.taskId,executionRef:a[0]?.executionRef,replyCount:b.length,replies:b.map(x=>({id:x.id,reply:x.replyToMessageId,at:x.createdAt,...result(x.text,r.marker)}))}}


 if(mode==='normal'){
  await ensure()
  out.sent=[];out.timeline=[]
  for(const [i,w] of ['hi','你好','糯米好'].entries()){
   const marker=mark+'-Q'+(i+1),text='【CB实测】'+marker+' '+w+'，请计算 '+(12+i)+'+'+(4+i)+'，仅回复 '+marker+'-OK 后紧跟结果，不加空格。',key=crypto.randomUUID()
   const x={marker,at:at(),clientMessageId:key,expected:marker+'-OK'+(16+2*i),input:text}
   out.sent.push(x)
   try{const res=await rpc('send-message',{agentId:curr.botAgentId,provider:out.requestModel,mode:'chat',clientMessageId:key,text})
    x.messageId=res.messageId;x.accepted=at();x.initial=res.message?.delivery
    if(!x.messageId){x.reason='not_accepted';break}
   }catch(e){x.reason=err(e);break}
   await sleep(85)
  }
  const sample=async()=>{const s=await boot(false);check(s.botAgentId===curr.botAgentId,'primary_changed')
   const rows=out.sent.filter(x=>x.messageId).map(x=>{
    const z=summarize(s,x),raw=s.messages.filter(m=>m.role==='bot'&&m.replyToMessageId===x.messageId)
    z.replies.forEach((r,i)=>{r.math=raw[i].text.trim()===x.expected;r.exact=r.math;r.expected=r.math;if(!r.math&&r.status==='matched')r.status='wrong_result';if(r.math)r.validated=x.expected});return z
   });return{at:at(),rows}}
  if(out.sent.some(x=>x.messageId))for(let i=0;i<79;i++){
   let a=await sample();const code=a.rows.map(x=>[x.state,x.replyCount])
   if(JSON.stringify(code)!==JSON.stringify(out.timeline.at(-1)?.states))out.timeline.push({at:a.at,states:code})
   if(a.rows.every(x=>x.replyCount)){await sleep(780);break}
   await sleep(i<7?275:710)
  }
  out.confirm=await sample()
 }
out.ok=true
 }catch(e){out.error=err(e);out.loc=e.stack?.match(/(?:liveQA|\.cjs):\d+/g)?.slice(0,2)}
 finally{await c.close().catch(()=>{});out.end=at()}
 return out
}
