module.exports=async({page,label,field,txt,wait,btn,send,snapshot,log,boot,rpc,assert,id,loop,crypto,reopen})=>{
 assert(!loop);const pair=['W','M'],ids=JSON.parse(require('fs').readFileSync('prep/hostIds.json'));assert(id===ids.M);
 const picker=page.locator('[aria-label^="选择目标主机或项目，当前"]:visible').last();
 async function choose(d){
 await picker.click();await wait(220);await label('搜索主机或项目').fill(ids[d]);await wait(490);
 await txt('qa-shop').click({force:true});await wait(430);let pick=await picker.getAttribute('aria-label');log('target',{d,pick});assert(pick.includes('qa-shop')&&pick.includes('RC2-QA-W')===(d==='W'))}
 let orig=await boot();const links=(await rpc('list-targets')).projects;
 const record=async (n,text,old)=>{
 const snap=await snapshot(n);
 const u=snap.messages.filter(m=>m.role==='user'&&m.text.includes(text.trim().split('\n')[0]));
 log(n,{same:(await field.inputValue())===text,quote:await label('取消引用').isVisible(),notice:snap.visible.match(/.{0,10}回原项目.{0,23}/)?.[0],raw:/plugin\.rpc|handler_error|requestType=/.test(snap.visible),n:u.length,original:old,items:u.map(m=>[m.id,m.replyToMessageId,m.clientMessageId,m.taskId]),active:(await picker.getAttribute('aria-label'))})};
 for(let from of ['M','W']){
 const to=pair.find(d=>d!==from);let link=links.find(x=>x.serverId===ids[from]&&x.projectName==='qa-shop');assert(link);
 const phrase='运行 node qa-hold.mjs QAORIG'+from+'22 18，只回本批标记。',extra={mode:'auto',provider:'codex/gpt-6.2-sol',agentId:orig.botAgentId,clientMessageId:crypto.randomUUID(),tool:'corebot_dispatch_worker',serverId:link.serverId,projectId:link.projectId,expectedRoot:link.rootPath};
 await choose(from);const r=await rpc('send-message',{...extra,text:phrase});const uid=r.messageId;log('registered',{uid,from,project:link.projectId});
 try{
 await wait(2700);await snapshot(from+'source');await page.getByText(phrase,{exact:true}).filter({visible:true}).last().hover();await wait(310);await btn('回复整条消息');
 await choose(to);let text='  QAQUOTE'+from+'22 按原要求补充\n第二行  ';await field.fill(text);await label('发送').click();await wait(420);await record(from+'blocked',text,uid);
 if((await field.inputValue())!==text){log('haltToProtectDraft');return}
 await choose(from);await record(from+'return',text,uid);await label('发送').click();await wait(1150);await record(from+'confirm',text,uid);
 }finally{
 let q=(await boot()).messages.filter(m=>m.role==='user'&&(m.id===uid||m.text.includes('QAQUOTE'+from+'22'))&&['queued','processing'].includes(m.delivery));
 for(let x of q.reverse()){let m=await rpc('send-message',{agentId:orig.botAgentId,mode:'auto',clientMessageId:crypto.randomUUID(),text:'停止',replyToMessageId:x.id}).catch(()=>{});log('cleanup',{uid:x.id,id:m?.messageId})}
 }
 await wait(1300)
 }
 await reopen();await snapshot('final')
}
