// Native *component* comparator, no app bootstrap, account, server or speech enabled.
import {runOffline,wait,source} from './offline.mjs'
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import assert from 'node:assert/strict'
const fixture=readFileSync('support/fixture.js','utf8')
const root='baselines/'+(process.argv[2]||'native')
assert(/^baselines\/[a-z0-9-]+$/.test(root))
mkdirSync(root)
const sample=async(width,disconnected,full)=>runOffline(async({call,js})=>{
const height=width>600?780:844
await call('Emulation.setDeviceMetricsOverride',{width,height,mobile:false,deviceScaleFactor:1})
await js(source('zh')+'\n;void 0')
await js(`void __r(161)
const r=__r, React=r(46),h=React.createElement,lang=r(634).i18n
lang.addResourceBundle('zh-CN','translation',r(4327).zhCN,true,true)
void lang.changeLanguage('zh-CN')`)
await wait(60)
await js('const disconnected='+disconnected+';'+fixture)
await wait(320)
assert.deepEqual(await js('qaErr'),[])
assert(await js('isDenied()'))
const labels=['attachment','model','thinking','permission','speed','context','microphone','send']
const keys={Tab:9,Escape:27,Enter:13,Space:32,ArrowDown:40}
async function key(code,shift=false) {
 for (const type of ['keyDown','keyUp'])await call('Input.dispatchKeyEvent',{type,code,key:code==='Space'?' ':code,windowsVirtualKeyCode:keys[code],nativeVirtualKeyCode:keys[code],modifiers:shift?8:0})
 await wait(20)
}
async function click(x,y) {
 for(const type of ['mouseMoved','mousePressed','mouseReleased'])await call('Input.dispatchMouseEvent',{type,x,y,button:type==='mouseMoved'?'none':'left',buttons:type==='mousePressed'?1:0,clickCount:type==='mouseMoved'?0:1})
}

const ids=await js(`controlsDOM().map(e=>({
'message-input-attach-button':'attachment','combined-model-selector':'model','agent-thinking-selector':'thinking',
'mode-control':'permission','agent-feature-service_tier':'speed','context-window-meter':'context'
}[e.dataset.testid]||({'开始听写':'microphone','发送消息':'send'}[e.ariaLabel])||(e.ariaLabel?.startsWith('上下文窗口')?'context':null)))`)
if(full)assert.deepEqual([...ids].sort(),[...labels].sort())
const snapshot=await js(`controlsDOM().map((e,i)=>{
 const [x,y]=position(e), b=e.getBoundingClientRect()
 return {name:e.ariaLabel,role:e.role,tabIndex:e.tabIndex,disabled:e.disabled===true||e.ariaDisabled==='true',
 rect:[b.x,b.y,b.width,b.height].map(Math.round),inBounds:b.left>=0&&b.right<=innerWidth&&b.top>=0&&b.bottom<=innerHeight,hit:e.contains(document.elementFromPoint(x,y))}
})`)
const rect=await js(`(()=>{const b=document.querySelector('[data-testid="message-input-root"]').getBoundingClientRect();return{x:0,y:Math.floor(b.top-5),width:innerWidth,height:Math.ceil(b.height+10),scale:1}})()`)
const pic=await call('Page.captureScreenshot',{format:'png',clip:rect})
const name=disconnected?'disconnected':width>600?'wide':'narrow'
writeFileSync(root+'/'+name+'.png',Buffer.from(pic.data,'base64'),{flag:'wx'})
const state={width,height,profile:name,order:ids,buttons:snapshot.map((e,i)=>({id:ids[i],...e})),image:name+'.png'}
const focused=async()=>await js("document.activeElement.tagName==='TEXTAREA'?-2:indexActive()")
async function tabOrder(shift){
 const result=[]
 await js("document.querySelector('textarea').focus()")
 for(let j=0;j<=ids.length;j++){
  await key('Tab',shift)
  const ix=await focused()
  if(ix===-2)break
  result.push(ids[ix]||'outside')
 }
 return result
}
state.tab=await tabOrder(false)
state.reverseTab=await tabOrder(true)
state.probes=[]
if(!full)return state
const text={model:'QA-B',attachment:'QA File',thinking:'High',permission:'Read only',speed:'Fast',context:'上下文窗口'}
for(const mode of ['pointer','Enter','Space']){
 for(const [i,id] of ids.entries()){
  await call('Input.dispatchMouseEvent',{type:'mouseMoved',x:1,y:1})
  await js("mount('"+mode+i+"');events.length=0;void 0")
  await wait(95)
  const point=await js('position(controlsDOM()['+i+'])')
  const before=await js('document.body.innerText')
  const item={id,mode}
  if(mode==='pointer'){
   item.hit=await js("controlsDOM()["+i+"].contains(document.elementFromPoint("+point.join(',')+"))")
   if(item.hit)await click(...point)
  }else{
   await js("document.querySelector('textarea').focus()")
   for(let n=0;n<=i;n++)await key('Tab')
   item.focused=(await focused())===i
   if(item.focused)await key(mode)
  }
  await wait(id==='microphone'?360:205)
  const [err,after,log]=await js('[qaErr,document.body.innerText,events.slice()]')
  assert.deepEqual(err,[])
  item.callbacks=log
  if(id==='send')item.submitLocalOnly=log.length===1&&log[0]==='submit'
  else if(id==='microphone')item.denialVisible=/麦克风|录音|听写/.test(after)&&after!==before
  else item.panelVisible=after!==before&&after.split(text[id]).length>before.split(text[id]).length
  if(mode==='pointer'&&['model','attachment','thinking','permission','speed'].includes(id)&&item.panelVisible){
   const match={model:'QA-B',attachment:'QA File',thinking:'High',permission:'Default',speed:'Fast'}[id]
   const p=await js(`(()=>{const el=[...document.querySelectorAll('body *')].filter(x=>!x.children.length&&x.innerText===${JSON.stringify(match)}&&x.getBoundingClientRect().width>0).pop();return el?position(el):null})()`)
   if(p){await click(...p);await wait(110);item.afterChoice=await js('events.slice()')}
  }
  await key('Escape')
  await wait(85)
  item.focusReturned=(await focused())===i
  assert.deepEqual(await js('qaErr'),[])
  state.probes.push(item)
 }
}
return state
})
const report={scope:'official-web-component-only',syntheticProps:true,applicationStarted:false,accountUsed:false,microphonePolicy:'blocked',outboundSend:false,views:[]}
for(const [width,disconnected,full] of [[1160,true,false],[390,false,false],[1160,false,true]]){
 const view=await sample(width,disconnected,full)
 report.views.push(view)
 writeFileSync(root+'/'+view.result.profile+'.json',JSON.stringify(view,null,2)+'\n',{flag:'wx'})
 console.log(view.result.profile,view.result.order.length,view.result.probes.length)
}
writeFileSync(root+'/index.json',JSON.stringify(report,null,2)+'\n',{flag:'wx'})
