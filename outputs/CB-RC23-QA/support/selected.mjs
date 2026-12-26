import {screen,wait} from './screen.mjs'
await screen(async({js,call,pick,key,click,mouse,shot,type,size,reset,save})=>{
await click('input');await type('QA');await click('思考程度');await click('high');await click('思考程度');await wait(70)
const a=await js("({selector:detail(find('思考程度')),picked:detail(find('high')),aria:[...document.querySelectorAll('[aria-selected=true],[aria-checked=true],[aria-pressed=true]')].map(b=>b.ariaLabel)})")
const ax=(await call('Accessibility.getFullAXTree')).nodes.filter(x=>['high','思考程度'].includes(x.name?.value)&&x.role?.value==='button').map(x=>({role:x.role.value,name:x.name.value,properties:x.properties.map(p=>p.name)}))
await shot('selected');await key('Escape');await click('加速');await click('快速');await click('加速')
const b=await js("({selector:detail(find('加速')),picked:detail(find('快速')),aria:[...document.querySelectorAll('[aria-selected=true],[aria-checked=true],[aria-pressed=true]')].map(b=>b.ariaLabel)})")
await shot('speed');await key('Escape');return {thinking:a,fast:b,accessible:ax}
},process.argv[2])
