
module.exports=async({rec,rpc,boot,page,ctx,wait,field,txt,label,btn,send,quote,snapshot,reopen,log,assert,fs,crypto})=>{
 const v=await boot();const take=async(n,f)=>{try{await f();log(n,{ran:true})}catch(e){log(n,{fail:e.message.slice(0,150)})}await snapshot(n)};
 const count=async()=> (await boot()).messages.length;
 const author=async()=>{let f=field;return {value:(await f.inputValue()).slice(0,60),size:(await f.inputValue()).length,messages:await count()}};
 await take('input',async()=>{
 log('unique',{textboxes:await page.locator('textarea:visible').count(),custom:await page.locator('[data-testid="core-bot-input"]').count(),native:await page.getByText('队列',{exact:true}).count()});
 await field.fill('    ');await field.press('Enter');await wait(410);log('whitespace',await author());
 await field.fill('甲行');await field.press('Shift+Enter');await field.pressSequentially('beta');log('newline',await author());
 await field.fill('合成草稿 QADRAFT_41');await btn('显示任务栏');log('afterPanel',await author())
 });
 await take('limit',async()=>{await field.fill('a'.repeat(32001));log('limit',await author())});
 await take('attachment',async()=>{await field.fill('合成草稿 QADRAFT_41');await btn('图片、附件与听写说明');log('inputFiles',{fileControls:await page.locator('[type=file]').count(),draft:await author()})});
 await take('paste',async()=>{for(const type of ['text/plain','image/png'])log('syntheticClipboard',{type,prevented:await field.evaluate((e,t)=>{let c=new DataTransfer();c.items.add(new File([new Blob(['qa'])],t==='image/png'?'qa.png':'qa.txt',{type:t}));return !e.dispatchEvent(new ClipboardEvent('paste',{clipboardData:c,bubbles:true,cancelable:true}))},type),after:await author()})});
 await take('layout',async()=>{await page.setViewportSize({width:390,height:844});await wait(650);log('smallWeb',await author())});
 await page.setViewportSize({width:1360,height:900});await wait(620);
 await take('draft',async()=>{await btn('Close plugin');await wait(600);await txt('Core Bot').click({force:true});await wait(800);log('reopened',await author())});
 await take('models',async()=>{await field.fill('');let ctl=page.locator('[aria-label^="gpt-"]:visible').last();await ctl.click({force:true});await wait(420)});
 if(await label('禁止项目写入').isVisible()){await btn('禁止项目写入');await snapshot('chatmode')}
 else await reopen();
 await take('memsave',async()=>{await btn('工具');await snapshot('tools');await btn('保存共同记忆');await send('QAUI_MEM41 合成偏好使用薄荷色',false);await wait(1210)});
 await take('searchMemory',async()=>{await btn('工具');await btn('查询、更正或遗忘记忆');await label('记忆关键词').fill('QAUI_MEM41');await btn('查询');await wait(445)});
 if(await label('更正').isVisible()){
 await take('edited',async()=>{await btn('更正');await label('更正后的约定').fill('QAUI_MEM41 合成偏好使用丁香色');await snapshot('confirmEdit');await btn('确认更正');await wait(680)});
 await take('forgotten',async()=>{await btn('查询');await wait(460);await btn('遗忘');await snapshot('forget');await btn('确认遗忘');await wait(500);await btn('查询')})
 }
 await reopen();
 await take('search',async()=>{await btn('搜索消息');let k=page.locator('input:visible,textarea:visible').filter({visible:true});let f=k.last();if(await f.getAttribute('aria-label')!=='给 Core Bot 发消息'){await f.fill('QAUI_MEM41');await wait(710)}});
 await reopen();await snapshot('reloaded')
}
