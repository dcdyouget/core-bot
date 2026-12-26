// Only synthetic props and callback counters on the local, network-disabled React tree.
// The MessageInput, DraftAgentControls and ContextWindowMeter are registered official modules.
const no=()=>{}, events=[]
const track=key=>()=>events.push(key)
const thinkingOptions=[{id:'low',label:'Low'},{id:'high',label:'High'}]
const models=[{id:'qa-a',label:'QA-A',thinkingOptions},{id:'qa-b',label:'QA-B',thinkingOptions}]
const modeOptions=[{id:'read-only',label:'Read Only'},{id:'default',label:'Default'}]
const options={service_tier:'default'}
const optionControls={controls:[{key:'service_tier',id:'service_tier',kind:'select',type:'select',label:'测试速度',defaultValue:'default',choices:[{id:'default',value:'default',label:'Default'},{id:'fast',value:'fast',label:'Fast'}]}],options,onSetOption:track('speed')}
const props={showToolbar:true,draftId:'qa',serverId:null,providerDefinitions:[],selectedProvider:'codex',modeOptions,selectedMode:'read-only',onSelectMode:track('mode'),models,selectedModel:'qa-a',effectiveModelId:'qa-a',onSelectModel:track('model'),isModelLoading:false,modelSelectorProviders:[{id:'codex',name:'Codex',label:'Codex',models,modelSelection:{kind:'models',rows:models.map(m=>({id:m.id,modelId:m.id,modelLabel:m.label,label:m.label}))}}],isAllModelsLoading:false,onSelectProviderAndModel:track('model'),thinkingOptions,selectedThinkingOptionId:'low',onSelectThinkingOption:track('effort'),onApplyAgentProfile:no,optionControls,options,onSetOption:track('speed'),onDropdownClose:no,onModelSelectorOpen:track('openModel'),onRetryModelProvider:no,disabled:false,isCompactLayout:innerWidth<600,metadata:{},onSetMetadata:no}
const controls=h(r(3505).DraftAgentControls,props)
const context=h(r(3703).ContextWindowMeter,{serverId:null,agentId:null,usedTokens:250,maxTokens:1000,showPercentage:true})
const message=h(r(3621).MessageInput,{value:'QA',onChangeText:no,onSubmit:track('submit'),onQueue:track('queue'),attachments:[],cwd:null,attachmentMenuItems:[{id:'qa-file',label:'QA File',onSelect:track('attach')}],client:disconnected?null:{isConnected:true,subscribeRawMessages:()=>no,subscribeConnectionStatus:()=>no,on:()=>no},isReadyForDictation:!disconnected,placeholder:'QA',leftContent:controls,beforeVoiceContent:context,textReplacement:{key:0,text:'QA'},defaultSendBehavior:'queue',sendShortcut:'enter'})
const tree=h(r(1401).SafeAreaInsetsContext.Provider,{value:{top:0,left:0,right:0,bottom:0}},h(r(1401).SafeAreaFrameContext.Provider,{value:{width:innerWidth,height:innerHeight,x:0,y:0}},h(r(668).QueryClientProvider,{client:new (r(668).QueryClient)()},h(r(1203).PortalProvider,null,h(r(1406).BottomSheetModalProvider,null,h(r(3506).ComposerKeyboardScopeProvider,{isPaneFocused:true,isActiveComposer:true,isCommandCenterTarget:false},message)),h(r(1200).FloatingPanelPortalHost,{})))))
const qaRoot=r(96).createRoot(document.querySelector('#root'))
const {scopes,actions,keybindings}=r(3137).createCoreRegistries()


const mount=key=>qaRoot.render(h(React.Fragment,{key},h(r(3288).CommandCenterProvider,null,h(r(1245).KeybindingRegistryProvider,{keybindings},h(r(1226).ActionRegistryProvider,{scopes,actions},h(r(2628).ToastApiProvider,{api:{error:track('error'),show:track('toast')}},tree))))))
mount('first')
const controlsDOM=()=>Array.from(document.querySelectorAll('[data-testid="message-input-root"] button'))
const position=element=>{const {x,y,width,height}=element.getBoundingClientRect();return [x+width/2,y+height/2]}
const indexActive=()=>controlsDOM().indexOf(document.activeElement)
const isDenied=()=>document.featurePolicy?.allowsFeature('microphone')===false
void 0
