const fs=require('fs'),p=require('path'),crypto=require('crypto'),cp=require('child_process'),{pathToFileURL}=require('url');
module.exports=async({d,id,ids,batch,dep,build})=>{
 let a={ok:false,d,id,at:new Date().toISOString(),node:process.version,platform:process.platform},w=d==='W',home=require('os').homedir()
 const bin=w?[p.join(process.env.ProgramFiles||'','Google/Chrome/Application/chrome.exe'),p.join(process.env['ProgramFiles(x86)']||'','Microsoft/Edge/Application/msedge.exe')]:['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge']
 a.browser=bin.find(f=>fs.existsSync(f))?.split(p.sep).pop()||'none'
 const shell=(arg)=>cp.spawnSync(w?p.join(process.env.SystemRoot,'System32','cmd.exe'):'codex',w?['/d','/s','/c','codex '+arg.join(' ')]:arg,{cwd:process.cwd(),timeout:7600,encoding:'utf8',windowsHide:true})
 const ver=shell(['--version']);a.cli=ver.stdout?.match(/\d+\.\d+\.\d+/)?.[0]||'unknown'
 const login=shell(['login','status']);a.login=login.status===0&&/logged in/i.test(String(login.stderr)+String(login.stdout))?'logged_in':/not logged in/i.test(String(login.stderr)+String(login.stdout))?'not_logged_in':'unknown'
 a.sdk=fs.existsSync(dep)
 if(!a.sdk){a.error='sdk_missing';return a}
 const {DaemonClient}=await import(pathToFileURL(dep).href)
 const dc=new DaemonClient({url:'ws://127.0.0.1:6767/ws',clientId:'CB-live-'+crypto.randomUUID(),clientType:'cli',capabilities:{projectless_workspaces:true},connectTimeoutMs:4700,reconnect:{enabled:false}})
 try{
 await dc.connect();let h=await dc.listHosts();if(h.self.serverId!==id){a.error='daemon_mismatch';return a}
 a.match=true;a.peers=Object.entries(ids).filter(([k])=>k!==d).map(([k,v])=>[k,h.hosts.find(o=>o.serverId===v)?.status||'unregistered'])
 a.url='http://127.0.0.1:6767';let r=await fetch(a.url+'/',{signal:AbortSignal.timeout(3700),redirect:'manual'}).catch(()=>{});a.http=r?.status||0;a.web=!!r?.headers.get('content-type')?.includes('text/html');await r?.body?.cancel()
 let plug=(await dc.listPlugins()).filter(x=>x.id==='core-bot')
 a.plugins=plug.length;a.status=plug[0]?.status??'absent'
 if(plug.length===1&&plug[0].path){let f=fs.realpathSync(plug[0].path);a.path=f.replace(home,'~');let b=p.join(f,'BUILD.json');if(fs.existsSync(b)){let v=JSON.parse(fs.readFileSync(b,'utf8')).build;a.approved=v===build}}
 a.ok=true;return a
 }catch(e){a.error=/uv_uptime/.test(e.message)?'uv_uptime':e.code||e.name;return a}finally{await dc.close()}
}
