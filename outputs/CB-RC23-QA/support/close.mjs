import {readFileSync} from 'node:fs'
import {screen,wait} from './screen.mjs'
import assert from 'node:assert/strict'
import {server} from './product.mjs'
const {MessageInbox}=server('server/message-inbox')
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
  await shot('wide-bar',{x:0,y:650,width:816,height:128})
  await js("area().blur();void 0");await wait(80);await shot('desktop',{x:0,y:650,width:816,height:128})
  d.bar=(await js('bars()')).slice(-8)
  assert(d.empty.disabled)
  assert.deepEqual(d.bar.map(x=>x.label),['添加本机问答附件',model,'思考程度','项目权限','加速','上下文窗口详情','开始听写','发送'])
  assert(d.bar.every(b=>!b.disabled&&b.hit&&b.tab===0&&b.rect[2]>16&&b.rect[3]>=28&&(b.svg>0||b.label==='上下文窗口详情')))
 })
 await check('Q02','第一条未回执时第二条独立发出、乱序回挂和快照刷新',async d=>{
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
  await photo('configured');await shot('desktop-fast',{x:0,y:650,width:816,height:128})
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
 await check('Q13','取回先前附件时原模型消失，禁止自动改派',async d=>{
  await reset('synthetic');await enter('QA下架');await file('text')
  const n=await num();await press();await finish(n,'rejected',projection.reasons.model)
  await js('draw({availableProviders:[second]});void 0');await wait(75)
  await click('取回草稿');d.after=await snap()
  await click('input');await key('Enter');d.end=await snap()
  assert.equal(await num(),n+1);assert.equal(d.end.attachment,'text');assert.equal(d.end.draft,'QA下架')
  assert(d.end.notices.some(x=>x.includes('模型')))
 })
 await check('Q14','普通消息未派发原因分类及自动取回',async d=>{
  const categories=['primary','mode','unknown','model','effort']
  for(const k of categories){
   await reset('actual');await enter('QA拒绝'+k);const n=await num();await press();await finish(n,'refusal',projection.reasons[k])
   d[k]=await state()
   assert.equal(d[k].draft,'QA拒绝'+k);assert.equal(d[k].outbox.length,0);assert(d[k].notices.some(m=>m.includes(projection.reasons[k])))
  }
 })
 await check('Q15','拒绝发生时已有新草稿，取回不覆盖',async d=>{
  await reset('actual');await enter('QA旧');const n=await num();await press();await type('QA新');await finish(n,'refusal',projection.reasons.model)
  d.before=await snap();await click('取回原文');d.protected=await snap()
  await photo('draft-blocked')
  assert.equal(d.protected.draft,'QA新')
  await click('input');for(let i=0;i<3;i++)await key('Backspace')
  await click('取回原文');d.end=await state()
  assert.equal(d.end.draft,'QA旧');assert.equal(await num(),n+1)
 })
 await check('Q16','网络异常与明确拒绝分流、同号重试',async d=>{
  await reset('actual');await enter('QA断线');const n=await num();await press();await finish(n,'throw','plugin.rpc handler_error QA-HIDDEN')
  d.before=await snap();await photo('unknown');await click('重试');d.attempt=(await reqs()).slice(n);await finish(n+1)
  assert.equal(d.before.draft,'');assert(!d.before.body.includes('QA-HIDDEN'))
  assert(d.before.body.includes('未能确认')&&!d.before.buttons.includes('取回原文'))
  assert.deepEqual(d.attempt[0].payload,d.attempt[1].payload)
 })
 await check('Q17','八项 Tab 与 Shift+Tab、展开关闭和焦点记录',async d=>{
  await reset('actual');await enter('QA键盘')
  d.forward=[];d.reverse=[]
  for(let i=0;i<8;i++){await key('Tab');d.forward.push(await js('focusName()'))}
  for(let i=0;i<8;i++){await key('Tab',8);d.reverse.push(await js('focusName()'))}
  d.panel={}
  for(const [slot,k] of [[2,'Enter'],[3,'Space'],[4,'Enter'],[5,'Space'],[6,'Enter']]){
   await click('input')
   for(let j=0;j<slot;j++)await key('Tab')
   const x={anchor:await js('focusName()'),key:k}
   await key(k);x.opened=(await js('labels()')).length>11;x.openFocus=await js('focusName()');x.expanded=await js("document.querySelectorAll('[aria-expanded=true]').length")
   await key('ArrowDown');x.afterArrow=await js('focusName()');await key('Tab');x.afterTab=await js('focusName()')
   await key('Escape');x.closed=(await js('labels()')).length===11;x.afterEsc=await js('focusName()')
   d.panel[slot]=x
  }
  assert.deepEqual(d.forward,['添加本机问答附件',model,'思考程度','项目权限','加速','上下文窗口详情','开始听写','发送'])
  assert.deepEqual(d.reverse,[...d.forward.slice(0,7).reverse(),'input'])
  assert(Object.values(d.panel).every(x=>x.opened&&x.closed))
 })
 await check('Q18','键盘菜单焦点和原生选择路径',async d=>{
  await reset('actual');await enter('QA聚焦')
  for(let j=0;j<3;j++)await key('Tab')
  await key('Space');d.open=await js('focusName()')
  await key('ArrowDown');d.arrow=await js('focusName()')
  await key('Tab');d.tab=await js('focusName()');await shot('keyboard-tab')
  await key('Escape');d.afterEsc=await js('focusName()')
  await click('input');for(let j=0;j<3;j++)await key('Tab')
  await key('Enter');d.backwards=[]
  for(let j=0;j<13;j++){await key('Tab',8);let a=await js('focusName()');d.backwards.push(a);if(a==='high'){await key('Enter');break}}
  d.afterChoice=await state()
  d.triggerExpanded=await js("find('思考程度').getAttribute('aria-expanded')");assert.equal(d.afterEsc,'思考程度','Escape 应将焦点还给思考程度触发器');assert([d.arrow,d.tab].some(k=>['low','high','模型默认','medium'].includes(k)))
 })
 await check('Q19','Shift+Enter、合成输入保护、Enter 与组合快捷键',async d=>{
  await reset('actual');const n=await num()
  await enter('QA一');await key('Enter',8);await type('二')
  d.edited=await state()
  await js("area().dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',code:'Enter',isComposing:true,keyCode:229,bubbles:true,cancelable:true}));void 0")
  await wait(50);assert.equal(await num(),n);assert.equal(d.edited.draft,'QA一\n二')
  await key('Enter');await finish(n)
  await js("localStorage.setItem('@paseo:app-settings',JSON.stringify({sendShortcut:'mod-enter'}))")
  await enter('QA快捷键');await key('Enter');d.combo=await state()
  assert.equal(await num(),n+1)
  await key('Enter',2);d.requests=(await reqs()).slice(n)
  await js("localStorage.removeItem('@paseo:app-settings')");await finish(n+1)
  assert.equal(d.requests[1].payload.text,'QA快捷键')
 })
 await check('Q20','项目权限缺失、普通问答可用、禁止代批或提升',async d=>{
  await reset('actual','{projectBlockedReason:projection.reasons.primary,projectMode:undefined}')
  await enter('QA权限');await click('项目权限');d.panel=await snap();d.rows=await js('bars()')
  await photo('permission-ceiling')
  await key('Escape');await click('工具');await click('执行项目任务');d.action=await snap()
  await click('工具');await click('input');const n=await num()
  await key('Enter');d.request=(await reqs())[n]
  if(d.request)await finish(n)
  assert(d.panel.body.includes('主会话')||d.panel.notices.length>0)
  assert(d.request&&d.request.payload.tool===undefined&&d.request.payload.provider===projection.available[0].id)
  assert(!['auto','auto-review'].includes(d.request.payload.mode))
 })
 await check('Q21','本机项目选项与仅问答限制、项目不沿用历史',async d=>{
  await reset('actual',"{botProvider:first.id}")
  await js("store().set({target:{serverId:'local',projectId:'qa-p',rootPath:'/qa-only',label:'QA'}});void 0")
  await wait(75)
  await enter('QA项目');await click('工具');await click('执行项目任务')
  d.ready=await snap()
  await click('上下文窗口详情');d.ctx=await snap();d.toggle=await label('附带历史与记忆');await key('Escape')
  await choose('思考程度','high');await choose('加速','快速')
  const n=await num();await press();d.request=(await reqs())[n];if(d.request)await finish(n)
  assert(d.toggle.disabled&&!d.ctx.body.includes('25%'))
  assert(d.request&&d.request.payload.tool==='corebot_dispatch_worker'&&d.request.payload.projectId==='qa-p'&&d.request.payload.composer?.fastMode)
  await choose('项目权限','仅问答，禁止项目执行');await click('工具');await click('执行项目任务')
  d.blocked=await snap();assert(!await js('!!store().get().tool'))
 })
 await check('Q22','真实浏览器禁用麦克风策略下保留草稿',async d=>{
  await reset('actual');const n=await num();await enter('QA语音')
  assert(await js("document.featurePolicy.allowsFeature('microphone')===false"))
  await click('开始听写');await wait(265)
  d.denial=await state();assert.equal(d.denial.draft,'QA语音');assert.equal(await num(),n)
  assert(d.denial.notices.some(x=>/麦克风|听写/.test(x)))
 })
 await check('Q23','合成静音源经过真实 AudioContext 采集、取消、转写确认及编辑',async d=>{
  await reset('actual');const n=await num()
  await js("window.qaStreams=[];window.fakeAudio=[];Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:{getUserMedia:async()=>{const c=new AudioContext({sampleRate:16000});fakeAudio.push(c);const out=c.createMediaStreamDestination(),src=c.createConstantSource();src.offset.value=0;src.connect(out);src.start();await c.resume();qaStreams.push(out.stream);return out.stream}}});void 0")
  await enter('QA语音');await click('开始听写');await wait(300);d.recording=await snap()
  await photo('recording');await click('取消录音')
  d.cancel=await state();assert.equal(await num(),n)
  await click('开始听写');await wait(520);await click('结束听写');await wait(120)
  d.req=(await reqs())[n];d.pending=await snap()
  assert.equal(d.req?.method,'core-bot.dictation')
  await finish(n,'dictation');await enter('可编辑')
  d.end=await state()
  d.stopped=await js("qaStreams.every(s=>s.getTracks().every(t=>t.readyState==='ended'))")
  await js("Promise.all(fakeAudio.map(c=>c.close())).then(()=>true)")
  await photo('dictation-draft')
  assert(d.req.valid&&d.req.payload.audioBytes>3200)
  assert(d.end.draft.includes('合成听写')&&d.end.draft.includes('可编辑')&&d.stopped&&d.cancel.draft==='QA语音')
  assert.equal(await num(),n+1)
 })
 await check('Q24','系统听写降级草稿取消、确认和禁止自动发送',async d=>{
  await js("Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:undefined});void 0")
  await reset('actual');const n=await num()
  await enter('QA原稿');await click('使用系统键盘听写');await type('取消');await click('取消听写');d.cancel=await state()
  await click('使用系统键盘听写');await type('确认');await photo('dictation-fallback');await click('确认写入草稿')
  d.end=await state();await js("delete navigator.mediaDevices")
  assert.equal(d.cancel.draft,'QA原稿');assert(d.end.draft.includes('确认'));assert.equal(await num(),n)
 })
 await check('Q25','390 宽度，折叠菜单内选择思考、权限和加速再发送',async d=>{
  await js("delete navigator.mediaDevices");await size(390,844);await reset('actual');await wait(175)
  await enter('QA');await photo('narrow');await js('area().blur();void 0');await wait(80);await shot('narrow-bar',{x:0,y:712,width:390,height:128})
  d.bar=(await js('bars()')).slice(-5)
  await click(model);d.options=await js('labels()');await photo('narrow-models')
  await click(d.options.find(x=>x.startsWith('思考程度 ·')));await click('high')
  await click(model);await click(d.options.find(x=>x.startsWith('项目权限 ·')));await click('仅问答，禁止项目执行')
  await click(model);await click(d.options.find(x=>x.startsWith('加速 ·')));await click('快速')
  await photo('narrow-full');const n=await num();await press()
  d.req=(await reqs())[n];if(d.req)await finish(n)
  assert(d.bar.every(b=>b.hit&&b.rect[0]>=0&&b.rect[0]+b.rect[2]<=390))
  assert(d.req&&d.req.payload.mode==='chat'&&d.req.payload.composer?.fastMode&&d.req.payload.composer?.thinkingOptionId==='high')
 })
 await check('Q26','五种宽度中心可点击，边缘对照官方原生命中区域',async d=>{
  const reference=JSON.parse(readFileSync('baselines/codex-edge/index.json','utf8'))
  for (const width of [320,390,640,720,816]){
   await size(width,740);await reset('actual');await enter('QA');await wait(110)
   const list=await js("bars().slice(3)")
   const edge=await js("(()=>{const [a,b]=all().slice(3),r=a.getBoundingClientRect(),s=b.getBoundingClientRect(),x=r.right-1,y=r.y+r.height/2,e=document.elementFromPoint(x,y);return {plus:[r.left,r.right],model:[s.left,s.right],overlap:r.right-s.left,x,y,target:a.contains(e)?'attachment':b.contains(e)?'model':'outside'}})()")
   const ref=reference.views.find(x=>x.result.width===width)?.result.hit
   d[width]={list,edge,ref}
   if(width===320||width===720)await photo('width-'+width)
   assert(list.every((b,i)=>b.hit&&b.rect[0]>=0&&b.rect[0]+b.rect[2]<=width&&(!i||b.rect[0]+(i===1?2:0)>=list[i-1].rect[0]+list[i-1].rect[2])))
   if(ref){assert(edge.overlap<=ref.overlap);if(edge.overlap>0)assert.equal(edge.target,ref.target)}
  }
 })
 await check('Q27','已拒附件切换到无档位模型、手动重发仍走原模型与原设置',async d=>{
  await size(816,780);await reset('synthetic')
  await enter('QA附件参数');await choose('思考程度','high');await choose('加速','快速');await file('text')
  const n=await num()
  await press();await finish(n,'rejected',projection.reasons.effort)
  await choose(model,second.label);await click('取回草稿');d.restored=await snap()
  assert.equal(await num(),n+1)
  await photo('retake-fixed');await press();d.requests=(await reqs()).slice(n);await finish(n+1,'done')
  const [a,b]=d.requests.map(x=>x.payload)
  assert.equal(a.provider,b.provider);assert.deepEqual(a.composer,b.composer);assert.equal(b.composer.includeContext,false)
  assert(d.restored.buttons.includes(model));assert.equal(b.text,a.text)
 })
 await check('Q28','同窗十次连续发出，RPC 反序受理、卸载重开核对',async d=>{
  await reset('actual')
  const n=await num()
  await click('input')
  for(let i=0;i<10;i++){await type(['hi','你好','糯米好'][i]??'QA'+i);await key('Enter')}
  d.outbox=await state();d.sent=(await reqs()).slice(n)
  assert.equal(d.sent.length,10);assert.equal(new Set(d.sent.map(x=>x.payload.clientMessageId)).size,10)
  assert(d.sent.every(x=>x.valid&&x.method==='core-bot.send-message'&&!x.finished))
  await js('for(let j=9;j>=0;j--){done('+n+'+j)};void 0')
  await wait(90)
  await js('echo('+JSON.stringify(Array.from({length:10},(_,i)=>i+n))+');void 0')
  await wait(180)
  await js('app.render(null);void 0');await wait(90)
  await js('draw();void 0');await wait(210)
  d.after=await state()
  d.counts=await js("snap.messages.filter(m=>m.role==='bot').map(m=>({visible:document.body.innerText.split(m.text+'\\n').length-1,replyTo:m.replyToMessageId}))")
  d.renders=await js("snap.messages.filter(m=>m.role==='bot').map(m=>document.body.innerText.split('\\n').filter(t=>t===m.text).length)")
  await photo('ten-after-remount')
  assert.equal(await num(),n+10);assert.equal(d.after.outbox.length,0)
  assert(d.renders.length===10&&d.renders.every(c=>c===1))
 })
 await check('Q29','转写等待中取消，迟到回执不污染下一条草稿',async d=>{
  await reset('actual')
  await js("Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:{getUserMedia:async()=>{const c=new AudioContext({sampleRate:16000});fakeAudio.push(c);const out=c.createMediaStreamDestination(),src=c.createConstantSource();src.offset.value=0;src.connect(out);src.start();await c.resume();qaStreams.push(out.stream);return out.stream}}});void 0")
  const n=await num()
  await enter('QA旧');await click('开始听写');await wait(515);await click('结束听写');await wait(120)
  d.processing=await snap();await click('取消录音');await enter('新')
  d.before=await state();await finish(n,'dictation');d.after=await state()
  await js("Promise.all(fakeAudio.filter(c=>c.state!=='closed').map(c=>c.close())).then(()=>true)")
  await js('delete navigator.mediaDevices')
  assert.equal(d.before.draft,d.after.draft);assert(!d.after.draft.includes('合成听写'));assert.equal(await num(),n+1)
 })
 await check('Q30','16kHz 不可用时回落系统听写，保留原草稿',async d=>{
  await reset('actual');await enter('QA降级');const n=await num()
  await js("window.RealAudio=window.AudioContext;window.AudioContext=class extends RealAudio{constructor(){super({sampleRate:48000})}};void 0")
  await click('开始听写');await wait(170)
  d.now=await snap()
  await photo('no-16k')
  await js("window.AudioContext=window.RealAudio;void 0")
  assert(d.now.buttons.includes('使用系统键盘听写'));assert.equal(d.now.draft,'QA降级')
  assert.equal(n,await num())
 })
 await check('Q31','仅问答模式禁止写入，真实 MessageInbox 拒发并恢复原文',async d=>{
  await size(816,780);await reset('actual',"{botProvider:first.id}")
  await js("store().set({target:{serverId:'local',projectId:'qa-p',rootPath:'/qa-only',label:'QA'}});void 0")
  await wait(70)
  const t='修改QA临时文件'
  const n=await num()
  await choose('项目权限','仅问答，禁止项目执行')
  await enter(t);await press()
  d.request=(await reqs())[n]
  assert.equal(d.request?.payload?.mode,'chat')
  const u=d.request.payload
  let writes=0,launches=0
  const forbid=()=>{writes++;throw Error('unexpected write')}
  const worker=new Proxy({},{get(){launches++;throw Error('unexpected worker')}})
  const inbox=new MessageInbox({getState:()=>({agentId:u.agentId,provider:'codex'}),messages:{readOnly:false,load:async()=>{},local:()=>undefined,acceptIndependent:forbid},assertAction:forbid},{},worker,'local')
  try{
   const a=await inbox.submit(u,{serverId:u.serverId,projectId:u.projectId,projectPath:u.expectedRoot})
   d.refusal={...a,writes,launches}
   assert.equal(a.kind,'not-dispatched')
   assert.equal(a.clientMessageId,u.clientMessageId)
   await js("pending.get("+n+").accept("+quote(a)+");pending.get("+n+").record.finished=now();pending.get("+n+").record.outcome='inbox-not-dispatched';pending.delete("+n+");void 0")
   await wait(110)
   d.end=await snap()
   await photo('write-denied')
   assert.equal(d.end.draft,t);assert(d.end.notices.some(m=>m.includes(a.reason)))
   assert.equal(d.end.outbox.length+writes+launches,0);assert.equal(await num(),n+1)
  } finally {await inbox.dispose()}
 })
 await check('Q32','普通拒发迟于换模型，显式取回才恢复原模型和选项',async d=>{
  await reset('actual');await enter('QA迟到');await choose('思考程度','high');const n=await num()
  await press();await choose(model,second.label)
  await finish(n,'refusal',projection.reasons.effort);d.late=await snap()
  assert.equal(d.late.draft,'');assert(d.late.buttons.some(b=>b?.includes(second.model)))
  await click('取回原文');d.restored=await snap()
  assert.equal(d.restored.draft,'QA迟到');assert(d.restored.buttons.includes(model));assert.equal(d.restored.composer?.thinkingOptionId,'high');assert.equal(await num(),n+1)
 })
 await check('Q33','投影目录的 max、ultra 选择和提交参数',async d=>{
  for(const id of ['max','ultra']){
   await reset('actual');await enter('QA '+id)
   await choose('思考程度',id)
   const n=await num();await press();d[id]=(await reqs())[n];await finish(n)
   assert.equal(d[id].payload.composer.thinkingOptionId,id)
  }
 })
 await js("app.unmount();void 0")
 return {count:items.length,root:fp.root,failed:items.filter(t=>t.status!=='passed').map(t=>t.name)}
}
const results=await screen(suite,name)
console.log(results.result)
