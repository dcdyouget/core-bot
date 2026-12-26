
module.exports=async({boot,field,page,ctx,send,wait,btn,label,txt,quote,log,reopen,snapshot,rpc})=>{
 const summary=async tag=>{const x=await boot();log(tag,{draft:(await field.inputValue()).slice(0,70),count:x.messages.length,relevant:x.messages.filter(x=>/QAWEAK|QASLOW|QANEXT|QAFOLLOW|QAFAST/.test(x.text)).map(x=>[x.id,x.role,x.delivery,x.clientMessageId,x.replyToMessageId])})};
 await field.fill('QAlimit'+'a'.repeat(32000));await label('发送').click();await wait(260);log('limit',{n:(await field.inputValue()).length});await snapshot('oversize');await field.fill('');
 await send('QASLOW_31 这个比较慢');await send('QAFAST_32 快问');await wait(1600);await snapshot('cross');
 await wait(6900);await snapshot('progress');await wait(5200);await snapshot('after');
 await quote('QAFAST_32 快问');await send('QAFOLLOW_33 继续');await wait(800);
 await snapshot('follow');await wait(6000);
 await ctx.setOffline(true);log('networkOff');await wait(480);await send('QAWEAK_42');await field.fill('QANEXT_43 暂存草稿');await wait(1900);await snapshot('offline');await summary('offline');
 await wait(7700);await snapshot('timeout');await ctx.setOffline(false);log('networkOn');await wait(5200);await snapshot('restored');await summary('restored');
 const candidates=await page.locator('[aria-label]:visible').evaluateAll(xs=>xs.map(x=>x.getAttribute('aria-label')).filter(k=>k.includes('重试')));log('retrylabels',{candidates});
 if(candidates.length)await btn(candidates.at(-1));else if(await txt('重试').isVisible())await btn('重试');
 await wait(10200);await summary('afterRetry');await snapshot('afterRetry');let m=(await boot()).messages.find(x=>x.text==='QAWEAK_42');
 if(m?.clientMessageId){let s=await boot();for(let i=1;i<=2;i++){let r=await rpc('send-message',{agentId:s.botAgentId,clientMessageId:m.clientMessageId,provider:s.botProvider,mode:'auto',text:m.text}).catch(e=>({error:e.message.slice(0,100)}));log('repeat',{key:m.clientMessageId,id:r.messageId,error:r.error})}}
 await reopen();await snapshot('resumed');await summary('resumed')
}
