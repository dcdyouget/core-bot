"""Use only official application assets and published types. Never run application startup."""
import hashlib, json, pathlib, re, plistlib, sys
root=pathlib.Path(__file__).resolve().parent.parent
assert root==pathlib.Path.cwd() and root.name=='CB-RC23-QA'
app=pathlib.Path('/Applications/Paseo.app/Contents')
dist=app/'Resources/app-dist'
version=plistlib.loads((app/'Info.plist').read_bytes())['CFBundleShortVersionString']
assert version=='0.22.4'
def asset(f,base):
 return dict(file='/'+str(f.relative_to(base)),sha256=hashlib.sha256(f.read_bytes()).hexdigest())
scripts=[dist/f.lstrip('/') for f in re.findall(r'<script src="(/_expo/static/js/web/[^"]+\.js)"',(dist/'index.html').read_text())]
assert len(scripts)==3
zh,=scripts[2].parent.glob('zh-CN-*.js')
assets={tag:asset(f,dist) for tag,f in zip(['runtime','common','index','zh'],scripts+[zh])}
s=scripts[2].read_text()
z=re.sub(r'\\u([0-9a-fA-F]{4})',lambda m:chr(int(m[1],16)),zh.read_text())
ids=set(re.findall(r'(?:triggerTestID|testID):"([^"]+)"',s))
labels=re.findall(r'([\w]+):"([^"]+)"',z)
mapping=[
 ('model','模型',['combined-model-selector','model-picker'],['switchModel','selectModel'],'agent.provider + agent.model → provider + model'),
 ('attachment','附件',['message-input-attach-button','message-input-attachment-menu','composer-file-attachment-pill','composer-image-attachment-pill'],['addAttachment','removeAttachment'],'attachments / images → type + length + count'),
 ('thinking','思考程度',['combined-model-selector-thinking-label'],['thinking','selectThinking'],'agent.thinking → thinkingOptionId'),
 ('permission','权限',['mode-control'],['selectMode'],'agent.mode → modeId / sessionMode + actual tool policy'),
 ('speed','是否加速',[],['fastModeGroupLabel'],'agent.options → providerOptions / service_tier or fast_mode'),
 ('context','上下文',['context-window-meter','context-window-details'],['accessibilityNoData'],'lastUsage.contextWindowUsedTokens + contextWindowMaxTokens'),
 ('microphone','麦克风',[],['startDictation','stopDictation','dictation'],'dictation → editable draft, no audio retained'),
 ('send','发送',['message-input-root'],['sendMessage','queueMessage','sendAndInterrupt'],'messageId + activeTurnBehavior + receipt.deliveryStatus + execution')
]
controls=[]
for id,name,selectors,keys,fields in mapping:
 assert all(x in ids for x in selectors)
 local={k:next(v for a,v in labels if a==k and len(v)<30) for k in keys}
 controls.append(dict(id=id,name=name,staticTestIDs=selectors,localeHints=local,check=fields))
sdk={}
mods=root.parent.parent/'node_modules/@getpaseo'
for package,rel,keys in [('plugin','dist/client/composer.d.ts',['interface PluginComposer {','readonly options:', 'setThinking(', 'setMode(', 'setOptions(']),('client','dist/daemon-client-core.d.ts',['interface AgentMessageReceipt','interface SendMessageOptions','applyAgentConfig(', 'setAgentThinkingOption(']),('client','dist/index.d.ts',['thinkingOptionId?:','providerOptions'])]:
 path=mods/package/rel
 lines=path.read_text().splitlines()
 sdk[package+'/'+rel]={**asset(path,mods),'version':json.loads((mods/package/'package.json').read_text())['version'],'lines':{k:next(i for i,l in enumerate(lines,1) if k in l) for k in keys}}
assert all(x['version']==version for x in sdk.values())
assert all(k in s for k in ['"service_tier"','"fast_mode"','contextWindowUsedTokens','contextWindowMaxTokens','\n__r(62);'])
result=dict(source='Paseo.app bundled official Web · static symbols only',version=version,assets=assets,sdk=sdk,controls=controls)
out=root/'baselines/source.json'
if out.exists():
 assert json.loads(out.read_text())==result
else:
 with out.open('x') as f:json.dump(result,f,ensure_ascii=False,indent=2)
print(version,len(controls))
