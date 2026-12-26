import {runOffline,wait,source} from './offline.mjs'
import {sha,manifest,buildBrowser,evaluateModels} from './product.mjs'
import {mkdirSync,writeFileSync,readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
export {wait}
export async function screen(test,name){
 const projection=await evaluateModels(), fp=manifest()
 const save=(n,obj)=>{if(name)writeFileSync('evidence/'+name+'/'+n+'.json',JSON.stringify(obj,null,2)+'\n')}
 if(name){assert(/^[a-z0-9-]+$/.test(name));mkdirSync('evidence/'+name);save('hashes',fp);save('projection',projection)}
 const meta=await runOffline(async({js,call,version,pick})=>{
  const size=async (width=816,height=780)=>{await call('Emulation.setDeviceMetricsOverride',{width,height,mobile:false,deviceScaleFactor:1})}
  await size()
  await call('Page.setInterceptFileChooserDialog',{enabled:true})
  await js(source('zh')+'\n;void 0')
await js(`void __r(161)
const r=__r, React=r(46),h=React.createElement,lang=r(634).i18n
lang.addResourceBundle('zh-CN','translation',r(4327).zhCN,true,true)
void lang.changeLanguage('zh-CN')`)
await wait(60)
  const catalog=readFileSync('/Applications/Paseo.app/Contents/Resources/app-dist/_expo/static/js/web/catalog-078772811ec73ffb2fc2e37ee05830e4.js')
  assert.equal(sha(catalog),'9f5362a671713ae956d77ddd3c540c86def0616897c9adc2e965cefae88acc50')
  await js(catalog.toString()+'\n;void 0')
  await js('r(429).z.config({jitless:true});void 0')
  await js(buildBrowser())
  await js('const projection='+JSON.stringify(projection)+';'+readFileSync('support/surface.js','utf8')+'\n;void 0')
  await wait(350)
  const code={Tab:9,Escape:27,Enter:13,Space:32,ArrowDown:40,ArrowUp:38,Backspace:8,Delete:46}
  async function key(k,modifiers=0){
   const key=k==='Space'?' ':k
   for (const type of ['keyDown','keyUp'])await call('Input.dispatchKeyEvent',{type,code:k,key,windowsVirtualKeyCode:code[k],modifiers,...(type==='keyDown'&&k==='Enter'?{text:'\r'}:type==='keyDown'&&k==='Space'?{text:' '}:{})})
   await wait(24)
  }
  async function mouse(x,y,tap=true){
   for(const type of (tap?['mouseMoved','mousePressed','mouseReleased']:['mouseMoved']))await call('Input.dispatchMouseEvent',{type,x,y,button:type==='mouseMoved'?'none':'left',buttons:type==='mousePressed'?1:0,clickCount:type==='mouseMoved'?0:1})
  }
  async function click(label,i=0,hover=false){
   const p=await js('prepare('+JSON.stringify(label)+','+i+')')
   if(!p||!p.hit)throw Error('unreachable '+label+' '+JSON.stringify(p)+' '+JSON.stringify(await js('labels()')).slice(0,350))
   await mouse(...p.point,!hover)
   await wait(33)
  }
  const type=async text=>{await call('Input.insertText',{text});await wait(20)}
  async function shot(n,clip){
   const b=await call('Page.captureScreenshot',{format:'png',...(clip?{clip:{...clip,scale:1}}:{})})
   if(name)writeFileSync('evidence/'+name+'/'+n+'.png',Buffer.from(b.data,'base64'))
  }
  const reset=async(mode='synthetic',extra='{}')=>{await js("fresh("+JSON.stringify(mode)+","+extra+");void 0");await wait(85)}
  if(name){save('initial',await js('profile()'));save('buttons',await js('bars()'))}
  try{
   return await test({js,call,pick,key,mouse,click,shot,type,size,reset,projection,save,version,fp})
  }finally{
   save('requests',await js('requests'))
   save('end',await js('[qaErr,[...pending.keys()],notices]'))
   save('hashes-end',manifest())
  }
 })
 save('run',meta)
 return meta
}
