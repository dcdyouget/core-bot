// Re-render registered official components against measured control metadata.
import {runOffline,wait,source} from './offline.mjs'
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
const path='evidence/models/projection.json'
const raw=readFileSync(path)
const projection=JSON.parse(raw), model=projection.available[0], controls=projection.controls[model.id]
const cli=JSON.parse(readFileSync('baselines/cli-projected.json')).models.find(m=>m.id===model.model)
assert.equal(controls[0].icon,'zap')
assert.equal(controls[0].desktopTrigger,'icon')
assert.equal(controls[0].key,'service_tier')
assert(controls[0].choices.some(o=>o.value==='priority'&&o.label==='Fast'))
assert.equal(cli.labels[cli.tiers.indexOf('priority')],'Fast')
const dir='baselines/'+(process.argv[2]||'codex')
assert(/^baselines\/[a-z0-9-]+$/.test(dir))
mkdirSync(dir)
const report={source:path,sourceSha256:createHash('sha256').update(raw).digest('hex'),model:model.id,controls,mode:'Paseo.app native controls, offline fixture, model catalog and exact Speed metadata, synthetic 25% usage, no chat',views:[]}
const fixture=readFileSync('support/fixture.js','utf8')
 .replace(/const thinkingOptions=.*\nconst models=.*\n/,'const thinkingOptions=primary.thinkingOptions, models=available.map(m=>({...m,id:m.model,label:m.model}))\n')
 .replaceAll("'qa-a'","primary.model").replace("selectedThinkingOptionId:'low'","selectedThinkingOptionId:primary.defaultThinkingOptionId")
 .replace(/const optionControls=.*\n/,'const optionControls={controls:defs,options,onSetOption:async(k,v)=>{events.push([k,v])}}\n')
 .replace("const options={service_tier:'default'}","const options={service_tier:tier}")
 .replace("const controlsDOM=", "const controlsDOM=")
 .replace("isDefault:false","isDefault:false")
for (const [width,tier] of [[816,'default']]){
 const name=(width<600?'narrow-':'wide-')+tier
 const view=await runOffline(async({js,call})=>{
  await call('Emulation.setDeviceMetricsOverride',{width,height:780,mobile:false,deviceScaleFactor:1})
  await js(source('zh')+'\n;void 0')
await js(`void __r(161)
const r=__r, React=r(46),h=React.createElement,lang=r(634).i18n
lang.addResourceBundle('zh-CN','translation',r(4327).zhCN,true,true)
void lang.changeLanguage('zh-CN')`)
await wait(60)
  const labels=['attachment','model','thinking','permission','speed','context','microphone','send']
const keys={Tab:9,Escape:27,Enter:13,Space:32,ArrowDown:40}
async function key(code,shift=false) {
 for (const type of ['keyDown','keyUp'])await call('Input.dispatchKeyEvent',{type,code,key:code==='Space'?' ':code,windowsVirtualKeyCode:keys[code],nativeVirtualKeyCode:keys[code],modifiers:shift?8:0})
 await wait(20)
}
async function click(x,y) {
 for(const type of ['mouseMoved','mousePressed','mouseReleased'])await call('Input.dispatchMouseEvent',{type,x,y,button:type==='mouseMoved'?'none':'left',buttons:type==='mousePressed'?1:0,clickCount:type==='mouseMoved'?0:1})
}

  await js('const disconnected=false,primary='+JSON.stringify(model)+',available='+JSON.stringify(projection.available)+',defs='+JSON.stringify(controls)+',tier='+JSON.stringify(tier)+';'+fixture)
  await wait(330)
  assert.deepEqual(await js('qaErr'),[])
  const buttons=await js("controlsDOM().map(b=>({label:b.ariaLabel,id:b.dataset.testid,tab:b.tabIndex,size:[b.offsetWidth,b.offsetHeight],visibleText:b.innerText}))")
  const rect=await js("(()=>{const b=document.querySelector('[data-testid=message-input-root]').getBoundingClientRect();return{x:0,y:Math.floor(b.top-6),width:innerWidth,height:Math.ceil(b.height+12),scale:1}})()")
  const shot=async (n,clip)=>{
   const pic=await call('Page.captureScreenshot',{format:'png',clip})
   writeFileSync(dir+'/'+n+'.png',Buffer.from(pic.data,'base64'),{flag:'wx'})
  }
  await shot(name,rect)
  const out={width,tier,buttons,image:name+'.png'}
  const focus=async()=>js("({expanded:document.querySelector('[data-testid=agent-thinking-selector]').ariaExpanded,tag:document.activeElement.tagName,label:document.activeElement.ariaLabel||document.activeElement.innerText?.slice(0,40),name:document.activeElement.dataset.testid||'',selected:[...document.querySelectorAll('[aria-selected=true]')].map(e=>e.innerText)})")
  await js("document.querySelector('textarea').focus()")
  for(let i=0;i<3;i++)await key('Tab')
  out.initial=await focus()
  await key('Space');await wait(170);out.open=await focus()
  await key('ArrowDown');await wait(100);out.arrow=await focus()
  await shot('menu-focus',{x:0,y:0,width,height:410,scale:1})
  await key('Tab');out.tab=await focus()
  await key('Escape');await wait(180);out.close=await focus()
  console.log(JSON.stringify([out.initial,out.open,out.arrow,out.tab,out.close]))
  assert.deepEqual(await js('qaErr'),[])
  return out
 })
 report.views.push(view)
 writeFileSync(dir+'/'+name+'.json',JSON.stringify(view,null,2)+'\n')
 console.log(name,view.result.buttons.length,view.result.fastSelection)
}
writeFileSync(dir+'/index.json',JSON.stringify(report,null,2)+'\n')
