module.exports=async({id,loop,btn,label,page,txt,wait,snapshot,log,send,field,boot,assert,ctx})=>{
 assert(!loop);const one='窄屏第一行 QA22DRAFT';const two='第二行 🧋';const screen=async tag=>{
 let f=await snapshot(tag);log(tag,{inputCount:await page.locator('[aria-label="给 Core Bot 发消息"]:visible').count(),focus:f.fields,queue:f.visible.includes('排队中'),value:await field.inputValue(),hasNative:await label("给智能体发消息...").isVisible(),submit:await label('发送').isVisible()})};
 await field.fill(one);await field.press('Shift+Enter');await field.pressSequentially('');await page.keyboard.insertText(two);await screen('wide');
 await page.setViewportSize({width:390,height:844});await wait(1120);await screen('narrow');await field.press('Shift+Enter');await page.keyboard.insertText('还未发送');await screen('narrowEdit');
 if(await label('听写确认').isVisible()){await btn('听写确认');await field.fill('取消临时听写');let names=await page.locator('[aria-label]').evaluateAll(xs=>xs.map(x=>x.getAttribute('aria-label')).filter(v=>/取消|草稿/.test(v)));log('dictation',{names});if(names.includes('取消听写'))await btn('取消听写')}
 await page.setViewportSize({width:1280,height:832});await wait(800);await screen('restored');await field.fill('');let marker='QANARROW22 请只回一个字';await page.setViewportSize({width:390,height:844});await wait(500);await send(marker);await wait(2000);await screen('narrowSend');
 let s=await boot();log('evidence',{items:s.messages.filter(m=>m.text.includes('QA22DRAFT')||m.text===marker).map(m=>[m.id,m.delivery,m.text,s.messages.filter(x=>x.replyToMessageId===m.id).map(x=>x.id)])})
}
