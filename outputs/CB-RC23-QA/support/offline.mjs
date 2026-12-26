// QA-only. Empty browser profile, CDP pipe, no TCP server, no product startup.
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {mkdtempSync,rmSync,readFileSync,realpathSync,existsSync} from 'node:fs'
import path from 'node:path'
import {createHash} from 'node:crypto'
import {fileURLToPath} from 'node:url'
import assert from 'node:assert/strict'
export const root=realpathSync(fileURLToPath(new URL('../',import.meta.url)))
assert(root.endsWith('/outputs/CB-RC23-QA') && process.cwd()===root && process.env.HOME===root+'/runtime/home')
assert.equal(realpathSync('runtime/tmp'),root+'/runtime/tmp')
const assets='/Applications/Paseo.app/Contents/Resources/app-dist'
const manifest=JSON.parse(readFileSync('baselines/source.json','utf8'))
export function source(name) {
 const rel=manifest.assets[name].file
 assert(/^\/_expo\/static\/js\/web\/[a-z0-9_-]+\.js$/i.test(rel))
 const data=readFileSync(assets+rel)
 assert.equal(createHash('sha256').update(data).digest('hex'),manifest.assets[name].sha256)
 return data.toString()
}
const blank='https://rc23.invalid/'
export const wait=ms=>new Promise(r=>setTimeout(r,ms))
export async function runOffline(callback) {
 const tmp=mkdtempSync('runtime/tmp/chrome-')
 const profile=path.resolve(tmp)
 const chrome='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
 assert(existsSync(chrome))
 const child=spawn(chrome,['--headless=new','--no-first-run','--no-default-browser-check',
  '--disable-extensions','--disable-component-update','--disable-background-networking','--disable-sync',
  '--disable-breakpad','--disable-crash-reporter','--disable-gpu','--no-proxy-server',
  '--use-mock-keychain','--password-store=basic','--disable-default-apps','--disable-notifications',
  '--host-resolver-rules=MAP * ~NOTFOUND','--remote-debugging-pipe',
  '--user-data-dir='+profile+'/user','--disk-cache-dir='+profile+'/cache','about:blank'],
 {cwd:profile,env:{HOME:profile,PATH:'/usr/bin:/bin',TMPDIR:profile,LANG:'zh_CN.UTF-8',
  XDG_CONFIG_HOME:profile+'/config',XDG_CACHE_HOME:profile+'/cache'},
  stdio:['ignore','ignore','ignore','pipe','pipe']})
 const exited=once(child,'exit')
 child.stdio[3].on('error',()=>{})
 let seq=0,buf='',sid,served=0,denied=0
 const replies=new Map(), pickers=[]
 const pick=async()=>{
  const chooser=pickers.shift()
  if(!chooser?.backendNodeId)return false
  const f=root+'/runtime/project/cb-qa.txt'
  assert.equal(realpathSync(f),f)
  await call('DOM.setFileInputFiles',{files:[f],backendNodeId:chooser.backendNodeId})
  return true
 }
 const rpc=(method,params={},sessionId)=>new Promise((resolve,reject)=>{
  const id=++seq
  const t=setTimeout(()=>{replies.delete(id);reject(new Error(method+' timeout'))},9500)
  replies.set(id,m=>{clearTimeout(t);if(m.error)reject(new Error(method));else resolve(m.result)})
  child.stdio[3].write(JSON.stringify({id,method,params,sessionId})+'\0')
 })
 const call=(m,p)=>rpc(m,p,sid)
 child.stdio[4].setEncoding('utf8')
 child.stdio[4].on('data',b=>{
  buf+=b
  for(let i;(i=buf.indexOf('\0'))>=0;){
   const l=buf.slice(0,i);buf=buf.slice(i+1);if(!l)continue
   const j=JSON.parse(l)
   if(j.id&&replies.has(j.id)){const f=replies.get(j.id);replies.delete(j.id);f(j)}
   if(j.method==='Page.fileChooserOpened')pickers.push(j.params)
   if(j.method==='Fetch.requestPaused'){
    const {requestId,request}=j.params
    if(request.url===blank&&!served++){
     const policy="default-src 'none'; connect-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; frame-src 'none'; media-src 'none'; form-action 'none'; base-uri 'none'"
     const doc='<!doctype html><html lang="zh"><head><meta charset="utf-8"><style>body{background:#fff;margin:0}#root{display:flex;flex-direction:column;margin:8px;min-height:500px;justify-content:center}</style></head><body><main id="root"></main></body></html>'
     call('Fetch.fulfillRequest',{requestId,responseCode:200,responseHeaders:[{name:'Content-Type',value:'text/html; charset=utf-8'},{name:'Content-Security-Policy',value:policy},{name:'Permissions-Policy',value:'microphone=(),camera=(),geolocation=()'}],body:Buffer.from(doc).toString('base64')}).catch(()=>{})
    }else{
     denied++
     call('Fetch.failRequest',{requestId,errorReason:'BlockedByClient'}).catch(()=>{})
    }
   }
  }
 })
 const js=async(expression)=>{
  const v=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true})
  if(v.exceptionDetails)throw new Error('offline evaluation: '+String(v.exceptionDetails.exception?.description||'').slice(0,380))
  return v.result.value
 }
 try{
  const targets=(await rpc('Target.getTargets')).targetInfos.filter(t=>t.url==='about:blank')
  assert.equal(targets.length,1)
  sid=(await rpc('Target.attachToTarget',{targetId:targets[0].targetId,flatten:true})).sessionId
  await call('Page.enable')
  await call('Network.enable')
  await call('Network.setBypassServiceWorker',{bypass:true})
  await call('Fetch.enable',{patterns:[{urlPattern:'*'}]})
  await call('Page.navigate',{url:blank})
  await wait(45)
  assert.equal(await js('location.href'),blank)
  await call('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0})
  const version=(await rpc('Browser.getVersion')).product
  await js("globalThis.qaErr=[];addEventListener('error',e=>qaErr.push(String(e.error?.stack||e.message).slice(0,340)));addEventListener('unhandledrejection',e=>qaErr.push(String(e.reason?.stack||e.reason).slice(0,340)));void 0")
  // Register the published Metro modules. Never start the application, host store or user session.
  for(const key of ['runtime','common','index']){
   const bundle=source(key)
   const body=key==='index'?bundle.slice(0,bundle.indexOf('\n__r(62);')):bundle
   assert(body.length>2000 && !/\n__r\(\d+\);/.test(body))
   await js(body+'\n;void 0')
  }
  const result=await callback({call,js,version,pick})
  assert.equal(served,1)
  return {version,servedLocally:served,denied,result}
 }finally{
  if(child.exitCode===null)await rpc('Browser.close').catch(()=>{})
  const timer=setTimeout(()=>{if(child.exitCode===null)child.kill('SIGTERM')},2200)
  await exited
  clearTimeout(timer)
  rmSync(profile,{recursive:true,force:true,maxRetries:4})
 }
}
