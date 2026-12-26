const fs=require('fs'),path=require('path'),os=require('os'),cp=require('child_process'),assert=require('assert/strict');
module.exports=async({root:old,d,id,args})=>{
 const j=path.join,read=p=>fs.readFileSync(p,'utf8').trim(),batch='CB-261226-E53E-RC2.1-QA';
 assert.equal(read(j(old,'.qa-marker')),'CB-261226-E53E-RC2-QA\n'+d);assert.equal(read(j(old,'test-home/.paseo/server-id')),id)
 const parenttools=j(old,'qa-tools'),status=cp.spawnSync(process.execPath,[j(parenttools,'login.cjs'),'status'],{encoding:'utf8',timeout:18000,cwd:j(old,'neutral'),windowsHide:true})
 const login=JSON.parse(status.stdout);assert(login.device===d&&['not_logged_in','logged_in','unknown'].includes(login.state))
 const root=args[0]?args[0]:fs.mkdtempSync(j(path.dirname(old),batch+'-'+d+'.'));assert.equal(path.dirname(root),path.dirname(old));assert(path.basename(root).startsWith(batch+'-'+d+'.'));assert.equal(fs.realpathSync(root),root)
 const at=new Date().toISOString(),tt=j(root,'qa-tools'),home=j(root,'test-home'),ph=j(home,'.paseo'),ch=j(home,'.codex'),p={W:18871,M:18872,A:18873}[d];
 const write=(p,t)=>fs.writeFileSync(p,t,{mode:0o600,flag:'wx'});
 if(!args[0]){
 for(let q of [tt,ph,ch,j(root,'tmp'),j(root,'neutral'),j(root,'projects')])fs.mkdirSync(q,{recursive:true,mode:0o700})
 write(j(root,'.qa-marker'),batch+'\n'+d+'\n');write(j(ch,'config.toml'),'cli_auth_credentials_store = "file"\n')
 write(j(ph,'config.json'),JSON.stringify({version:1,daemon:{listen:'127.0.0.1:'+p,relay:{enabled:false}},pluginsEnabled:true}))
 for(let f of ['host-v2.cjs','login.cjs','lab.mjs','qa-hold.mjs']){
 let data=fs.readFileSync(j(parenttools,f),'utf8').replaceAll('CB-261226-E53E-RC2-QA',batch).replaceAll('1787','1887')
 if(f==='host-v2.cjs'){
 data=data.replace("device==='W'&&fs.readdirSync(projects)","device!=='A'&&fs.readdirSync(projects)").replace("const r=pc('daemon','start'", "env.CODEX_HOME="+JSON.stringify(j(old,'test-home','.codex'))+";const r=pc('daemon','start'")
 }
 write(j(tt,f),data)
 }
 }
 assert(read(j(root,'.qa-marker'))===batch+'\n'+d)
 const res={d,at,root,login:login.state,stages:[],ok:false}
 for(let act of [fs.existsSync(j(ph,'server-id'))?'status':'boot','projects',...(d==='A'?[]:['register'])]){
 let proc=cp.spawnSync(process.execPath,[j(tt,'host-v2.cjs'),root,d,act],{cwd:j(root,'neutral'),encoding:'utf8',timeout:57000,windowsHide:true});
 if(!proc.stdout?.trim()?.startsWith('{')){res.error=act+' '+proc.error?.code+' '+String(proc.stderr).split('\n').filter(z=>z.includes('Error:')).slice(0,1);return res}
 let data=JSON.parse(proc.stdout);res.stages.push([act,data.ok,data.msg,data.web?.code,data.registeredCount]);if(data.daemon)res.daemon=data.daemon;if(data.created)res.created=data.created;if(data.fixtures)res.fixtures=data.fixtures;
 if(!data.ok)return res
 }
 res.ok=true;return res
}
