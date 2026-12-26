// Use only a fresh test browser opened on the new loopback root.
const fs=require('node:fs'),path=require('node:path'),net=require('node:net'),cp=require('node:child_process'),assert=require('node:assert/strict'),crypto=require('node:crypto'),wait=require('node:timers/promises').setTimeout;
const [root,device,mode]=process.argv.slice(2),join=path.join,w=device==='W',port={W:17871,M:17872,A:17873}[device],addr='127.0.0.1:'+port,origin='http://'+addr,home=join(root,'test-home'),ph=join(home,'.paseo'),tmp=join(root,'tmp'),cwd=join(root,'neutral'),folder=join(root,'browser-evidence');
const output={device,mode,at:new Date().toISOString(),origin,channel:'official self-hosted web, local headless browser, new disposable profile',hasRC2:false};
const read=f=>fs.readFileSync(f,'utf8').trim(),object=f=>JSON.parse(read(f)),sha=x=>crypto.createHash('sha256').update(x).digest('hex');
const ensure=()=>{
 assert.equal(read(join(root,'.qa-marker')),'CB-261226-E53E-RC2-QA\n'+device);
 assert.equal(fs.realpathSync(root),root);
 const c=object(join(ph,'config.json')),pid=object(join(ph,'paseo.pid'));
 assert(c.daemon.listen===addr&&c.daemon.relay.enabled===false&&c.features.webUi.enabled===true);
 assert(pid.serverId===read(join(ph,'server-id'))&&pid.pid>0);
 assert(!['srv_F_2LjA89xLVt','srv_rh9P8yFjcQL6','srv_JTc5OrjKLTwQ'].includes(pid.serverId));
 output.serverId=pid.serverId;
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
 const cliFile=object(join(__dirname,'cli.json'));
 assert.equal(cliFile.device,device);
 const executable=cp.spawnSync(w?'where.exe':'/usr/bin/which',['paseo'],{cwd,encoding:'utf8'}).stdout.trim().split(/\r?\n/).find(x=>path.isAbsolute(x)&&(!w||x.endsWith('.cmd')));
 assert(executable);
 const args=[executable,'--home',ph,'project','ls','--json'];
 env.PASEO_HOME=ph;env.CODEX_HOME=join(home,'.codex');
 const result=cp.spawnSync(w?env.ComSpec:executable,w?['/d','/s','/c','"'+args.map(a=>'"'+a+'"').join(' ')+'"']:args.slice(1),{cwd,encoding:'utf8',env,timeout:9000,windowsVerbatimArguments:w,windowsHide:true});
 assert.equal(result.status,0);
 const ls=JSON.parse(result.stdout);
 assert(Array.isArray(ls));output.registeredCount=ls.length;
 output.projects=ls.map(v=>{
   const n=v.name??v.Name, id=v.projectId??v.id??v.ID, dir=v.path??v.Path;
   assert(['qa-shop','qa-blue','qa-green','qa-four'].includes(n));
   assert.equal(dir,join(root,'projects',n));assert.equal(fs.realpathSync(dir),dir);
   return {id,name:n,cwdVerified:true}
 });
 assert.equal(ls.length,device==='A'?0:4);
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
  if(m.method==='Network.webSocketCreated'&&m.params.url.startsWith('ws://'+addr+'/'))sockets.add(m.params.requestId);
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
 const inspect=async()=>await get('(()=>{const t=document.body.innerText;return {buttons:document.querySelectorAll("button,[role=button]").length,projects:["qa-shop","qa-blue","qa-green","qa-four"].filter(v=>t.includes(v)),onboarding:/get started|welcome to paseo|开始使用|欢迎使用/i.test(t),emptyProjectAction:/添加项目|Add project/i.test(t),error:/unable to connect|disconnected|could not connect|无法连接|连接失败/i.test(t)}})()');
 output.before=await inspect();
 const click=async label=>{
  const b=await get('(()=>{const b=[...document.querySelectorAll("button,[role=button]")].find(x=>'+JSON.stringify(label)+'.includes((x.innerText||x.getAttribute("aria-label")||"").trim()));if(!b)return null;const a=b.getBoundingClientRect();return {x:a.left+a.width/2,y:a.top+a.height/2}})()');
  if(!b)return false;
  for(const type of ['mouseMoved','mousePressed','mouseReleased'])await call('Input.dispatchMouseEvent',{type,...b,button:'left',clickCount:1});
  return true;
 };
 output.setupDismissed=await click(['跳过设置','Skip setup','Skip Setup']);
 await wait(1300);
 output.ready=await inspect();
 await call('Page.reload',{ignoreCache:true});
 await wait(3300);
 assert.equal(await get('location.origin'),origin);
 output.afterReload=await inspect();
 output.webSocketHandshakes=connected.size;output.sockets=sockets.size;
 output.noCapture=true;
 /* Dashboard state only. No daemon log or identity access. */


}
(async()=>{
try{await main();output.ok=true}catch(e){output.ok=false;output.reason=e.code||e.name;output.line=e.stack?.match(/web.cjs:\d+/)?.[0];output.brief=String(e.message).replace(/(https?:|ws:|token|authorization).*/ig,'[removed]').slice(0,90);process.exitCode=1}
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
 console.log(JSON.stringify(output));setTimeout(()=>process.exit(process.exitCode||0),100).unref()
}
})();
