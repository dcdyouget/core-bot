// Use only a fresh test browser opened on the new loopback root.
const fs=require('node:fs'),path=require('node:path'),net=require('node:net'),cp=require('node:child_process'),assert=require('node:assert/strict'),crypto=require('node:crypto'),wait=require('node:timers/promises').setTimeout;
module.exports=async({root,d:device,id,args})=>{
const [mode]=args,join=path.join,w=device==='W',port={W:19871,M:19872,A:19873}[device],addr='127.0.0.1:'+port,origin='http://'+addr,home=join(root,'test-home'),ph=join(home,'.paseo'),tmp=join(root,'tmp'),cwd=join(root,'neutral'),folder=join(root,'browser-evidence');
const output={device,mode,at:new Date().toISOString(),origin,channel:'official self-hosted web, local headless browser, new disposable profile',hasRC2:false};
const read=f=>fs.readFileSync(f,'utf8').trim(),object=f=>JSON.parse(read(f)),sha=x=>crypto.createHash('sha256').update(x).digest('hex');
const ensure=()=>{
 assert.equal(read(join(root,'.qa-marker')),'CB-261226-E53E-RC2.2-QA\n'+device);
 assert.equal(fs.realpathSync(root),root);
 const c=object(join(ph,'config.json')),pid=object(join(ph,'paseo.pid'));
 assert(c.daemon.listen===addr&&c.daemon.relay.enabled===false&&c.features.webUi.enabled===true);
 assert(pid.serverId===read(join(ph,'server-id'))&&pid.pid>0);
 assert(!['srv_F_2LjA89xLVt','srv_rh9P8yFjcQL6','srv_JTc5OrjKLTwQ'].includes(pid.serverId));
 assert.equal(pid.serverId,id);assert(fs.existsSync(join(ph,'core-bot','data')));output.serverId=pid.serverId;
 fs.mkdirSync(folder,{recursive:true,mode:0o700});assert.equal(fs.realpathSync(folder),folder);
};
const env={HOME:home,USERPROFILE:home,TMP:tmp,TEMP:tmp,TMPDIR:tmp,PATH:process.env.PATH,LANG:'en_US.UTF-8',XDG_CONFIG_HOME:join(home,'.config'),XDG_CACHE_HOME:join(home,'.cache')};
if(w){
 for(const k of ['SystemRoot','SystemDrive','ComSpec','WINDIR','PATHEXT','OS','ProgramFiles','ProgramFiles(x86)'])if(process.env[k])env[k]=process.env[k];
 Object.assign(env,{APPDATA:join(home,'AppData','Roaming'),LOCALAPPDATA:join(home,'AppData','Local'),HOMEDRIVE:home.slice(0,2),HOMEPATH:home.slice(2)});
}
let proc,ws,call,profile,exited=false;
async function main(){
 ensure();
 if(/^web-get-[a-z0-9]+-\d+$/.test(mode)){
   const [, ,stamp,offset]=mode.split('-');
   const file=join(folder,stamp+'.jpg');assert.equal(fs.realpathSync(file),file);
   const bytes=fs.readFileSync(file);
   output.fragment=bytes.subarray(+offset,+offset+7200).toString('base64');
   output.sha=sha(bytes);return;
 }
 const browser=(w?[join(env.ProgramFiles,'Google','Chrome','Application','chrome.exe'),join(env['ProgramFiles(x86)'],'Microsoft','Edge','Application','msedge.exe')]:['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge']).find(x=>fs.existsSync(x));
 assert(browser,'No browser');
 const stamp=crypto.randomBytes(6).toString('hex');output.stamp=stamp;
 profile=fs.mkdtempSync(join(tmp,'web-test-'));
 const debug=await new Promise((res,rej)=>{let v=net.createServer();v.once('error',rej);v.listen(0,'127.0.0.1',()=>{let n=v.address().port;v.close(()=>res(n))})});
 const url='http://127.0.0.1:'+debug;
 const opts=['--headless=new','--use-mock-keychain','--disable-gpu','--disable-dev-shm-usage','--disable-background-timer-throttling','--disable-renderer-backgrounding','--user-data-dir='+profile,'--no-first-run','--no-default-browser-check','--disable-background-networking','--disable-extensions','--disable-sync','--no-proxy-server','--disable-component-update','--disable-default-apps','--disable-client-side-phishing-detection','--disable-features=MediaRouter,OptimizationHints','--remote-debugging-address=127.0.0.1','--remote-debugging-port='+debug,'--window-size=1200,820','about:blank'];
 proc=cp.spawn(browser,opts,{cwd,env,stdio:'ignore',windowsHide:true});
 proc.on('exit',()=>{exited=true});proc.on('error',e=>{output.processError=e.code});
 let tab;
 for(let j=0;j<60&&!exited;j++){
   try{const tabs=await (await fetch(url+'/json/list',{signal:AbortSignal.timeout(400)})).json();tab=tabs.find(v=>v.type==='page'&&v.url==='about:blank');if(tab)break}catch{}
   await wait(150)
 }
 assert(tab,'no isolated page');
 ws=new WebSocket(tab.webSocketDebuggerUrl);
 let rid=0;const callbacks=new Map(),sockets=new Set(),connected=new Set();
 ws.addEventListener('message',ev=>{
  const m=JSON.parse(ev.data);
  if(m.method==='Network.webSocketCreated'&&m.params.url.startsWith('ws://'+addr+'/ws'))sockets.add(m.params.requestId);
  if(m.method==='Network.webSocketHandshakeResponseReceived'&&sockets.has(m.params.requestId)&&m.params.response.status===101)connected.add(m.params.requestId);
  if(m.id&&callbacks.has(m.id)){const c=callbacks.get(m.id);callbacks.delete(m.id);clearTimeout(c.timer);if(m.error)c.reject(new Error('browser method '+c.method));else c.resolve(m.result)}
 });
 await new Promise((res,rej)=>{ws.onopen=res;ws.onerror=()=>rej(new Error('browser socket'))});
 call=(method,params={})=>new Promise((resolve,reject)=>{
  let id=++rid;let timer=setTimeout(()=>{callbacks.delete(id);reject(new Error('timeout '+method))},17500);
  callbacks.set(id,{resolve,reject,timer});ws.send(JSON.stringify({id,method,params}));
 });
 const get=async expression=>(await call('Runtime.evaluate',{expression,returnByValue:true})).result.value;
 output.browser=(await call('Browser.getVersion')).product;
 await call('Page.enable');await call('Network.enable');
 await call('Network.setBlockedURLs',{urls:['*://localhost:6767/*','*://127.0.0.1:6767/*','*://[::1]:6767/*','*://app.paseo.sh/*','*://*.paseo.sh/*']});
 await call('Emulation.setDeviceMetricsOverride',{width:1240,height:804,deviceScaleFactor:1,mobile:false});
 await call('Page.navigate',{url:origin+'/'});
 for(let i=0;i<18;i++){
   await wait(300);
   if(i>=6&&await get('document.body.innerText.length>20'))break;
 }
 await wait(1650);
 assert.equal(await get('location.origin'),origin);
 const items=async()=>await get('Array.from(document.querySelectorAll("button,[role=button],input,textarea")).map(x=>x.getAttribute("aria-label")||x.title||x.placeholder||x.innerText||"").filter(Boolean).map(x=>x.slice(0,55)).slice(0,55)');
 const click=async (list,selector='button,[role=button]')=>{
 const r=await get('(()=>{const b=[...document.querySelectorAll('+JSON.stringify(selector)+')].reverse().find(x=>[x.innerText,x.getAttribute("aria-label"),x.placeholder,x.title].some(v=>v&&'+JSON.stringify(list)+'.includes(v.trim())));if(!b)return null;const r=b.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()');
 if(!r)return false;
 for(const type of ['mouseMoved','mousePressed','mouseReleased'])await call('Input.dispatchMouseEvent',{type,...r,button:'left',clickCount:1});
 return true};
 output.skip=await click(['跳过设置','Skip setup','Skip Setup']);await wait(650);
 const consent=await get('document.body.innerText');
 if(consent.includes('Core Bot (core-bot)')&&consent.includes(id)&&consent.includes('允许在此应用中运行此插件')){
   output.permittedThisTest=await click(['允许']);await wait(2100)
 }
 output.homeLabels=await items();
 output.open=await click(['Core Bot','打开 Core Bot'])||await click(['Core Bot'],'span,div');
 await wait(3500);
 const field='[aria-label="给 Core Bot 发消息"]';
 if(!await get('document.querySelector('+JSON.stringify(field)+')!==null')){
 await call('Page.reload',{ignoreCache:true});await wait(3600);
 if(!await get('document.querySelector('+JSON.stringify(field)+')!==null')){await click(['Core Bot']);await wait(2800)}
 }
 for(let trial=0;trial<3&&!await get('!!document.querySelector('+JSON.stringify(field)+')');trial++){
 await call('Page.reload',{ignoreCache:true});await wait(3700);
 if(!await get('!!document.querySelector('+JSON.stringify(field)+')')){await click(['Core Bot'],'[aria-label="Core Bot"]');await wait(2350)}
 }
 output.initial=await items();output.focusCount=await get('document.querySelectorAll('+JSON.stringify(field)+').length');
 const snap=async label=>{
   const pic=await call('Page.captureScreenshot',{format:'jpeg',quality:56,captureBeyondViewport:false});const data=Buffer.from(pic.data,'base64');let k=stamp+label;
   const file=join(folder,k+'.jpg');fs.writeFileSync(file,data,{flag:'wx',mode:0o600});return {file,sha:sha(data),size:data.length,stamp:k}
 };
 output.screens=[await snap('b')];output.actions=[];



 if(output.focusCount===1&&mode==='scroll'){
 const surface='[...document.querySelectorAll("div")].filter(x=>x.scrollHeight>x.clientHeight+150&&x.clientHeight>170&&/auto|scroll/.test(getComputedStyle(x).overflowY)&&/任务|QA|登录/.test(x.innerText)).sort((a,b)=>b.scrollHeight-a.scrollHeight)[0]';
 const mark='QAUNREAD'+device+'22R';
 const observe=async label=>{await wait(350);let data=await get('(()=>{let e='+surface+';return [e?.scrollHeight,e?.clientHeight,e?.scrollTop,[...document.querySelectorAll("[aria-label]")].map(x=>x.getAttribute("aria-label")).filter(v=>/更新|加载更早|新消息|跳到最新/.test(v)),matchMedia("(prefers-reduced-motion: reduce)").matches,matchMedia("(prefers-color-scheme: dark)").matches,document.querySelectorAll('+JSON.stringify(field)+').length]})()');output.actions.push({label,data,at:new Date().toISOString()});output.screens.push(await snap(label));return data};
 const theme=async dark=>call('Emulation.setEmulatedMedia',{media:'screen',features:[{name:'prefers-reduced-motion',value:dark?'reduce':'no-preference'},{name:'prefers-color-scheme',value:dark?'dark':'light'}]});
 const move=async y=>get('(()=>{let e='+surface+';if(!e)return false;e.scrollTop='+y+';return true})()');
 await theme(true);await observe('dark');if(await move('Math.max(0,e.scrollHeight-e.clientHeight-1400)')){
 await observe('up');
 const {DaemonClient}=await import(require('url').pathToFileURL(join(root,'core-bot','node_modules/@getpaseo/client/dist/daemon-client.js')).href);
 let client=new DaemonClient({url:'ws://'+addr+'/ws',clientId:crypto.randomUUID(),clientType:'cli',capabilities:{projectless_workspaces:true},connectTimeoutMs:6600,reconnect:{enabled:false}});
 try{
 await client.connect();assert.equal((await client.listHosts()).self.serverId,id);
 let rpc=(name,data)=>client.invokePluginRpc('core-bot','core-bot.'+name,data);
 const boot=()=>rpc('bootstrap',{ensureBot:false});
 const s=await boot();output.messages=[];
 for(let i=1;i<3;i++){let key=crypto.randomUUID(),r=await rpc('send-message',{agentId:s.botAgentId,clientMessageId:key,provider:s.botProvider,text:mark+i+' 简答',mode:'chat'});output.messages.push([key,r.messageId])}
 await wait(2450);await observe('incoming');
 await click(['给 Core Bot 发消息'],'textarea,input');await call('Input.insertText',{text:mark+'3 本机输入'});await wait(230);if(await get('document.querySelector('+JSON.stringify(field)+').value')===mark+'3 本机输入')output.didSend=await click(['发送']);
 await wait(2100);let after=await observe('sent');
 await move('0');await wait(500);let top=await observe('top');
 if(top[3].includes('加载更早的消息'))output.page=await click(['加载更早的消息']);await wait(900);
 let v=await observe('older');let name=v[3].find(x=>/新消息|跳到最新/.test(x));
 if(name)output.jump=await click([name]);await wait(1200);await observe('pretheme');await theme(false);await observe('bottom');await wait(3600);await observe('late');
 output.views=await get('[...document.querySelectorAll("div")].filter(x=>x.scrollHeight>x.clientHeight+150&&x.clientHeight>170&&/auto|scroll/.test(getComputedStyle(x).overflowY)).map(x=>[x.scrollHeight,x.clientHeight,x.scrollTop,x.innerText.slice(-60),x.innerText.slice(0,25)])');
 let b=await boot();output.linked=b.messages.filter(x=>x.text.includes(mark)).map(m=>[m.id,m.delivery,b.messages.filter(x=>x.replyToMessageId===m.id).map(x=>[x.id,x.text.slice(0,50)])]);
 }finally{await client.close()}
 }
 }

 if(output.focusCount===1&&mode==='netloss'){
 let topic='QAOFF'+device+'_76 弱网测试',draft='草稿独立'+device+'_76',hit=async s=>click([s])||click([s],'span,div'),ui=async()=>get('document.body.innerText.slice(-390)'),getfield=async()=>get('document.querySelector('+JSON.stringify(field)+')?.value');
 const record=async n=>{output.actions.push({action:n,at:new Date().toISOString(),draft:await getfield(),tail:await ui()});output.screens.push(await snap(n))};
 const offline=async offline=>call('Network.emulateNetworkConditions',{offline,latency:0,downloadThroughput:-1,uploadThroughput:-1});
 await click(['给 Core Bot 发消息'],'textarea,input');await call('Input.insertText',{text:topic});await wait(200);
 if(await getfield()===topic){
 await offline(true);await wait(380);output.submit=await hit('发送');await wait(450);
 if(await getfield()===''){await click(['给 Core Bot 发消息'],'textarea,input');await call('Input.insertText',{text:draft})}
 await wait(1900);await record('cut');await wait(6900);await record('lost');await offline(false);await wait(5100);await record('back');
 if((await ui()).includes(topic)&&(await ui()).includes('重试'))output.retry=await hit('重试');
 await wait(2200);await record('retry');await hit('搜索消息');await wait(450);
 const qs=await get('Array.from(document.querySelectorAll("input,textarea")).filter(x=>x.getBoundingClientRect().width>1).map(x=>[x.getAttribute("aria-label"),x.placeholder])');output.queryLabels=qs;
 const xx=qs.flat().find(t=>t&&/搜索消息|搜索内容|搜索聊天/.test(t));
 if(xx&&await click([xx],'textarea,input')){await call('Input.insertText',{text:topic});await wait(750);await record('search')}
 }
 }
 if(output.focusCount===1&&mode==='features'){
 const ui=async()=>get('document.body.innerText.slice(-510)'),query=async()=>get('document.querySelector('+JSON.stringify(field)+')?.value');
 const hit=async text=>click([text])||click([text],'span,div');
 const step=async(action)=>{await wait(450);output.actions.push({action,at:new Date().toISOString(),draft:await query(),text:await ui()})};
 const key=async k=>{for(let type of ['keyDown','keyUp'])await call('Input.dispatchKeyEvent',{key:'Enter',code:'Enter',windowsVirtualKeyCode:13,nativeVirtualKeyCode:13,type,modifiers:k,text:type==='keyDown'?'\r':''})};
 await click(['给 Core Bot 发消息'],'textarea,input');await call('Input.insertText',{text:'桌面'+device+'行1'});await wait(200);await key(8);await call('Input.insertText',{text:'第二行合成草稿'});await step('newline');
 await hit('图片、附件与听写说明');await step('attachment');output.screens.push(await snap('f'));
 await hit('工具');await step('actions');output.screens.push(await snap('g'));await hit('工具');await wait(300);
 const model=await get(`document.querySelector('[aria-label^="gpt-"]')?.getAttribute('aria-label')`);if(model){await hit(model);await step('models');output.screens.push(await snap('m'));await hit(model)}
 await hit('显示任务栏');await step('panel');output.screens.push(await snap('p'));
 await hit('Close plugin');await wait(650);
 let row=await get('[...document.querySelectorAll("[aria-label]")].map(x=>x.getAttribute("aria-label")).find(x=>x.startsWith("qa-blue,"))');
 if(row&&await hit(row)){
 await wait(1800);
 let native=await get('[...document.querySelectorAll("textarea")].find(x=>x.getAttribute("aria-label")==="给智能体发消息..."&&x.getBoundingClientRect().width>100)?.value');
 output.blankComposer=native==='';if(native===''&&(await ui()).includes('Default permissions')){
 await click(['给智能体发消息...'],'textarea');await call('Input.insertText',{text:'/corebot'});await wait(800);
 const opt='发给本机 Core Bot，可使用 Paseo 听写';output.slashOption=(await ui()).includes(opt);output.screens.push(await snap('h'));
 if(output.slashOption&&(await click(['/corebot'],'span,div')||await hit(opt))){await wait(570);let v=await get('document.activeElement?.value');output.chosen=v?.slice(0,32);if(v?.trim()!=='/corebot'){let current=await get('[...document.querySelectorAll("textarea")].reverse().find(x=>x.value.trim()==="/corebot"&&x.getBoundingClientRect().width>80)?.value');if(current){await click(['给智能体发消息...'],'textarea');v=await get('document.activeElement?.value')}}
 if(v?.trim()==='/corebot'){await call('Input.insertText',{text:' QASLASH'+device+'_99 合成短问'});await wait(370);await key(0);await wait(1700);output.slashSent=true;output.post=await ui()}}
 }}
 if(!await get('!!document.querySelector('+JSON.stringify(field)+')')){await click(['Core Bot'],'[aria-label="Core Bot"]');await wait(2400)}
 await step('draftAfter');output.screens.push(await snap('n'))
 }
 if(output.focusCount===1&&mode==='chain'){
  const hit=async text=>click([text])||click([text],'span,div');
  const step=async(action,r)=>{output.actions.push({action,r,at:new Date().toISOString()});await wait(470)};
  await step('target',await hit('选择目标主机或项目，当前自动选择'));
  const search=await click(['搜索主机或项目'],'input,textarea');await step('find',search);
  if(search){await call('Input.insertText',{text:'srv_R3JFOLOzPJot'});await wait(580)}
  output.picker=await get('document.body.innerText.slice(-540)');output.screens.push(await snap('t'));
  const available=await get('[...document.querySelectorAll("span,div")].filter(x=>x.innerText==="qa-shop"&&x.getBoundingClientRect().width>1).length');
  if(search&&available>0){await step('qa-shop',await click(['qa-shop'],'[role=dialog] span,[role=dialog] div,[aria-modal=true] div')||await click(['qa-shop'],'span,div'));output.selected=await items();
  const name=output.selected.find(x=>x.includes('当前')&&x.includes('qa-shop'));
  if(name&&name.includes('RC2-QA-M')){
    await step('tools',await hit('工具'));await step('execute',await hit('执行项目任务'));
    if(output.actions.at(-1).r){
    const text='请只运行 node qa-hold.mjs RC2S02WM 12 ，返回 HOST 和 DONE-RC2S02WM，不改其他文件。';
    await click(['给 Core Bot 发消息'],'textarea,input');await call('Input.insertText',{text});await wait(220);
    if(await get('document.querySelector('+JSON.stringify(field)+').value')===text){output.input=text;await step('submit',await hit('发送'));await wait(4500);output.screens.push(await snap('s'));await step('panel',await hit('显示任务栏'));await wait(1000);output.screens.push(await snap('p'))}
    }
  }}
 }
 if(output.focusCount===1&&mode==='ten'){
   const result=async()=>await get('document.body.innerText.slice(-520)');
   for(let i=1;i<=11;i++){
    const text='RC2'+device+'CAP'+String(i).padStart(2,'0')+' 请回答序号';
    await click(['给 Core Bot 发消息'],'textarea,input');await call('Input.insertText',{text});await wait(90);
    const before=await get('document.querySelector('+JSON.stringify(field)+').value');
    if(before!==text)break;
    const sent=await click(['发送']);await wait(110);
    output.actions.push({at:new Date().toISOString(),text,sent,clear:await get('document.querySelector('+JSON.stringify(field)+').value===""'),focus:await get('document.activeElement===document.querySelector('+JSON.stringify(field)+')')});
   }
   await wait(800);output.cap=await result();output.screens.push(await snap('k'));
   const r=await get('(()=>{let b=[...document.querySelectorAll("span,div")].reverse().find(x=>x.innerText==="'+('RC2'+device+'CAP11 请回答序号')+'");if(b){let r=b.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}}})()');
   if(r){await call('Input.dispatchMouseEvent',{type:'mouseMoved',...r});await wait(390);output.quote=await click(['回复整条消息']);await wait(410)}
   if(output.quote){await click(['给 Core Bot 发消息'],'textarea,input');await call('Input.insertText',{text:'停止'});await wait(160);output.stop=await click(['发送']);await wait(1300)}
   output.screens.push(await snap('l'));
 }
 if(output.focusCount===1&&mode==='greet'){
  for(const phrase of ['hi','你好','糯米好']){
   await click(['给 Core Bot 发消息'],'textarea,input');
   await call('Input.insertText',{text:phrase});await wait(100);
   let at=new Date().toISOString();let before=await get('document.querySelector('+JSON.stringify(field)+').value');
   if(before!==phrase){output.actions.push({at,phrase,mismatch:true});break}
   const sent=await click(['发送']);await wait(145);
   output.actions.push({at,phrase,sent,clear:await get('document.querySelector('+JSON.stringify(field)+').value===""'),focused:await get('document.activeElement===document.querySelector('+JSON.stringify(field)+')')});
  }
  await wait(2200);
  output.screens.push(await snap('c'));
 }
 output.current=await items();output.visible=await get('document.body.innerText.slice(-650)');output.hasRC2=true;
 await call('Page.reload',{ignoreCache:true});await wait(2800);
 if(!await get('!!document.querySelector('+JSON.stringify(field)+')')){await click(['Core Bot','打开 Core Bot'])||await click(['Core Bot'],'span,div');await wait(1600)}
 output.reopened=await get('document.body.innerText.slice(-600)');output.screens.push(await snap('d'));

}

try{await main();output.ok=true}catch(e){output.ok=false;output.reason=e.code||e.name;output.line=e.stack?.match(/web.cjs:\d+/)?.[0];output.brief=String(e.message).replace(/(https?:|ws:|token|authorization).*/ig,'[removed]').slice(0,90);output.failed=true}
finally{
 if(call)await Promise.race([call('Browser.close').catch(()=>{}),wait(900)]);
 if(ws)ws.close();
 if(proc){
  for(let i=0;i<25&&!exited;i++)await wait(120);
  if(!exited)proc.kill();
  await wait(750);
  output.processExited=exited;
 }
 if(exited&&profile&&profile.startsWith(join(tmp,'web-test-'))&&fs.realpathSync(profile)===profile){
  try{fs.rmSync(profile,{recursive:true,maxRetries:2});output.removedFreshProfile=true}catch{output.removedFreshProfile=false}
 }
 return output
 }
}
