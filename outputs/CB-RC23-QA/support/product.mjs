import {readFileSync as read,writeFileSync as write,existsSync,mkdirSync,realpathSync} from 'node:fs'
import path from 'node:path'
import {createRequire} from 'node:module'
import {createHash} from 'node:crypto'
import {runInNewContext} from 'node:vm'
import {root} from './offline.mjs'
import assert from 'node:assert/strict'
const repo=path.resolve(root,'../..'), req=createRequire(path.join(repo,'package.json'))
const ts=req('typescript')
export const sha=s=>createHash('sha256').update(s).digest('hex')
const sources={}, programs={}
function load(name,from='') {
 if(!name.startsWith('.'))return name
 const rel=path.posix.normalize(path.posix.join(path.posix.dirname(from),name)).replace(/\.(js|tsx?)$/,'')
 assert(/^(client|shared|server)\/[a-z0-9-]+$/.test(rel),rel)
 if(programs[rel])return rel
 const source=[rel+'.ts',rel+'.tsx'].find(f=>existsSync(path.join(repo,f)))
 assert(source,rel)
 const code=read(repo+'/'+source,'utf8')
 sources[source]=sha(code)
 const result=ts.transpileModule(code,{fileName:source,compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}})
 programs[rel]=result.outputText.replace(/require\("([^"]+)"\)/g,(_,dep)=>'require('+JSON.stringify(load(dep,rel))+')')
 return rel
}
load('./client/conversation')
const browserIds=Object.keys(programs)
const cache={}
export function server(name) {
 if(cache[name])return cache[name].exports
 if(name.startsWith('node:')||['zod','@getpaseo/plugin','@getpaseo/plugin/server'].includes(name))return req(name)
 if(!programs[name])load('./'+name)
 const mod=cache[name]={exports:{}}
 new Function('module','exports','require',programs[name])(mod,mod.exports,server)
 return mod.exports
}
export function buildBrowser(){
 return 'const catalogModules={'+browserIds.map(id=>JSON.stringify(id)+':function(require,module,exports){\n'+programs[id]+'\n}').join(',')+'};\n'+
 'const modCache={}; function moduleOf(k){if(k in sdk)return sdk[k];if(modCache[k])return modCache[k].exports;const m=modCache[k]={exports:{}};if(!catalogModules[k])throw new Error("module missing "+k);catalogModules[k](moduleOf,m,m.exports);return m.exports};void 0'
}
export function manifest(){
 return {files:sources,root:sha(JSON.stringify(Object.entries(sources).sort())),changed:Object.keys(sources).filter(f=>sha(read(repo+'/'+f))!==sources[f])}
}
function nativeControls(){
 const asar=read('/Applications/Paseo.app/Contents/Resources/app.asar')
 const tree=JSON.parse(asar.toString('utf8',16,16+asar.readUInt32LE(12)))
 function get(name){
  const base='node_modules/@getpaseo/server/dist/server/server/agent/providers/'
  const e=(base+name+'.js').split('/').reduce((v,k)=>v.files[k],tree)
  const off=8+asar.readUInt32LE(4)+Number(e.offset)
  const s=asar.toString('utf8',off,off+e.size)
  if(e.integrity)assert.equal(sha(s),e.integrity.hash)
  return s
 }
 const adapter=get('codex-app-server-agent'), feature=get('codex-feature-definitions')
 const subset=(src,name)=>{
  const p=src.indexOf('function '+name+'(')
  assert(p>=0,name)
  return src.slice(p,src.indexOf('\n}',p)+2)
 }
 const native=runInNewContext('const CODEX_PROVIDER="codex";\n'+['normalizeCodexThinkingOptionId','normalizeCodexModelLabel','buildCodexModelDefinition','buildCodexThinkingOptionMap'].map(k=>subset(adapter,k)).join('\n')+'\n'+subset(feature,'buildCodexSpeedControl')+'\n;({buildCodexModelDefinition,buildCodexSpeedControl})',{}, {timeout:1000})
 return {native,adapterHash:sha(adapter),featureHash:sha(feature)}
}
export async function evaluateModels(){
 const {native,adapterHash,featureHash}=nativeControls()
 const {HostRegistry}=server('server/host-registry')
 const {modelProblem,primaryProblem,supportsFast,checkedModelOptions,RecentChatUsage}=server('server/composer-options')
 const {restrictedChat}=server('server/restricted-chat')
 const raw=JSON.parse(read('baselines/cli-projected.json'))
 const models=raw.models.map(m=>native.buildCodexModelDefinition({id:m.id,displayName:m.id,model:m.model,isDefault:m.isDefault,defaultReasoningEffort:m.defaultEffort,supportedReasoningEfforts:m.efforts.map(reasoningEffort=>({reasoningEffort}))},{}))
 const entry={enabled:true,source:'builtin',label:'Codex',provider:'codex',status:'available',models}
 const controls=Object.fromEntries(raw.models.map(m=>['codex/'+m.id,native.buildCodexSpeedControl(m.tiers.map((id,i)=>({id,name:m.labels[i]})))]))
 const api={providers:{snapshot:async()=>({entries:[entry]}),listControls:async({provider})=>({provider:'codex',controls:controls[provider]})}}
 const registry=new HostRegistry(api)
 await registry.refreshProvidersForHost('local')
 await new Promise(r=>setTimeout(r,44))
 const available=registry.getAvailableProviders()
 const first=available[0]
 const report={adapterHash,featureHash,catalog:'baselines/cli-projected.json',mode:'Offline real CLI list → installed Paseo projection functions → synthetic snapshot/listControls transport → actual HostRegistry',available,controls,probe:[]}
 for (const id of ['max','ultra']){
  if(!first.thinkingOptions.some(t=>t.id===id))continue
  const composer={thinkingOptionId:id}
  const refusal=await modelProblem(api,first.id,composer)
  let rejected
  // PATH contains no model executable. Never submit a real chat.
  try{await restrictedChat({text:'QA',context:{},signal:new AbortController().signal,provider:first.id,composer})}catch(e){rejected=e.message}
  report.probe.push({id,catalogReject:refusal||null,restrictedReject:rejected})
 }
 report.speed={priority:await supportsFast(api,first.id),legacy:await supportsFast({providers:{listControls:async()=>({provider:'codex',controls:native.buildCodexSpeedControl([{id:'fast',name:'Fast'}])})}},first.id),error:await modelProblem(api,first.id,{fastMode:true})??null}
 if(checkedModelOptions){
  report.resolved={}
  for (const on of [true,false,undefined])report.resolved[String(on)]=await checkedModelOptions(api,first.id,{fastMode:on,thinkingOptionId:'high'})
  for(const how of ['double','missing','unavailable']){
   const ctl=JSON.parse(JSON.stringify(controls[first.id]))
   if(how==='double')ctl[0].choices.push({value:'fast',label:'Fast'})
   if(how==='missing')ctl[0].choices=ctl[0].choices.filter(x=>x.value!=='default')
   const probe={providers:{snapshot:api.providers.snapshot,listControls:async()=>({provider:'codex',controls:ctl,error:how==='unavailable'?'qa-error':undefined})}}
   report.resolved[how]=await checkedModelOptions(probe,first.id,{fastMode:true})
  }
 }
 if (RecentChatUsage){
  const slot=new RecentChatUsage(),ctl=new AbortController(),a=slot.begin('QA-A',first.id)
  a.onUsage({tokens:13,maxTokens:100});slot.read('QA-B');slot.read('QA-A');a.complete('QA-A',ctl.signal)
  const stale=slot.read('QA-A')??null
  const b=slot.begin('QA-A',first.id);b.onUsage({tokens:25,maxTokens:100});b.complete('QA-A',ctl.signal)
  const ok=slot.read('QA-A')
  const c=slot.begin('QA-A',first.id);c.onUsage({tokens:78,maxTokens:100});ctl.abort();c.complete('QA-A',ctl.signal)
  report.usage={stale,ok,afterAborted:slot.read('QA-A'),newAgent:slot.read('QA-B')??null}
 }
 report.reasons={...Object.fromEntries(await Promise.all([['speed',first.id,{fastMode:true}],['model','codex/not-listed'],['effort',first.id,{thinkingOptionId:'no-such-option'}]].map(async ([k,id,c])=>[k,await modelProblem(api,id,c)]))),primary:primaryProblem('other','read-only'),unknown:primaryProblem(null,null),mode:primaryProblem('codex','test-invalid')}
 return report
}
if(process.argv[1]?.endsWith('/product.mjs')){
 const result=await evaluateModels()
 const dest='evidence/'+(process.argv[2]||'models')
 assert(/^evidence\/[a-z0-9-]+$/.test(dest))
 mkdirSync(dest)
 write(dest+'/projection.json',JSON.stringify(result,null,2)+'\n')
 write(dest+'/hashes.json',JSON.stringify(manifest(),null,2)+'\n')
 console.log(manifest().root.slice(0,12),result.available[0],result.probe,result.speed)
}
