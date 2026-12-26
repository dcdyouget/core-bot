const fs=require('fs'),p=require('path'),os=require('os'),cp=require('child_process'),assert=require('assert/strict');
const t=JSON.parse(process.argv[1]),{device,mode,nonce}=t,w=device==='W';
const out={device,mode,at:new Date().toISOString(),os:process.platform,osRelease:os.release(),node:process.version};
try{
 assert.equal(os.platform(),w?'win32':'darwin');
 assert.equal(fs.realpathSync(process.cwd()).toLowerCase(),fs.realpathSync(t.ws).toLowerCase());
 if(mode==='probe'){
  out.tempReady=fs.existsSync(w?os.tmpdir():'/private/tmp');
  out.cli={};
  for(const k of ['node','paseo','codex']){
    const r=cp.spawnSync(w?'where.exe':'/usr/bin/which',[k],{encoding:'utf8',timeout:3000});
    out.cli[k]={found:r.status===0,kinds:(r.stdout||'').trim().split(/\r?\n/).map(x=>p.extname(x)||'binary')};
  }
 }else if(mode==='init'){
  fs.writeFileSync('lab.mjs',t.lab,{flag:'wx',mode:0o600});
  fs.writeFileSync('qa-hold.mjs',t.hold,{flag:'wx',mode:0o600});
  const z=cp.spawnSync(process.execPath,['lab.mjs',device,'init'],{encoding:'utf8',timeout:10000});
  assert.equal(z.status,0,'lab init failed');
  const info=JSON.parse(z.stdout);
  out.root=info.root;out.home=info.home;out.port=info.port;
  fs.mkdirSync(p.join(info.root,'qa-tools'),{mode:0o700});
  for(const s of ['lab.mjs','qa-hold.mjs'])fs.copyFileSync(s,p.join(info.root,'qa-tools',s),fs.constants.COPYFILE_EXCL);
 }else{
  const root=t.root;
  assert.equal(fs.realpathSync(root),root);
  assert.equal(fs.readFileSync(p.join(root,'.qa-marker'),'utf8'),'CB-261226-E53E-RC2-QA\n'+device+'\n');
  const tools=p.join(root,'qa-tools');assert.equal(fs.realpathSync(tools),tools);
  if(mode==='projects-web-stage'){
    fs.writeFileSync(p.join(tools,'projects-web.cjs'),t.projectsWeb,{flag:'wx',mode:0o600});out.staged='projects-web';
  }else if(mode==='stage-v2'){
    for(const [f,x] of [['host-v2.cjs',t.host],['login.cjs',t.login]])fs.writeFileSync(p.join(tools,f),x,{flag:'wx',mode:0o600});
    out.staged='v2';
  }else if(mode==='stage'||mode==='web-stage'){
    const what=mode==='stage'?'standalone.cjs':'web.cjs';
    fs.writeFileSync(p.join(tools,what),t.standalone||t.web,{flag:'wx',mode:0o600});
    out.staged=what;
  }else{
    const entry=mode==='projects-web'?'projects-web.cjs':mode.startsWith('web')?'web.cjs':'host-v2.cjs';
    const z=cp.spawnSync(process.execPath,[p.join(tools,entry),root,device,mode],{cwd:p.join(root,'neutral'),encoding:'utf8',timeout:73000});
    out.exit=z.status;
    if(z.stdout?.trim())out.data=JSON.parse(z.stdout);
    else out.failure=z.error?.code||'no result';
  }
 }
 out.ok=true;
}catch(e){out.ok=false;out.error=e.code||e.name;out.line=(e.stack||'').match(/\[eval\]:\d+/)?.[0];out.detail=String(e.message).replace(/(token|authorization|password|secret|credential|https?:\/\/|wss?:\/\/).*/ig,'[redacted]').slice(0,135)}
console.log('QA'+nonce+'BEGIN'+Buffer.from(JSON.stringify(out)).toString('base64')+'QA'+nonce+'END');
setTimeout(()=>process.exit(0),30000);
