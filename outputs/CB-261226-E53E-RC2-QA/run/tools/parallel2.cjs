
module.exports=async({rec,boot,page,field,label,txt,btn,send,wait,quote,reopen,snapshot,log,assert,id,loop,rpc})=>{
 let suffix=loop?'TL':'TR';let tag='PQA'+suffix;
 const picker=page.locator('[aria-label^="选择目标主机或项目，当前"]:visible').last();
 const choose=async project=>{
  await picker.click({force:true});await wait(210);
  await label('搜索主机或项目').fill(id);await wait(440);
  const x=txt(project);await x.click({force:true});await wait(260);
  const active=await picker.getAttribute('aria-label');log('selected',{project,active});assert(active.includes(project)&&!active.includes('RC2-QA-'))
 };
 const text=i=>'运行 node qa-hold.mjs '+tag+i+' 30，完成后返回 HOST 及 DONE-'+tag+i+'。';
 const task=async(p,i)=>{await choose(p);await btn('工具');await btn('执行项目任务');await send(text(i));await wait(220)};
 await choose('qa-shop');
 await send('请只读审查 QA_SENTINEL.txt ，不要写入 '+tag+'READ');log('blockedDraft',{draft:await field.inputValue()});await snapshot('ro');await field.fill('');
 await send('QALONG_71 请详细说明事务隔离');await send('QASHORT_72 什么是事务？');
 await task('qa-shop',1);await task('qa-blue',2);await task('qa-green',3);await snapshot('three');
 await choose('qa-shop');await quote(text(1));await snapshot('quote');await send(tag+'FOUR 只给第一个任务补充返回标记。');await wait(600);await snapshot('fourth');
 if(await label('显示任务栏').isVisible())await btn('显示任务栏');await snapshot('panel');
 await task('qa-four',5);await snapshot('limit');
 await wait(710);await quote(text(5));await send('停止');await wait(550);await snapshot('queueStop');
 await choose('qa-shop');await quote(text(1));await send('进度');await wait(1070);await snapshot('progress');
 await task('qa-shop',6);await wait(970);await snapshot('sameDir');await quote(text(6));await send('停止');
 await wait(1300);await snapshot('sameStop');
 let b=await boot();for(let m of b.messages.filter(x=>x.role==='user'&&(x.text.startsWith('QALONG_71')||x.text.startsWith('QASHORT_72')||x.text.includes(tag+'FOUR')||[1,2,3].some(i=>x.text===text(i)))&&['processing','queued'].includes(x.delivery))){
 let r=await rpc('send-message',{agentId:b.botAgentId,clientMessageId:require('crypto').randomUUID(),mode:'auto',text:'停止',replyToMessageId:m.id});log('cleanupStop',{original:m.id,text:m.text,control:r.messageId})}
 await wait(1500);await reopen();await snapshot('reopened')
}
