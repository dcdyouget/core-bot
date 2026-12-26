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

 const name='CB-live-'+mark,dir=p.join(fs.realpathSync(os.tmpdir()),name),stamp=p.join(dir,'QA_SENTINEL.txt'),proof=p.join(dir,'cb-live.cjs'),fileToken='PASS-'+crypto.randomBytes(6).toString('hex').toUpperCase()
 const owned=()=>fs.existsSync(stamp)&&fs.realpathSync(dir)===dir&&fs.realpathSync(stamp)===stamp&&fs.readFileSync(stamp,'utf8').startsWith(mark+' PASS-')
 const local=async()=>{const t=(await rpc('list-targets',{localOnly:true})).projects.filter(x=>x.serverId===id&&x.projectName===name&&x.rootPath===dir);check(t.length<=1,'multiple_matches');return t[0]}
 if(mode==='new'){
  await ensure();check(!fs.existsSync(dir),'collision');check(set.workspaceMode==='directory','workspace_mode');check(!curr.historyReadOnly,'read_only')
  const main=(await c.fetchAgent(curr.botAgentId)).agent
  out.mainCodex=main?.provider==='codex';out.restrictedMode=['auto','auto-review'].includes(main?.currentModeId)?main.currentModeId:'other'
  fs.mkdirSync(dir,{mode:0o700});out.testDirectory=name
  fs.writeFileSync(stamp,mark+' '+fileToken+'\n',{flag:'wx',mode:0o600})
  const script="const fs=require('node:fs'),p=require('node:path');console.log(fs.readFileSync(p.join(__dirname,'QA_SENTINEL.txt'),'utf8').trim())\n"
  fs.writeFileSync(proof,script,{mode:0o600,flag:'wx'});out.pre=disk(stamp);out.script=disk(proof)
  const added=await c.addProject(dir)
  out.newId=added?.project?.id||added?.projectId||added?.id
  let t;for(let i=0;i<7&&!t;i++){await sleep(390);t=await local()}
  check(t?.projectId,'unavailable');check(!out.newId||t.projectId===out.newId,'project_id');out.project=t.projectId
  out.hadControl=Object.keys(ids).filter(q=>q!==d&&grants.includes(ids[q]+'/'+t.projectId+'/control'))
 }else if(mode==='peers'){
  let result=await rpc('list-targets',{localOnly:false});out.remote=Object.entries(ids).filter(([q])=>q!==d).map(([q,v])=>{const hits=result.projects.filter(y=>y.serverId===v&&y.projectName==='CB-live-'+batch+q);return {device:q,connection:result.hosts.find(y=>y.serverId===v)?.status||'unregistered',exactProjects:hits.map(y=>y.projectId)}})
 }else{
  check(owned(),'not_owned');let t=await local()
  if(mode==='remove'&&!t&&!rest[0]){out.projectAbsent=true}
  else check(t?.projectId&&t.projectId===rest[0],'project_missing')
  const sentinel=fs.readFileSync(stamp,'utf8').trim(),pid=t?.projectId
  out.project=pid;out.pre=disk(stamp)
  const linked=s=>s.tasks.filter(z=>z.projectId===pid&&z.targetServerId===id)
  if(mode==='run'||mode==='verify'){
   await ensure();const main=(await c.fetchAgent(curr.botAgentId)).agent
   out.mainCodex=main?.provider==='codex';out.restrictedMode=['auto','auto-review'].includes(main?.currentModeId)?main.currentModeId:'other'
   const sample=async()=>{
    const s=await boot(false),q=summarize(s,out.trial),items=linked(s).filter(z=>z.sourceMessageId===out.trial.messageId||z.runSourceMessageId===out.trial.messageId)
    let notes=s.messages.filter(m=>m.role==='bot'&&m.replyToMessageId===out.trial.messageId)
    q.replies=q.replies.map((r,i)=>({id:r.id,reply:r.reply,at:r.at,hasMarker:notes[i].text.includes(mark),hasSentinel:notes[i].text.includes(sentinel),exact:notes[i].text.trim()===sentinel,category:notes[i].text.includes(sentinel)?'sentinel':/无法核实本机会话/.test(notes[i].text)?'main_session_unverified':/受限权限模式|当前权限/.test(notes[i].text)?'mode_unverified':r.status}))
    const tasks=items.map(v=>({task:v.id,run:v.runId,source:v.sourceMessageId,origin:v.execution?.originServerId||v.originServerId||id,target:v.targetServerId,project:v.projectId,job:v.jobId,worker:v.workerAgentId,turn:v.workerTurnId,status:v.status,workerState:v.workerStatus,created:v.createdAt,updated:v.updatedAt}))
    const visible=items.filter(x=>x.workerAgentId&&s.activity?.sessions?.some(y=>y.workerAgentId===x.workerAgentId)).length
    const pending=items.filter(x=>s.decisions.some(y=>y.status==='pending'&&y.taskId===x.id)).length
    return {at:at(),q,tasks,visible,pending}
   }
   if(mode==='run'){
    check(!linked(curr).length,'already_submitted');check(set.workspaceMode==='directory'&&set.defaultPresetId==='implement','unexpected_preset')
    const text='【CB实测】'+mark+' 仅在本次空白测试项目执行一次 node cb-live.cjs。只回复它输出的一行。禁止委派、写入、联网、使用 MCP 或查看其他文件。'
    const input={provider:out.requestModel,tool:'corebot_dispatch_worker',serverId:id,projectId:pid,expectedRoot:dir,agentId:curr.botAgentId,clientMessageId:crypto.randomUUID(),text,mode:out.restrictedMode==='auto-review'?'auto-review':'auto'}
    out.trial={marker:mark,at:at(),clientMessageId:input.clientMessageId,input:text,provider:input.provider,mode:input.mode}
    check(validModel(input.provider)&&(out.mainCodex?out.restrictedMode!=='other':out.providerType==='other'),'provider_disallowed')
    const sent=await rpc('send-message',input);check(!!sent.messageId,'not_accepted');out.trial.messageId=sent.messageId;out.trial.accepted=at()
   }else{check(/^[0-9a-zA-Z+._-]+$/.test(rest[1]),'bad_id');out.trial={marker:mark,messageId:rest[1]}}
   out.samples=[];for(let i=0;i<(mode==='run'?49:1);i++){
    await sleep(i<4?360:880);const v=await sample()
    const key=[v.q.state,v.q.replyCount,v.tasks[0]?.worker,v.tasks[0]?.turn,v.tasks[0]?.status,v.visible,v.pending].join('/')
    if(key!==out.samples.at(-1)?.key)out.samples.push({at:v.at,key})
    if(v.pending||v.q.replyCount&&v.tasks.every(x=>['completed','failed','canceled','blocked'].includes(x.status)))break
   }
   await sleep(550);out.final=await sample()
   for(let r of out.final.tasks){
    if(!r.worker)continue
    const ag=(await c.fetchAgent(r.worker)).agent
    r.agentVerified=ag?.id===r.worker&&ag?.provider==='codex';r.matchDir=ag?.cwd===dir;r.restricted=ag?.currentModeId==='auto'||ag?.currentModeId==='auto-review'
    if(!r.agentVerified||!r.matchDir)continue
    const tl=await c.fetchAgentTimeline(r.worker,{limit:32})
    const ev=(tl.entries||tl.items||[]).filter(a=>a.turnId||a.item?.type)
    r.events=ev.map(e=>[e.timestamp,e.turnId,e.item?.type,e.item?.type==='tool_call'?e.item?.name:undefined]).slice(-16)
    r.scriptTool=ev.filter(e=>e.item?.type==='tool_call'&&JSON.stringify(e.item).includes('cb-live.cjs')).length
    r.toolSentinel=ev.some(e=>['tool_call','tool_result'].includes(e.item?.type)&&JSON.stringify(e.item).includes(sentinel))
   }
   out.post=disk(stamp)
  }else if(mode==='remove'){
   check(disk(stamp)===rest[1]&&disk(proof)===rest[2],'sentinel_drift')
   if(t){const tasks=linked(curr);check(tasks.every(x=>x.sourceMessageId===rest[3]&&['failed','completed','canceled'].includes(x.status)),'active_or_unknown');check(!curr.decisions.some(z=>z.status==='pending'&&tasks.some(x=>x.id===z.taskId)),'pending')
   await c.removeProject(pid,{force:false});await sleep(370);out.projectAbsent=!(await local());check(out.projectAbsent,'still_listed')}
   if(fs.existsSync(dir)){check(owned()&&fs.readdirSync(dir).every(f=>['QA_SENTINEL.txt','cb-live.cjs'].includes(f)),'extra_files');fs.unlinkSync(proof);fs.unlinkSync(stamp);fs.rmdirSync(dir)}out.directoryRemoved=!fs.existsSync(dir)
  }
 }
out.ok=true
 }catch(e){out.error=err(e);out.loc=e.stack?.match(/(?:liveQA|\.cjs):\d+/g)?.slice(0,2)}
 finally{await c.close().catch(()=>{});out.end=at()}
 return out
}
