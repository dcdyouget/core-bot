import {screen,wait} from './screen.mjs'
import assert from 'node:assert/strict'
const name=process.argv[2]
const suite=async({js,call,click,mouse,key,pick,type,shot,size,reset,projection,save,fp})=>{
 const items=[],details={}
 const model='选择模型（'+projection.available[0].model+'）', second=projection.available[1]
 const quote=JSON.stringify
 const enter=async t=>{await click('input');await type(t)}
 const snap=()=>js('profile()'),state=()=>js('safeState()'),reqs=()=>js('requests'),num=()=>js('requests.length')
 const finish=async(n,kind='ack',reason)=>{await js('done('+n+','+quote(kind)+','+quote(reason)+');void 0');await wait(60)}
 const choose=async(a,b)=>{await click(a);await click(b)}
 const cfg=async()=>{await choose('思考程度','high');await choose('加速','快速');await choose('项目权限','仅问答，禁止项目执行');await choose('上下文窗口详情','附带历史与记忆')}
 const press=async()=>{await click('发送');await wait(30)}
 const quiet=async()=>{await mouse(1,2,false);await wait(68)}
 const label=async name=>js('detail(find('+quote(name)+'))')
 const file=async k=>{if(k==='pick'){await click('添加本机问答附件');assert(await pick())}else await js("paste('"+k+"');void 0");await wait(115)}
 const photo=async n=>{await quiet();await shot(n)}
 const check=async(id,title,run)=>{
  const start=await num()
  const data=details[id]={}
  let status='passed',message=''
  try{await run(data);assert.deepEqual(await js('qaErr'),[]);assert.deepEqual(await js('[...pending.keys()]'),[])}
  catch(e){
   status=e.code==='ERR_ASSERTION'?'failed':'skipped'
   message=String(e.message).slice(0,270)
   data.atFailure=await snap().catch(()=>null)
   await shot('review-'+id).catch(()=>{})
   await js("for(const n of [...pending.keys()])done(n,'throw','handler_error');void 0")
   await wait(55)
  }
  data.requestIndices=Array.from({length:(await num())-start},(_,i)=>start+i)
  items.push({name:id+' '+title,status,message})
  save('tests',items);save('cases',details);save('requests',await reqs())
  console.log(id,status,message.slice(0,95))
 }
 await check('Q01','实际组件宽屏八项、可见图标和命中区域',async d=>{
  d.empty=await label('发送')
  await enter('QA')
  await photo('wide')
  await shot('wide-bar',{x:16,y:649,width:784,height:130})
  d.bar=(await js('bars()')).slice(-8)
  assert(d.empty.disabled)
  assert.deepEqual(d.bar.map(x=>x.label),['添加本机问答附件',model,'思考程度','项目权限','加速','上下文窗口详情','开始听写','发送'])
  assert(d.bar.every(b=>!b.disabled&&b.hit&&b.tab===0&&b.rect[2]>16&&b.rect[3]>=28&&(b.svg>0||b.label==='上下文窗口详情')))
 })
 await check('Q02','第一条未回执时第二条独立发出、乱序回挂和重开',async d=>{
  await reset('actual')
  const n=await num()
  await enter('QA长问一');await click('发送');await type('QA短问二');await key('Enter');await wait(125)
  d.pending=await snap();d.requests=await reqs()
  await photo('two-pending')
  const pair=d.requests.slice(n)
  assert.equal(pair.length,2)
  assert(pair.every(x=>x.method==='core-bot.send-message'&&x.valid&&!x.finished&&x.payload.provider===projection.available[0].id))
  assert.equal(new Set(pair.map(x=>x.payload.clientMessageId)).size,2)
  assert.deepEqual(pair.map(x=>x.payload.text),['QA长问一','QA短问二'])
  assert.deepEqual(d.pending.pending,[n,n+1])
  assert.equal(d.pending.draft,'')
  await finish(n+1);d.reverse=await state()
  await finish(n)
  await js('echo(['+n+','+(n+1)+']);void 0');await wait(260)
  d.hooks=await js('snap.messages.filter(m=>m.role==="bot").map(x=>x.replyToMessageId)')
  d.after=await snap()
  await photo('two-return')
  await js("draw({messageRevision:'reopened'});void 0");await wait(120)
  d.visible=await js("document.body.innerText")
  assert.deepEqual(d.hooks,pair.map(x=>x.payload.clientMessageId).reverse())
  for(const i of [n,n+1])assert.equal(d.visible.split('合成回执·'+i).length,2)
  assert.equal(d.after.outbox.length,0);assert.equal(await num(),n+2)
 })
 await check('Q03','真实页面切换思考、加速、权限、上下文并核对两次请求快照',async d=>{
  await reset('actual');await enter('QA参数一')
  await click('思考程度');d.efforts=await js('labels()');await photo('efforts');await click('high')
  await click('加速');await photo('speed-menu');await click('快速')
  await choose('项目权限','仅问答，禁止项目执行')
  await click('上下文窗口详情');d.context=await snap();await photo('context');await click('附带历史与记忆')
  await photo('configured')
  const n=await num()
  await press()
  await enter('QA参数二');await choose('思考程度','模型默认');await choose('加速','正常')
  await choose('项目权限','项目 · 自动审查');await choose('上下文窗口详情','附带历史与记忆');await press()
  d.requests=(await reqs()).slice(n)
  await finish(n+1);await finish(n)
  assert(d.requests.every(x=>x.valid))
  assert.deepEqual(d.requests.map(r=>r.payload.mode),['chat','auto-review'])
  assert.deepEqual(d.requests.map(r=>r.payload.composer),[{thinkingOptionId:'high',fastMode:true,includeContext:false},{fastMode:false}])
  assert(projection.available[0].thinkingOptions.every(t=>d.efforts.includes(t.id)))
 })
 await check('Q04','投影目录切模型、保留草稿、清不兼容选项、保留禁带历史',async d=>{
  await reset('synthetic');await enter('QA切换');await cfg()
  await choose(model,second.label)
  d.after=await snap()
  d.usageHidden=!d.after.body.includes('25%')
  d.disabled=await js('bars().filter(b=>b.disabled).map(b=>b.label)')
  await photo('changed-model')
  const n=await num();await press();d.request=(await reqs())[n];await finish(n)
  assert.equal(d.request.payload.provider,second.id)
  assert.deepEqual(d.request.payload.composer,{includeContext:false})
  assert(d.usageHidden&&d.after.draft==='QA切换'&&d.disabled.length>=2)
 })
 await check('Q05','显式模型从目录消失及空目录均不静默换模型',async d=>{
  await reset('synthetic')
  const n=await num()
  await choose(model,second.label);await enter('QA不可用')
  await js('draw({availableProviders:[first]});void 0');await wait(65);await press()
  d.before=await snap()
  await reset('none');await enter('QA空目录');await press()
  d.empty=await snap()
  assert.equal(await num(),n);assert.equal(d.before.draft,'QA不可用');assert.equal(d.empty.draft,'QA空目录')
 })
 await check('Q06','加速 priority、正常 default、缺省与无效能力',async d=>{
  d.speed=projection.speed;d.resolved=projection.resolved;d.usage=projection.usage
  assert.equal(d.resolved.true.serviceTier,'priority');assert.equal(d.resolved.false.serviceTier,'default');assert.deepEqual(d.resolved.undefined,{})
  assert(['missing','double','unavailable'].every(k=>d.resolved[k].problem))
  assert(!d.usage.stale&&!d.usage.newAgent&&d.usage.afterAborted.tokens===25)
 })
 await check('Q07','TXT 真实选择、附件隔离、普通问答不夹带、私密回执',async d=>{
  await reset('actual');await enter('QA附件');await file('pick')
  await click('上下文窗口详情');d.context=await snap();d.checkbox=await label('附带历史与记忆')
  await photo('private-context');await key('Escape')
  const n=await num();await press();await enter('QA普通');await press()
  d.pair=(await reqs()).slice(n)
  await finish(n+1);await finish(n,'done')
  d.after=await snap()
  await photo('private-versus-ordinary')
  const [a,b]=d.pair
  assert(a.valid&&b.valid&&a.method==='core-bot.private-question'&&a.payload.attachment.kind==='text'&&a.payload.composer?.includeContext!==true&&a.payload.hostId==='local')
  assert(b.method==='core-bot.send-message'&&!b.payload.attachment&&!b.payload.composer)
  assert(d.checkbox.disabled&&!d.context.body.includes('25%')&&d.after.outbox.length===1&&d.after.privateCards.length===1)
 })
 for(const [id,kind] of [['Q08','png'],['Q09','jpeg']])await check(id,kind+' 粘贴、预览、清除历史参数与受限通道',async d=>{
  await reset('actual')
  await enter('QA图片');await cfg();await file(kind);d.ready=await snap()
  await photo('preview-'+kind)
  const n=await num();await press();d.req=(await reqs())[n];await finish(n,'done')
  assert.equal(d.req.payload.attachment.kind,'png');assert(d.req.valid)
  assert.deepEqual(d.req.payload.composer,{thinkingOptionId:'high',fastMode:true,includeContext:false})
  assert.equal(d.req.method,'core-bot.private-question')
 })
 await check('Q10','附件超限及移除保护已有草稿',async d=>{
  await reset('actual')
  const n=await num();await enter('QA保留');await file('huge')
  d.blocked=await label('发送');await key('Enter');await photo('limit')
  await click('取消附件');await file('text');await click('移除附件')
  d.restored=await state()
  assert(d.blocked.disabled&&d.restored.draft==='QA保留'&&!d.restored.attachment);assert.equal(await num(),n)
 })
 await check('Q11','附件断路只查同号回执、取回不重发、确认前锁定',async d=>{
  await reset('actual')
  await enter('QA待确认');await file('text')
  const n=await num();await press();await finish(n,'throw')
  d.error=await snap();await click('只查回执');await finish(n+1,'unknown')
  await click('取回草稿（上次可能已发送）');d.retrieved=await state();await photo('recovered')
  d.disabled=(await label('发送')).disabled;await key('Enter')
  const pair=(await reqs()).slice(n);d.ops=pair.map(p=>p.payload.op)
  assert.equal(pair[0].payload.clientMessageId,pair[1].payload.clientMessageId)
  assert.deepEqual(d.ops,['submit','read']);assert(!pair[1].payload.attachment&&!pair[1].payload.text)
  assert(d.disabled&&d.retrieved.draft==='QA待确认'&&d.retrieved.uncertain&&d.retrieved.attachment==='text')
  await click('已核对，允许再次提交');assert(!(await label('发送')).disabled);assert.equal(await num(),n+2)
 })
 await check('Q12','附件显式拒绝后取回，恢复附件并保持原模型作用域',async d=>{
  await reset('actual');await enter('QA附件取回');await choose('思考程度','high');await file('text')
  const n=await num();await press();await finish(n,'rejected',projection.reasons.effort)
  await choose(model,second.label)
  await click('取回草稿')
  d.now=await snap();d.provider=await js('store().get().provider??first.id')
  d.original=(await reqs())[n].payload.provider
  await photo('attachment-retake')
  assert.equal(await num(),n+1);assert.equal(d.now.draft,'QA附件取回')
  assert(d.now.attachment==='text'&&d.provider===d.original)
 })
 await js("app.unmount();void 0")
 return {count:items.length,root:fp.root,failed:items.filter(t=>t.status!=='passed').map(t=>t.name)}
}
const results=await screen(suite,name)
console.log(results.result)
