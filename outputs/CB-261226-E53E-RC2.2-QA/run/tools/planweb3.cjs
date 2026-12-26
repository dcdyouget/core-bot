
module.exports=async({id,loop,btn,label,page,txt,wait,snapshot,log,send,field,quote,boot,rpc,assert,reopen,crypto})=>{
 let p=loop?'B2LSYN':'B3LREAL';
 const picker=page.locator('[aria-label^="选择目标主机或项目，当前"]:visible').last();
 const choose=async pr=>{await picker.click({force:true});await wait(360);await label('搜索主机或项目').fill(id);await wait(480);await txt(pr).click({force:true});await wait(380);let l=await picker.getAttribute('aria-label');assert(l.includes(pr)&&!l.includes('RC2-QA-'));log('target',{pr})};
 const ask=async(mark,sel)=>{
 await choose(sel);if(!await label('分步计划').isVisible())await btn('工具');await btn('分步计划');let s='运行 node qa-hold.mjs '+mark+'A 10\n运行 node qa-hold.mjs '+mark+'B 3';
 await field.fill(s);await snapshot(mark+'Draft');await send(s);await wait(1600);await snapshot(mark+'Sent');return s};
 const a=await ask(p+'1','qa-blue'),b=await ask(p+'2','qa-green');
 await choose('qa-blue');
 for(let text of ['进度','停止']){let sel=page.getByText(a.split('\n')[0],{exact:false}).filter({visible:true}).first();await sel.hover();await wait(400);await btn('回复整条消息');await send(text);await wait(1350);await snapshot(text==='进度'?'progress':'stop')}
 await choose('qa-green');let x=await boot(),m=x.messages.find(x=>x.text===b);if(m)await rpc('send-message',{agentId:x.botAgentId,clientMessageId:crypto.randomUUID(),text:'停止',replyToMessageId:m.id,mode:'auto'});await wait(1800);await reopen();await snapshot('final')
}
