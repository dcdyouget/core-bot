// Only the two menus in RC23-QA-03. Read Chromium's computed AX tree independently from DOM.
import {screen,wait} from './screen.mjs'
import {server} from './product.mjs'
import assert from 'node:assert/strict'
server('server/message-inbox')
const s=await screen(async({js,call,save,click,shot,mouse,wait:_,key,projection,fp})=>{
 await call('Accessibility.enable')
 const snapshots=[],checks=[]
 const capture=async (title,expected,stage)=>{
  await click(title);await mouse(4,4,false);await wait(110)
  const labels=title==='思考程度'?['模型默认',...projection.available[0].thinkingOptions.map(o=>o.label)]:['模型默认','快速','正常']
  const nodes=(await call('Accessibility.getFullAXTree')).nodes
  const rows=nodes.filter(x=>!x.ignored&&[title,...labels].includes(x.name?.value)&&x.role?.value==='button')
   .map(x=>({role:x.role.value,name:x.name.value,description:x.description?.value??null,attributes:Object.fromEntries((x.properties||[]).filter(p=>['pressed','selected','disabled','checked','expanded','focusable','focused'].includes(p.name)).map(p=>[p.name,p.value.value]))}))
  const dom=await js("all().filter(x=>"+JSON.stringify([title,...labels])+".includes(x.ariaLabel)).map(x=>({label:x.ariaLabel,description:x.getAttribute('aria-description'),pressed:x.getAttribute('aria-pressed'),expanded:x.getAttribute('aria-expanded')}))")
  const selected=rows.filter(o=>String(o.attributes.pressed)==='true'||o.attributes.selected===true).map(o=>o.name)
  const valid=JSON.stringify(selected)===JSON.stringify([expected])&&rows.filter(o=>o.name!==title).length===labels.length&&rows.filter(o=>o.name!==title&&o.name!==expected).every(o=>String(o.attributes.pressed)==='false'||o.attributes.selected===false)
  const hint=rows.find(o=>o.name===title)?.description
  snapshots.push({stage,title,expected,dom,rows,selected,triggerHint:hint,status:valid?'passed':'failed'})
  checks.push({name:title+' · '+stage+' · 单一选中项',status:valid?'passed':'failed',message:valid?'':JSON.stringify(selected)})
  if(['high','fast','normal'].includes(stage))await shot('ax-'+stage)
  save('tree',snapshots)
 }
 await capture('思考程度','模型默认','initial')
 await click('high');await capture('思考程度','high','high')
 await click('medium');await capture('思考程度','medium','medium')
 await click('模型默认');await capture('思考程度','模型默认','reset')
 await key('Escape')
 await capture('加速','模型默认','initial')
 await click('快速');await capture('加速','快速','fast')
 await click('正常');await capture('加速','正常','normal')
 await click('模型默认');await capture('加速','模型默认','reset')
 await key('Escape')
 assert.equal(await js('requests.length'),0)
 assert.deepEqual(await js('qaErr'),[])
 save('checks',checks)
 await call('Accessibility.disable')
 await js("app.unmount();void 0")
 return {root:fp.root,checks:checks.length,pass:checks.filter(c=>c.status==='passed').length,options:snapshots.map(s=>[s.title,s.stage,s.selected,s.triggerHint])}
},process.argv[2])
console.log(JSON.stringify(s.result))
