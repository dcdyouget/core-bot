
module.exports=async({rec,snapshot,field,page,label,txt,btn,wait,assert,log,boot,loop})=>{
 const stamp=loop?'QASLASH_87':'QASLASH_88';
 await field.fill('测试草稿 NATIVE_TEST_KEEP_86');await btn('工具');await btn('保存共同记忆');await snapshot('held');await btn('Close plugin');await wait(780);
 let b=page.locator('[aria-label^="qa-blue,"]:visible').first();if(!await b.count())b=page.locator('[role=button]').filter({hasText:/^qa-blue/}).first();await b.click({force:true});await wait(1650);let x=await snapshot('selected');
 log('selected',{labels:x.controls.slice(-12)});
 let actual=page.locator('textarea:visible,[contenteditable=true]:visible').last();if(!await actual.count())return;
 if(!/qa-blue/.test(x.visible)||x.controls.includes('创建'))return;
 await actual.click();await actual.fill('/corebot');await wait(730);let y=await snapshot('slash');
 let option=page.locator('[role=button]:visible,[role=option]:visible').filter({hasText:/corebot/i}).last();
 if(!await option.count()){log('noCommand');return}
 log('suggestion',{s:(await option.innerText()).slice(0,64)});await option.click({force:true});await wait(400);await snapshot('choose');
 if(!await field.isVisible()){
  let v=await actual.evaluate(x=>x.value??x.innerText);if(!/^\/corebot\b/i.test(v))return;
  await actual.fill('/corebot '+stamp+' 请回答测试标记');await wait(290);await actual.press('Enter');await wait(1350);await snapshot('submitted')
 }
 if(!await field.isVisible()){await txt('Core Bot').click({force:true});await wait(1520)}
 await field.waitFor({state:'visible'});log('draftAfter',{text:await field.inputValue()});await snapshot('after');await wait(6800);await snapshot('reply')
}
