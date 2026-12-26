module.exports=async({loop,boot,field,page,ctx,wait,btn,label,txt,log,reopen,snapshot,rpc,fs,root,api,assert})=>{
 assert(loop);const fixtures=require('./samples21.cjs')('L'),s=await boot();
 const select=async name=>{let chooser=page.waitForEvent('filechooser');await btn('添加本机问答附件');await (await chooser).setFiles({name,mimeType:({'txt':'text/plain','png':'image/png','jpeg':'image/jpeg'})[name.split('.')[1]],buffer:fixtures[name]});await wait(620)};
 const events=()=>{try{return fs.readFileSync('run/synthetic/files-18979.jsonl','utf8').trim().split('\n').map(l=>JSON.parse(l))}catch{return []}};
 const check=async tag=>{const x=await boot();const a=await snapshot(tag);log(tag,{n:x.messages.length,historyHits:x.messages.filter(m=>/QAFILE_|QASLOW_84|QAPRIV21L/.test(m.text)).length,tasks:x.tasks.length,answer:a.visible.match(/SYNTH-QA[A-Z]+_\d+-\d+/g),draft:(await field.inputValue()).slice(0,70),receipt:await label('只查回执').isVisible()})};
 const start=async (name,k)=>{
 await field.fill(k+' 只回复文件内容标识');await select(name);await snapshot('preview'+k);await label('发送').click();log('submit',{k,name})};
 for(let [name,k] of [['test.txt','QAFILE_81'],['test.png','QAFILE_82'],['test.jpeg','QAFILE_83']]){
 await start(name,k);await label('关闭临时答复').waitFor({state:'visible',timeout:7800}).catch(()=>{});await check(k);if(await label('关闭临时答复').isVisible())await btn('关闭临时答复')
 }
 await start('test.txt','QASLOW_84');for(let i=0;i<60&&!events().some(e=>e.marker==='QASLOW_84');i++)await wait(100);
 const before=events().length;log('beforeNetworkDrop',{before});await ctx.setOffline(true);await wait(3800);await check('lost');
 await ctx.setOffline(false);await wait(4500);await check('restored');
 if(await label('只查回执').isVisible()){await btn('只查回执');await wait(1700);await check('receipt')}
 await reopen();await check('reopened');
 const keys=['QAPRIV21LJK87543','QAFILE_81','QAFILE_82','QAFILE_83','QASLOW_84','SYNTH-QAFILE'];
 let logs=await api.getPluginLogs('core-bot').catch(()=>null);
 let agg={logsAvailable:!!logs,logHits:logs?keys.filter(k=>JSON.stringify(logs).includes(k)):null,historyN:s.messages.length,starts:events().filter(e=>e.event==='start').length};log('postflight',agg)
}
