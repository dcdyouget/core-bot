module.exports=async({loop,tunnel,boot,field,page,ctx,wait,btn,label,txt,log,reopen,snapshot,rpc,fs,root,api,assert})=>{
 assert(loop);
const fixtures=require('./samples21.cjs')('L'),s=await boot();
 const select=async name=>{let chooser=page.waitForEvent('filechooser');await btn('添加本机问答附件');await (await chooser).setFiles({name,mimeType:({'txt':'text/plain','png':'image/png','jpeg':'image/jpeg'})[name.split('.')[1]],buffer:fixtures[name]});await wait(620)};
 const events=()=>{try{return fs.readFileSync('run/synthetic/rct-18979.jsonl','utf8').trim().split('\n').map(l=>JSON.parse(l))}catch{return []}};
 const check=async tag=>{const x=await boot();const a=await snapshot(tag);log(tag,{n:x.messages.length,historyHits:x.messages.filter(m=>/QAFILE_|QASLOW_94|QAPRIV21L/.test(m.text)).length,tasks:x.tasks.length,answer:a.visible.match(/SYNTH-QA[A-Z]+_\d+-\d+/g),draft:(await field.inputValue()).slice(0,70),receipt:await label('只查回执').isVisible()})};
 const start=async (name,k)=>{
 await field.fill(k+' 只回复文件内容标识');await select(name);await snapshot('preview'+k);await label('发送').click();log('submit',{k,name})};
 const prior=events().length;await start('test.txt','QASLOW_94');for(let i=0;i<180&&!events().slice(prior).some(e=>e.marker==='QASLOW_94');i++)await wait(100);
 const before=events().length;const socks=tunnel.peers.size;tunnel.off=true;for(const x of tunnel.peers)x.destroy();log('cutQA',{socks,prior,before});await wait(2800);await check('lost');
 tunnel.off=false;await ctx.setOffline(true);await wait(200);await ctx.setOffline(false);for(let i=0;i<39&&!tunnel.peers.size;i++)await wait(720);log('up',{sockets:tunnel.peers.size});await wait(5400);await check('restored');
 for(let j=0;j<3&&await label('只查回执').isVisible();j++){log('readOnlyCheck',{j,sockets:tunnel.peers.size});await btn('只查回执');await wait(5500);await check('receipt'+j)}
 await reopen();await check('reopened');
 const keys=['QAPRIV21LJK87543','QAFILE_91','QAFILE_92','QAFILE_93','QASLOW_94','SYNTH-QAFILE'];
 let logs=await api.getPluginLogs('core-bot').catch(()=>null);
 let agg={logsAvailable:!!logs,logHits:logs?keys.filter(k=>JSON.stringify(logs).includes(k)):null,historyN:s.messages.length,starts:events().filter(e=>e.event==='start').length};log('postflight',agg)
}
