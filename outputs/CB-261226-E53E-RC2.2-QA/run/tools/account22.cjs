const fs=require('fs'),p=require('path'),cp=require('child_process'),assert=require('assert/strict');
module.exports=async({root,d,id})=>{
 const owners={W:'CB-261226-E53E-RC2-QA-W.5Mo1Fz',M:'CB-261226-E53E-RC2-QA-M.VvrtiODj',A:'CB-261226-E53E-RC2-QA-A.JHM3xR'};
 const owner=p.join(p.dirname(root),owners[d]),check=f=>fs.readFileSync(f,'utf8').trim();
 assert.equal(fs.realpathSync(owner),owner);assert.equal(check(p.join(owner,'.qa-marker')),'CB-261226-E53E-RC2-QA\n'+d);assert.equal(check(p.join(root,'.qa-marker')),'CB-261226-E53E-RC2.2-QA\n'+d);
 assert.equal(check(p.join(root,'test-home','.paseo','server-id')),id);
 const cli=p.join(owner,'qa-tools','login.cjs');assert.equal(fs.realpathSync(cli),cli);
 let result=cp.spawnSync(process.execPath,[cli,'status'],{cwd:p.join(owner,'neutral'),encoding:'utf8',timeout:17500,windowsHide:true});
 const view=JSON.parse(result.stdout);assert(view.device===d&&['logged_in','not_logged_in','unknown'].includes(view.state));return{ok:true,d,id,at:new Date().toISOString(),state:view.state,entry:cli}
}
