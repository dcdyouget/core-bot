module.exports=async({loop,send,wait,snapshot,quote,reopen,field,btn,txt,log})=>{
 if(!loop)throw Error('isolated synthetic only');
 for(let s of ['hi','你好','糯米好'])await send(s);
 await snapshot('greet');await wait(11000);await snapshot('answers');
 await send('QALONG_01 请写一个长回答');await send('QASHORT_01 简答');await wait(3600);await snapshot('short');
 await wait(13400);await snapshot('long');
 for(let i=1;i<=11;i++)await send('QACAP_'+String(i).padStart(2,'0'));
 await wait(1100);await snapshot('full');
 await quote('QACAP_11');await send('停止');await wait(800);await snapshot('canceled');
 await wait(26600);await snapshot('free');
 await send('QACAPNEXT_12');await wait(3000);await snapshot('positive');
 await reopen();await snapshot('reopen')
}
