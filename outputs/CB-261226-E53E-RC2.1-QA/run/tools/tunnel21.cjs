const fs=require('fs'),path=require('path'),assert=require('assert/strict'),crypto=require('crypto'),{pathToFileURL}=require('url'),{setTimeout:wait}=require('timers/promises');
const read=f=>fs.readFileSync(f,'utf8').trim(),q=process.cwd(),m=read('prep/M.root');
const {chromium}=require(read('../CB-261226-E53E-RC2-QA/prep/M.root')+'/controller/node_modules/playwright-core');
const [scope,tag,script]=process.argv.slice(2),loop=scope==='syn',root=loop?read('run/synthetic/M.root'):m,home=root+'/test-home',port=loop?18972:18872,host='127.0.0.1:'+port,id=read(home+'/.paseo/server-id');
assert.equal(id,loop?'srv_BRhrIlCdyIQs':'srv__fcE_WBan4tg');
assert.equal(fs.realpathSync(root),root);
const dir=q+'/run/'+(loop?'synthetic':'real')+'/'+tag;fs.mkdirSync(dir,{mode:0o700});
const rec={id,port,scope:loop?'offline synthetic loopback':'isolated live daemon',tag,build:'CB-261226-E53E-RC2.1-6df05f15992e',start:new Date().toISOString(),steps:[],screens:[]},save=()=>fs.writeFileSync(dir+'/index.json',JSON.stringify(rec,null,2));
const log=(type,x={})=>{rec.steps.push({at:new Date().toISOString(),type,...x});save()};
(async()=>{
const {DaemonClient}=await import(pathToFileURL(root+'/core-bot/node_modules/@getpaseo/client/dist/daemon-client.js').href);
const api=new DaemonClient({url:'ws://'+host+'/ws',clientId:crypto.randomUUID(),clientType:'cli',capabilities:{projectless_workspaces:true},connectTimeoutMs:6500,reconnect:{enabled:false}});
let browser,page;const net=require('net'),tunnel={peers:new Set(),off:false,port:18977};assert(loop && port===18972);
const relay=net.createServer(a=>{if(tunnel.off){a.destroy();return}
 const b=net.connect(18972,'127.0.0.1');tunnel.peers.add(a);tunnel.peers.add(b);
 const stop=()=>{a.destroy();b.destroy();tunnel.peers.delete(a);tunnel.peers.delete(b)};
 for(const x of [a,b]){x.once('close',stop);x.once('error',stop)}a.pipe(b);b.pipe(a)});
 await new Promise((r,j)=>{relay.once('error',j);relay.listen(18977,'127.0.0.1',r)});const front='127.0.0.1:18977';
try{
 await api.connect();assert.equal((await api.listHosts()).self.serverId,id);let plugin=(await api.listPlugins()).find(p=>p.id==='core-bot');assert(plugin?.status==='running'&&plugin.path===root+'/core-bot');
 const rpc=(method,data={})=>api.invokePluginRpc('core-bot','core-bot.'+method,data);
 const boot=()=>rpc('bootstrap',{ensureBot:false});
 let first=await boot();assert.equal(first.selfServerId,id);rec.first={agent:first.botAgentId,model:first.botProvider,messages:first.messages.length,projects:first.projects.length};
 const env={HOME:home,USERPROFILE:home,PATH:process.env.PATH,TMPDIR:root+'/tmp',TMP:root+'/tmp',TEMP:root+'/tmp',LANG:'en_US.UTF-8',XDG_CACHE_HOME:home+'/.cache',XDG_CONFIG_HOME:home+'/.config'};
 browser=await chromium.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true,chromiumSandbox:true,env,args:['--use-mock-keychain','--disable-gpu','--no-proxy-server','--disable-background-networking']});
 const ctx=await browser.newContext({viewport:{width:1360,height:900},locale:'zh-CN',serviceWorkers:'block'});
 page=await ctx.newPage();page.setDefaultTimeout(4800);
 const errors=[];
 page.on('pageerror',e=>errors.push(e.message.slice(0,130)));
 const label=name=>page.locator('[aria-label="'+name+'"]:visible').last(),txt=s=>page.getByText(s,{exact:true}).last(),field=label('给 Core Bot 发消息');
 const btn=async s=>{let b=label(s);if(!await b.count())b=txt(s);await b.click({force:true});log('click',{s});await wait(180)};
 const snapshot=async(name)=>{
  await wait(200);
  const s=await boot();let idx={at:new Date().toISOString(),id,agent:s.botAgentId,provider:s.botProvider,status:s.botStatus,initError:s.botInitError,projects:s.projects.map(p=>({id:p.projectId,host:p.serverId,name:p.projectName||p.name})),tasks:s.tasks.map(t=>({id:t.id,status:t.status,worker:t.workerAgentId,run:t.runId,source:t.sourceMessageId,origin:t.originServerId,target:t.targetServerId,error:t.lastError,results:t.results?.map(r=>({run:r.runId,status:r.status}))})),messages:s.messages.map(o=>Object.fromEntries(Object.entries(o).filter(([k])=>['id','role','text','createdAt','clientMessageId','replyToMessageId','replyTo','delivery','waitReason','taskId','runId','source','execution','status','quotedText','deviceId','agentId','target','workerAgentId','serverId'].includes(k)))),visible:(await page.locator('body').innerText()).slice(-4200),fields:await page.locator('textarea:visible,input:visible').evaluateAll(xs=>xs.map(x=>[x.getAttribute('aria-label'),x.value.length,x===document.activeElement])),controls:await page.locator('[aria-label]:visible').evaluateAll(xs=>xs.map(x=>x.getAttribute('aria-label')).slice(-60))};
  fs.writeFileSync(dir+'/'+name+'.json',JSON.stringify(idx,null,2));await page.screenshot({path:dir+'/'+name+'.jpg',quality:79});rec.screens.push(name);save();return idx
 };
 const open=async()=>{
  await page.goto('http://'+front+'/',{waitUntil:'domcontentloaded'});await wait(2550);
  assert.equal(new URL(page.url()).origin,'http://'+front);
  if(await txt('跳过设置').isVisible())await btn('跳过设置');
  await wait(500);let t=await page.locator('body').innerText();
  if(t.includes('Core Bot (core-bot)')&&t.includes(id)&&t.includes('允许在此应用中运行此插件'))await btn('允许');
  await wait(1000);
  if(!await field.isVisible())await txt('Core Bot').click({force:true});
  await field.waitFor({state:'visible',timeout:14000});await wait(600)
 };
 const send=async(s,button=true)=>{await field.click();await field.fill(s);await wait(100);let before=await field.inputValue();assert.equal(before,s);if(button)await label('发送').click();else await field.press('Enter');await wait(110);log('submit',{text:s.slice(0,150),cleared:!await field.inputValue(),focus:await field.evaluate(x=>x===document.activeElement)})};
 const quote=async s=>{await txt(s).hover();await wait(310);await btn('回复整条消息');log('quote',{s})};
 const reopen=async()=>{await page.reload({waitUntil:'domcontentloaded'});await wait(2400);if(!await field.isVisible())await txt('Core Bot').click({force:true});await field.waitFor({state:'visible'});await wait(650);log('reload')};
 await open();log('open');await snapshot('open');
 await require(path.resolve('run/tools/',script+'.cjs'))({dir,root,id,loop,rec,tunnel,api,rpc,boot,page,ctx,wait,field,txt,label,btn,send,quote,snapshot,reopen,log,assert,fs,crypto,errors});
 rec.errors=errors;rec.ok=true;
}catch(e){rec.ok=false;rec.reason=String(e.message).slice(0,470);rec.line=e.stack?.match(/[a-z0-9_-]+\.cjs:\d+/g)?.slice(0,4);
 if(page)try{await page.screenshot({path:dir+'/interruption.jpg',quality:75});rec.visible=(await page.locator('body').innerText()).slice(-750)}catch{}}
finally{tunnel.off=true;for(let x of tunnel.peers)x.destroy();relay.close();rec.end=new Date().toISOString();save();console.log(tag,rec.ok,rec.reason,rec.screens);if(browser)await browser.close();await api.close()}
})()
