// Browser-only code in an offline, disposable, non-Paseo origin. No daemon endpoints.
const sdk={'@getpaseo/plugin/client/ui':r(778),'@getpaseo/plugin':r(2125),'@getpaseo/plugin/client':r(2187),react:r(46),'react/jsx-runtime':r(321),'react-native':r(777).createPluginReactNativeRuntime(r(1663)),'@tanstack/react-query':r(668),zod:r(429)}
const {Conversation}=moduleOf('client/conversation')
const contracts=moduleOf('shared/contracts'), local=moduleOf('shared/attachments'), audio=moduleOf('shared/dictation')
const schemas=[contracts.sendMessageRpc,local.privateQuestionRpc,audio.dictationRpc,contracts.refreshStateRpc]
const {conversationState}=moduleOf('client/state')
const theme={colors:{surface0:'#171918',surface1:'#202321',surface2:'#343735',surface3:'#424543',background:'#151716',border:'#414543',accent:'#20764f',accentForeground:'#ffffff',foreground:'#f6f8f7',foregroundMuted:'#b3bab6',statusDanger:'#ff9999',statusWarning:'#ffdc89',statusSuccess:'#86d5ab'},fontSize:{sm:12,base:14,xl:20}}
const normalModels=projection.available,first=normalModels[0],second=normalModels[1]
const uiModels=[{...first,fastModeSupported:true,contextWindowMaxTokens:128000},{...second,thinkingOptions:undefined,defaultThinkingOptionId:undefined,fastModeSupported:false}]
const requests=[], pending=new Map(), notices=[], interactions=[]
const none=()=>{}
const toast={show:t=>notices.push(String(t)),error:t=>notices.push(String(t))}
const now=()=>Math.round(performance.now()*10)/10
const rootEl=document.getElementById('root')
Object.assign(rootEl.style,{height:'100vh',margin:'0px',minHeight:'0',display:'flex',alignItems:'stretch',justifyContent:'initial'})
document.body.style.backgroundColor=theme.colors.surface0
const app=r(96).createRoot(rootEl)
const agent=()=>snap.botAgentId
let snap,seq=0
const store=()=>conversationState(snap.selfServerId,agent())
const query=new (r(668).QueryClient)({defaultOptions:{queries:{retry:false}}})
const action=r(3137).createCoreRegistries()
const invoke=(method,payload)=>{
 const validator=schemas.find(x=>x?.name===method)
 const valid=validator?.input.safeParse(payload)
 const {audio:pcm,attachment:file,...fields}=payload
 const record={method,seq:requests.length,at:now(),valid:valid?.success===true,payload:{...fields,
  ...(pcm?{audioBytes:atob(pcm).length}:{}),...(file?{attachment:{kind:file.kind,bytes:file.kind==='text'?new TextEncoder().encode(file.text).length:atob(file.data).length}}:{})}}
 requests.push(record)
 return new Promise((accept,reject)=>pending.set(record.seq,{accept,reject,record}))
}
function done(n,kind='ack',reason){
 const p=pending.get(n)
 if(!p)throw Error('unexpected result '+n)
 const {record}=p, id=record.payload.clientMessageId
 pending.delete(n)
 record.finished=now()
 record.outcome=kind
 if(kind==='throw')p.reject(new Error(reason||'handler_error'))
 else if(kind==='ack')p.accept({messageId:id})
 else if(kind==='refusal')p.accept({kind:'not-dispatched',clientMessageId:id,reason})
 else if(kind==='dictation')p.accept({text:'合成听写'})
 else p.accept({clientMessageId:id,status:kind,...(kind==='done'?{answer:'合成附件回执'}:{}),...(reason?{error:reason}:{})})
}
function draw(changes={}){
 snap=contracts.MonitorSnapshotSchema.parse({...snap,...changes})
 let node=h(Conversation,{theme,key:agent(),snapshot:snap,compact:innerWidth<560,disabled:false,hidden:false,searching:false,closeSearch:none,openWorker:none,updatingTarget:false})
 for (const [C,props] of [[r(771).PluginRpcProvider,{invoke,subscribe:none}],[r(2628).ToastApiProvider,{api:toast}],[r(668).QueryClientProvider,{client:query}],[r(1226).ActionRegistryProvider,action],[r(1245).KeybindingRegistryProvider,action],[r(3288).CommandCenterProvider,{}],[r(1401).SafeAreaInsetsContext.Provider,{value:{top:0,left:0,right:0,bottom:0}}],[r(1401).SafeAreaFrameContext.Provider,{value:{width:innerWidth,height:innerHeight,x:0,y:0}}]])node=h(C,props,node)
 app.render(node)
}
function fresh(mode='actual',extra={}){
 if(pending.size)throw Error('unresolved requests '+pending.size)
 notices.length=0
 const availableProviders=mode==='actual'?normalModels:mode==='synthetic'?uiModels:mode==='none'?[]:[first]
 const host={serverId:'local',isLocal:true,label:'QA Local',status:'online'}
 const project={serverId:'local',hostLabel:'QA Local',isLocal:true,projectId:'qa-p',projectName:'QA',rootPath:'/qa-only',kind:'directory'}
 snap={selfServerId:host.serverId,selfHostLabel:host.label,botAgentId:'qa'+(++seq),botWorkspaceId:'qa',botProvider:'other',botStatus:'idle',projectMode:'auto-review',botWorking:false,botInitError:null,messageRevision:'qa',messages:[],hasEarlierMessages:false,hosts:[host],projects:[project],availableProviders,agentProfiles:[],tasks:[],decisions:[],memories:[],digests:[],syncInfo:{dataDir:'qa',botWorkspacePath:'qa',eventFiles:[],totalEvents:0,lastMergedAt:''},lastChatUsage:{provider:first.id,tokens:250,maxTokens:1000}}
 draw(extra)
}
function echo(numbers){
 const messages=[]
 for(const n of numbers){
  const p=requests[n].payload, id=p.clientMessageId, createdAt=new Date(1000000+10*n).toISOString()
  messages.push({id,clientMessageId:id,role:'user',text:p.text,createdAt,delivery:'answered'})
 }
 for(const n of numbers.slice().reverse()){
  const p=requests[n].payload
  messages.push({id:'qa-answer-'+n,role:'bot',text:'合成回执·'+n,createdAt:new Date(2000000-n).toISOString(),replyToMessageId:p.clientMessageId,quotedText:p.text,quotedRole:'user'})
 }
 draw({messages,messageRevision:'qa'+numbers.join('-')})
}
const all=()=>[...document.querySelectorAll('[role=button], button')].filter(b=>b.getBoundingClientRect().width>0)
const area=()=>document.querySelector('[data-testid=core-bot-input]')
const find=(label,idx=0)=>all().filter(b=>b.ariaLabel===label)[idx]
const labels=()=>all().map(x=>x.ariaLabel)
const readDraft=()=>area()?.value
const pos=e=>{const b=e.getBoundingClientRect();return [b.x+b.width/2,b.y+b.height/2]}
const detail=b=>{const rect=b.getBoundingClientRect();return {label:b.ariaLabel,role:b.role,disabled:b.disabled===true||b.ariaDisabled==='true',selected:b.ariaSelected,expanded:b.ariaExpanded,tab:b.tabIndex,display:b.innerText,rect:[rect.x,rect.y,rect.width,rect.height].map(Math.round),hit:b.contains(document.elementFromPoint(...pos(b))),svg:b.querySelectorAll('svg').length}}
const bars=()=>all().map(detail)
const focusName=()=>document.activeElement===area()?'input':document.activeElement.ariaLabel||document.activeElement.tagName
const prepare=(name,i=0)=>{
 const e=name==='input'?area():find(name,i)
 if(!e)return null
 e.scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'})
 const point=pos(e)
 return {point,hit:e.contains(document.elementFromPoint(...point))}
}
const safeState=()=>({draft:readDraft(),composer:store().get().composer,attachment:store().get().attachment?.kind,uncertain:!!store().get().uncertainAttachment,privateCards:store().get().privateCards.map(c=>({status:c.status,id:c.id})),outbox:store().get().outbox.map(o=>({id:o.message.id,status:o.status})),notices:[...notices],pending:[...pending.keys()],focus:focusName()})
function paste(kind){
 const dt=new DataTransfer(),c=document.createElement('canvas')
 c.width=42;c.height=17
 const ctx=c.getContext('2d');ctx.fillStyle='#008050';ctx.fillRect(0,0,42,17)
 const image=kind==='jpeg'||kind==='png', type=image?'image/'+kind:'text/plain'
 const data=image?Uint8Array.from(atob(c.toDataURL(type).split(',')[1]),c=>c.charCodeAt(0)):kind==='huge'?'a'.repeat(16385):'QA-only'
 dt.items.add(new File([data],image?'cb-qa.'+kind:'cb-qa.txt',{type}))
 area().focus()
 area().dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:dt}))
}
const profile=()=>({errors:qaErr,body:document.body.innerText.slice(-450),buttons:labels(),...safeState()})
fresh()
