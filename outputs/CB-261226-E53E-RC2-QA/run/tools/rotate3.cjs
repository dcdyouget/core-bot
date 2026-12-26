
const fs=require('fs'),p=require('path'),assert=require('assert/strict');
module.exports=async({root,id,d,args})=>{
assert.equal(fs.readFileSync(p.join(root,'.qa-marker'),'utf8').trim(),'CB-261226-E53E-RC2-QA\n'+d);
let obj={ok:true,when:Date.now(),d};
for(let fn of ['public-qa.json','qa-tools/public-peers.json','test-home/.paseo/core-bot/memory-peers.json','net-stop','net-stopped','net-metrics.json']){
 let x=p.join(root,fn);obj[fn]=fs.existsSync(x);
 if(obj[fn]&&args[0]==='rotate'){assert(!fs.existsSync(p.join(root,'test-home/.paseo/core-bot/chat-peers.json')));fs.renameSync(x,x+'.before-network3')}
}
return obj}
