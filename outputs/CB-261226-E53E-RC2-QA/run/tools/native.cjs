
module.exports=async({rec,snapshot,field,page,label,txt,btn,wait,assert,log,boot,loop})=>{
 await field.fill('测试草稿 NATIVE_TEST_KEEP_86');await btn('工具');await btn('保存共同记忆');await snapshot('held');await btn('Close plugin');await wait(1400);await snapshot('host');
 const pageText=await page.locator('body').innerText();log('host',{labels:pageText.split('\n').filter(x=>x.includes('qa-')).slice(0,20)});
 const rows=await page.locator('[role=button]:visible,button:visible').evaluateAll(xs=>xs.map(x=>x.innerText?.slice(0,55)).filter(x=>x&&/qa-shop|BLPSYN|PQATL|qa-blue|PQALP|qa-green/.test(x)).slice(0,18));log('sessions',{rows});
 let existing=page.getByText(/qa-hold\.mjs PQA/).first();if(await existing.isVisible()){await existing.click({force:true});await wait(2100);await snapshot('existing')}
}
