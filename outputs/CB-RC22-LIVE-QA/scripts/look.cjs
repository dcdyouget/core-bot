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

 const http=require('node:http'),{once}=require('node:events')
 const bd=win?[p.join(process.env.LOCALAPPDATA||'','Programs','Paseo','resources'),p.join(process.env.ProgramFiles||'','Paseo','resources'),p.join(process.env.LOCALAPPDATA||'','Paseo','resources')]:['/Applications/Paseo.app/Contents/Resources']
 const bin=(win?[p.join(process.env.ProgramFiles||'','Google/Chrome/Application/chrome.exe'),p.join(process.env['ProgramFiles(x86)']||'','Microsoft/Edge/Application/msedge.exe')]:['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge']).find(x=>fs.existsSync(x))
 const app=bd.map(x=>p.join(x,'app-dist')).find(x=>fs.existsSync(p.join(x,'index.html')))
 check(app&&bin,'bundled_web_unavailable');out.asset=disk(p.join(app,'index.html'))
 const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.ttf':'font/ttf','.woff2':'font/woff2','.wasm':'application/wasm','.png':'image/png','.ico':'image/x-icon','.svg':'image/svg+xml'}
 const local=http.createServer((req,res)=>{
  try{
   if(req.socket.remoteAddress!=='127.0.0.1'||!['GET','HEAD'].includes(req.method)||req.headers.host!==addr)throw Error()
   const sub=decodeURIComponent(new URL(req.url,base).pathname),f=p.join(app,sub==='/'?'index.html':sub)
   if(!f.startsWith(app+p.sep)||fs.realpathSync(f)!==f||!fs.statSync(f).isFile())throw Error()
   res.setHeader('Content-Type',mime[p.extname(f)]||'application/octet-stream')
   res.setHeader('Content-Security-Policy',"default-src 'self' data: blob:; script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:; style-src 'self' 'unsafe-inline'; connect-src 'self' data: blob: http://localhost:6767 http://127.0.0.1:6767 ws://localhost:6767 ws://127.0.0.1:6767; frame-src 'self' blob:; form-action 'none'; base-uri 'self'; object-src 'none'")
   const v=fs.createReadStream(f);v.on('error',()=>res.destroy());v.pipe(res)
  }catch{res.statusCode=404;res.end()}
 })
 const temp=fs.realpathSync(fs.mkdtempSync(p.join(os.tmpdir(),'CB-live-web-'+mark+'-')))
 let addr,base,browser,call,sid
 try{
 await ensure();local.listen(0,'127.0.0.1');await once(local,'listening');addr='127.0.0.1:'+local.address().port;base='http://'+addr
 out.channel='installed official app-dist · local only · temporary browser profile';out.viewAt=at()
 const env={HOME:temp,USERPROFILE:temp,PATH:process.env.PATH,TMPDIR:temp,TMP:temp,TEMP:temp,LANG:'zh_CN.UTF-8',XDG_CONFIG_HOME:p.join(temp,'cfg'),XDG_CACHE_HOME:p.join(temp,'cache')}
 if(win){for(const k of ['SystemRoot','SystemDrive','ComSpec','WINDIR','PATHEXT','OS','ProgramFiles','ProgramFiles(x86)'])if(process.env[k])env[k]=process.env[k];env.LOCALAPPDATA=p.join(temp,'app');env.APPDATA=p.join(temp,'roam')}
 browser=cp.spawn(bin,['--headless=new','--no-first-run','--disable-background-networking','--disable-sync','--no-default-browser-check','--disable-component-update','--disable-extensions','--disable-gpu','--use-mock-keychain','--remote-debugging-address=127.0.0.1','--remote-debugging-port=0','--window-size=1340,920','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1','--user-data-dir='+p.join(temp,'profile'),'about:blank'],{env,cwd:temp,windowsHide:true,stdio:['ignore','ignore','ignore','pipe','pipe']})
 browser.on('error',()=>{});browser.stdio[3].on('error',()=>{});browser.stdio[4].setEncoding('utf8')
 let port
 for(let i=0;i<36&&!port;i++){await sleep(135);let f=p.join(temp,'profile','DevToolsActivePort');if(fs.existsSync(f)){port=+fs.readFileSync(f,'utf8').split('\n')[0]}}
 check(port,'no_inspector')
 let pages=await (await fetch('http://127.0.0.1:'+port+'/json/list',{signal:AbortSignal.timeout(2300)})).json(),tab=pages.find(t=>t.type==='page'&&t.url==='about:blank');check(tab,'tab_not_ready')
 const socket=new WebSocket(tab.webSocketDebuggerUrl);await new Promise((res,rej)=>{socket.onopen=res;socket.onerror=rej})
 let seq=0,cbs=new Map();socket.onmessage=ev=>{const j=JSON.parse(ev.data);if(j.id&&cbs.has(j.id)){let f=cbs.get(j.id);cbs.delete(j.id);f(j)}}
 call=async(method,params={})=>new Promise((resolve,reject)=>{const key=++seq,tm=setTimeout(()=>reject(Object.assign(Error(),{qa:'cdp_timeout_'+method})),5500);cbs.set(key,m=>{clearTimeout(tm);if(m.error)reject(Object.assign(Error(),{qa:'cdp_'+method}));else resolve(m.result)});socket.send(JSON.stringify({id:key,method,params}))})
 out.browser=(await call('Browser.getVersion')).product
 const get=async expression=>{let r=await call('Runtime.evaluate',{expression,returnByValue:true});if(r.exceptionDetails)throw Object.assign(Error(),{qa:'dom_eval'});return r.result.value}
 const btn=async(names,cmd='hit',kind='button,[role=button]')=>{
  let v=await get('(()=>{let a='+JSON.stringify(names)+';let b=[...document.querySelectorAll('+JSON.stringify(kind)+')].reverse().find(e=>e.offsetWidth&&e.offsetHeight&&[e.getAttribute("aria-label"),e.title,e.childElementCount<1?e.textContent?.trim():null].some(t=>t&&a.includes(t)));if(!b)return null;'+(cmd==='hit'?'b.scrollIntoView({block:"center"});':'')+'let r=b.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()')
  if(!v)return false;if(cmd!=='hit')return true
  for(let type of ['mousePressed','mouseReleased'])await call('Input.dispatchMouseEvent',{type,...v,button:'left',clickCount:1});await sleep(230);return true
 }
 const fld='[aria-label="给 Core Bot 发消息"]',field=JSON.stringify(fld),count=async()=>get('document.querySelectorAll('+field+').length')
 const literal=async l=>get("!!document.evaluate("+JSON.stringify('//*[text()[contains(.,'+JSON.stringify(l)+')]]')+",document,null,XPathResult.FIRST_ORDERED_NODE_TYPE,null).singleNodeValue")
 await call('Page.navigate',{url:base+'/'});await sleep(2720);check(await get('location.origin')===base,'origin')
 out.ws=await call('Runtime.evaluate',{expression:'new Promise(resolve=>{try{let x=new WebSocket("ws://127.0.0.1:6767/ws");x.onopen=()=>{x.close();resolve("open")};x.onerror=()=>resolve("unavailable");setTimeout(()=>{x.close();resolve("timeout")},2400)}catch{resolve("blocked")}})',awaitPromise:true,returnByValue:true}).then(x=>x.result.value)
 out.skip=await btn(['跳过设置','Skip setup','Skip Setup']);await sleep(700)
 const consent=async()=>{if(await literal('Core Bot (core-bot)')&&await literal(id)&&await literal('允许在此应用中运行此插件')){out.localConsent=await btn(['允许','Allow']);await sleep(1350)}}
 await consent()
 for(let i=0;i<8&&await count()===0;i++){if(!out.open)out.open=await btn(['Core Bot','打开 Core Bot'])||await btn(['Core Bot'],'hit','span,div');await sleep(650);if(i===2||i===5)await consent()}
 out.fieldCount=await count();out.controlHints={}
 if(!out.fieldCount){
  for(let hint of ['连接到主机','添加主机','连接','本机','当前主机','输入地址','添加服务器','添加连接','主机','Connect','Add host','Core Bot','127.0.0.1:6767','无法连接','连接失败','工作区','未连接','新建工作区','允许在此应用中运行此插件','localhost:6767','连接到 Paseo','欢迎使用 Paseo','新建连接','本地','设置','使用地址','连接方式','添加','使用','扫码','手动','继续','扫描二维码','无法访问','连接到','新会话','跳过','主机地址','未找到','配对','开始使用','开始','桌面','手机','创建','加入','未选择','扫描','加载','地址','连接主机','添加远程主机','连接服务器','Paseo'])if(await literal(hint))out.controlHints[hint]=true
  out.inputs=await get('document.querySelectorAll("input,textarea").length')
 }
 check(out.fieldCount===1,'no_composer')
 const selected=curr.availableProviders.find(x=>x.id===out.requestModel)
 const model=out.requestModel.slice(6)
 if(!await btn([model],'exists')){out.select=await btn(['选择模型']);if(out.select)out.chosen=await btn([selected.label,model])||await btn([selected.label,model],'hit','div,span')}
 out.modelReady=await btn([model],'exists')
 out.empty=await get('document.querySelector('+field+').value===""')
 out.focus=await get('document.activeElement===document.querySelector('+field+')')
 out.ownMessages=0
 for(let i=1;i<=3;i++)if(await literal(mark+'-Q'+i))out.ownMessages++
 out.noNativeQueue=!(await literal('队列中'))&&!(await literal('Queued messages'))
 if(mode==='submit'){
  check(out.modelReady&&out.empty&&out.ownMessages>0,'context_not_verified')
  check(await literal('只读问答'),'unexpected_mode')
  const records=[];out.submit=records
  for(const type of ['L','S']){
   const {text,token}=prompt(type)
   check(await btn(['给 Core Bot 发消息'],'hit','textarea,input'),'field_lost')
   check(await get('document.querySelector('+field+').value===""'),'not_empty')
   await call('Input.insertText',{text});await sleep(180);check(await get('document.querySelector('+field+').value==='+JSON.stringify(text)),'draft_changed')
   const a={marker:token,at:at(),input:text};records.push(a);check(await btn(['发送']),'no_send')
   a.cleared=await get('document.querySelector('+field+').value===""');check(a.cleared,'not_accepted')
  }
  for(let n=0;n<50;n++){
   const s=await boot(false);check(s.botAgentId===curr.botAgentId,'primary_switched')
   for(let a of records){
    if(!a.messageId){let found=await rpc('search-messages',{agentId:curr.botAgentId,query:a.marker});let own=found.filter(v=>v.role==='user'&&v.preview.includes(a.marker));if(own.length===1){a.messageId=own[0].id;a.clientMessageId=s.messages.find(v=>v.id===a.messageId)?.clientMessageId}}
    if(a.messageId)a.confirm=summarize(s,a)
   }
   if(records.every(a=>a.confirm?.replyCount))break
   await sleep(540)
  }
  for(const a of records)a.bubble=await literal(a.marker)
 }
 }finally{
  if(browser){if(call)await call('Browser.close',{}).catch(()=>{});if(browser.exitCode===null&&!browser.signalCode){await Promise.race([once(browser,'exit').catch(()=>{}),sleep(750)]);if(browser.exitCode===null&&!browser.signalCode)browser.kill()}
   await sleep(350);out.closed=browser.exitCode!==null||!!browser.signalCode}
  local.closeAllConnections();local.close();out.webStopped=!local.listening
  if(out.closed&&fs.realpathSync(temp)===temp&&p.basename(temp).startsWith('CB-live-web-'+mark+'-')){fs.rmSync(temp,{recursive:true,maxRetries:4,retryDelay:110});out.clean=!fs.existsSync(temp)}
 }
out.ok=true
 }catch(e){out.error=err(e);out.loc=e.stack?.match(/(?:liveQA|\.cjs):\d+/g)?.slice(0,2)}
 finally{await c.close().catch(()=>{});out.end=at()}
 return out
}
