import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
import {randomUUID} from 'node:crypto';
import {setTimeout as wait} from 'node:timers/promises';
const q=process.cwd(),d=fs.readFileSync(q+'/prep/M.root','utf8').trim();
assert(fs.readFileSync(d+'/.qa-marker','utf8')==='CB-261226-E53E-RC2-QA\nM\n');
const req=createRequire(d+'/controller/package.json');
const {createPaseoClient}=await import(pathToFileURL(req.resolve('@getpaseo/client')).href);
const base=JSON.parse(fs.readFileSync('extension/proof/bootstrap.json'));
const [mode,tag,who='WA']=process.argv.slice(2);
assert(/^[a-z0-9-]+$/.test(mode)&&/^[a-z0-9-]+$/.test(tag)&&['W','A','WA'].includes(who));
const api=createPaseoClient({url:'ws://127.0.0.1:6767/ws',clientId:'rc2-qa-'+randomUUID(),reconnect:{enabled:false},connectTimeoutMs:8000});
const runner=fs.readFileSync('extension/tools/target.cjs','utf8');
async function one(device){
  const info=base[device], server=info.serverId;
  assert.equal(info.title,'CB-261226-E53E-RC2-QA-'+device+'-bootstrap');
  assert(info.cwd.endsWith(info.workspaceId)&&!info.projectId);
  const out={at:new Date().toISOString(),device,mode,host:server,workspace:info.workspaceId,control:'Paseo terminal SDK 0.22.4'};
  let remote,term;
  const file='extension/proof/'+device+'-'+tag+'.json';
  assert(!fs.existsSync(file));
  try{
    remote=await api.hosts.client(server);
    const nonce=randomUUID().replaceAll('-','');
    const task={device,mode,nonce,ws:info.cwd};
    if(mode==='init'){
      task.lab=fs.readFileSync('tools/lab.mjs','utf8');
      task.hold=fs.readFileSync('tools/qa-hold.mjs','utf8');
    }
    if(mode!=='init'&&mode!=='probe')task.root=fs.readFileSync('extension/proof/'+device+'.root','utf8').trim();
    if(mode==='stage-v2') {
      task.host=fs.readFileSync('extension/tools/host-v2.cjs','utf8');task.login=fs.readFileSync('extension/tools/login.cjs','utf8');
    }
    if(mode==='stage')task.standalone=fs.readFileSync('extension/tools/standalone.cjs','utf8');
    if(mode==='projects-web-stage')task.projectsWeb=fs.readFileSync('extension/tools/projects-web.cjs','utf8');
    if(mode==='web-stage')task.web=fs.readFileSync('extension/tools/web.cjs','utf8');
    term=await remote.terminals.create({workspaceId:info.workspaceId,cwd:info.cwd,name:'CB-RC2-'+device+'-'+tag,command:'node',args:['--input-type=commonjs','-e',runner,JSON.stringify(task)],size:{rows:90,cols:180}});
    out.terminal=term.id;
    const start=Date.now(),header='QA'+nonce+'BEGIN',end='QA'+nonce+'END';
    while(Date.now()-start<85000){
      await wait(450);
      const capture=await term.capture({stripAnsi:true});
      const body=(capture.lines??capture.text??capture.output??capture.content??'');
      const t=(Array.isArray(body)?body.join(''):body).replace(/\s+/g,'');
      const i=t.indexOf(header),j=t.indexOf(end);
      if(i>=0&&j>i){
        const res=JSON.parse(Buffer.from(t.slice(i+header.length,j),'base64').toString('utf8'));
        assert.equal(res.device,device);
        out.result=res;
        if(mode==='init'&&res.root&&res.ok){
          fs.writeFileSync('extension/proof/'+device+'.root',res.root+'\n',{flag:'wx',mode:0o600});
        }
        break;
      }
      if(Date.now()-start>1800&&!out.check){
        out.check={fields:Object.keys(capture),chars:t.length,marker:i>=0,nodeError:/ReferenceError|SyntaxError|MODULE_NOT_FOUND|isnotrecognized|notfound/.test(t)};
      }
    }
    if(!out.result)throw new Error('TERMINAL_TIMEOUT')
  } catch(e){out.error=String(e.message).replace(/(token|authorization|password|secret|credential|https?:\/\/|wss?:\/\/).*/ig,'[redacted]').slice(0,190);process.exitCode=1}
  finally{
    if(term)try{await term.kill();out.terminalClosed=true}catch{out.terminalClosed='check'}
    if(remote)await remote.dispose().catch(()=>{});
    out.finished=new Date().toISOString();
    fs.writeFileSync(file,JSON.stringify(out,null,2)+'\n',{flag:'wx',mode:0o600});
    console.log(device,tag,out.result?JSON.stringify(out.result).slice(0,800):out.error,out.terminalClosed);
  }
}
try{
 await api.connect();
 const h=await api.hosts.list();assert.equal(h.self.serverId,'srv_rh9P8yFjcQL6');
 for(const v of who)assert(h.hosts.some(x=>x.serverId===base[v].serverId&&x.status==='online'));
 await Promise.all([...who].map(one));
}finally{await api.close()}
