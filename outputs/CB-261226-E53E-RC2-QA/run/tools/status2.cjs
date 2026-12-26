
const p=require('path'),c=require('child_process'),fs=require('fs'),assert=require('assert/strict');
module.exports=async({root,d,id})=>{
 const read=n=>fs.readFileSync(p.join(root,n),'utf8').trim();assert.equal(read('.qa-marker'),'CB-261226-E53E-RC2-QA\n'+d);assert.equal(read('test-home/.paseo/server-id'),id);
 const at=new Date().toISOString();
 const s=c.spawnSync(process.execPath,[p.join(root,'qa-tools','login.cjs'),'status'],{cwd:p.join(root,'neutral'),encoding:'utf8',timeout:20000,windowsHide:true});
 const z=JSON.parse(s.stdout);
 const g=c.spawnSync('git',['--version'],{encoding:'utf8',timeout:4000,windowsHide:true,cwd:p.join(root,'neutral')});
 assert.equal(z.device,d);assert(['logged_in','not_logged_in','unknown'].includes(z.state));
 return {ok:true,at,state:z.state,code:z.exit,git:g.stdout?.match(/git version [0-9a-zA-Z.-]+/)?.[0],testLauncher:true}
}
